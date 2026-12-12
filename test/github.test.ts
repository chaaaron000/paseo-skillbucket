import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";
import { createBucket } from "../server/bucket.ts";
import { createPrivateRepo, githubAccount } from "../server/github.ts";
import { backupToGitHub, isRepo, sync, syncStatus, withGitLock } from "../server/sync.ts";

const scratch = await mkdtemp(path.join(tmpdir(), "skillbucket-github-"));
after(() => rm(scratch, { recursive: true, force: true }));

async function bucket(label: string) {
  const root = path.join(scratch, label);
  process.env.SKILLBUCKET_DIR = root;
  await createBucket();
  return root;
}

function git(cwd: string, ...args: string[]) {
  return execFileSync("git", args, { cwd, windowsHide: true, encoding: "utf8" }).trim();
}

test("requests a private repository on the verified account and uses a token-free URL", async () => {
  const calls: string[][] = [];
  const url = await createPrivateRepo("alice", "my.skills-1", async (...args) => {
    calls.push(args);
    return args[0] === "user" ? "alice" : JSON.stringify({ full_name: "alice/my.skills-1", private: true });
  });
  assert.deepEqual(calls, [
    ["user", "--jq", ".login"],
    ["user/repos", "--method", "POST", "--raw-field", "name=my.skills-1", "--field", "private=true"],
  ]);
  assert.equal(url, "https://github.com/alice/my.skills-1.git");
});

test("refuses invalid names, missing gh, account switches and unexpected creation responses", async () => {
  for (const name of ["", "org/repo", "..", "abc.git", "two words", "@file", "a".repeat(101)]) {
    await assert.rejects(createPrivateRepo("alice", name, async () => assert.fail()), /저장소 이름/);
  }
  await assert.rejects(githubAccount(async () => { throw Object.assign(new Error(), { code: "ENOENT" }); }), /설치/);
  await assert.rejects(githubAccount(async () => { throw new Error("sensitive"); }), /gh auth login/);
  await assert.rejects(createPrivateRepo("alice", "bucket", async (route) => {
    assert.equal(route, "user");
    return "bob";
  }), /바뀌었습니다/);
  for (const repo of [{ full_name: "alice/bucket", private: false }, { full_name: "bob/bucket", private: true }]) {
    await assert.rejects(createPrivateRepo("alice", "bucket", async (route) => route === "user" ? "alice" : JSON.stringify(repo)), /중단/);
  }
});

test("a name collision never attaches to an existing repository or blocks restore", async () => {
  await bucket("collision");
  await assert.rejects(backupToGitHub("alice", "bucket", (owner, name) => createPrivateRepo(owner, name, async (route) => {
    if (route === "user") return owner;
    throw Object.assign(new Error("sensitive"), { stderr: "HTTP 422" });
  })), /다른 이름/);
  assert.equal(isRepo(), false);
});

test("first backup pushes to the new remote, keeps .local private and preserves an existing origin", async () => {
  const root = await bucket("first");
  const remote = path.join(scratch, "first.git");
  git(scratch, "init", "--bare", "-b", "main", remote);
  const url = pathToFileURL(remote).href;
  await writeFile(path.join(root, ".gitignore"), "# customized\n");
  await mkdir(path.join(root, ".local"));
  await writeFile(path.join(root, ".local", "paths.json"), "{}");
  await mkdir(path.join(root, "skills", "alpha"));
  await writeFile(path.join(root, "skills", "alpha", "SKILL.md"), "hello");
  assert.equal(await backupToGitHub("alice", "bucket", async () => url), url);
  assert.equal(git(remote, "show", "main:skills/alpha/SKILL.md"), "hello");
  assert.doesNotMatch(git(remote, "ls-tree", "-r", "--name-only", "main"), /\.local/);
  assert.equal((await syncStatus()).lastSync?.ok, true);
  assert.equal((await syncStatus()).changes, 0);
  assert.equal(git(root, "config", "--local", "--get", `credential.${url}.helper`), "!gh auth git-credential");
  await assert.rejects(backupToGitHub("alice", "other", async () => assert.fail()), /이미 원격/);
  assert.equal((await syncStatus()).remote, url);
});

test("Git cannot redirect the first push or leave a redirected origin for retries", async () => {
  const root = await bucket("redirect");
  git(root, "init", "-b", "main");
  const url = pathToFileURL(path.join(scratch, "intended.git")).href;
  const other = pathToFileURL(path.join(scratch, "unintended.git")).href;
  git(root, "config", "--local", `url.${other}.pushInsteadOf`, url);
  await assert.rejects(backupToGitHub("alice", "bucket", async () => url), /연결을 취소/);
  assert.equal(git(root, "remote"), "");
});

test("a failed upload leaves the created remote connected for retry", async () => {
  await bucket("retry");
  const remote = path.join(scratch, "retry.git");
  const url = pathToFileURL(remote).href;
  await assert.rejects(backupToGitHub("alice", "bucket", async () => url), /지금 동기화/);
  assert.equal((await syncStatus()).remote, url);
  git(scratch, "init", "--bare", "-b", "main", remote);
  assert.equal((await sync()).pushed, true);
});

test("Git history containing machine-local data blocks creation, even after deletion", async () => {
  const root = await bucket("history");
  git(root, "init", "-b", "main");
  await mkdir(path.join(root, ".local"));
  await writeFile(path.join(root, ".local", "paths.json"), "{}");
  git(root, "add", "-f", ".local");
  const identity = ["-c", "user.name=test", "-c", "user.email=test@localhost"];
  git(root, ...identity, "commit", "-m", "tracked");
  git(root, "rm", "--cached", ".local/paths.json");
  git(root, ...identity, "commit", "-m", "untracked");
  await assert.rejects(backupToGitHub("alice", "bucket", async () => assert.fail()), /\.local/);
});

test("concurrent remote changes are refused and a failed operation releases the lock", async () => {
  await assert.rejects(withGitLock(async () => {
    await assert.rejects(withGitLock(async () => assert.fail()), /진행 중/);
    throw new Error("failed");
  }), /failed/);
  assert.equal(await withGitLock(async () => true), true);
});
