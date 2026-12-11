import type { ActionData, CellState, ConflictData, EntryKind } from "../shared/rpc.ts";
import { HARNESSES, targetById } from "../shared/targets.ts";

/** Korean UI strings live here so the screen can be localized later in one place. */

/** How much something asks for attention; each tone is one theme color. */
export type Tone = "muted" | "accent" | "success" | "warning" | "danger";

/** Lucide icon and tone of each cell state. Only states that need the user are colored loudly. */
export const STATE_MARK: Record<CellState, { icon: string; tone: Tone }> = {
  deployed: { icon: "Check", tone: "success" },
  off: { icon: "Circle", tone: "muted" },
  missing: { icon: "Plus", tone: "accent" },
  outdated: { icon: "RefreshCw", tone: "accent" },
  drifted: { icon: "TriangleAlert", tone: "warning" },
  leftover: { icon: "Minus", tone: "warning" },
  broken: { icon: "CircleAlert", tone: "danger" },
  foreign: { icon: "Ghost", tone: "warning" },
};

export const STATE_LABEL: Record<CellState, string> = {
  deployed: "배포됨",
  off: "꺼짐",
  missing: "배포 예정 (적용 필요)",
  outdated: "업데이트 예정 (적용 필요)",
  drifted: "복사본 수정됨 (충돌)",
  leftover: "제거 예정 (적용 필요)",
  broken: "깨진 링크",
  foreign: "버킷이 관리하지 않음",
};

export const CONFLICT_LABEL: Record<ConflictData["reason"], string> = {
  occupied: "다른 폴더나 링크가 이미 그 자리에 있음",
  "not-in-bucket": "버킷에 없는 스킬",
  "broken-foreign": "버킷 밖을 가리키는 깨진 링크가 있음",
  drifted: "복사본이 로컬에서 수정되어 자동으로 덮어쓰거나 지울 수 없음",
};

export const ACTION_META: Record<ActionData["kind"], { icon: string; tone: Tone; label: string }> = {
  "create-link": { icon: "Plus", tone: "accent", label: "링크 생성" },
  "remove-link": { icon: "Minus", tone: "warning", label: "링크 제거" },
  "create-copy": { icon: "Copy", tone: "accent", label: "복사 배포" },
  "update-copy": { icon: "RefreshCw", tone: "accent", label: "복사본 갱신" },
  "remove-copy": { icon: "Minus", tone: "warning", label: "복사본 제거" },
};

export function isCopyKind(kind: EntryKind): boolean {
  return kind === "copy-bucket" || kind === "copy-stale" || kind === "copy-drifted";
}

export function harnessLabel(id: string): string {
  return HARNESSES.find((harness) => harness.id === id)?.label ?? id;
}

export function harnessList(ids: string[]): string {
  return ids.map(harnessLabel).join(", ");
}

/** Names while they are few, a count where a row would otherwise be all names. */
export function harnessSummary(ids: string[]): string {
  return ids.length <= 3 ? harnessList(ids) : `${ids.length}개 하네스`;
}

/** `.claude/skills` is shown as `.claude`. */
export function shortPath(path: string): string {
  return path.replace(/\/skills$/, "");
}

/** Target ids are stable catalog ids; their paths come from the shared catalog. */
export function targetLabel(id: string): string {
  return shortPath(targetById(id)?.path ?? id);
}

/** `src:owner/repo/sub` is shown as `repo/sub`. */
export function groupTitle(id: string): string {
  return id.replace(/^src:[^/]+\//, "");
}
