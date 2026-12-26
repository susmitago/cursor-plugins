import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";

const AUDIT = join(dirname(fileURLToPath(import.meta.url)), "..", "worktree-audit.sh");
// Everything the audit runs apart from rg, so a PATH of only these has no rg.
const TOOLS = [
  "awk", "bash", "cut", "date", "du", "git", "grep", "head", "jq", "mktemp", "rm", "sed", "sort", "stat", "xargs",
];

const cursorSlug = (path: string) => path.replace(/^\//, "").replaceAll("/", "-");
const claudeSlug = (path: string) => path.replace(/[^A-Za-z0-9]/g, "-");

function fixture(t: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "worktree-audit-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const repo = join(root, "repo");
  const feature = join(root, "feature");
  const home = join(root, "home");
  const bin = join(root, "bin");
  mkdirSync(home);
  mkdirSync(bin);
  for (const tool of TOOLS) {
    const path = (process.env.PATH ?? "").split(delimiter).map((dir) => join(dir, tool)).find((candidate) => {
      try { return Boolean(realpathSync(candidate)); } catch { return false; }
    });
    if (path) symlinkSync(path, join(bin, tool));
  }
  const git = (...args: string[]) => execFileSync("git", args, { stdio: "pipe" });
  git("init", "-q", "-b", "main", repo);
  git("-C", repo, "-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "--allow-empty", "-m", "init");
  git("-C", repo, "worktree", "add", "-q", "-b", "feature", feature);

  const chat = (dir: string, cwd: string) => {
    mkdirSync(join(home, dir), { recursive: true });
    writeFileSync(join(home, dir, "chat one.jsonl"), `${JSON.stringify({ cwd })}\n`);
  };
  const bucket = () => {
    const out = execFileSync(join(bin, "bash"), [AUDIT, "-b", "main", repo], {
      encoding: "utf8", env: { HOME: home, PATH: bin }, stdio: ["ignore", "pipe", "ignore"],
    });
    return out.split("\n").map((line) => line.split("\t")).find((row) => row[8] === feature)?.[7];
  };
  return { repo, feature, chat, bucket };
}

test("finds a Cursor chat when rg is not installed", (t) => {
  const { repo, feature, chat, bucket } = fixture(t);
  assert.equal(bucket(), "safe");
  chat(`.cursor/projects/${cursorSlug(repo)}/agent-transcripts`, feature);
  assert.equal(bucket(), "verify-recent-chat");
});

test("finds a Claude Code chat started in the main worktree", (t) => {
  const { repo, feature, chat, bucket } = fixture(t);
  chat(`.claude/projects/${claudeSlug(repo)}`, feature);
  assert.equal(bucket(), "verify-recent-chat");
});

test("finds a Claude Code chat started inside the worktree", (t) => {
  const { feature, chat, bucket } = fixture(t);
  chat(`.claude/projects/${claudeSlug(join(feature, "src"))}`, join(feature, "src"));
  assert.equal(bucket(), "verify-recent-chat");
});

test("ignores a chat about a worktree whose path only starts the same", (t) => {
  const { repo, feature, chat, bucket } = fixture(t);
  chat(`.claude/projects/${claudeSlug(repo)}`, `${feature}-r37`);
  assert.equal(bucket(), "safe");
});
