/**
 * One reading of "deployed" for the whole screen: the bucket tree and the deploy list both use
 * these, so a skill is never ticked on one side and waiting on the other.
 */
import type { ExternalItem, GroupView, RowData } from "../shared/rpc.ts";
import type { NameSet } from "../shared/types.ts";

/**
 * none: not wanted here and nothing of the bucket's is here. deployed: every wanted folder holds
 * it and nothing is waiting. pending: "apply" would add or remove something. problem: a broken
 * link, or something else sits where it should go.
 */
export type DeployStatus = "none" | "deployed" | "pending" | "problem";

export function rowStatus(row: RowData | undefined): DeployStatus {
  if (!row) return "none";
  if (row.cells.some((cell) => cell.state === "broken" || cell.state === "drifted" || (cell.desired && cell.state === "foreign"))) {
    return "problem";
  }
  if (row.cells.some((cell) => cell.state === "missing" || cell.state === "outdated" || cell.state === "leftover")) return "pending";
  return row.cells.some((cell) => cell.desired) ? "deployed" : "none";
}

/** Every folder that wants the skill really holds it. */
export function isDeployed(row: RowData | undefined): boolean {
  const wanted = row?.cells.filter((cell) => cell.desired) ?? [];
  return wanted.length > 0 && wanted.every((cell) => cell.state === "deployed");
}

export interface DeployCount {
  total: number;
  deployed: number;
  /** Skills with changes waiting, or in trouble. */
  waiting: number;
}

export function countDeployed(skills: string[], rows: Map<string, RowData>): DeployCount {
  const count: DeployCount = { total: skills.length, deployed: 0, waiting: 0 };
  for (const name of skills) {
    const row = rows.get(name);
    const status = rowStatus(row);
    if (isDeployed(row)) count.deployed++;
    if (status === "pending" || status === "problem") count.waiting++;
  }
  return count;
}

/** The row's own declaration asks for some folder (it can be taken out on its own). */
export function isDirect(row: RowData): boolean {
  return row.cells.some((cell) => cell.direct);
}

/** A group's own declaration turns on some folder in this scope. */
export function isDeclared(group: GroupView | undefined): boolean {
  return Boolean(group?.cells.some((cell) => cell.desired));
}

export interface SourceSection {
  /** Source group id, or "" for skills with no recorded source. */
  id: string;
  /** The repository's group, when it is deployed as a whole. */
  group?: GroupView;
  rows: RowData[];
  subs: { label: string; group?: GroupView; rows: RowData[] }[];
}

/** Everything a section lists, subfolders included. */
export function sectionRows(section: SourceSection): RowData[] {
  return [...section.rows, ...section.subs.flatMap((sub) => sub.rows)];
}

/**
 * Everything deployed in the scope by source: skills deployed one by one and skills deployed
 * through their repository or subfolder group, each listed once under the source it came from.
 * Skills with no recorded source come last together.
 */
export function buildSourceTree(rows: RowData[], groups: GroupView[]): SourceSection[] {
  const rowsBySkill = new Map(rows.map((row) => [row.skill, row]));
  const sources = groups.filter((group) => group.kind === "source");
  const sections = new Map<string, SourceSection>();
  const section = (id: string) => {
    if (!sections.has(id)) sections.set(id, { id, rows: [], subs: [] });
    return sections.get(id)!;
  };
  const placed: NameSet = new Set();
  const place = (row: RowData) => {
    if (placed.has(row.skill)) return;
    placed.add(row.skill);
    const holders = sources.filter((group) => group.skills.includes(row.skill));
    const sub = holders.find((group) => group.parent);
    const rootId = sub?.parent ?? holders.find((group) => !group.parent)?.name;
    const target = section(rootId ?? "");
    if (rootId) target.group = sources.find((group) => group.name === rootId);
    if (sub) {
      let entry = target.subs.find((value) => value.label === sub.label);
      if (!entry) target.subs.push((entry = { label: sub.label, group: sub, rows: [] }));
      entry.rows.push(row);
    } else {
      target.rows.push(row);
    }
  };

  // Members of source groups deployed as a whole, then skills deployed on their own.
  for (const group of sources.filter(isDeclared)) {
    for (const skill of group.skills) {
      const row = rowsBySkill.get(skill);
      if (row) place(row);
    }
  }
  for (const row of rows.filter(isDirect)) place(row);

  for (const value of sections.values()) {
    // Only a repository deployed as a whole shows its group switches; others just hold skills.
    if (!isDeclared(value.group)) value.group = undefined;
    for (const sub of value.subs) if (!isDeclared(sub.group) && !value.group) sub.group = undefined;
    value.subs.sort((a, b) => a.label.localeCompare(b.label));
  }
  return [...sections.values()].sort((a, b) => (a.id === "" ? 1 : b.id === "" ? -1 : a.id.localeCompare(b.id)));
}

/** What taking a section out of the scope removes: its group declarations and its skills' own ones. */
export function releaseItems(section: SourceSection): { skill?: string; group?: string }[] {
  const groups = [section.group, ...section.subs.map((sub) => sub.group)].filter(isDeclared).map((group) => ({ group: group!.name }));
  const skills = sectionRows(section).filter(isDirect).map((row) => ({ skill: row.skill }));
  return [...groups, ...skills];
}

export interface ExternalView {
  name: string;
  owner: string;
  targetIds: string[];
}

/** One line per skill another system manages, with every folder it shows up in. */
export function groupExternal(items: ExternalItem[]): ExternalView[] {
  const byKey = new Map<string, ExternalView>();
  for (const { name, owner, targetId } of items) {
    const key = `${owner}::${name}`;
    const entry = byKey.get(key) ?? { name, owner, targetIds: [] };
    if (!entry.targetIds.includes(targetId)) entry.targetIds.push(targetId);
    byKey.set(key, entry);
  }
  return [...byKey.values()].sort((a, b) => a.owner.localeCompare(b.owner) || a.name.localeCompare(b.name));
}
