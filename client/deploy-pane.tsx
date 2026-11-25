import { ScrollView } from "@getpaseo/plugin/client/ui";
import { useState, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import type { CellData, GroupView, InboxItem, MatrixData, RowData, Scope } from "../shared/rpc.ts";
import type { CollectIntent } from "./collect-dialog.tsx";
import { targetById } from "../shared/targets.ts";
import { DropZone, type DragPayload } from "./drag.tsx";
import { STATE_GLYPH, STATE_LABEL, harnessList } from "./labels.ts";
import { Button, Dropdown, HintPressable, useRememberedFlag, useRememberedSet, type Styles } from "./ui.tsx";

export interface ScopeOption {
  key: string;
  label: string;
  hint?: string;
  scope: Scope;
}

const shortPath = (path: string) => path.replace(/\/skills$/, "");
const groupTitle = (id: string) => id.replace(/^src:[^/]+\//, "");

/**
 * What one scope deploys: groups and skills dropped here, each with a chip per target folder
 * showing what is really on disk. Dropping uses the scope's default folders.
 */
export function DeployPane({
  styles,
  matrix,
  scopeKey,
  scopeOptions,
  onScopeChange,
  advanced,
  onAdvancedChange,
  pending,
  onApply,
  onDrop,
  onToggleDefault,
  onToggleSkill,
  onToggleGroup,
  onRemove,
  onReturnToBucket,
  onCollect,
  error,
}: {
  styles: Styles;
  matrix: MatrixData | undefined;
  scopeKey: string;
  /** Absent when the scope is fixed, as in a workspace panel. */
  scopeOptions?: ScopeOption[];
  onScopeChange(key: string): void;
  advanced: boolean;
  onAdvancedChange(value: boolean): void;
  pending: number;
  onApply(): void;
  onDrop(payload: DragPayload): void;
  onToggleDefault(targetId: string): void;
  onToggleSkill(row: RowData, cell: CellData): void;
  onToggleGroup(group: string, targetId: string, on: boolean): void;
  onRemove(item: { skill?: string; group?: string }): void;
  /** Take these group and skill deployments out of the scope; the skills stay in the bucket. */
  onReturnToBucket(items: { skill?: string; group?: string }[]): void;
  /** Collect or adopt skills detected in this scope's folders. */
  onCollect(items: InboxItem[], intent: CollectIntent): void;
  error?: string;
}) {
  const [open, setOpen] = useRememberedSet("deploy-open");
  const toggle = (key: string) => {
    const next = new Set(open);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setOpen(next);
  };

  const rowsBySkill = new Map((matrix?.rows ?? []).map((row) => [row.skill, row]));
  const byId = new Map((matrix?.groups ?? []).map((group) => [group.name, group]));
  const declaredGroups = (matrix?.groups ?? []).filter((group) => group.cells.some((cell) => cell.desired));
  const leaving = (matrix?.rows ?? []).filter(
    (row) => !row.cells.some((cell) => cell.desired) && row.cells.some((cell) => cell.state === "leftover" || cell.state === "broken"),
  );
  const detected = matrix?.inbox ?? [];
  const tree = buildSourceTree(matrix?.rows ?? [], matrix?.groups ?? []);
  // The user's own groups mix sources, so they are listed on their own below the source tree.
  const ownGroups = declaredGroups.filter((group) => group.kind === "user" && !group.parent);
  const listedCount = tree.reduce((sum, section) => sum + section.total, 0);
  const deployedCount = tree.reduce((sum, section) => sum + section.deployed, 0);
  // Source sections start open; a click folds one away.
  const [folded, setFolded] = useRememberedSet("deploy-folded");
  const fold = (key: string) => {
    const next = new Set(folded);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setFolded(next);
  };

  /** Targets an ancestor group turns on, shown as inherited on a subgroup. */
  const inherited = (group: GroupView) => {
    const out = new Set<string>();
    let parent = group.parent ? byId.get(group.parent) : undefined;
    while (parent) {
      for (const cell of parent.cells) if (cell.desired) out.add(cell.targetId);
      parent = parent.parent ? byId.get(parent.parent) : undefined;
    }
    return out;
  };

  const skillRow = (row: RowData, depth: number, key: string, removable: boolean): ReactNode => (
    <View key={key}>
      <SkillDeployRow
        styles={styles}
        row={row}
        depth={depth}
        open={open.has(key)}
        onExpand={() => toggle(key)}
        onToggle={(cell) => onToggleSkill(row, cell)}
        onRemove={removable ? () => onRemove({ skill: row.skill }) : undefined}
      />
      {open.has(key) ? <EntryDetails styles={styles} row={row} depth={depth} /> : null}
    </View>
  );

  return (
    <View style={{ flex: 1, gap: 8 }}>
      <View style={[styles.row, { justifyContent: "space-between" as const, zIndex: 5 }]}>
        <View style={styles.row}>
          <Text style={styles.heading}>배포</Text>
          {scopeOptions ? (
            <Dropdown
              styles={styles}
              accessibilityLabel="배포 범위"
              value={scopeKey}
              options={scopeOptions.map((option) => ({ value: option.key, label: option.label, hint: option.hint }))}
              onChange={onScopeChange}
            />
          ) : null}
        </View>
        <View style={styles.row}>
          <Button styles={styles} label={advanced ? "기본 경로만" : "고급 경로"} onPress={() => onAdvancedChange(!advanced)} />
          <Button styles={styles} primary label={pending ? `적용 (${pending})` : "적용"} disabled={!pending} onPress={onApply} />
        </View>
      </View>

      {matrix ? (
        <View style={[styles.row, { gap: 6, zIndex: 4 }]}>
          <Text style={styles.muted}>놓으면 배포될 경로</Text>
          {matrix.targets.map((target) => {
            const on = matrix.defaults.includes(target.id);
            return (
              <HintPressable
                key={target.id}
                styles={styles}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: on }}
                accessibilityLabel={`${target.path} 기본 경로`}
                hint={`읽는 하네스: ${harnessList(target.harnesses)}`}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 4,
                  paddingHorizontal: 8,
                  paddingVertical: 3,
                  borderRadius: 6,
                  borderWidth: 1,
                  borderColor: on ? styles.colors.accent : styles.colors.border,
                }}
                onPress={() => onToggleDefault(target.id)}
              >
                <Text style={{ fontSize: 12, color: on ? styles.colors.accent : styles.colors.foregroundMuted }}>{on ? "✓" : "＋"}</Text>
                <Text style={{ fontSize: 12, color: on ? styles.colors.foreground : styles.colors.foregroundMuted }}>{shortPath(target.path)}</Text>
              </HintPressable>
            );
          })}
        </View>
      ) : null}
      {matrix ? <Text style={styles.muted}>{matrix.base}</Text> : null}
      {error ? <Text style={styles.danger}>{error}</Text> : null}

      <DropZone id="deploy" styles={styles} onDrop={onDrop} style={{ flex: 1, borderRadius: 10, borderWidth: 1, borderColor: styles.colors.border, borderStyle: "dashed" as const }}>
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 8, gap: 2, paddingBottom: 24 }}>
          {matrix && !tree.length && !ownGroups.length && !leaving.length && !detected.length ? (
            <Text style={[styles.muted, { padding: 16, textAlign: "center" as const }]}>
              왼쪽 버킷에서 스킬이나 그룹을 여기로 끌어다 놓거나 → 버튼을 누르세요.
            </Text>
          ) : null}

          {tree.length ? <Section styles={styles} label={`배포 ${deployedCount}/${listedCount}`} /> : null}
          {tree.map((section) => {
            const key = `src:${section.id}`;
            const isOpen = !folded.has(key);
            return (
              <View key={key}>
                <SourceHeader
                  styles={styles}
                  icon={section.id ? "🔗" : "·"}
                  label={section.label}
                  count={section.total}
                  deployed={section.deployed}
                  group={section.group}
                  inherited={new Set()}
                  open={isOpen}
                  onPress={() => fold(key)}
                  onToggleGroup={(targetId, on) => section.group && onToggleGroup(section.group.name, targetId, on)}
                  onReturn={() => onReturnToBucket(returnItems(section))}
                />
                {isOpen
                  ? [
                      ...section.rows.map((row) => skillRow(row, 1, `s:${row.skill}`, isDirect(row))),
                      ...section.subs.map((sub) => {
                        const subKey = `${key}/${sub.label}`;
                        const subOpen = !folded.has(subKey);
                        return (
                          <View key={subKey}>
                            <SourceHeader
                              styles={styles}
                              icon="📁"
                              label={sub.label}
                              count={sub.rows.length}
                              deployed={sub.rows.filter(isDeployed).length}
                              group={sub.group}
                              inherited={sub.group ? inherited(sub.group) : new Set()}
                              depth={1}
                              open={subOpen}
                              onPress={() => fold(subKey)}
                              onToggleGroup={(targetId, on) => sub.group && onToggleGroup(sub.group.name, targetId, on)}
                              onReturn={() => onReturnToBucket(returnItems({ ...section, rows: sub.rows, subs: [], group: sub.group }))}
                            />
                            {subOpen ? sub.rows.map((row) => skillRow(row, 2, `s:${row.skill}`, isDirect(row))) : null}
                          </View>
                        );
                      }),
                    ]
                  : null}
              </View>
            );
          })}

          {ownGroups.length ? <Section styles={styles} label="내 그룹" /> : null}
          {ownGroups.map((group) => {
            const key = `g:${group.name}`;
            const subgroups = (matrix?.groups ?? []).filter((child) => child.parent === group.name);
            const inSubgroups = new Set(subgroups.flatMap((child) => child.skills));
            return (
              <View key={key}>
                <GroupDeployRow
                  styles={styles}
                  group={group}
                  inherited={inherited(group)}
                  open={open.has(key)}
                  onExpand={() => toggle(key)}
                  onToggle={(targetId, on) => onToggleGroup(group.name, targetId, on)}
                  onRemove={() => onRemove({ group: group.name })}
                />
                {open.has(key)
                  ? [
                      ...subgroups.map((child) => (
                        <GroupDeployRow
                          key={`${key}:${child.name}`}
                          styles={styles}
                          group={child}
                          depth={1}
                          inherited={inherited(child)}
                          open={false}
                          onExpand={() => undefined}
                          onToggle={(targetId, on) => onToggleGroup(child.name, targetId, on)}
                        />
                      )),
                      ...group.skills
                        .filter((skill) => !inSubgroups.has(skill))
                        .map((skill) => rowsBySkill.get(skill))
                        .filter((row): row is RowData => Boolean(row))
                        .map((row) => skillRow(row, 1, `${key}:${row.skill}`, false)),
                    ]
                  : null}
              </View>
            );
          })}

          {detected.length ? <DetectedSection styles={styles} items={detected} onCollect={onCollect} /> : null}

          {leaving.length ? <Section styles={styles} label="제거 예정 (적용하면 링크를 지움)" /> : null}
          {leaving.map((row) => skillRow(row, 0, `l:${row.skill}`, false))}

        </ScrollView>
      </DropZone>
    </View>
  );
}

/**
 * Skills in this scope's folders that the bucket does not manage. New ones can be collected
 * (copied into the bucket); ones the bucket already holds can be adopted (their places become
 * bucket links). Name clashes are only shown.
 */
function DetectedSection({
  styles,
  items,
  onCollect,
}: {
  styles: Styles;
  items: InboxItem[];
  onCollect(items: InboxItem[], intent: CollectIntent): void;
}) {
  const [open, setOpen] = useRememberedFlag("deploy-detected", true);
  const fresh = items.filter((item) => item.bucketMatch === "none");
  const held = items.filter((item) => item.bucketMatch === "same");
  return (
    <View style={{ gap: 4 }}>
      <View style={[styles.row, { justifyContent: "space-between" as const, paddingTop: 10 }]}>
        <Pressable accessibilityRole="button" accessibilityLabel="감지된 스킬 펼치기" onPress={() => setOpen(!open)}>
          <Text style={[styles.muted, { fontWeight: "600" as const }]}>
            {open ? "▾" : "▸"} 감지됨 · 버킷이 관리하지 않음 {items.length}
          </Text>
        </Pressable>
        <View style={styles.row}>
          {fresh.length ? <Button styles={styles} label={`새 스킬 모두 담기 (${fresh.length})`} onPress={() => onCollect(fresh, "copy")} /> : null}
          {held.length ? <Button styles={styles} label={`담긴 스킬 모두 인수… (${held.length})`} onPress={() => onCollect(held, "adopt")} /> : null}
        </View>
      </View>
      {open
        ? items.map((item) => (
            <View key={`${item.name}:${item.source}`} style={{ paddingVertical: 4, gap: 4 }}>
            <View style={[styles.row, { flexWrap: "nowrap" as const }]}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.text} numberOfLines={1}>
                  👻 {item.name}
                </Text>
                <Text style={item.bucketMatch === "different" ? styles.warning : styles.muted} numberOfLines={1}>
                  {item.bucketMatch === "none"
                    ? "버킷에 없음"
                    : item.bucketMatch === "same"
                      ? "버킷에 같은 내용 있음 · 인수하면 여기서 관리"
                      : "⚠️ 버킷의 같은 이름과 내용이 다름"}
                  {" · "}
                  {item.locations.some((location) => location.kind === "dir") ? "실제 폴더" : "다른 도구의 링크"}
                  {item.locations.length > 1 ? ` · ${item.locations.length}곳` : ""}
                  {item.otherVersions ? ` · ⚠️ 같은 이름의 다른 버전 ${item.otherVersions}개` : ""}
                </Text>
              </View>
              {item.bucketMatch === "none" ? <Button styles={styles} label="담기" onPress={() => onCollect([item], "copy")} /> : null}
              {item.bucketMatch === "same" ? <Button styles={styles} label="인수…" onPress={() => onCollect([item], "adopt")} /> : null}
            </View>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4, paddingLeft: 20 }}>
              {item.locations.map((location) => (
                <HintPressable
                  key={`${location.targetId}`}
                  styles={styles}
                  accessibilityLabel={shortPath(targetPathOf(location.targetId))}
                  hint={`${location.kind === "dir" ? "실제 폴더" : "다른 곳을 가리키는 링크"} · ${location.path}`}
                  style={{ flexDirection: "row", alignItems: "center", gap: 3, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6, borderWidth: 1, borderColor: styles.colors.border }}
                  onPress={() => undefined}
                >
                  <Text style={{ fontSize: 12 }}>👻</Text>
                  <Text style={[styles.muted, { fontSize: 11 }]}>{shortPath(targetPathOf(location.targetId))}</Text>
                </HintPressable>
              ))}
            </View>
            </View>
          ))
        : null}
    </View>
  );
}

/** Every one of the row's wanted folders is deployed. */
function isDeployed(row: RowData): boolean {
  const wanted = row.cells.filter((cell) => cell.desired);
  return wanted.length > 0 && wanted.every((cell) => cell.state === "deployed");
}

/** The row's own declaration asks for some folder (it can be taken out on its own). */
function isDirect(row: RowData): boolean {
  return row.cells.some((cell) => cell.direct);
}

/** A source group's own declaration turns on some folder in this scope. */
function isDeclared(group: GroupView | undefined): boolean {
  return Boolean(group?.cells.some((cell) => cell.desired));
}

interface SourceSection {
  /** Source group id, or "" for skills with no recorded source. */
  id: string;
  label: string;
  /** The repository's group, when it is deployed as a whole. */
  group?: GroupView;
  rows: RowData[];
  subs: { label: string; group?: GroupView; rows: RowData[] }[];
  total: number;
  deployed: number;
}

/**
 * Everything deployed in the scope by source: skills deployed one by one and skills deployed
 * through their repository or subfolder group, each listed once under the source it came from.
 * Skills with no recorded source come last together.
 */
function buildSourceTree(rows: RowData[], groups: GroupView[]): SourceSection[] {
  const rowsBySkill = new Map(rows.map((row) => [row.skill, row]));
  const sources = groups.filter((group) => group.kind === "source");
  const sections = new Map<string, SourceSection>();
  const section = (id: string, label: string) => {
    if (!sections.has(id)) sections.set(id, { id, label, rows: [], subs: [], total: 0, deployed: 0 });
    return sections.get(id)!;
  };
  const placed = new Set<string>();
  const place = (row: RowData) => {
    if (placed.has(row.skill)) return;
    placed.add(row.skill);
    const holders = sources.filter((group) => group.skills.includes(row.skill));
    const sub = holders.find((group) => group.parent);
    const rootId = sub?.parent ?? holders.find((group) => !group.parent)?.name;
    const target = rootId ? section(rootId, groupTitle(rootId)) : section("", "출처 모름");
    if (rootId) target.group = sources.find((group) => group.name === rootId);
    if (sub) {
      let entry = target.subs.find((value) => value.label === sub.label);
      if (!entry) target.subs.push((entry = { label: sub.label, group: sub, rows: [] }));
      entry.rows.push(row);
    } else {
      target.rows.push(row);
    }
    target.total++;
    if (isDeployed(row)) target.deployed++;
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
  return [...sections.values()].sort((a, b) => (a.id === "" ? 1 : b.id === "" ? -1 : a.label.localeCompare(b.label)));
}

/** What "back to bucket" takes out: the source's group declarations and its skills' own ones. */
function returnItems(section: SourceSection): { skill?: string; group?: string }[] {
  const groups = [section.group, ...section.subs.map((sub) => sub.group)].filter(isDeclared).map((group) => ({ group: group!.name }));
  const skills = [...section.rows, ...section.subs.flatMap((sub) => sub.rows)].filter(isDirect).map((row) => ({ skill: row.skill }));
  return [...groups, ...skills];
}

function SourceHeader({
  styles,
  icon,
  label,
  count,
  deployed,
  group,
  inherited,
  depth = 0,
  open,
  onPress,
  onToggleGroup,
  onReturn,
}: {
  styles: Styles;
  icon: string;
  label: string;
  count: number;
  deployed: number;
  /** Set when this source (or subfolder) is deployed as a group: its folder switches show here. */
  group?: GroupView;
  /** Folders an enclosing group already turns on. */
  inherited: Set<string>;
  depth?: number;
  open: boolean;
  onPress(): void;
  onToggleGroup(targetId: string, on: boolean): void;
  /** Take everything under this header out of the scope, back to bucket-only. */
  onReturn(): void;
}) {
  const total = group?.skills.length ?? count;
  return (
    <View style={{ paddingLeft: depth * 14, paddingVertical: 4, gap: 2 }}>
      <View style={[styles.row, { flexWrap: "nowrap" as const }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          accessibilityLabel={`${label} ${open ? "접기" : "펼치기"}`}
          style={{ flex: 1, minWidth: 140 }}
          onPress={onPress}
        >
          <Text style={styles.text} numberOfLines={1}>
            {open ? "▾" : "▸"} {icon} {label}{" "}
            <Text style={deployed === count ? styles.success : styles.muted}>
              {deployed}/{count}
            </Text>
          </Text>
          {group ? <Text style={styles.muted}>📦 그룹으로 배포됨 · 새로 담는 스킬도 자동 포함</Text> : null}
        </Pressable>
        {group ? (
          <ChipRow>
            {group.cells.map((cell) => {
              const fromParent = inherited.has(cell.targetId);
              const on = cell.desired || fromParent;
              const glyph = on ? (cell.deployed === total ? "✅" : "➕") : cell.deployed > 0 ? "◐" : "⬜";
              const state = cell.desired ? "켜짐" : fromParent ? "상위 그룹으로 켜짐" : "꺼짐";
              return (
                <Chip
                  key={cell.targetId}
                  styles={styles}
                  targetId={cell.targetId}
                  glyph={glyph}
                  label={`${shortPath(targetPathOf(cell.targetId))} ${cell.deployed}/${total}${fromParent && !cell.desired ? "↑" : ""}`}
                  state={`그룹 ${state}, 스킬 ${cell.deployed}/${total}개 배포됨`}
                  onPress={() => onToggleGroup(cell.targetId, !cell.desired)}
                />
              );
            })}
          </ChipRow>
        ) : null}
        <HintPressable
          styles={styles}
          accessibilityLabel={`${label} 버킷으로 되돌리기`}
          hint="이 출처의 배포를 이 범위에서 모두 빼고(그룹 배포 포함), 미리보기를 거쳐 링크를 지웁니다. 버킷에는 남습니다."
          style={{ paddingHorizontal: 8, paddingVertical: 2, borderRadius: 6, borderWidth: 1, borderColor: styles.colors.border }}
          onPress={onReturn}
        >
          <Text style={[styles.muted, { fontSize: 11 }]}>↩ 버킷으로</Text>
        </HintPressable>
      </View>
    </View>
  );
}

function Section({ styles, label }: { styles: Styles; label: string }) {
  return <Text style={[styles.muted, { paddingTop: 10, paddingBottom: 2, fontWeight: "600" as const }]}>{label}</Text>;
}

/** One folder's state for an item; hover shows the state and which harnesses read the folder. */
function Chip({
  styles,
  targetId,
  glyph,
  label,
  state,
  onPress,
}: {
  styles: Styles;
  targetId: string;
  glyph: string;
  label: string;
  state: string;
  onPress(): void;
}) {
  const harnesses = harnessList(targetById(targetId)?.harnesses ?? []);
  return (
    <HintPressable
      styles={styles}
      accessibilityLabel={label}
      hint={`${state} · 읽는 하네스: ${harnesses}`}
      style={{ flexDirection: "row", alignItems: "center", gap: 3, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6, borderWidth: 1, borderColor: styles.colors.border }}
      onPress={onPress}
    >
      <Text style={{ fontSize: 12 }}>{glyph}</Text>
      <Text style={[styles.muted, { fontSize: 11 }]}>{label}</Text>
    </HintPressable>
  );
}

/** Folder chips of one row: wrap onto more lines rather than squeeze the name beside them. */
function ChipRow({ children }: { children: ReactNode }) {
  return <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: 4, flexShrink: 1, maxWidth: "65%" }}>{children}</View>;
}

function RemoveButton({ styles, label, onPress }: { styles: Styles; label: string; onPress(): void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${label} 이 범위에서 빼기`} hitSlop={6} style={{ paddingHorizontal: 6 }} onPress={onPress}>
      <Text style={styles.muted}>✕</Text>
    </Pressable>
  );
}

function GroupDeployRow({
  styles,
  group,
  depth = 0,
  inherited,
  open,
  onExpand,
  onToggle,
  onRemove,
}: {
  styles: Styles;
  group: GroupView;
  depth?: number;
  inherited: Set<string>;
  open: boolean;
  onExpand(): void;
  onToggle(targetId: string, on: boolean): void;
  onRemove?(): void;
}) {
  const total = group.skills.length;
  const title = depth ? group.label : groupTitle(group.name);
  return (
    <View style={[styles.row, { flexWrap: "nowrap" as const, paddingLeft: depth * 14, paddingVertical: 4 }]}>
      <Pressable accessibilityRole="button" accessibilityLabel={`${title} 펼치기`} style={{ flex: 1, minWidth: 140 }} onPress={onExpand}>
        <Text style={styles.text} numberOfLines={1}>
          {depth ? "  " : open ? "▾ " : "▸ "}
          {group.kind === "source" ? (depth ? "📁" : "🔗") : "📦"} {title} <Text style={styles.muted}>{total}</Text>
        </Text>
      </Pressable>
      <ChipRow>
      {group.cells.map((cell) => {
        const fromParent = inherited.has(cell.targetId);
        const on = cell.desired || fromParent;
        const glyph = on ? (cell.deployed === total ? "✅" : "➕") : cell.deployed > 0 ? "◐" : "⬜";
        const state = cell.desired ? "켜짐" : fromParent ? "상위 그룹으로 켜짐" : "꺼짐";
        return (
          <Chip
            key={cell.targetId}
            styles={styles}
            targetId={cell.targetId}
            glyph={glyph}
            label={`${shortPath(targetPathOf(cell.targetId))} ${cell.deployed}/${total}${fromParent && !cell.desired ? "↑" : ""}`}
            state={`그룹 ${state}, 스킬 ${cell.deployed}/${total}개 배포됨`}
            onPress={() => onToggle(cell.targetId, !cell.desired)}
          />
        );
      })}
      </ChipRow>
      {onRemove ? <RemoveButton styles={styles} label={title} onPress={onRemove} /> : <View style={{ width: 22 }} />}
    </View>
  );
}

function SkillDeployRow({
  styles,
  row,
  depth,
  open,
  onExpand,
  onToggle,
  onRemove,
}: {
  styles: Styles;
  row: RowData;
  depth: number;
  open: boolean;
  onExpand(): void;
  onToggle(cell: CellData): void;
  onRemove?(): void;
}) {
  return (
    <View style={[styles.row, { flexWrap: "nowrap" as const, paddingLeft: depth * 14, paddingVertical: 3 }]}>
      <Pressable accessibilityRole="button" accessibilityLabel={`${row.skill} 상세 보기`} style={{ flex: 1, minWidth: 140 }} onPress={onExpand}>
        <Text style={styles.text} numberOfLines={1}>
          {depth ? "  " : ""}
          {row.inBucket ? "" : "👻 "}
          {row.skill}
        </Text>
        <Text style={row.duplicateHarnesses.length ? styles.warning : styles.muted} numberOfLines={1}>
          {row.harnesses.length ? `→ ${harnessList(row.harnesses)}` : "아직 아무 하네스도 못 봄"}
          {row.duplicateHarnesses.length ? ` · 중복: ${harnessList(row.duplicateHarnesses)}` : ""}
        </Text>
      </Pressable>
      <ChipRow>
      {row.cells.map((cell) => (
        <Chip
          key={cell.targetId}
          styles={styles}
          targetId={cell.targetId}
          glyph={STATE_GLYPH[cell.state]}
          label={`${shortPath(targetPathOf(cell.targetId))}${cell.viaGroups.length ? " 📦" : ""}`}
          state={`${STATE_LABEL[cell.state]}${cell.viaGroups.length ? ` (그룹: ${cell.viaGroups.map(groupTitle).join(", ")})` : ""}`}
          onPress={() => onToggle(cell)}
        />
      ))}
      </ChipRow>
      {onRemove ? <RemoveButton styles={styles} label={row.skill} onPress={onRemove} /> : <View style={{ width: 22 }} />}
    </View>
  );
}

function EntryDetails({ styles, row, depth }: { styles: Styles; row: RowData; depth: number }) {
  return (
    <View style={{ paddingLeft: depth * 14 + 14, paddingBottom: 6, gap: 2 }}>
      {row.description ? <Text style={styles.muted}>{row.description}</Text> : null}
      {row.cells.map((cell) => (
        <Text key={cell.targetId} style={styles.muted}>
          {STATE_GLYPH[cell.state]} {STATE_LABEL[cell.state]} · {cell.entry.path}
          {cell.entry.linkTarget ? ` → ${cell.entry.linkTarget}` : ""}
          {cell.viaGroups.length ? ` · 그룹: ${cell.viaGroups.map(groupTitle).join(", ")}` : ""}
        </Text>
      ))}
    </View>
  );
}

/** Target ids are stable catalog ids; their paths come from the shared catalog. */
function targetPathOf(id: string): string {
  return targetById(id)?.path ?? id;
}
