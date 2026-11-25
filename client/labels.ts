import type { CellState, ConflictData } from "../shared/rpc.ts";
import { HARNESSES } from "../shared/targets.ts";

/** Korean UI strings live here so the screen can be localized later in one place. */
export const STATE_GLYPH: Record<CellState, string> = {
  deployed: "✅",
  off: "⬜",
  missing: "➕",
  leftover: "➖",
  broken: "❌",
  foreign: "👻",
};

export const STATE_LABEL: Record<CellState, string> = {
  deployed: "배포됨",
  off: "꺼짐",
  missing: "배포 예정 (적용 필요)",
  leftover: "제거 예정 (적용 필요)",
  broken: "깨진 링크",
  foreign: "버킷이 관리하지 않음",
};

export const CONFLICT_LABEL: Record<ConflictData["reason"], string> = {
  occupied: "다른 폴더나 링크가 이미 그 자리에 있음",
  "not-in-bucket": "버킷에 없는 스킬",
  "broken-foreign": "버킷 밖을 가리키는 깨진 링크가 있음",
};

export function harnessLabel(id: string): string {
  return HARNESSES.find((harness) => harness.id === id)?.label ?? id;
}

export function harnessList(ids: string[]): string {
  return ids.map(harnessLabel).join(", ");
}
