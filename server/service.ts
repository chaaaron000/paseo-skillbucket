import { existsSync } from "node:fs";
import { cp, lstat, mkdir, readdir, readFile, rename, rm } from "node:fs/promises";
import path from "node:path";
import type { ActionData, InboxItem, MatrixData, Scope as RpcScope } from "../shared/rpc.ts";
import { deployModeOf, managedBy, targetById, targetsFor, type DeployMode, type TargetDef } from "../shared/targets.ts";
import {
  bucketExists,
  globalDeployFile,
  listBucketSkills,
  projectDeployFile,
  readDeployFile,
  readDescription,
  readGroups,
  readSkillMeta,
  recordSkillMeta,
  writeDeployFile,
  type DeployFile,
} from "./bucket.ts";
import { loadGroupDefs } from "./groups.ts";
import { computedHash } from "./hash.ts";
import { getLedgerEntry, readLedger, writeLedger } from "./ledger.ts";
import {
  createCopy,
  createLink,
  inspectEntry,
  isBucketOwned,
  removeCopy,
  removeLink,
  updateCopy,
  type EntryInfo,
  type InspectOptions,
} from "./links.ts";
import { bucketSkillDir, bucketSkillsDir, homeDir, isInside, isValidSkillId, localDir, resolveUnder } from "./paths.ts";
import { expandDesired, plan, type TargetSnapshot } from "./plan.ts";
import { projectIdFor, writeGitExclude } from "./project-id.ts";
import { parseSource, type GroupDef } from "./sources.ts";

export interface ResolvedScope {
  scope: RpcScope;
  kind: "global" | "project";
  /** Folder target paths resolve against: home, or the project root. */
  base: string;
  deployFile: string;
  projectId?: string;
}

/**
 * `idRoot` names the checkout the project id comes from, when it differs from where links go
 * (a new worktree takes its id from the checkout it was made from).
 */
export async function resolveScope(scope: RpcScope, idRoot?: string): Promise<ResolvedScope> {
  if (scope.kind === "global") return { scope, kind: "global", base: homeDir(), deployFile: globalDeployFile() };
  const root = path.resolve(scope.root);
  if (!existsSync(root)) throw new Error(`Project folder does not exist: ${root}`);
  const projectId = await projectIdFor(idRoot ?? root);
  return { scope, kind: "project", base: root, deployFile: projectDeployFile(projectId), projectId };
}

async function hasSkillFile(dir: string | undefined): Promise<boolean> {
  if (!dir) return false;
  try {
    return (await readdir(dir)).some((name) => name.toLowerCase() === "skill.md");
  } catch {
    return false;
  }
}

/** Runs `worker` over `items` with bounded concurrency so large batches stay fast without exhausting file handles. */
async function runPool<T>(items: T[], concurrency: number, worker: (item: T) => Promise<void>): Promise<void> {
  if (!items.length) return;
  let index = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (index < items.length) {
      const current = index++;
      await worker(items[current]);
    }
  });
  await Promise.all(workers);
}

async function scanTarget(def: TargetDef, base: string, inspectOptions?: InspectOptions): Promise<TargetSnapshot> {
  const absPath = resolveUnder(base, def.path);
  const entries = new Map<string, EntryInfo>();
  let exists = false;
  try {
    const listing = await readdir(absPath, { withFileTypes: true });
    exists = true;
    const candidates = listing.filter((dirent) => dirent.isDirectory() || dirent.isSymbolicLink());
    await runPool(candidates, 12, async (dirent) => {
      const entry = await inspectEntry(path.join(absPath, dirent.name), bucketSkillsDir(), inspectOptions);
      // Only a folder with a SKILL.md is a skill. Others sit there too (skill-creator's
      // "-workspace" eval folders, caches) and must not be collected. Bucket links, owned copies,
      // and broken links stay, since the plan manages them.
      if ((entry.kind === "dir" || entry.kind === "link-foreign") && !(await hasSkillFile(entry.realPath))) return;
      entries.set(dirent.name, entry);
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  return { def, absPath, exists, entries };
}

interface Scanned {
  resolved: ResolvedScope;
  deploy: DeployFile;
  columns: TargetSnapshot[];
  /** Columns plus scan-only targets, for the inbox. */
  all: TargetSnapshot[];
  bucketSkills: Set<string>;
  /** Every group's expanded members (source and user groups). */
  groups: Record<string, string[]>;
  groupDefs: GroupDef[];
}

/** A link into another target folder of the scope takes the owner of the folder it points at. */
function inheritOwners(targets: TargetSnapshot[]): void {
  for (const target of targets) {
    for (const entry of target.entries.values()) {
      if (entry.kind !== "link-foreign" || !entry.realPath) continue;
      const home = targets.find((other) => other !== target && isInside(other.absPath, entry.realPath!));
      const original = home?.entries.get(path.basename(entry.realPath));
      const owner = home && original?.kind === "dir" ? managedBy(home.def.id, path.basename(entry.realPath), "dir") : undefined;
      if (owner) entry.owner = owner;
    }
  }
}

async function scanScope(resolved: ResolvedScope, advanced?: boolean): Promise<Scanned> {
  const defs = targetsFor(resolved.kind, ["default", "advanced", "scan"]);
  const ledger = await readLedger();
  const inspectOptions: InspectOptions = { ledger, bucketHashes: new Map() };
  const [scannedTargets, deploy, skills] = await Promise.all([
    Promise.all(defs.map((def) => scanTarget(def, resolved.base, inspectOptions))),
    readDeployFile(resolved.deployFile),
    listBucketSkills(),
  ]);
  const all = scannedTargets.map((target) => ({ ...target, mode: effectiveMode(target.def, deploy) }));
  inheritOwners(all);
  const activePaths = new Set([...defaultPaths(deploy, resolved.kind), ...deploy.deploy.flatMap((entry) => entry.targets)]);
  const columns = all.filter(
    (target) =>
      target.def.tier !== "scan" &&
      (advanced ||
        target.def.tier === "default" ||
        activePaths.has(target.def.path) ||
        deploy.modes?.[target.def.path] !== undefined ||
        [...target.entries.values()].some((entry) => isBucketOwned(entry.kind) || entry.kind === "link-broken")),
  );
  const groupSet = await loadGroupDefs(skills);
  return { resolved, deploy, columns, all, bucketSkills: new Set(skills), groups: groupSet.members, groupDefs: groupSet.defs };
}

/** Plans over the scanned columns, or over every deployable target when `full`. */
function planFor(scanned: Scanned, full = false) {
  const targets = full ? scanned.all.filter((target) => target.def.tier !== "scan") : scanned.columns;
  const desired = expandDesired(scanned.deploy.deploy, scanned.groups, targetsFor(scanned.resolved.kind, ["default", "advanced"]));
  return plan({ bucketSkills: scanned.bucketSkills, desired, targets, bucketSkillsDir: bucketSkillsDir() });
}

export interface LabeledScope {
  scope: RpcScope;
  /** "전역" or the project's name, shown next to each place a skill was found. */
  label: string;
}

/** Adds one scanned scope's foreign entries to `groups`, keyed by name and real folder. */
function gatherInbox(scanned: Scanned, label: string, groups: Map<string, InboxItem>, external: MatrixData["external"]): void {
  for (const target of scanned.all) {
    for (const [name, entry] of target.entries) {
      const owner = entry.owner ?? managedBy(target.def.id, name, entry.kind);
      if (owner) {
        external.push({ name, targetId: target.def.id, owner });
        continue;
      }
      if ((entry.kind !== "link-foreign" && entry.kind !== "dir") || !entry.realPath) continue;
      // Same name and same real folder: one skill shown in several places, possibly in several scopes.
      const key = `${name}::${process.platform === "win32" ? entry.realPath.toLowerCase() : entry.realPath}`;
      let item = groups.get(key);
      if (!item) groups.set(key, (item = { name, source: entry.realPath, locations: [], bucketMatch: "none", otherVersions: 0 }));
      item.locations.push({ targetId: target.def.id, path: entry.path, kind: entry.kind, scope: scanned.resolved.scope, scopeLabel: label });
    }
  }
}

/** Compares each gathered skill with the bucket's skill of the same name. */
async function finishInbox(groups: Map<string, InboxItem>): Promise<InboxItem[]> {
  const known = new Set(await listBucketSkills());
  const meta = await readSkillMeta();
  const inbox = await mergeCopies([...groups.values()]);
  for (const item of inbox) {
    if (!known.has(item.name)) continue;
    const hash = meta[item.name]?.hash ?? (await computedHash(bucketSkillDir(item.name)));
    item.bucketMatch = (await computedHash(item.source).catch(() => "")) === hash ? "same" : "different";
  }
  return inbox;
}

/**
 * Real copies of one skill in several folders (e.g. .claude/skills/x and .agents/skills/x written
 * by an installer) have different paths but the same content: they become one item with every
 * place. Same name with other content stays separate, each told how many other versions exist.
 */
async function mergeCopies(items: InboxItem[]): Promise<InboxItem[]> {
  const byName = new Map<string, InboxItem[]>();
  for (const item of items) byName.set(item.name, [...(byName.get(item.name) ?? []), item]);
  const out: InboxItem[] = [];
  for (const [, same] of byName) {
    if (same.length === 1) {
      out.push(same[0]);
      continue;
    }
    const byHash = new Map<string, InboxItem>();
    for (const item of same) {
      const hash = await computedHash(item.source).catch(() => `unreadable:${item.source}`);
      const kept = byHash.get(hash);
      if (kept) kept.locations.push(...item.locations);
      else byHash.set(hash, item);
    }
    const versions = [...byHash.values()];
    for (const item of versions) item.otherVersions = versions.length - 1;
    out.push(...versions);
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

async function buildInbox(scanned: Scanned, label: string): Promise<{ inbox: InboxItem[]; external: MatrixData["external"] }> {
  const groups = new Map<string, InboxItem>();
  const external: MatrixData["external"] = [];
  gatherInbox(scanned, label, groups, external);
  return { inbox: await finishInbox(groups), external };
}

/**
 * The inbox across scopes: the global folders and every given project, scanned together so a
 * skill sitting in several places is one item. A scope that fails to scan is skipped.
 */
export async function inboxAcross(scopes: LabeledScope[]): Promise<InboxItem[]> {
  const groups = new Map<string, InboxItem>();
  for (const { scope, label } of scopes) {
    try {
      gatherInbox(await scanScope(await resolveScope(scope), true), label, groups, []);
    } catch (error) {
      console.error(`[skillbucket] could not scan ${label}:`, error);
    }
  }
  return finishInbox(groups);
}

export async function loadMatrix(scope: RpcScope, advanced?: boolean): Promise<MatrixData> {
  const resolved = await resolveScope(scope);
  const scanned = await scanScope(resolved, advanced);
  const { rows } = planFor(scanned);
  // What "apply" would do, which covers advanced targets even while their columns are hidden.
  const { actions, conflicts } = planFor(scanned, true);
  for (const row of rows) if (row.inBucket) row.description = await readDescription(row.skill);
  const { inbox, external } = await buildInbox(scanned, scope.kind === "global" ? "전역" : path.basename(resolved.base));
  const groups = scanned.groupDefs.map((def) => {
      const skills = scanned.groups[def.id] ?? [];
      const declared = scanned.deploy.deploy.find((entry) => entry.group === def.id)?.targets ?? [];
      return {
        name: def.id,
        label: def.label,
        kind: def.kind,
        parent: def.parent,
        skills,
        cells: scanned.columns.map((target) => ({
          targetId: target.def.id,
          desired: declared.includes(target.def.path),
          deployed: rows.filter(
            (row) =>
              skills.includes(row.skill) &&
              row.cells.some((cell) => cell.targetId === target.def.id && cell.state === "deployed"),
          ).length,
        })),
      };
    });
  const defaultSet = new Set(defaultPaths(scanned.deploy, resolved.kind));
  return {
    scope,
    base: resolved.base,
    defaults: targetsFor(resolved.kind, ["default", "advanced"]).filter((def) => defaultSet.has(def.path)).map((def) => def.id),
    targets: scanned.columns.map((target) => ({
      id: target.def.id,
      path: target.def.path,
      absPath: target.absPath,
      harnesses: target.def.harnesses,
      exists: target.exists,
      mode: target.mode ?? deployModeOf(target.def),
      defaultMode: deployModeOf(target.def),
    })),
    rows,
    groups,
    inbox,
    external,
    pendingCount: actions.length,
    conflictCount: conflicts.length,
    scannedAt: new Date().toISOString(),
  };
}

let attentionCache: { at: number; value: { inbox: number; pending: number } } | undefined;

/**
 * New skills detected in the global folders and pending disk actions there, for the sidebar
 * badge. Cached briefly because the badge polls.
 */
export async function attention(): Promise<{ inbox: number; pending: number }> {
  if (!bucketExists()) return { inbox: 0, pending: 0 };
  if (attentionCache && Date.now() - attentionCache.at < 30_000) return attentionCache.value;
  const scanned = await scanScope(await resolveScope({ kind: "global" }), true);
  const { actions } = planFor(scanned);
  const { inbox } = await buildInbox(scanned, "전역");
  const value = { inbox: inbox.filter((item) => item.bucketMatch === "none").length, pending: actions.length };
  attentionCache = { at: Date.now(), value };
  return value;
}

/** Drops the cached badge counts after something changed on disk. */
export function forgetAttention(): void {
  attentionCache = undefined;
}

/** Plans over every deployable target, whether or not the screen shows advanced ones. */
export async function planScope(scope: RpcScope, idRoot?: string) {
  const scanned = await scanScope(await resolveScope(scope, idRoot), true);
  const { actions, conflicts } = planFor(scanned);
  return { actions, conflicts, scanned };
}

export async function applyScope(
  scope: RpcScope,
  idRoot?: string,
  options?: { onProgress?(done: number, total: number): void },
) {
  const { actions, scanned } = await planScope(scope, idRoot);
  const total = actions.length;
  options?.onProgress?.(0, total);
  const ledger = await readLedger();
  let ledgerDirty = false;
  let done = 0;

  const indexed = actions.map((action, index) => ({ action, index }));
  const results = new Array<{ action: ActionData; ok: boolean; error?: string }>(actions.length);

  // Run phases in order (removes → updates → creates) so mode flips on the same path never race,
  // while executing independent skills within each phase in parallel.
  const phases = [
    indexed.filter(({ action }) => action.kind === "remove-link" || action.kind === "remove-copy"),
    indexed.filter(({ action }) => action.kind === "update-copy"),
    indexed.filter(({ action }) => action.kind === "create-link" || action.kind === "create-copy"),
  ];

  try {
    for (const phase of phases) {
      await runPool(phase, 8, async ({ action, index }) => {
        try {
          switch (action.kind) {
            case "remove-link":
              await removeLink(action.path);
              break;
            case "create-link":
              await createLink(bucketSkillDir(action.skill), action.path);
              break;
            case "create-copy":
              await createCopy(bucketSkillDir(action.skill), action.path, action.targetId, action.skill, ledger);
              ledgerDirty = true;
              break;
            case "update-copy":
              await updateCopy(bucketSkillDir(action.skill), action.path, action.targetId, action.skill, ledger);
              ledgerDirty = true;
              break;
            case "remove-copy":
              await removeCopy(action.path, ledger);
              ledgerDirty = true;
              break;
          }
          results[index] = { action, ok: true };
        } catch (error) {
          results[index] = { action, ok: false, error: (error as Error).message };
        } finally {
          done++;
          options?.onProgress?.(done, total);
        }
      });
    }
  } finally {
    // Prune gone entries and flush all ledger changes in a single atomic write.
    let pruned = false;
    for (const key of Object.keys(ledger.entries)) {
      if (!existsSync(key)) {
        delete ledger.entries[key];
        pruned = true;
      }
    }
    if (ledgerDirty || pruned) await writeLedger(ledger);
  }
  forgetAttention();
  if (scanned.resolved.kind === "project") await refreshGitExclude(scanned.resolved);
  return results;
}

/** Lists every bucket link and owned copy in the project's targets in `info/exclude`. */
async function refreshGitExclude(resolved: ResolvedScope): Promise<void> {
  const defs = targetsFor("project", ["default", "advanced"]);
  const ledger = await readLedger();
  const owned: string[] = [];
  for (const def of defs) {
    const absPath = resolveUnder(resolved.base, def.path);
    if (!existsSync(absPath)) continue;
    const listing = await readdir(absPath, { withFileTypes: true }).catch(() => []);
    for (const dirent of listing) {
      if (!dirent.isDirectory() && !dirent.isSymbolicLink()) continue;
      const entryPath = path.join(absPath, dirent.name);
      if (dirent.isSymbolicLink()) {
        const entry = await inspectEntry(entryPath, bucketSkillsDir());
        if (entry.kind === "link-bucket") owned.push(`${def.path}/${dirent.name}`);
      } else {
        const record = getLedgerEntry(ledger, entryPath);
        if (record && record.skill === dirent.name) owned.push(`${def.path}/${dirent.name}`);
      }
    }
  }
  await writeGitExclude(resolved.base, owned);
}

/** Turns one skill's own (not group-derived) deployment to a target on or off. */
export async function toggleDeploy(scope: RpcScope, skill: string, targetId: string, on: boolean): Promise<void> {
  const resolved = await resolveScope(scope);
  const def = targetById(targetId);
  if (!def || def.scope !== resolved.kind) throw new Error(`Unknown target for this scope: ${targetId}`);
  const file = await readDeployFile(resolved.deployFile);
  setDirect(file, skill, def.path, on);
  if (resolved.projectId && !file.project) file.project = { id: resolved.projectId, display: path.basename(resolved.base) };
  await writeDeployFile(resolved.deployFile, file);
}

/** Where a dropped skill or group goes when the scope has no saved choice. */
const GLOBAL_FALLBACK_DEFAULTS = [".claude/skills", ".agents/skills", ".gemini/config/skills"];
const PROJECT_FALLBACK_DEFAULTS = [".claude/skills", ".agents/skills", ".gemini/skills"];

function defaultPaths(file: DeployFile, scope: "global" | "project"): string[] {
  return file.defaults ?? (scope === "global" ? GLOBAL_FALLBACK_DEFAULTS : PROJECT_FALLBACK_DEFAULTS);
}

/** Effective deploy mode for one target in this scope (per-scope override, then catalog default). */
export function effectiveMode(def: TargetDef, file: DeployFile): DeployMode {
  return file.modes?.[def.path] ?? deployModeOf(def);
}

async function editDeployFile(scope: RpcScope, edit: (file: DeployFile, kind: "global" | "project") => void): Promise<void> {
  const resolved = await resolveScope(scope);
  const file = await readDeployFile(resolved.deployFile);
  edit(file, resolved.kind);
  if (resolved.projectId && !file.project) file.project = { id: resolved.projectId, display: path.basename(resolved.base) };
  await writeDeployFile(resolved.deployFile, file);
}

/** The target paths a drop into this scope uses. */
export async function setDefaultTargets(scope: RpcScope, targetIds: string[]): Promise<void> {
  await editDeployFile(scope, (file, kind) => {
    const paths = targetIds.map((id) => {
      const def = targetById(id);
      if (!def || def.scope !== kind) throw new Error(`Unknown target for this scope: ${id}`);
      return def.path;
    });
    file.defaults = [...new Set(paths)];
  });
}

/** Switches how one target folder deploys skills in this scope ("link" or "copy"). */
export async function setTargetMode(scope: RpcScope, targetId: string, mode: DeployMode): Promise<void> {
  await editDeployFile(scope, (file, kind) => {
    const def = targetById(targetId);
    if (!def || def.scope !== kind) throw new Error(`Unknown target for this scope: ${targetId}`);
    const modes = { ...file.modes };
    if (mode === deployModeOf(def)) delete modes[def.path];
    else modes[def.path] = mode;
    file.modes = Object.keys(modes).length ? modes : undefined;
  });
  forgetAttention();
}

/** Deploys a skill or a group to the scope's default targets, keeping targets it already has. */
export async function addToScope(scope: RpcScope, item: { skill?: string; group?: string }): Promise<void> {
  if (!item.skill === !item.group) throw new Error("Name exactly one skill or one group.");
  if (item.group && !(await loadGroupDefs()).defs.some((def) => def.id === item.group)) throw new Error(`No such group: ${item.group}`);
  await editDeployFile(scope, (file, kind) => {
    const defaults = defaultPaths(file, kind);
    if (!defaults.length) throw new Error("No default target is chosen for this scope.");
    let entry = file.deploy.find((value) => (item.skill ? value.skill === item.skill : value.group === item.group));
    if (!entry) file.deploy.push((entry = { ...item, targets: [] }));
    entry.targets = [...new Set([...entry.targets, ...defaults])];
  });
}

/** Removes a skill's own or a group's whole deployment from the scope. */
export async function removeFromScope(scope: RpcScope, item: { skill?: string; group?: string }): Promise<void> {
  await removeManyFromScope(scope, [item]);
}

/** Takes several skills' own and groups' deployments out of the scope in one write. */
export async function removeManyFromScope(scope: RpcScope, items: { skill?: string; group?: string }[]): Promise<void> {
  for (const item of items) if (!item.skill === !item.group) throw new Error("Name exactly one skill or one group.");
  const skills = new Set(items.map((item) => item.skill).filter(Boolean));
  const groups = new Set(items.map((item) => item.group).filter(Boolean));
  await editDeployFile(scope, (file) => {
    file.deploy = file.deploy.filter((value) => !(value.skill && skills.has(value.skill)) && !(value.group && groups.has(value.group)));
  });
}

function setDirect(file: DeployFile, skill: string, targetPath: string, on: boolean): void {
  let entry = file.deploy.find((value) => value.skill === skill);
  if (!entry) {
    if (!on) return;
    file.deploy.push((entry = { skill, targets: [] }));
  }
  entry.targets = on ? [...new Set([...entry.targets, targetPath])] : entry.targets.filter((value) => value !== targetPath);
}

// ---- Inbox ------------------------------------------------------------------------------

export type CollectMode = "copy" | "adopt" | "consolidate";
type CollectStatus = "imported" | "already-in-bucket" | "conflict" | "adopted" | "removed" | "deployed" | "skipped" | "error";

/**
 * Copies found skills into the bucket, then, depending on `mode`:
 * - copy: leaves every original where it is.
 * - adopt: replaces each original with a bucket link and records it as deployed there.
 * - consolidate: keeps a bucket link only in the scope's default folders (creating it where
 *   missing) and clears the skill out of every other folder, for leaving a tool that copied
 *   each skill into many harness folders.
 * Scan-only folders (deprecated or unmanaged) are always cleared rather than relinked.
 * Clearing removes links only; real folders move to `.local/adopted-backup/`, never deleted.
 * With `dryRun`, nothing changes and the results say what would happen.
 */
export async function collect(
  scope: RpcScope,
  items: { targetId: string; name: string }[],
  mode: CollectMode,
  dryRun = false,
) {
  if (!bucketExists()) throw new Error("Create the bucket first.");
  const resolved = await resolveScope(scope);
  const file = await readDeployFile(resolved.deployFile);
  const defaults = defaultPaths(file, resolved.kind);
  const ledger = await readLedger();
  const inspectOptions: InspectOptions = { ledger, bucketHashes: new Map() };
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const results: { name: string; targetId: string; status: CollectStatus; message?: string }[] = [];
  const locks = await readSkillLocks(resolved);
  /** Name → content hash of what this run collected, to catch two different skills sharing a name. */
  const collected = new Map<string, string>();
  const failed = new Set<string>();

  // Links first: a real folder may be what other links point at, and clearing it moves it away.
  const ordered = [];
  for (const item of items) {
    const def = targetById(item.targetId);
    const entryPath = def ? path.join(resolveUnder(resolved.base, def.path), item.name) : "";
    const isLink = def ? await lstat(entryPath).then((info) => info.isSymbolicLink(), () => false) : false;
    ordered.push({ ...item, isLink });
  }
  ordered.sort((a, b) => Number(b.isLink) - Number(a.isLink));

  for (const { targetId, name } of ordered) {
    const report = (status: CollectStatus, message?: string) => results.push({ name, targetId, status, message });
    try {
      const def = targetById(targetId);
      if (!def || def.scope !== resolved.kind) throw new Error(`Unknown target for this scope: ${targetId}`);
      if (!isValidSkillId(name)) throw new Error(`Not a usable skill folder name: ${name}`);
      const entryPath = path.join(resolveUnder(resolved.base, def.path), name);
      const entry = await inspectEntry(entryPath, bucketSkillsDir(), inspectOptions);
      if (managedBy(targetId, name, entry.kind)) throw new Error(`Managed by another tool: ${name}`);
      if ((entry.kind !== "link-foreign" && entry.kind !== "dir") || !entry.realPath) {
        throw new Error(`Nothing to collect at ${entryPath} (${entry.kind})`);
      }

      const hash = await computedHash(entry.realPath);
      const destination = bucketSkillDir(name);
      const alreadyThere = existsSync(destination) || collected.has(name);
      const differs = collected.has(name) ? collected.get(name) !== hash : existsSync(destination) && (await computedHash(destination)) !== hash;
      if (differs) {
        report("conflict", "The bucket already holds a different skill with this name.");
        failed.add(name);
        continue;
      }
      if (!alreadyThere && !dryRun) {
        await cp(entry.realPath, destination, {
          recursive: true,
          dereference: true,
          filter: (source) => path.basename(source) !== ".git",
        });
        // A skills-CLI install leaves its source in a lock file; keep it so updates can be checked.
        const locked = locks[name];
        const fromLock = locked?.source && (!locked.computedHash || locked.computedHash === hash) ? locked : undefined;
        await recordSkillMeta(name, {
          hash,
          importedFrom: entry.realPath,
          importedAt: new Date().toISOString(),
          ...(fromLock ? lockMeta(fromLock) : {}),
        });
      }
      collected.set(name, hash);

      if (mode === "copy") {
        report(alreadyThere ? "already-in-bucket" : "imported");
        continue;
      }

      const keep = def.tier !== "scan" && (mode === "adopt" || defaults.includes(def.path));
      if (!dryRun) {
        if (entry.kind === "link-foreign") {
          await removeLink(entryPath);
        } else {
          const backup = path.join(localDir(), "adopted-backup", stamp, targetId, name);
          await mkdir(path.dirname(backup), { recursive: true });
          await moveFolder(entryPath, backup);
        }
        if (keep) await deployTargetEntry(def, destination, entryPath, name, effectiveMode(def, file));
      }
      if (keep) setDirect(file, name, def.path, true);
      report(keep ? "adopted" : "removed");
    } catch (error) {
      report("error", (error as Error).message);
      failed.add(name);
    }
  }

  // Consolidating leaves each skill in every default folder, deploying where nothing was yet.
  if (mode === "consolidate") {
    const freshLedger = dryRun ? ledger : await readLedger();
    const freshOptions: InspectOptions = { ledger: freshLedger, bucketHashes: new Map() };
    for (const name of collected.keys()) {
      if (failed.has(name)) continue;
      for (const targetPath of defaults) {
        const def = targetsFor(resolved.kind, ["default", "advanced"]).find((value) => value.path === targetPath);
        if (!def) continue;
        const entryPath = path.join(resolveUnder(resolved.base, targetPath), name);
        const handled = results.some((result) => result.name === name && result.targetId === def.id && result.status === "adopted");
        if (handled) continue;
        const entry = await inspectEntry(entryPath, bucketSkillsDir(), freshOptions);
        const owner = managedBy(def.id, name, entry.kind);
        if (owner) {
          // Another system keeps its own copy here (e.g. Paseo's skills); leave it and do not claim the folder.
          results.push({ name, targetId: def.id, status: "skipped", message: `${owner} keeps its own copy here.` });
          continue;
        }
        const targetMode = effectiveMode(def, file);
        if (entry.kind === "none") {
          if (!dryRun) await deployTargetEntry(def, bucketSkillDir(name), entryPath, name, targetMode);
          setDirect(file, name, targetPath, true);
          results.push({ name, targetId: def.id, status: "deployed" });
        } else if (
          (targetMode === "link" && entry.kind === "link-bucket") ||
          (targetMode === "copy" && entry.kind === "copy-bucket")
        ) {
          setDirect(file, name, targetPath, true);
        } else if (targetMode === "copy" && entry.kind === "copy-stale") {
          if (!dryRun) await updateCopy(bucketSkillDir(name), entryPath, def.id, name);
          setDirect(file, name, targetPath, true);
          results.push({ name, targetId: def.id, status: "deployed" });
        } else if (targetMode === "copy" && entry.kind === "link-bucket") {
          if (!dryRun) {
            await removeLink(entryPath);
            await createCopy(bucketSkillDir(name), entryPath, def.id, name);
          }
          setDirect(file, name, targetPath, true);
          results.push({ name, targetId: def.id, status: "deployed" });
        } else if (targetMode === "link" && (entry.kind === "copy-bucket" || entry.kind === "copy-stale")) {
          if (!dryRun) {
            await removeCopy(entryPath);
            await createLink(bucketSkillDir(name), entryPath);
          }
          setDirect(file, name, targetPath, true);
          results.push({ name, targetId: def.id, status: "deployed" });
        } else {
          results.push({ name, targetId: def.id, status: "conflict", message: `Something else is already at ${entryPath}.` });
        }
      }
    }
  }

  if (mode !== "copy" && !dryRun) {
    if (resolved.projectId && !file.project) file.project = { id: resolved.projectId, display: path.basename(resolved.base) };
    await writeDeployFile(resolved.deployFile, file);
    if (resolved.kind === "project") await refreshGitExclude(resolved);
  }
  return results;
}

async function deployTargetEntry(def: TargetDef, sourceDir: string, entryPath: string, name: string, mode: DeployMode): Promise<void> {
  if (mode === "copy") await createCopy(sourceDir, entryPath, def.id, name);
  else await createLink(sourceDir, entryPath);
}

/** Collects places in several scopes: one `collect` per scope, global first. */
export async function collectAcross(items: { scope: RpcScope; targetId: string; name: string }[], mode: CollectMode, dryRun = false) {
  const byScope = new Map<string, { scope: RpcScope; items: { targetId: string; name: string }[] }>();
  for (const { scope, targetId, name } of items) {
    const key = JSON.stringify(scope);
    if (!byScope.has(key)) byScope.set(key, { scope, items: [] });
    byScope.get(key)!.items.push({ targetId, name });
  }
  const ordered = [...byScope.values()].sort((a, b) => Number(a.scope.kind !== "global") - Number(b.scope.kind !== "global"));
  const results = [];
  for (const { scope, items: scoped } of ordered) {
    for (const result of await collect(scope, scoped, mode, dryRun)) results.push({ ...result, scope });
  }
  if (!dryRun) forgetAttention();
  return results;
}

/** Moves a real folder, copying across volumes. Refuses links, so it never recurses through one. */
async function moveFolder(from: string, to: string): Promise<void> {
  if ((await lstat(from)).isSymbolicLink()) throw new Error(`Refusing to move a link as a folder: ${from}`);
  try {
    await rename(from, to);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EXDEV") throw error;
    await cp(from, to, { recursive: true, verbatimSymlinks: true });
    await rm(from, { recursive: true });
  }
}

interface LockedSkill {
  source?: string;
  ref?: string;
  commit?: string;
  skillPath?: string;
  computedHash?: string;
}

/** Source fields from a skills-CLI lock entry, including the repository for source groups. */
function lockMeta(entry: LockedSkill) {
  const parsed = entry.source ? parseSource(entry.source) : undefined;
  const skillPath = entry.skillPath ?? (parsed?.subpath ? `${parsed.subpath}/SKILL.md` : undefined);
  return {
    source: entry.source,
    ...(parsed ? { repo: parsed.repo } : {}),
    ...(skillPath ? { skillPath } : {}),
    ...(entry.ref ? { ref: entry.ref } : {}),
    ...(entry.commit ? { commit: entry.commit } : {}),
  };
}

/** Entries of the skills CLI's lock files: the project's `skills-lock.json`, or the global one. */
async function readSkillLocks(resolved: ResolvedScope): Promise<Record<string, LockedSkill>> {
  const file = resolved.kind === "project" ? path.join(resolved.base, "skills-lock.json") : path.join(homeDir(), ".agents", ".skill-lock.json");
  try {
    const lock = JSON.parse(await readFile(file, "utf8")) as { skills?: Record<string, LockedSkill> };
    return lock.skills ?? {};
  } catch {
    return {};
  }
}
