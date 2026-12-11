/**
 * Pure: compares what the user wants (deployment declarations) with what scanning found on disk,
 * and decides cell states and the disk actions that close the gap. No file system access.
 */
import path from "node:path";
import type { ActionData, CellData, CellState, ConflictData, RowData } from "../shared/rpc.ts";
import { deployModeOf, managedBy, type DeployMode, type TargetDef } from "../shared/targets.ts";
import type { DeployEntry } from "./bucket.ts";
import { pointsIntoBucket, type EntryInfo } from "./links.ts";

export interface TargetSnapshot {
  def: TargetDef;
  absPath: string;
  exists: boolean;
  /** Effective deploy mode for this target in this scope; falls back to `deployModeOf(def)`. */
  mode?: DeployMode;
  entries: Map<string, EntryInfo>;
}

export interface Want {
  direct: boolean;
  groups: string[];
}

/** skill → target id → why it is wanted there. */
export type Desired = Map<string, Map<string, Want>>;

export function expandDesired(deploy: DeployEntry[], groups: Record<string, string[]>, targets: TargetDef[]): Desired {
  const desired: Desired = new Map();
  const byPath = new Map(targets.map((target) => [target.path, target.id]));
  const want = (skill: string, targetId: string, group?: string) => {
    let row = desired.get(skill);
    if (!row) desired.set(skill, (row = new Map()));
    const cell = row.get(targetId) ?? { direct: false, groups: [] };
    if (group) {
      if (!cell.groups.includes(group)) cell.groups.push(group);
    } else {
      cell.direct = true;
    }
    row.set(targetId, cell);
  };
  for (const entry of deploy) {
    const ids = entry.targets.map((value) => byPath.get(value)).filter((id): id is string => Boolean(id));
    const skills = entry.skill ? [entry.skill] : entry.group ? (groups[entry.group] ?? []) : [];
    for (const skill of skills) for (const id of ids) want(skill, id, entry.skill ? undefined : entry.group);
  }
  return desired;
}

export interface PlanInput {
  bucketSkills: Set<string>;
  desired: Desired;
  targets: TargetSnapshot[];
  bucketSkillsDir: string;
}

export interface PlanOutput {
  rows: RowData[];
  actions: ActionData[];
  conflicts: ConflictData[];
}

export function plan({ bucketSkills, desired, targets, bucketSkillsDir }: PlanInput): PlanOutput {
  const names = new Set<string>([...bucketSkills, ...desired.keys()]);
  for (const target of targets) {
    for (const [name, entry] of target.entries) if (!entry.owner && !managedBy(target.def.id, name, entry.kind)) names.add(name);
  }

  const rows: RowData[] = [];
  const removes: ActionData[] = [];
  const updates: ActionData[] = [];
  const creates: ActionData[] = [];
  const conflicts: ConflictData[] = [];

  for (const skill of [...names].sort((a, b) => a.localeCompare(b))) {
    const inBucket = bucketSkills.has(skill);
    const cells: CellData[] = [];
    for (const target of targets) {
      const mode = target.mode ?? deployModeOf(target.def);
      const createKind: ActionData["kind"] = mode === "copy" ? "create-copy" : "create-link";
      const entryPath = path.join(target.absPath, skill);
      const entry = target.entries.get(skill) ?? { kind: "none" as const, path: entryPath };
      const want = desired.get(skill)?.get(target.def.id);
      const wanted = Boolean(want);
      const action = (kind: ActionData["kind"]): ActionData => ({ kind, skill, targetId: target.def.id, path: entryPath });
      const conflict = (reason: ConflictData["reason"]) =>
        conflicts.push({ skill, targetId: target.def.id, path: entryPath, reason });

      let state: CellState;
      switch (entry.kind) {
        case "none":
          state = wanted ? "missing" : "off";
          if (wanted) {
            if (inBucket) creates.push(action(createKind));
            else conflict("not-in-bucket");
          }
          break;
        case "link-bucket":
          if (!wanted) {
            state = "leftover";
            removes.push(action("remove-link"));
          } else if (mode === "copy") {
            state = "outdated";
            if (inBucket) {
              removes.push(action("remove-link"));
              creates.push(action("create-copy"));
            } else {
              conflict("not-in-bucket");
            }
          } else {
            state = "deployed";
          }
          break;
        case "copy-bucket":
          if (!wanted) {
            state = "leftover";
            removes.push(action("remove-copy"));
          } else if (mode === "link") {
            state = "outdated";
            if (inBucket) {
              removes.push(action("remove-copy"));
              creates.push(action("create-link"));
            } else {
              conflict("not-in-bucket");
            }
          } else {
            state = "deployed";
          }
          break;
        case "copy-stale":
          if (!wanted) {
            state = "leftover";
            removes.push(action("remove-copy"));
          } else {
            state = "outdated";
            if (!inBucket) {
              conflict("not-in-bucket");
            } else if (mode === "copy") {
              updates.push(action("update-copy"));
            } else {
              removes.push(action("remove-copy"));
              creates.push(action("create-link"));
            }
          }
          break;
        case "copy-drifted":
          state = "drifted";
          conflict("drifted");
          break;
        case "link-broken":
          state = "broken";
          if (pointsIntoBucket(entry.linkTarget, entryPath, bucketSkillsDir)) {
            removes.push(action("remove-link"));
            if (wanted && inBucket) creates.push(action(createKind));
          } else if (wanted) {
            conflict("broken-foreign");
          }
          break;
        default:
          state = "foreign";
          if (wanted) conflict("occupied");
      }
      cells.push({
        targetId: target.def.id,
        state,
        desired: wanted,
        direct: want?.direct ?? false,
        viaGroups: want?.groups ?? [],
        entry: { kind: entry.kind, path: entryPath, linkTarget: entry.linkTarget },
      });
    }

    const seen = new Map<string, number>();
    for (const cell of cells) {
      if (cell.state !== "deployed") continue;
      const def = targets.find((target) => target.def.id === cell.targetId)!.def;
      for (const harness of def.harnesses) seen.set(harness, (seen.get(harness) ?? 0) + 1);
    }
    rows.push({
      skill,
      inBucket,
      cells,
      harnesses: [...seen.keys()],
      duplicateHarnesses: [...seen].filter(([, count]) => count > 1).map(([harness]) => harness),
    });
  }

  return { rows, actions: [...removes, ...updates, ...creates], conflicts };
}
