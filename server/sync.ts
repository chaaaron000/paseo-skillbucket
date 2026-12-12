/**
 * Backs the bucket up to a Git remote and restores it from one. Uses the user's own Git and its
 * credential setup; the plugin stores no tokens. Never resolves conflicts by itself.
 */
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { hostname } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { createPrivateRepo } from "./github.ts";
import { bucketRoot, localDir } from "./paths.ts";

const run = promisify(execFile);
// Keep machine state out even with a custom .gitignore. A literal ".local/" prefix makes
// git add reject the pathspec when the directory is already ignored.
const bucketFiles = ["--", ".", ":(exclude,top,glob)[.]local/**"];

export class GitError extends Error {
  readonly stderr: string;
  constructor(message: string, stderr: string) {
    super(message);
    this.stderr = stderr;
  }
}

async function git(args: string[], cwd = bucketRoot(), timeout = 120_000): Promise<string> {
  try {
    const { stdout } = await run("git", args, {
      cwd,
      windowsHide: true,
      timeout,
      maxBuffer: 16 * 1024 * 1024,
      // Never wait for a password prompt nobody can answer; credential helpers still work.
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    });
    return stdout.trim();
  } catch (error) {
    const stderr = String((error as { stderr?: string }).stderr ?? "").trim();
    throw new GitError(`git ${args[0]} failed: ${stderr || (error as Error).message}`, stderr);
  }
}

async function gitOk(args: string[], cwd?: string): Promise<string | undefined> {
  try {
    return await git(args, cwd);
  } catch {
    return undefined;
  }
}

export function isRepo(): boolean {
  return existsSync(path.join(bucketRoot(), ".git"));
}

async function branch(): Promise<string> {
  return (await gitOk(["symbolic-ref", "--short", "HEAD"])) ?? "main";
}

/** Commits need an identity; fall back to a neutral one only when the user has none configured. */
async function identityArgs(): Promise<string[]> {
  const email = await gitOk(["config", "user.email"]);
  const name = await gitOk(["config", "user.name"]);
  return [...(name ? [] : ["-c", "user.name=Skill Bucket"]), ...(email ? [] : ["-c", "user.email=skillbucket@localhost"])];
}

export interface SyncStatus {
  isRepo: boolean;
  remote?: string;
  branch?: string;
  /** Changed or new files not yet committed. */
  changes: number;
  /** Against the last fetched remote state. */
  ahead?: number;
  behind?: number;
  lastCommit?: { hash: string; subject: string; date: string };
  lastSync?: { at: string; ok: boolean; message: string };
}

export async function syncStatus(): Promise<SyncStatus> {
  const lastSync = await readLastSync();
  if (!isRepo()) return { isRepo: false, changes: 0, lastSync };
  const current = await branch();
  const remote = await gitOk(["remote", "get-url", "origin"]);
  const porcelain = (await gitOk(["status", "--porcelain", ...bucketFiles])) ?? "";
  const log = await gitOk(["log", "-1", "--format=%h%x00%s%x00%cI"]);
  let ahead: number | undefined;
  let behind: number | undefined;
  const counts = await gitOk(["rev-list", "--left-right", "--count", `HEAD...origin/${current}`]);
  if (counts) [ahead, behind] = counts.split(/\s+/).map(Number);
  const [hash, subject, date] = log ? log.split("\0") : [];
  return {
    isRepo: true,
    remote,
    branch: current,
    changes: porcelain ? porcelain.split("\n").length : 0,
    ahead,
    behind,
    lastCommit: hash ? { hash, subject, date } : undefined,
    lastSync,
  };
}

/** Makes the bucket a repository if needed and points `origin` at `url`. */
export async function setRemote(url: string): Promise<void> {
  if (!/^(https?:\/\/|ssh:\/\/|git@|file:\/\/|[A-Za-z]:[\\/]|\/)/.test(url.trim())) throw new Error(`Not a Git URL: ${url}`);
  await mkdir(bucketRoot(), { recursive: true });
  if (!isRepo()) await git(["init", "-b", "main"]);
  const current = await gitOk(["remote", "get-url", "origin"]);
  await git(current ? ["remote", "set-url", "origin", url.trim()] : ["remote", "add", "origin", url.trim()]);
}

/** Only one client can change the bucket's origin, index or branch at a time. */
let busy = false;
export async function withGitLock<T>(work: () => Promise<T>): Promise<T> {
  if (busy) throw new Error("버킷에서 다른 Git 작업이 진행 중입니다. 완료 후 다시 시도하세요.");
  busy = true;
  try {
    return await work();
  } finally {
    busy = false;
  }
}

export async function backupToGitHub(owner: string, name: string, create = createPrivateRepo): Promise<string> {
  // Check Git before creating anything on GitHub. A failed creation must leave restore available.
  await git(["--version"]);
  if (isRepo()) {
    if ((await git(["remote"])).split("\n").includes("origin")) throw new Error("이미 원격 저장소가 연결되어 있습니다.");
    await git(["symbolic-ref", "--short", "HEAD"]);
    const hasHead = await gitOk(["rev-parse", "--verify", "HEAD"]);
    const tracked = await git(["ls-files", "--", ".local"]);
    const committed = hasHead && (await git(["log", "--full-history", "-1", "--format=%H", "HEAD", "--", ".local"]));
    if (tracked || committed) {
      throw new Error("Git이 .local 파일을 추적했거나 커밋에 포함한 적이 있어 백업을 중단했습니다.");
    }
  }

  const url = await create(owner, name);
  let connected = false;
  try {
    if (!isRepo()) await git(["init", "-b", "main"]);
    await git(["remote", "add", "origin", url]);
    const fetchUrl = await git(["remote", "get-url", "--all", "origin"]);
    const pushUrl = await git(["remote", "get-url", "--push", "--all", "origin"]);
    if (fetchUrl !== url || pushUrl !== url) {
      // Do not leave a rewritten destination available to a later manual sync.
      await git(["remote", "remove", "origin"]);
      throw new Error("Git 설정에 의해 원격 주소가 변경되어 연결을 취소했습니다.");
    }
    connected = true;
    // Scope gh to this URL in this bucket. Never modify global credentials or store a token.
    const helper = `credential.${url}.helper`;
    await git(["config", "--local", "--add", helper, ""]);
    await git(["config", "--local", "--add", helper, "!gh auth git-credential"]);
    const result = await sync();
    if (!result.pushed) throw new Error(result.message);
    return url;
  } catch (error) {
    const next = connected ? "문제 해결 후 ‘지금 동기화’를 누르세요." : "원격 설정을 확인하세요.";
    throw new Error(`저장소는 생성됐지만 백업을 완료하지 못했습니다. ${url} · ${next} ${(error as Error).message}`);
  }
}

export interface SyncResult {
  ok: boolean;
  committed: boolean;
  pulled: number;
  pushed: boolean;
  /** Files that conflicted; the rebase was aborted and nothing was pushed. */
  conflicts: string[];
  message: string;
}

/**
 * Commit local changes, rebase onto the remote, push. On a conflict the rebase is aborted, so the
 * bucket stays exactly as it was locally, and the conflicting files are reported.
 */
export async function sync(): Promise<SyncResult> {
  if (!isRepo()) throw new Error("Set a Git remote first.");
  if (!(await gitOk(["remote", "get-url", "origin"]))) throw new Error("Set a Git remote first.");
  const current = await branch();

  await git(["add", "-A", ...bucketFiles]);
  const staged = await gitOk(["diff", "--cached", "--name-only"]);
  const hasHead = Boolean(await gitOk(["rev-parse", "--verify", "HEAD"]));
  let committed = false;
  if (staged || !hasHead) {
    const message = `Sync from ${hostname()} at ${new Date().toISOString()}`;
    await git([...(await identityArgs()), "commit", "--allow-empty", "-m", message]);
    committed = true;
  }

  await git(["fetch", "origin"]);
  let pulled = 0;
  const remoteHead = await gitOk(["rev-parse", "--verify", `origin/${current}`]);
  if (remoteHead) {
    pulled = Number((await gitOk(["rev-list", "--count", `HEAD..origin/${current}`])) ?? 0);
    if (pulled > 0) {
      try {
        await git([...(await identityArgs()), "rebase", `origin/${current}`]);
      } catch (error) {
        const conflicts = ((await gitOk(["diff", "--name-only", "--diff-filter=U"])) ?? "").split("\n").filter(Boolean);
        await gitOk(["rebase", "--abort"]);
        const result: SyncResult = {
          ok: false,
          committed,
          pulled: 0,
          pushed: false,
          conflicts,
          message: conflicts.length
            ? "The remote changed the same files. Nothing was pushed; resolve the conflict in the bucket folder with Git."
            : (error as Error).message,
        };
        await writeLastSync(result);
        return result;
      }
    }
  }

  await git(["push", "-u", "origin", current]);
  const result: SyncResult = {
    ok: true,
    committed,
    pulled,
    pushed: true,
    conflicts: [],
    message: `Synced${committed ? ", committed local changes" : ""}${pulled ? `, pulled ${pulled} commit(s)` : ""}.`,
  };
  await writeLastSync(result);
  return result;
}

/**
 * Resolves a conflict by taking the remote's bucket. Local commits and uncommitted changes are
 * first saved on a `skillbucket-backup/<time>` branch, so nothing is lost; nothing is pushed.
 */
export async function resetToRemote(): Promise<{ backupBranch: string }> {
  if (!isRepo()) throw new Error("Set a Git remote first.");
  const current = await branch();
  await git(["fetch", "origin"]);
  if (!(await gitOk(["rev-parse", "--verify", `origin/${current}`]))) throw new Error("The remote has no bucket yet.");
  await git(["add", "-A", ...bucketFiles]);
  if (await gitOk(["diff", "--cached", "--name-only"])) {
    await git([...(await identityArgs()), "commit", "-m", `Local changes before taking the remote (${hostname()})`]);
  }
  const backupBranch = `skillbucket-backup/${new Date().toISOString().replace(/[:.]/g, "-")}`;
  await git(["branch", backupBranch]);
  await git(["reset", "--hard", `origin/${current}`]);
  return { backupBranch };
}

/** Files that make a bucket worth keeping; their presence blocks a restore. */
async function hasContent(root: string): Promise<boolean> {
  for (const file of ["bucket.toml", "groups.toml", "global.toml"]) if (existsSync(path.join(root, file))) return true;
  for (const dir of ["skills", "projects"]) {
    const full = path.join(root, dir);
    if (existsSync(full) && (await readdir(full)).length > 0) return true;
  }
  return isRepo();
}

/**
 * Clones a backed-up bucket into place. Refuses when the bucket already holds anything; an empty
 * bucket made by "create" is replaced. Machine-local `.local/` is kept.
 */
export async function restore(url: string): Promise<void> {
  const root = bucketRoot();
  if (existsSync(root) && (await hasContent(root))) {
    throw new Error("The bucket already has skills or settings. Restore only works into an empty bucket.");
  }
  const staging = `${root}.restore-${Date.now()}`;
  await git(["clone", url.trim(), staging], path.dirname(root), 300_000);
  try {
    await mkdir(root, { recursive: true });
    for (const leftover of [".gitignore", "skills", "projects"]) {
      // Only the empty skeleton "create" makes can be here (checked above).
      await rm(path.join(root, leftover), { recursive: true, force: true });
    }
    for (const entry of await readdir(staging)) await rename(path.join(staging, entry), path.join(root, entry));
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
  await mkdir(path.join(root, "skills"), { recursive: true });
  await mkdir(path.join(root, "projects"), { recursive: true });
}

async function readLastSync(): Promise<SyncStatus["lastSync"]> {
  try {
    return JSON.parse(await readFile(path.join(localDir(), "sync.json"), "utf8"));
  } catch {
    return undefined;
  }
}

async function writeLastSync(result: SyncResult): Promise<void> {
  await mkdir(localDir(), { recursive: true });
  await writeFile(
    path.join(localDir(), "sync.json"),
    JSON.stringify({ at: new Date().toISOString(), ok: result.ok, message: result.message }, null, 2),
  );
}
