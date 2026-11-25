import path from "node:path";
import { targetById } from "../shared/targets.ts";
import { allDeployFiles, listBucketSkills, readDeployFile, readGroups, writeDeployFile, writeGroups } from "./bucket.ts";
import { isValidSkillId } from "./paths.ts";
import { resolveScope } from "./service.ts";
import type { Scope } from "../shared/rpc.ts";

export function isValidGroupName(name: string): boolean {
  return /^[A-Za-z0-9가-힣][A-Za-z0-9가-힣 ._-]{0,63}$/.test(name);
}

/**
 * Creates or replaces a group. With `renameFrom`, the old name is dropped and every deployment
 * that named it follows the new name.
 */
export async function saveGroup(name: string, skills: string[], renameFrom?: string): Promise<void> {
  if (!isValidGroupName(name)) throw new Error(`Not a usable group name: ${name}`);
  const known = new Set(await listBucketSkills());
  const unknown = skills.filter((skill) => !isValidSkillId(skill) || !known.has(skill));
  if (unknown.length) throw new Error(`Not in the bucket: ${unknown.join(", ")}`);
  const groups = await readGroups();
  if (renameFrom && renameFrom !== name) {
    if (groups[name]) throw new Error(`A group named ${name} already exists.`);
    delete groups[renameFrom];
    await rewriteGroupDeployments((group) => (group === renameFrom ? name : group));
  }
  groups[name] = skills;
  await writeGroups(groups);
}

/** Deletes a group and every deployment that named it; the skills stay in the bucket. */
export async function deleteGroup(name: string): Promise<void> {
  const groups = await readGroups();
  delete groups[name];
  await writeGroups(groups);
  await rewriteGroupDeployments((group) => (group === name ? undefined : group));
}

async function rewriteGroupDeployments(map: (group: string) => string | undefined): Promise<void> {
  for (const file of await allDeployFiles()) {
    const data = await readDeployFile(file);
    let changed = false;
    const deploy = data.deploy.flatMap((entry) => {
      if (!entry.group) return [entry];
      const next = map(entry.group);
      if (next === entry.group) return [entry];
      changed = true;
      return next ? [{ ...entry, group: next }] : [];
    });
    if (changed) await writeDeployFile(file, { ...data, deploy });
  }
}

/** Turns a whole group's deployment to one target on or off. */
export async function toggleGroupDeploy(scope: Scope, group: string, targetId: string, on: boolean): Promise<void> {
  const resolved = await resolveScope(scope);
  const def = targetById(targetId);
  if (!def || def.scope !== resolved.kind) throw new Error(`Unknown target for this scope: ${targetId}`);
  if (!(await readGroups())[group]) throw new Error(`No such group: ${group}`);
  const file = await readDeployFile(resolved.deployFile);
  let entry = file.deploy.find((value) => value.group === group);
  if (!entry) {
    if (!on) return;
    file.deploy.push((entry = { group, targets: [] }));
  }
  entry.targets = on ? [...new Set([...entry.targets, def.path])] : entry.targets.filter((value) => value !== def.path);
  if (resolved.projectId && !file.project) file.project = { id: resolved.projectId, display: path.basename(resolved.base) };
  await writeDeployFile(resolved.deployFile, file);
}
