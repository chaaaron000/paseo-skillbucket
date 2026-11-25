/**
 * Groups derived from where skills came from. A source group is never stored: it is computed
 * from each bucket skill's recorded repository and path inside it, so it follows imports and
 * updates. Folders inside the repository become one level of subgroups.
 */
import type { SkillMeta } from "./bucket.ts";

export const SOURCE_PREFIX = "src:";

export interface GroupDef {
  id: string;
  kind: "source" | "user";
  /** Short label: `owner/repo` for a source, the last name segment for a subgroup. */
  label: string;
  parent?: string;
  /** Skills listed on the group itself, without its subgroups. */
  own: string[];
}

/**
 * The repository a source string names, and the path inside it when the string points into it.
 *   `owner/repo`, `owner/repo@v1` → github.com/owner/repo
 *   `https://github.com/owner/repo/tree/main/skills/x` → github.com/owner/repo + skills/x
 *   `git@gitlab.com:group/repo.git` → gitlab.com/group/repo
 */
export function parseSource(source: string): { repo: string; subpath?: string } | undefined {
  const parsed = parseSourceAsWritten(source);
  return parsed && { ...parsed, repo: caseFold(parsed.repo) };
}

/** GitHub and GitLab ignore case in owner and repository names; `Owner/Repo` and `owner/repo` are one. */
function caseFold(repo: string): string {
  return /^(github\.com|gitlab\.com)\//.test(repo) ? repo.toLowerCase() : repo;
}

function parseSourceAsWritten(source: string): { repo: string; subpath?: string } | undefined {
  const value = source.trim().replace(/[?#].*$/, "");
  const shorthand = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?(?:@[^/]+)?$/.exec(value);
  if (shorthand && !value.includes(":")) return { repo: `github.com/${shorthand[1]}/${shorthand[2]}` };
  const scp = /^[^@/]+@([^:/]+):([^/]+)\/([^/]+?)(?:\.git)?\/?$/.exec(value);
  if (scp) return { repo: `${scp[1].toLowerCase()}/${scp[2]}/${scp[3]}` };
  const url = /^[a-z+]+:\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\/([^/]+)\/([^/]+?)(?:\.git)?(?:\/(.*))?$/i.exec(value);
  if (!url) return undefined;
  const [, host, owner, repo, rest] = url;
  const tree = rest ? /^(?:tree|blob)\/[^/]+\/(.+?)\/?$/.exec(rest) : null;
  return { repo: `${host.toLowerCase()}/${owner}/${repo}`, ...(tree ? { subpath: tree[1] } : {}) };
}

/** Container folders that say nothing about a skill's topic. */
const CONTAINERS = new Set(["skills", ".agents", ".claude", ".codex", ".github", ".cursor", "agent-skills", "src", "plugins"]);

/**
 * The subgroup a skill falls in, from its path inside the repository: the folder that holds the
 * skill folder, after leading container folders. `skills/godot/godot-physics/SKILL.md` → `godot`;
 * `skills/ui/SKILL.md` and `router/SKILL.md` → none. One level only.
 */
export function subgroupOf(skillPath: string | undefined): string | undefined {
  if (!skillPath) return undefined;
  const parts = skillPath.replace(/\\/g, "/").replace(/\/?SKILL\.md$/i, "").split("/").filter(Boolean);
  parts.pop(); // the skill's own folder
  while (parts.length && CONTAINERS.has(parts[0].toLowerCase())) parts.shift();
  return parts[0];
}

export function sourceGroupId(repo: string, sub?: string): string {
  return `${SOURCE_PREFIX}${repo}${sub ? `/${sub}` : ""}`;
}

/** Source groups for the bucket's skills that have a recorded repository. */
export function sourceGroups(meta: Record<string, SkillMeta>, bucketSkills: Iterable<string>): GroupDef[] {
  const groups = new Map<string, GroupDef>();
  for (const skill of bucketSkills) {
    const entry = meta[skill];
    // Fold case here too: entries recorded before case folding may say Owner/Repo.
    const repo = entry?.repo && caseFold(entry.repo);
    if (!repo) continue;
    const rootId = sourceGroupId(repo);
    if (!groups.has(rootId)) {
      groups.set(rootId, { id: rootId, kind: "source", label: repo.split("/").slice(1).join("/"), own: [] });
    }
    const sub = subgroupOf(entry.skillPath);
    if (!sub) {
      groups.get(rootId)!.own.push(skill);
      continue;
    }
    const subId = sourceGroupId(repo, sub);
    if (!groups.has(subId)) groups.set(subId, { id: subId, kind: "source", label: sub, parent: rootId, own: [] });
    groups.get(subId)!.own.push(skill);
  }
  return [...groups.values()];
}

/** User groups; a `/` in a name makes it a subgroup of the part before it. */
export function userGroups(stored: Record<string, string[]>): GroupDef[] {
  const out: GroupDef[] = [];
  const names = new Set(Object.keys(stored));
  for (const [name, skills] of Object.entries(stored)) {
    const slash = name.lastIndexOf("/");
    const parent = slash > 0 ? name.slice(0, slash) : undefined;
    out.push({ id: name, kind: "user", label: slash > 0 ? name.slice(slash + 1) : name, parent, own: skills });
    // A subgroup whose parent was never created still needs the parent to exist as a row.
    if (parent && !names.has(parent)) {
      names.add(parent);
      out.push({ id: parent, kind: "user", label: parent.split("/").pop()!, own: [] });
    }
  }
  return out;
}

/** Every group's members, a parent including all of its subgroups' members. */
export function expandGroups(defs: GroupDef[]): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const def of defs) {
    const members = new Set(def.own);
    for (const other of defs) {
      if (other.id.startsWith(`${def.id}/`)) for (const skill of other.own) members.add(skill);
    }
    out[def.id] = [...members];
  }
  return out;
}

/** Parents before their children, sources before user groups. */
export function orderGroups(defs: GroupDef[]): GroupDef[] {
  return [...defs].sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === "source" ? -1 : 1;
    return a.id.localeCompare(b.id);
  });
}
