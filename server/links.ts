import { existsSync } from "node:fs";
import { cp, lstat, mkdir, readlink, realpath, rename, rm, rmdir, symlink, unlink } from "node:fs/promises";
import path from "node:path";
import type { EntryKind } from "../shared/rpc.ts";
import { computedHash } from "./hash.ts";
import { forgetCopy, getLedgerEntry, ledgerKey, readLedger, recordCopy, type LedgerData } from "./ledger.ts";
import { isInside } from "./paths.ts";

export interface EntryInfo {
  kind: EntryKind;
  path: string;
  /** What a link points at, as stored in the link. */
  linkTarget?: string;
  /** Where the content really lives. Absent for none and broken links. */
  realPath?: string;
  /**
   * Set when this entry is a link to a folder another system manages in the same scope (e.g.
   * ~/.claude/skills/paseo pointing at Paseo's own ~/.agents/skills/paseo): it is theirs too.
   */
  owner?: string;
}

export interface InspectOptions {
  ledger?: LedgerData;
  /** Cached current content hashes of bucket skills, keyed by skill name. */
  bucketHashes?: Map<string, Promise<string | undefined>>;
}

export function isBucketCopy(kind: EntryKind): boolean {
  return kind === "copy-bucket" || kind === "copy-stale" || kind === "copy-drifted";
}

export function isBucketOwned(kind: EntryKind): boolean {
  return kind === "link-bucket" || isBucketCopy(kind);
}

/**
 * Classifies `<target>/<name>`. A link is the bucket's only when it resolves to the bucket skill
 * of the same name; a link to another bucket skill counts as foreign. A real folder is the
 * bucket's copy only when recorded in the local ledger for the same skill name, and its 3-way
 * hash check (disk vs ledger vs bucket) distinguishes up-to-date, stale, and locally drifted copies.
 */
export async function inspectEntry(entryPath: string, bucketSkillsDir: string, options?: InspectOptions): Promise<EntryInfo> {
  let info;
  try {
    info = await lstat(entryPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { kind: "none", path: entryPath };
    throw error;
  }
  if (info.isSymbolicLink()) {
    const linkTarget = await readlink(entryPath);
    let real: string;
    try {
      real = await realpath(entryPath);
    } catch {
      return { kind: "link-broken", path: entryPath, linkTarget };
    }
    const own = path.join(bucketSkillsDir, path.basename(entryPath));
    const kind = isInside(own, real) && isInside(real, own) ? "link-bucket" : "link-foreign";
    return { kind, path: entryPath, linkTarget, realPath: real };
  }
  if (info.isDirectory() && options?.ledger) {
    const record = getLedgerEntry(options.ledger, entryPath);
    const skillName = path.basename(entryPath);
    if (record && record.skill === skillName) {
      const diskHash = await computedHash(entryPath);
      if (diskHash !== record.hash) {
        return { kind: "copy-drifted", path: entryPath, realPath: entryPath };
      }
      let bucketHash: string | undefined;
      if (options.bucketHashes) {
        let pending = options.bucketHashes.get(skillName);
        if (!pending) {
          const sourceDir = path.join(bucketSkillsDir, skillName);
          pending = existsSync(sourceDir) ? computedHash(sourceDir) : Promise.resolve(undefined);
          options.bucketHashes.set(skillName, pending);
        }
        bucketHash = await pending;
      } else {
        const sourceDir = path.join(bucketSkillsDir, skillName);
        if (existsSync(sourceDir)) bucketHash = await computedHash(sourceDir);
      }
      const kind: EntryKind = bucketHash !== undefined && bucketHash === record.hash ? "copy-bucket" : "copy-stale";
      return { kind, path: entryPath, realPath: entryPath };
    }
  }
  return { kind: "dir", path: entryPath, realPath: entryPath };
}

/** True when a broken link used to point into the bucket. */
export function pointsIntoBucket(linkTarget: string | undefined, linkPath: string, bucketSkillsDir: string): boolean {
  if (!linkTarget) return false;
  return isInside(bucketSkillsDir, path.resolve(path.dirname(linkPath), linkTarget));
}

/** Directory junction on Windows (no admin rights needed), symlink elsewhere. */
export async function createLink(target: string, linkPath: string): Promise<void> {
  await mkdir(path.dirname(linkPath), { recursive: true });
  await symlink(target, linkPath, process.platform === "win32" ? "junction" : "dir");
}

/**
 * Removes the link itself, never what it points at. Refuses anything that is not a link, so a
 * mistake cannot recurse into the bucket.
 */
export async function removeLink(linkPath: string): Promise<void> {
  const info = await lstat(linkPath);
  if (!info.isSymbolicLink()) throw new Error(`Not a link, refusing to remove: ${linkPath}`);
  try {
    await unlink(linkPath);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "EPERM" && code !== "EISDIR") throw error;
    // Some Windows setups remove directory junctions only with rmdir, which never recurses.
    await rmdir(linkPath);
  }
}

function tempSibling(targetPath: string, tag: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return path.join(path.dirname(targetPath), `.skillbucket-${tag}-${process.pid}-${Date.now()}-${rand}`);
}

async function copySkillTree(sourceDir: string, destination: string): Promise<string> {
  await cp(sourceDir, destination, {
    recursive: true,
    dereference: true,
    filter: (source) => path.basename(source) !== ".git",
  });
  return computedHash(destination);
}

/**
 * Copies a bucket skill into a target folder atomically (temp sibling → rename) and records its
 * content hash in the local ledger. Refuses to overwrite anything already at `copyPath`.
 * When `ledger` is supplied, updates it in memory so batch operations write the ledger once.
 */
export async function createCopy(
  sourceDir: string,
  copyPath: string,
  targetId: string,
  skill: string,
  ledger?: LedgerData,
): Promise<string> {
  const exists = await lstat(copyPath).then(() => true, () => false);
  if (exists) throw new Error(`Already exists, refusing to overwrite: ${copyPath}`);
  await mkdir(path.dirname(copyPath), { recursive: true });
  const temp = tempSibling(copyPath, "copy");
  try {
    const hash = await copySkillTree(sourceDir, temp);
    await rename(temp, copyPath);
    if (ledger) ledger.entries[ledgerKey(copyPath)] = { skill, targetId, hash, copiedAt: new Date().toISOString() };
    else await recordCopy(copyPath, { skill, targetId, hash });
    return hash;
  } catch (error) {
    await rm(temp, { recursive: true, force: true }).catch(() => undefined);
    throw error;
  }
}

/**
 * Replaces an owned copy with a fresh copy from the bucket. Verifies immediately before swapping
 * that the target is a real directory recorded in the ledger and unmodified on disk.
 */
export async function updateCopy(
  sourceDir: string,
  copyPath: string,
  targetId: string,
  skill: string,
  ledger?: LedgerData,
): Promise<string> {
  const info = await lstat(copyPath);
  if (info.isSymbolicLink() || !info.isDirectory()) throw new Error(`Not a real copy folder: ${copyPath}`);
  const activeLedger = ledger ?? (await readLedger());
  const record = getLedgerEntry(activeLedger, copyPath);
  if (!record || record.skill !== skill) throw new Error(`Not recorded in ledger, refusing to update: ${copyPath}`);
  const currentHash = await computedHash(copyPath);
  if (currentHash !== record.hash) throw new Error(`Copy was modified on disk, refusing to overwrite: ${copyPath}`);

  const temp = tempSibling(copyPath, "update");
  const backup = tempSibling(copyPath, "old");
  let swappedOut = false;
  try {
    const hash = await copySkillTree(sourceDir, temp);
    await rename(copyPath, backup);
    swappedOut = true;
    await rename(temp, copyPath);
    await rm(backup, { recursive: true, force: true }).catch(() => undefined);
    if (ledger) ledger.entries[ledgerKey(copyPath)] = { skill, targetId, hash, copiedAt: new Date().toISOString() };
    else await recordCopy(copyPath, { skill, targetId, hash });
    return hash;
  } catch (error) {
    if (swappedOut && !existsSync(copyPath) && existsSync(backup)) {
      await rename(backup, copyPath).catch(() => undefined);
    }
    await rm(temp, { recursive: true, force: true }).catch(() => undefined);
    throw error;
  }
}

/**
 * Removes an owned copy folder only after verifying all 4 safety guards:
 * real directory (not link), recorded in ledger, unmodified on disk, then forgets the ledger entry.
 */
export async function removeCopy(copyPath: string, ledger?: LedgerData): Promise<void> {
  const info = await lstat(copyPath);
  if (info.isSymbolicLink() || !info.isDirectory()) throw new Error(`Not a real copy folder, refusing to remove: ${copyPath}`);
  const activeLedger = ledger ?? (await readLedger());
  const record = getLedgerEntry(activeLedger, copyPath);
  if (!record) throw new Error(`Not recorded in ledger, refusing to remove: ${copyPath}`);
  const currentHash = await computedHash(copyPath);
  if (currentHash !== record.hash) throw new Error(`Copy was modified on disk, refusing to remove: ${copyPath}`);
  await rm(copyPath, { recursive: true, force: false });
  if (ledger) delete ledger.entries[ledgerKey(copyPath)];
  else await forgetCopy(copyPath);
}
