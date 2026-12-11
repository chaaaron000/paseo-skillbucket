import type { GroupEntry, GroupsData } from "../shared/rpc.ts";

export interface BucketSearch {
  /** Something was typed; trees are then shown opened. */
  active: boolean;
  /** Whether a skill shows under a group, or on its own when `group` is absent. */
  skill(name: string, group?: GroupEntry): boolean;
  /** Whether a group shows at all. */
  group(group: GroupEntry): boolean;
}

/**
 * Search over the bucket by skill name and description, and by group: naming a repository or a
 * group (or one enclosing it) shows everything in it.
 */
export function bucketSearch(query: string, data: GroupsData | undefined): BucketSearch {
  const needle = query.trim().toLowerCase();
  if (!needle) return { active: false, skill: () => true, group: () => true };
  const has = (text: string | undefined) => Boolean(text?.toLowerCase().includes(needle));
  const skills = new Map((data?.skills ?? []).map((skill) => [skill.name, skill]));
  const groups = new Map((data?.groups ?? []).map((group) => [group.name, group]));
  const named = (group: GroupEntry | undefined): boolean =>
    Boolean(group && (has(group.name.replace(/^src:/, "")) || has(group.label) || named(group.parent ? groups.get(group.parent) : undefined)));
  const skill = (name: string, group?: GroupEntry) => has(name) || has(skills.get(name)?.description) || named(group);
  const shows = (group: GroupEntry): boolean =>
    named(group) || group.skills.some((name) => skill(name)) || (data?.groups ?? []).some((child) => child.parent === group.name && shows(child));
  return { active: true, skill, group: shows };
}
