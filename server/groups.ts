import path from "node:path";
import { targetById } from "../shared/targets.ts";
import { allDeployFiles, listBucketSkills, readDeployFile, readGroups, readSkillMeta, writeDeployFile, writeGroups } from "./bucket.ts";
import { SOURCE_PREFIX, expandGroups, orderGroups, sourceGroups, userGroups, type GroupDef } from "./sources.ts";
import { isValidSkillId } from "./paths.ts";
import { resolveScope } from "./service.ts";
import type { Scope } from "../shared/rpc.ts";

/** Segments separated by `/` make subgroups: `my-game/ui`. */
export function isValidGroupName(name: string): boolean {
  return !name.startsWith(SOURCE_PREFIX) && name.split("/").every((part) => /^[A-Za-z0-9가-힣][A-Za-z0-9가-힣 ._-]{0,63}$/.test(part));
}

/** Source groups and user groups, ordered, with each group's expanded members. */
export async function loadGroupDefs(bucketSkills?: string[]): Promise<{ defs: GroupDef[]; members: Record<string, string[]> }> {
  const [stored, meta, skills] = await Promise.all([readGroups(), readSkillMeta(), bucketSkills ?? listBucketSkills()]);
  const defs = orderGroups([...sourceGroups(meta, skills), ...userGroups(stored)]);
  return { defs, members: expandGroups(defs) };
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
    const moved = (group: string) =>
      group === renameFrom ? name : group.startsWith(`${renameFrom}/`) ? `${name}${group.slice(renameFrom.length)}` : group;
    for (const old of Object.keys(groups)) {
      const next = moved(old);
      if (next !== old) {
        groups[next] = groups[old];
        delete groups[old];
      }
    }
    await rewriteGroupDeployments(moved);
  }
  groups[name] = skills;
  await writeGroups(groups);
}

/** Deletes a group, its subgroups and every deployment that named them; the skills stay in the bucket. */
export async function deleteGroup(name: string): Promise<void> {
  if (name.startsWith(SOURCE_PREFIX)) throw new Error("Source groups follow the skills' sources and cannot be deleted.");
  // A group goes with its subgroups.
  const gone = (group: string) => group === name || group.startsWith(`${name}/`);
  const groups = await readGroups();
  for (const key of Object.keys(groups)) if (gone(key)) delete groups[key];
  await writeGroups(groups);
  await rewriteGroupDeployments((group) => (gone(group) ? undefined : group));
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
  if (!(await loadGroupDefs()).defs.some((def) => def.id === group)) throw new Error(`No such group: ${group}`);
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
