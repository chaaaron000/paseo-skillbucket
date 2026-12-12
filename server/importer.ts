/**
 * Brings new skills into the bucket. Remote sources are fetched by the vercel-labs `skills` CLI,
 * used only as a downloader: it installs into an empty staging folder, never into a harness
 * folder. The user reviews what was staged, then chosen skills move into the bucket.
 */
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { cp, lstat, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import cliPackage from "./skills-cli/package.json" with { type: "json" };
import cliLock from "./skills-cli/package-lock.json" with { type: "json" };
import { listBucketSkills, readGroups, readSkillMeta, recordSkillMeta, type SkillMeta } from "./bucket.ts";
import { saveGroup } from "./groups.ts";
import { parseSource, subgroupOf } from "./sources.ts";
import { frontmatterDescription } from "./frontmatter.ts";
import { computedHash } from "./hash.ts";
import { bucketSkillDir, isValidSkillId, localDir } from "./paths.ts";

// Prepare only on a confirmed remote operation. Share across downloads and never run
// a downloader found in a restored bucket.
let downloader: Promise<string> | undefined;

async function prepareDownloader(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), "skillbucket-cli-"));
  try {
    await writeFile(path.join(dir, "package.json"), JSON.stringify(cliPackage));
    await writeFile(path.join(dir, "package-lock.json"), JSON.stringify(cliLock));
    await runCli("npm", ["ci", "--ignore-scripts", "--omit=dev", "--no-audit", "--no-fund"], dir);
    return dir;
  } catch (error) {
    await rm(dir, { recursive: true, force: true });
    throw error;
  }
}

export async function disposeDownloader(): Promise<void> {
  const dir = await downloader?.catch(() => undefined);
  downloader = undefined;
  if (dir) await rm(dir, { recursive: true, force: true });
}

const SCRIPT_EXTENSIONS = new Set([".sh", ".bash", ".zsh", ".ps1", ".psm1", ".bat", ".cmd", ".py", ".js", ".mjs", ".cjs", ".ts", ".rb", ".pl", ".exe", ".dll", ".so", ".dylib"]);

export interface StagedSkill {
  name: string;
  description?: string;
  files: number;
  /** Files that can run code; shown before anything reaches the bucket. */
  scripts: string[];
  hash: string;
  bucketMatch: "none" | "same" | "different";
  /** Path of SKILL.md inside the source repository, when known. */
  skillPath?: string;
  /** The source subgroup this skill will land in. */
  sub?: string;
}

export interface Staged {
  stageId: string;
  source: string;
  /** Normalized repository; skills brought in join its source group. */
  repo?: string;
  suggestedGroup?: string;
  skills: StagedSkill[];
}

export interface LockEntry {
  source?: string;
  ref?: string;
  commit?: string;
  sourceType?: string;
  skillPath?: string;
  computedHash?: string;
}

function stagingRoot(): string {
  return path.join(localDir(), "staging");
}

function stageDir(stageId: string): string {
  if (!/^[0-9a-z-]+$/.test(stageId)) throw new Error("Bad stage id");
  return path.join(stagingRoot(), stageId);
}

export function stagedSkillsDir(stageId: string): string {
  return path.join(stageDir(stageId), ".agents", "skills");
}

async function newStage(source: string): Promise<string> {
  await cleanOldStages();
  const stageId = `${Date.now().toString(36)}-${randomBytes(3).toString("hex")}`;
  await mkdir(stagedSkillsDir(stageId), { recursive: true });
  await writeFile(path.join(stageDir(stageId), "source.txt"), source);
  return stageId;
}

async function cleanOldStages(): Promise<void> {
  if (!existsSync(stagingRoot())) return;
  const dayAgo = Date.now() - 24 * 60 * 60 * 1000;
  for (const entry of await readdir(stagingRoot())) {
    const full = path.join(stagingRoot(), entry);
    if ((await stat(full)).mtimeMs < dayAgo) await rm(full, { recursive: true, force: true });
  }
}

export async function discardStage(stageId: string): Promise<void> {
  await rm(stageDir(stageId), { recursive: true, force: true });
}

/**
 * Remote sources the CLI understands: `owner/repo`, `owner/repo@skill`, Git URLs, archive URLs.
 * Accept a source, never a CLI option.
 */
export function isRemoteSource(source: string): boolean {
  return /^[A-Za-z0-9@:/._~#?=&+,-]+$/.test(source) && !source.startsWith("-") && /[/:]/.test(source);
}

/** `owner/repo`, `https://github.com/owner/repo/tree/...`, `git@host:owner/repo.git` → `repo`. */
export function suggestedGroupName(source: string): string | undefined {
  const cleaned = source.replace(/[?#].*$/, "").replace(/\.git$/, "").replace(/\/tree\/.*$/, "");
  const parts = cleaned.split(/[/:]/).filter(Boolean);
  const repo = parts.length >= 2 ? parts[parts.length - 1] : undefined;
  return repo?.replace(/@.*$/, "") || undefined;
}

/** Large repositories take minutes; the user can cancel from the install bar meanwhile. */
const CLI_TIMEOUT_MS = 10 * 60 * 1000;

function runCli(command: "npm" | "node", args: string[], cwd: string, signal?: AbortSignal, timeoutMs = CLI_TIMEOUT_MS): Promise<string> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error("Cancelled."));
    // Only fixed npm arguments need a shell on Windows. User sources go directly to Node.
    const shell = command === "npm" && process.platform === "win32";
    const child = spawn(shell ? "npm.cmd" : command, args, {
      cwd,
      shell,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, DISABLE_TELEMETRY: "1", DO_NOT_TRACK: "1", GIT_TERMINAL_PROMPT: "0", CI: "1" },
    });
    let out = "";
    let settled = false;
    const stop = (message: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      killTree(child.pid, () => child.kill());
      reject(new Error(message));
    };
    const onAbort = () => stop("Cancelled.");
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr.on("data", (chunk) => (out += chunk));
    const timer = setTimeout(() => stop("The skills CLI took too long and was stopped."), timeoutMs);
    signal?.addEventListener("abort", onAbort, { once: true });
    child.on("error", (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      reject(new Error(`Could not run ${command} (Node.js 22.20+ and npm are needed): ${error.message}`));
    });
    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      // The CLI draws boxes and colors; keep the last lines readable for error reports.
      const plain = out.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "");
      if (code === 0) resolve(plain);
      else reject(new Error(`${command} exited with ${code}: ${plain.split("\n").filter((line) => line.trim()).slice(-6).join(" ")}`));
    });
  });
}

/**
 * Stop the whole process tree on Windows so Git subprocesses don't outlive a cancelled job.
 */
function killTree(pid: number | undefined, fallback: () => void): void {
  if (process.platform !== "win32" || !pid) return fallback();
  const killer = spawn("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
  killer.on("error", fallback);
}

/** Downloads every skill a remote source offers into a fresh staging folder. */
export async function stageRemote(source: string, signal?: AbortSignal): Promise<Staged> {
  const trimmed = source.trim();
  if (!isRemoteSource(trimmed)) throw new Error(`Not a source the skills CLI accepts: ${source}`);
  const stageId = await newStage(trimmed);
  try {
    if (signal?.aborted) throw new Error("Cancelled.");
    downloader ??= prepareDownloader().catch((error) => {
      downloader = undefined;
      throw error;
    });
    const cli = path.join(await downloader, "node_modules", "skills", "bin", "cli.mjs");
    await runCli("node", [cli, "add", trimmed, "--skill", "*", "-a", "codex", "--copy", "-y"], stageDir(stageId), signal);
    return await describeStage(stageId, trimmed, suggestedGroupName(trimmed));
  } catch (error) {
    await discardStage(stageId);
    throw error;
  }
}

/** Stages a local skill folder, or every skill folder directly inside it. */
export async function stageLocal(folder: string): Promise<Staged> {
  const root = path.resolve(folder.trim());
  if (!existsSync(root)) throw new Error(`Folder does not exist: ${root}`);
  const candidates = existsSync(path.join(root, "SKILL.md"))
    ? [root]
    : (await readdir(root, { withFileTypes: true }))
        .filter((entry) => entry.isDirectory() && existsSync(path.join(root, entry.name, "SKILL.md")))
        .map((entry) => path.join(root, entry.name));
  if (!candidates.length) throw new Error(`No SKILL.md in ${root} or its direct subfolders.`);
  const stageId = await newStage(root);
  for (const dir of candidates) {
    await cp(dir, path.join(stagedSkillsDir(stageId), path.basename(dir)), {
      recursive: true,
      dereference: true,
      filter: (src) => path.basename(src) !== ".git",
    });
  }
  return describeStage(stageId, root, path.basename(root));
}

export async function readLock(stageId: string): Promise<Record<string, LockEntry>> {
  try {
    const lock = JSON.parse(await readFile(path.join(stageDir(stageId), "skills-lock.json"), "utf8"));
    return (lock.skills ?? {}) as Record<string, LockEntry>;
  } catch {
    return {};
  }
}

async function describeStage(stageId: string, source: string, groupName?: string): Promise<Staged> {
  const dir = stagedSkillsDir(stageId);
  const known = new Set(await listBucketSkills());
  const meta = await readSkillMeta();
  const lock = await readLock(stageId);
  const skills: StagedSkill[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (!entry.isDirectory() || !existsSync(path.join(dir, entry.name, "SKILL.md"))) continue;
    const skillDir = path.join(dir, entry.name);
    const files = await listFiles(skillDir);
    const hash = await computedHash(skillDir);
    let bucketMatch: StagedSkill["bucketMatch"] = "none";
    if (known.has(entry.name)) {
      const current = meta[entry.name]?.hash ?? (await computedHash(bucketSkillDir(entry.name)));
      bucketMatch = current === hash ? "same" : "different";
    }
    skills.push({
      name: entry.name,
      description: frontmatterDescription(await readFile(path.join(skillDir, "SKILL.md"), "utf8").catch(() => "")),
      files: files.length,
      scripts: files.filter((file) => SCRIPT_EXTENSIONS.has(path.extname(file).toLowerCase())),
      hash,
      bucketMatch,
      ...origin(lock[entry.name], source),
    });
  }
  if (!skills.length) {
    await discardStage(stageId);
    throw new Error("The source had no skills.");
  }
  return {
    stageId,
    source,
    repo: originRepo(lock, source),
    suggestedGroup: skills.length > 1 ? groupName : undefined,
    skills: skills.sort((a, b) => (a.sub ?? "").localeCompare(b.sub ?? "") || a.name.localeCompare(b.name)),
  };
}

/** Where a staged skill sits in its source repository, from the lock file or the source URL. */
function origin(entry: LockEntry | undefined, stageSource: string): { skillPath?: string; sub?: string } {
  const parsed = parseSource(entry?.source ?? stageSource);
  const skillPath = entry?.skillPath ?? (parsed?.subpath ? `${parsed.subpath.replace(/\/SKILL\.md$/i, "")}/SKILL.md` : undefined);
  return skillPath ? { skillPath, sub: subgroupOf(skillPath) } : {};
}

function originRepo(lock: Record<string, LockEntry>, stageSource: string): string | undefined {
  const fromLock = Object.values(lock).find((entry) => entry.source)?.source;
  return parseSource(fromLock ?? stageSource)?.repo;
}

async function listFiles(dir: string, prefix = ""): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...(await listFiles(path.join(dir, entry.name), rel)));
    else out.push(rel);
  }
  return out;
}

export interface CommitResult {
  name: string;
  /** linked: the bucket already had this exact skill; its source was recorded. */
  status: "added" | "updated" | "linked" | "same" | "conflict" | "error";
  message?: string;
}

export interface CommitOptions {
  /** Also add the skills to this user group. */
  group?: string;
  /** Names whose different bucket copy may be replaced by the staged one. */
  replace?: string[];
  /** Keep the staging folder (an update stage can serve several skills). */
  keepStage?: boolean;
}

/**
 * Moves chosen staged skills into the bucket and records where they came from, so they join their
 * source group. A skill the bucket already holds unchanged is only linked to the source; one it
 * holds with other content is a conflict unless listed in `replace`.
 */
export async function commitStage(stageId: string, names: string[], options: CommitOptions = {}): Promise<CommitResult[]> {
  const dir = stagedSkillsDir(stageId);
  if (!existsSync(dir)) throw new Error("This download expired. Fetch it again.");
  const lock = await readLock(stageId);
  const stageSource = (await readStageSource(stageId)) ?? "";
  const meta = await readSkillMeta();
  const replace = new Set(options.replace ?? []);
  const results: CommitResult[] = [];
  const added: string[] = [];

  for (const name of names) {
    try {
      if (!isValidSkillId(name)) throw new Error(`Not a usable skill folder name: ${name}`);
      const from = path.join(dir, name);
      if (!existsSync(path.join(from, "SKILL.md"))) throw new Error("Not in this download.");
      const hash = await computedHash(from);
      const destination = bucketSkillDir(name);
      const provenance = sourceMeta(lock[name], stageSource);
      let status: CommitResult["status"] = "added";

      if (existsSync(destination)) {
        if ((await computedHash(destination)) === hash) {
          // Same content: this is where the skill came from. Never move it to another repository.
          const known = meta[name]?.repo;
          if (provenance.repo && known && known !== provenance.repo) {
            results.push({ name, status: "same", message: `Already linked to ${known}.` });
          } else if (provenance.repo) {
            await recordSkillMeta(name, { ...provenance, hash });
            results.push({ name, status: "linked" });
          } else {
            results.push({ name, status: "same" });
          }
          added.push(name);
          continue;
        }
        if (!replace.has(name)) {
          results.push({ name, status: "conflict", message: "The bucket already holds a different skill with this name." });
          continue;
        }
        // Replace the bucket copy in place; links keep pointing at the same folder.
        if ((await lstat(destination)).isSymbolicLink()) throw new Error("Bucket skill is a link; refusing to replace it.");
        await rm(destination, { recursive: true });
        status = "updated";
      }
      await mkdir(path.dirname(destination), { recursive: true });
      await rename(from, destination).catch(async () => {
        await cp(from, destination, { recursive: true });
      });
      await recordSkillMeta(name, {
        hash,
        importedAt: new Date().toISOString(),
        ...provenance,
        ...(provenance.repo ? {} : stageSource ? { importedFrom: stageSource } : {}),
      });
      results.push({ name, status });
      added.push(name);
    } catch (error) {
      results.push({ name, status: "error", message: (error as Error).message });
    }
  }

  if (options.group && added.length) {
    const existing = (await readGroups())[options.group] ?? [];
    await saveGroup(options.group, [...new Set([...existing, ...added])]);
  }
  if (!options.keepStage) await discardStage(stageId);
  return results;
}

/** Source fields for bucket.toml: the lock entry's, else what the staged source string says. */
export function sourceMeta(entry: LockEntry | undefined, stageSource: string): SkillMeta {
  const source = entry?.source ?? stageSource;
  const parsed = parseSource(source);
  if (!parsed) return {};
  const { skillPath } = origin(entry, stageSource);
  return {
    source,
    repo: parsed.repo,
    ...(skillPath ? { skillPath } : {}),
    ...(entry?.ref ? { ref: entry.ref } : {}),
    ...(entry?.commit ? { commit: entry.commit } : {}),
  };
}

export async function readStageSource(stageId: string): Promise<string | undefined> {
  return readFile(path.join(stageDir(stageId), "source.txt"), "utf8").catch(() => undefined);
}

// ---- Updates ------------------------------------------------------------------------------

export interface UpdateInfo {
  name: string;
  source: string;
  stageId: string;
  /** The bucket copy differs from what was imported: updating overwrites local edits. */
  locallyModified: boolean;
}

export interface CheckOptions {
  signal?: AbortSignal;
  /** Called before each source is fetched and once at the end. */
  progress?: (progress: { done: number; total: number }) => void;
}

export interface UpdateCheck {
  updates: UpdateInfo[];
  errors: { source: string; message: string }[];
}

/**
 * Fetches every remote source the bucket's skills came from and lists skills whose source content
 * changed. Each source is staged once; the stages stay until applied or discarded.
 */
export async function checkUpdates(options: CheckOptions = {}): Promise<UpdateCheck> {
  const meta = await readSkillMeta();
  const bySource = new Map<string, string[]>();
  for (const [name, entry] of Object.entries(meta)) {
    if (!entry.source || !existsSync(bucketSkillDir(name))) continue;
    bySource.set(entry.source, [...(bySource.get(entry.source) ?? []), name]);
  }
  const updates: UpdateInfo[] = [];
  const errors: { source: string; message: string }[] = [];
  let done = 0;
  try {
    for (const [source, names] of bySource) {
      if (options.signal?.aborted) throw new Error("Cancelled.");
      options.progress?.({ done: done++, total: bySource.size });
      let staged: Staged;
      try {
        staged = await stageRemote(source, options.signal);
      } catch (error) {
        if (options.signal?.aborted) throw error;
        errors.push({ source, message: (error as Error).message });
        continue;
      }
      let used = false;
      for (const name of names) {
        // A skill renamed upstream is linked for grouping only; updating it means installing the new name.
        if (meta[name].upstreamName) continue;
        const fresh = staged.skills.find((skill) => skill.name === name);
        if (!fresh || fresh.hash === meta[name].hash) continue;
        const current = await computedHash(bucketSkillDir(name));
        updates.push({ name, source, stageId: staged.stageId, locallyModified: current !== meta[name].hash });
        used = true;
      }
      if (!used) await discardStage(staged.stageId);
    }
  } catch (error) {
    await discardUpdateStages({ updates, errors });
    throw error;
  }
  options.progress?.({ done, total: bySource.size });
  return { updates, errors };
}

/** Deletes the downloads an update check kept for its updates. */
export async function discardUpdateStages(check: UpdateCheck): Promise<void> {
  for (const stageId of new Set(check.updates.map((update) => update.stageId))) await discardStage(stageId);
}
