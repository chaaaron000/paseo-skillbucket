/**
 * Takes skills out of the bucket. A skill some scope still reads through a bucket link stays:
 * removing it would leave that link broken. Removed folders move to `.local/removed/<time>/`
 * rather than being deleted, so a mistake can be undone by moving them back.
 */
import { existsSync } from "node:fs";
import { lstat, mkdir, readdir, rename } from "node:fs/promises";
import path from "node:path";
import { targetsFor } from "../shared/targets.ts";
import { allDeployFiles, forgetSkillMeta, readDeployFile, readGroups, writeDeployFile, writeGroups } from "./bucket.ts";
import { getLedgerEntry, readLedger } from "./ledger.ts";
import { inspectEntry } from "./links.ts";
import { bucketSkillDir, bucketSkillsDir, isValidSkillId, localDir, resolveUnder } from "./paths.ts";
import { resolveScope, type LabeledScope } from "./service.ts";

export interface RemoveResult {
  name: string;
  status: "removed" | "in-use" | "missing" | "error";
  /** For in-use: where a bucket link to it still sits. */
  usedAt?: string[];
  message?: string;
}

/** Every bucket link or owned copy in the given scopes, by skill name. */
async function bucketUsages(scopes: LabeledScope[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  const ledger = await readLedger();
  for (const { scope, label } of scopes) {
    let base: string;
    try {
      base = (await resolveScope(scope)).base;
    } catch {
      continue;
    }
    for (const def of targetsFor(scope.kind, ["default", "advanced", "scan"])) {
      const dir = resolveUnder(base, def.path);
      if (!existsSync(dir)) continue;
      for (const dirent of await readdir(dir, { withFileTypes: true })) {
        if (!dirent.isDirectory() && !dirent.isSymbolicLink()) continue;
        const entryPath = path.join(dir, dirent.name);
        let owned = false;
        if (dirent.isSymbolicLink()) {
          const entry = await inspectEntry(entryPath, bucketSkillsDir());
          owned = entry.kind === "link-bucket";
        } else {
          const record = getLedgerEntry(ledger, entryPath);
          owned = Boolean(record && record.skill === dirent.name);
        }
        if (owned) out.set(dirent.name, [...(out.get(dirent.name) ?? []), `${label} · ${def.path}`]);
      }
    }
  }
  return out;
}

export async function removeFromBucket(names: string[], scopes: LabeledScope[], dryRun = false): Promise<RemoveResult[]> {
  const links = await bucketUsages(scopes);
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const results: RemoveResult[] = [];
  const removed: string[] = [];

  for (const name of names) {
    try {
      if (!isValidSkillId(name)) throw new Error(`Not a skill name: ${name}`);
      const dir = bucketSkillDir(name);
      if (!existsSync(dir)) {
        results.push({ name, status: "missing" });
        continue;
      }
      const usedAt = links.get(name);
      if (usedAt?.length) {
        results.push({ name, status: "in-use", usedAt });
        continue;
      }
      if (!dryRun) {
        if ((await lstat(dir)).isSymbolicLink()) throw new Error("Bucket skill is a link; refusing to move it.");
        const destination = path.join(localDir(), "removed", stamp, name);
        await mkdir(path.dirname(destination), { recursive: true });
        await rename(dir, destination);
      }
      removed.push(name);
      results.push({ name, status: "removed" });
    } catch (error) {
      results.push({ name, status: "error", message: (error as Error).message });
    }
  }

  if (!dryRun && removed.length) {
    const gone = new Set(removed);
    await forgetSkillMeta(removed);
    // Its own deployment lines and user-group memberships go with it; source groups follow on their own.
    const groups = await readGroups();
    let groupsChanged = false;
    for (const [group, members] of Object.entries(groups)) {
      const kept = members.filter((member) => !gone.has(member));
      if (kept.length !== members.length) {
        groups[group] = kept;
        groupsChanged = true;
      }
    }
    if (groupsChanged) await writeGroups(groups);
    for (const file of await allDeployFiles()) {
      const data = await readDeployFile(file);
      const deploy = data.deploy.filter((entry) => !entry.skill || !gone.has(entry.skill));
      if (deploy.length !== data.deploy.length) await writeDeployFile(file, { ...data, deploy });
    }
  }
  return results;
}

/** Every folder in the bucket's skills/, including ones without a SKILL.md, for "remove all". */
export async function bucketFolders(): Promise<string[]> {
  if (!existsSync(bucketSkillsDir())) return [];
  const entries = await readdir(bucketSkillsDir(), { withFileTypes: true });
  return entries.filter((entry) => entry.isDirectory() && isValidSkillId(entry.name)).map((entry) => entry.name);
}
