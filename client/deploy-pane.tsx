import { ScrollView } from "@getpaseo/plugin/client/ui";
import { useState, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import type { CellData, GroupView, InboxItem, MatrixData, RowData, Scope } from "../shared/rpc.ts";
import { targetById } from "../shared/targets.ts";
import type { NameSet } from "../shared/types.ts";
import type { CollectIntent } from "./collect-dialog.tsx";
import {
  buildSourceTree,
  groupExternal,
  isDeclared,
  isDeployed,
  isDirect,
  releaseItems,
  rowStatus,
  sectionRows,
  type ExternalView,
} from "./deploy-state.ts";
import { DropZone, type DragPayload } from "./drag.tsx";
import { STATE_LABEL, STATE_MARK, groupTitle, harnessList, harnessSummary, isCopyKind, shortPath, targetLabel, type Tone } from "./labels.ts";
import {
  ACTION_WIDTH,
  Badge,
  Button,
  Chevron,
  CopyButton,
  Dropdown,
  ExpandAllButton,
  HintPressable,
  IconButton,
  IconLine,
  LoadingBlock,
  SearchInput,
  SectionHeader,
  ToneIcon,
  toneColor,
  useFolds,
  useRememberedFlag,
  type DropdownOption,
  type Styles,
} from "./ui.tsx";

export interface ScopeOption extends Omit<DropdownOption, "value"> {
  key: string;
  scope: Scope;
}

/** Above this many deployed skills, sources start folded so the list can be taken in at a glance. */
const OPEN_LIMIT = 30;
/** Detected skills beyond this start folded, so they do not push the deployment off the screen. */
const DETECTED_OPEN_LIMIT = 6;

/**
 * What one scope deploys: groups and skills dropped here, each with a chip per target folder
 * showing what is really on disk. Dropping uses the scope's default folders. What needs the user
 * comes first; changes waiting to be applied are announced by a bar that does not scroll away.
 */
export function DeployPane({
  styles,
  compact,
  matrix,
  scopeKey,
  scopeOptions,
  onScopeChange,
  advanced,
  onAdvancedChange,
  onApply,
  onDrop,
  onToggleDefault,
  onToggleMode,
  onToggleSkill,
  onToggleGroup,
  onRemove,
  onReturnToBucket,
  onCollect,
  error,
}: {
  styles: Styles;
  /** The bucket pane is above rather than beside this one. */
  compact: boolean;
  matrix: MatrixData | undefined;
  scopeKey: string;
  /** Absent when the scope is fixed, as in a workspace panel. */
  scopeOptions?: ScopeOption[];
  onScopeChange(key: string): void;
  advanced: boolean;
  onAdvancedChange(value: boolean): void;
  onApply(): void;
  onDrop(payload: DragPayload): void;
  onToggleDefault(targetId: string): void;
  onToggleMode(targetId: string, mode: "link" | "copy"): void;
  onToggleSkill(row: RowData, cell: CellData): void;
  onToggleGroup(group: string, targetId: string, on: boolean): void;
  onRemove(item: { skill?: string; group?: string }): void;
  /** Take these group and skill deployments out of the scope; the skills stay in the bucket. */
  onReturnToBucket(items: { skill?: string; group?: string }[]): void;
  /** Collect or adopt skills detected in this scope's folders. */
  onCollect(items: InboxItem[], intent: CollectIntent): void;
  error?: string;
}) {
  const [filter, setFilter] = useState("");
  const needle = filter.trim().toLowerCase();
  const has = (text: string | undefined) => Boolean(text?.toLowerCase().includes(needle));
  const rowMatches = (row: RowData) => !needle || has(row.skill) || has(row.description);

  const rows = matrix?.rows ?? [];
  const groups = matrix?.groups ?? [];
  const targetModes = new Map((matrix?.targets ?? []).map((target) => [target.id, target.mode]));
  const rowsBySkill = new Map(rows.map((row) => [row.skill, row]));
  const byId = new Map(groups.map((group) => [group.name, group]));

  // Naming a source keeps everything under it; otherwise only the matching skills stay.
  const tree = buildSourceTree(rows, groups)
    .map((section) => {
      if (!needle || has(section.id.replace(/^src:/, ""))) return section;
      return {
        ...section,
        rows: section.rows.filter(rowMatches),
        subs: section.subs
          .map((sub) => (has(sub.label) ? sub : { ...sub, rows: sub.rows.filter(rowMatches) }))
          .filter((sub) => sub.rows.length),
      };
    })
    .filter((section) => sectionRows(section).length);
  const treeRows = tree.flatMap(sectionRows);
  // The user's own groups mix sources, so they are listed on their own below the source tree.
  const ownGroups = groups.filter((group) => group.kind === "user" && !group.parent && declaredWithin(group, groups)).filter((group) => {
    return !needle || has(group.name) || group.skills.some((name) => rowsBySkill.has(name) && rowMatches(rowsBySkill.get(name)!));
  });
  const leaving = rows.filter(
    (row) =>
      !row.cells.some((cell) => cell.desired) &&
      row.cells.some((cell) => cell.state === "leftover" || cell.state === "broken" || cell.state === "drifted") &&
      rowMatches(row),
  );
  const detected = (matrix?.inbox ?? []).filter((item) => !needle || has(item.name));
  const external = groupExternal(matrix?.external ?? []).filter((item) => !needle || has(item.name) || has(item.owner));

  const details = useFolds("deploy-details", false);
  const sources = useFolds("deploy-sources", treeRows.length <= OPEN_LIMIT);
  const own = useFolds("deploy-own", false);
  const sourceKeys = tree.flatMap((section) => [`src:${section.id}`, ...section.subs.map((sub) => `src:${section.id}/${sub.label}`)]);
  const keysWithin = (group: GroupView): string[] => [
    `g:${group.name}`,
    ...groups.filter((child) => child.parent === group.name).flatMap(keysWithin),
  ];
  const ownKeys = ownGroups.flatMap(keysWithin);
  const allOpen = sourceKeys.every(sources.isOpen) && ownKeys.every(own.isOpen);
  const foldable = sourceKeys.length > 0 || ownGroups.length > 0;

  /** Targets an ancestor group turns on, shown as inherited on a subgroup. */
  const inherited = (group: GroupView): NameSet => {
    const out: NameSet = new Set();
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
        targetModes={targetModes}
        open={details.isOpen(key)}
        onExpand={() => details.toggle(key)}
        onToggle={(cell) => onToggleSkill(row, cell)}
        onRemove={removable ? () => onRemove({ skill: row.skill }) : undefined}
      />
      {details.isOpen(key) ? <EntryDetails styles={styles} row={row} depth={depth} /> : null}
    </View>
  );

  /** One of the user's groups with its subgroups and the skills listed on it directly. */
  const ownGroup = (group: GroupView, depth: number, matched: boolean): ReactNode => {
    const key = `g:${group.name}`;
    const named = matched || !needle || has(group.name);
    if (needle && !named && !group.skills.some((name) => rowsBySkill.has(name) && rowMatches(rowsBySkill.get(name)!))) return null;
    const open = Boolean(needle) || own.isOpen(key);
    const subgroups = groups.filter((child) => child.parent === group.name);
    const inSubgroups = new Set(subgroups.flatMap((child) => child.skills));
    const members = group.skills
      .filter((skill) => !inSubgroups.has(skill))
      .map((skill) => rowsBySkill.get(skill))
      .filter((row): row is RowData => Boolean(row) && (named || rowMatches(row!)));
    return (
      <View key={key}>
        <GroupDeployRow
          styles={styles}
          group={group}
          depth={depth}
          inherited={inherited(group)}
          targetModes={targetModes}
          rows={rowsBySkill}
          open={open}
          onExpand={() => own.toggle(key)}
          onToggle={(targetId, on) => onToggleGroup(group.name, targetId, on)}
          onRemove={isDeclared(group) ? () => onRemove({ group: group.name }) : undefined}
        />
        {open ? subgroups.map((child) => ownGroup(child, depth + 1, named && Boolean(needle))) : null}
        {open ? members.map((row) => skillRow(row, depth + 1, `${key}:${row.skill}`, false)) : null}
      </View>
    );
  };

  const empty = !tree.length && !ownGroups.length && !leaving.length && !detected.length;
  return (
    <View style={{ flex: 1, minHeight: 0, gap: 8 }}>
      <View style={[styles.row, { justifyContent: "space-between" as const }]}>
        <View style={[styles.line, { flexShrink: 1, minWidth: 0 }]}>
          <Text style={styles.heading}>배포</Text>
          {scopeOptions ? (
            <Dropdown
              styles={styles}
              accessibilityLabel="배포 범위"
              icon={scopeKey === "global" ? "Globe" : "Folder"}
              searchable
              searchPlaceholder="프로젝트 검색"
              value={scopeKey}
              options={scopeOptions.map(({ key, label, hint, badges }) => ({ value: key, label, hint, badges }))}
              onChange={onScopeChange}
            />
          ) : null}
        </View>
        <Button
          styles={styles}
          size="sm"
          variant="ghost"
          icon="SlidersHorizontal"
          label={advanced ? "기본 경로만" : "고급 경로"}
          onPress={() => onAdvancedChange(!advanced)}
        />
      </View>

      {matrix?.scope.kind === "project" ? (
        // Tells a worktree from the main checkout, which share a project's name.
        <View style={[styles.line, { gap: 6 }]}>
          <ToneIcon styles={styles} name="FolderOpen" size={13} />
          <Text style={[styles.muted, { flexShrink: 1 }]} numberOfLines={1} ellipsizeMode="middle">
            {matrix.base}
          </Text>
          <CopyButton styles={styles} text={matrix.base} label="기준 폴더 경로 복사" align="left" />
        </View>
      ) : null}

      {matrix ? (
        <View style={[styles.row, { gap: 6 }]}>
          <HintPressable
            styles={styles}
            accessibilityLabel="배포 경로"
            hint={`여기에 놓은 스킬이 기본 배포될 경로와 배포 방식(링크/복사)입니다. 기준 폴더: ${matrix.base}`}
          >
            <Text style={styles.muted}>배포 경로</Text>
          </HintPressable>
          {matrix.targets.map((target) => {
            const on = matrix.defaults.includes(target.id);
            const isCopy = target.mode === "copy";
            const nextMode = isCopy ? "link" : "copy";
            const custom = target.defaultMode !== undefined && target.mode !== target.defaultMode;
            return (
              <View
                key={target.id}
                style={{
                  flexDirection: "row" as const,
                  alignItems: "center" as const,
                  borderRadius: 6,
                  borderWidth: 1,
                  borderColor: on ? toneColor(styles, "accent") : styles.colors.border,
                  overflow: "hidden" as const,
                }}
              >
                <HintPressable
                  styles={styles}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: on }}
                  accessibilityLabel={`${target.path} 기본 경로`}
                  hint={`${on ? "기본 배포 경로 켜짐" : "기본 배포 경로 꺼짐"} · 읽는 하네스: ${harnessList(target.harnesses)}`}
                  style={{ flexDirection: "row" as const, alignItems: "center" as const, gap: 4, paddingHorizontal: 6, paddingVertical: 2 }}
                  onPress={() => onToggleDefault(target.id)}
                >
                  <ToneIcon styles={styles} name={on ? "Check" : "Plus"} tone={on ? "accent" : "muted"} size={11} />
                  <Text style={{ fontSize: 12, color: on ? styles.colors.foreground : styles.colors.foregroundMuted }}>{shortPath(target.path)}</Text>
                </HintPressable>
                <View style={{ width: 1, alignSelf: "stretch" as const, backgroundColor: styles.colors.border }} />
                <HintPressable
                  styles={styles}
                  accessibilityRole="button"
                  accessibilityLabel={`${target.path} 배포 방식 ${isCopy ? "복사" : "링크"}`}
                  hint={`현재 ${isCopy ? "복사 배포" : "링크 배포"}${custom ? " (사용자 설정)" : ""} · 클릭하면 ${nextMode === "copy" ? "복사" : "링크"} 방식으로 전환`}
                  align="right"
                  style={{
                    flexDirection: "row" as const,
                    alignItems: "center" as const,
                    gap: 3,
                    paddingHorizontal: 6,
                    paddingVertical: 2,
                    backgroundColor: isCopy ? styles.colors.surface1 : undefined,
                  }}
                  onPress={() => onToggleMode(target.id, nextMode)}
                >
                  <ToneIcon styles={styles} name={isCopy ? "Copy" : "Link2"} tone={isCopy || custom ? "accent" : "muted"} size={10} />
                  <Text style={{ fontSize: 11, color: isCopy || custom ? styles.colors.foreground : styles.colors.foregroundMuted }}>
                    {isCopy ? "복사" : "링크"}
                  </Text>
                </HintPressable>
              </View>
            );
          })}
        </View>
      ) : null}

      <View style={styles.line}>
        <SearchInput styles={styles} value={filter} onChange={setFilter} placeholder="배포된 스킬, 저장소, 그룹 검색" accessibilityLabel="배포 검색" />
        {foldable ? (
          <ExpandAllButton
            styles={styles}
            expanded={allOpen}
            disabled={Boolean(needle)}
            onPress={() => {
              sources.setAll(sourceKeys, !allOpen);
              own.setAll(ownKeys, !allOpen);
            }}
          />
        ) : null}
      </View>
      {error ? <Text style={styles.danger}>{error}</Text> : null}

      <DropZone
        id="deploy"
        styles={styles}
        onDrop={onDrop}
        style={{ flex: 1, minHeight: 0, borderRadius: 10, borderWidth: 1, borderColor: styles.colors.border, overflow: "hidden" }}
      >
        {!matrix ? (
          error ? null : <LoadingBlock />
        ) : (
          <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 8, gap: 1, paddingBottom: 24 }} nestedScrollEnabled>
            {empty ? (
              <Text style={[styles.muted, { padding: 24, textAlign: "center" as const }]}>
                {needle
                  ? `"${filter.trim()}"와 일치하는 배포가 없습니다.`
                  : `${compact ? "위" : "왼쪽"} 버킷에서 스킬이나 그룹을 여기로 끌어다 놓거나 ${compact ? "아래" : "오른쪽"} 화살표 버튼을 누르세요.`}
              </Text>
            ) : null}

            {leaving.length ? <SectionHeader styles={styles} label="제거 예정 · 적용하면 배포를 지움" count={leaving.length} tone="warning" /> : null}
            {leaving.map((row) => skillRow(row, 0, `l:${row.skill}`, false))}

            {detected.length ? <DetectedSection styles={styles} items={detected} forceOpen={Boolean(needle)} onCollect={onCollect} /> : null}

            {tree.length ? <SectionHeader styles={styles} label="출처별 배포" count={`${treeRows.filter(isDeployed).length}/${treeRows.length}`} /> : null}
            {tree.map((section) => {
              const key = `src:${section.id}`;
              const open = Boolean(needle) || sources.isOpen(key);
              return (
                <View key={key}>
                  <SourceHeader
                    styles={styles}
                    icon={section.id ? "GitBranch" : "CircleHelp"}
                    label={section.id ? groupTitle(section.id) : "출처 모름"}
                    rows={sectionRows(section)}
                    group={section.group}
                    inherited={new Set()}
                    targetModes={targetModes}
                    open={open}
                    onPress={() => sources.toggle(key)}
                    onToggleGroup={(targetId, on) => section.group && onToggleGroup(section.group.name, targetId, on)}
                    // A search hides rows; releasing must not take out only, or more than, what is seen.
                    onRelease={needle ? undefined : () => onReturnToBucket(releaseItems(section))}
                  />
                  {open ? section.rows.map((row) => skillRow(row, 1, `s:${row.skill}`, isDirect(row))) : null}
                  {open
                    ? section.subs.map((sub) => {
                        const subKey = `${key}/${sub.label}`;
                        const subOpen = Boolean(needle) || sources.isOpen(subKey);
                        return (
                          <View key={subKey}>
                            <SourceHeader
                              styles={styles}
                              icon="Folder"
                              label={sub.label}
                              rows={sub.rows}
                              group={sub.group}
                              inherited={sub.group ? inherited(sub.group) : new Set()}
                              targetModes={targetModes}
                              depth={1}
                              open={subOpen}
                              onPress={() => sources.toggle(subKey)}
                              onToggleGroup={(targetId, on) => sub.group && onToggleGroup(sub.group.name, targetId, on)}
                              onRelease={needle ? undefined : () => onReturnToBucket(releaseItems({ ...section, rows: sub.rows, subs: [], group: sub.group }))}
                            />
                            {subOpen ? sub.rows.map((row) => skillRow(row, 2, `s:${row.skill}`, isDirect(row))) : null}
                          </View>
                        );
                      })
                    : null}
                </View>
              );
            })}

            {ownGroups.length ? <SectionHeader styles={styles} label="내 그룹" count={ownGroups.length} /> : null}
            {ownGroups.map((group) => ownGroup(group, 0, false))}

            {external.length ? <ExternalSection styles={styles} items={external} forceOpen={Boolean(needle)} /> : null}
          </ScrollView>
        )}
      </DropZone>

      {matrix && (matrix.pendingCount || matrix.conflictCount) ? <ApplyBar styles={styles} matrix={matrix} onApply={onApply} /> : null}
    </View>
  );
}

/** The group or one of its subgroups is deployed here, so it is listed. */
function declaredWithin(group: GroupView, groups: GroupView[]): boolean {
  return isDeclared(group) || groups.some((child) => child.parent === group.name && declaredWithin(child, groups));
}

/** Declared but not yet on disk: says so until it is applied. */
function ApplyBar({ styles, matrix, onApply }: { styles: Styles; matrix: MatrixData; onApply(): void }) {
  const tone: Tone = matrix.pendingCount ? "accent" : "warning";
  return (
    <View
      style={[
        styles.line,
        {
          paddingHorizontal: 12,
          paddingVertical: 8,
          borderRadius: 10,
          borderWidth: 1,
          borderColor: toneColor(styles, tone),
          backgroundColor: styles.colors.surface1,
        },
      ]}
    >
      <ToneIcon styles={styles} name="CircleAlert" tone={tone} size={16} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={[styles.text, { fontWeight: "600" as const }]} numberOfLines={1}>
          {matrix.pendingCount ? `${matrix.pendingCount}개 변경 대기 중` : "적용할 변경 없음"}
        </Text>
        {matrix.conflictCount ? (
          <Text style={styles.warning} numberOfLines={1}>
            충돌 {matrix.conflictCount}개는 적용되지 않습니다
          </Text>
        ) : null}
      </View>
      <Button
        styles={styles}
        variant={matrix.pendingCount ? "primary" : "default"}
        label={matrix.pendingCount ? "미리보기 및 적용" : "충돌 보기"}
        onPress={onApply}
      />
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
  forceOpen,
  onCollect,
}: {
  styles: Styles;
  items: InboxItem[];
  forceOpen: boolean;
  onCollect(items: InboxItem[], intent: CollectIntent): void;
}) {
  const [remembered, setOpen] = useRememberedFlag("deploy-detected", items.length <= DETECTED_OPEN_LIMIT);
  const open = forceOpen || remembered;
  const fresh = items.filter((item) => item.bucketMatch === "none");
  const held = items.filter((item) => item.bucketMatch === "same");
  return (
    <View style={{ gap: 2 }}>
      <SectionHeader
        styles={styles}
        label="감지됨 · 버킷이 관리하지 않음"
        count={items.length}
        tone="accent"
        open={open}
        onPress={() => setOpen(!open)}
        trailing={
          <View style={[styles.row, { gap: 4 }]}>
            {fresh.length ? <Button styles={styles} size="sm" label={`새 스킬 모두 담기 (${fresh.length})`} onPress={() => onCollect(fresh, "copy")} /> : null}
            {held.length ? <Button styles={styles} size="sm" label={`담긴 스킬 모두 인수… (${held.length})`} onPress={() => onCollect(held, "adopt")} /> : null}
          </View>
        }
      />
      {open ? items.map((item) => <DetectedRow key={`${item.name}:${item.source}`} styles={styles} item={item} onCollect={onCollect} />) : null}
    </View>
  );
}

function DetectedRow({ styles, item, onCollect }: { styles: Styles; item: InboxItem; onCollect(items: InboxItem[], intent: CollectIntent): void }) {
  const clash = item.bucketMatch === "different";
  const match = { none: "버킷에 없음", same: "버킷에 같은 내용 있음 · 인수하면 여기서 관리", different: "버킷의 같은 이름과 내용이 다름" }[item.bucketMatch];
  return (
    <View style={[styles.line, { paddingVertical: 4 }]}>
      <ToneIcon styles={styles} name={clash ? "CircleAlert" : "Ghost"} tone={clash ? "warning" : "muted"} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={styles.text} numberOfLines={1}>
          {item.name}
        </Text>
        <Text style={clash ? styles.warning : styles.muted} numberOfLines={1}>
          {match}
          {item.otherVersions ? ` · 같은 이름의 다른 버전 ${item.otherVersions}개` : ""}
        </Text>
      </View>
      <ChipRow>
        {item.locations.map((location) => (
          <HintPressable
            key={location.targetId + location.path}
            styles={styles}
            accessibilityLabel={targetLabel(location.targetId)}
            hint={`${location.kind === "dir" ? "실제 폴더" : "다른 곳을 가리키는 링크"} · ${location.path}`}
            align="right"
            style={chipStyle(styles, "muted")}
          >
            <ToneIcon styles={styles} name={location.kind === "dir" ? "Folder" : "Link2"} size={11} />
            <Text style={[styles.muted, { fontSize: 11 }]}>{targetLabel(location.targetId)}</Text>
          </HintPressable>
        ))}
      </ChipRow>
      {item.bucketMatch === "none" ? <Button styles={styles} size="sm" label="담기" accessibilityLabel={`${item.name} 담기`} onPress={() => onCollect([item], "copy")} /> : null}
      {item.bucketMatch === "same" ? <Button styles={styles} size="sm" label="인수…" accessibilityLabel={`${item.name} 인수`} onPress={() => onCollect([item], "adopt")} /> : null}
    </View>
  );
}

/** Skills another system keeps in these folders (Paseo, claude.ai). Shown, never touched. */
function ExternalSection({ styles, items, forceOpen }: { styles: Styles; items: ExternalView[]; forceOpen: boolean }) {
  const [remembered, setOpen] = useRememberedFlag("deploy-external", false);
  const open = forceOpen || remembered;
  return (
    <View>
      <SectionHeader styles={styles} label={`외부 관리 (${items.length})`} open={open} onPress={() => setOpen(!open)} />
      {open
        ? items.map((item) => (
            <View key={`${item.owner}:${item.name}`} style={[styles.line, { paddingVertical: 3, paddingLeft: 20 }]}>
              <ToneIcon styles={styles} name="Lock" size={12} />
              <Text style={[styles.muted, { flexShrink: 1, fontSize: 13 }]} numberOfLines={1}>
                {item.name}
              </Text>
              <Badge styles={styles} label={item.owner === "hidden" ? "숨김 폴더" : item.owner} />
              <Text style={[styles.muted, { flex: 1, minWidth: 0, textAlign: "right" as const }]} numberOfLines={1}>
                {item.targetIds.map(targetLabel).join(", ")}
              </Text>
            </View>
          ))
        : null}
    </View>
  );
}

/** Waiting and troubled skills under a header, so a folded one still shows them. */
function AttentionBadges({ styles, rows }: { styles: Styles; rows: RowData[] }) {
  const waiting = rows.filter((row) => rowStatus(row) === "pending").length;
  const trouble = rows.filter((row) => rowStatus(row) === "problem").length;
  return (
    <>
      {waiting ? <Badge styles={styles} label={`대기 ${waiting}`} tone="accent" /> : null}
      {trouble ? <Badge styles={styles} label={`확인 필요 ${trouble}`} tone="danger" icon="CircleAlert" /> : null}
    </>
  );
}

function SourceHeader({
  styles,
  icon,
  label,
  rows,
  group,
  inherited,
  targetModes,
  depth = 0,
  open,
  onPress,
  onToggleGroup,
  onRelease,
}: {
  styles: Styles;
  icon: string;
  label: string;
  rows: RowData[];
  /** Set when this source (or subfolder) is deployed as a group: its folder switches show here. */
  group?: GroupView;
  /** Folders an enclosing group already turns on. */
  inherited: NameSet;
  targetModes: Map<string, "link" | "copy">;
  depth?: number;
  open: boolean;
  onPress(): void;
  onToggleGroup(targetId: string, on: boolean): void;
  /** Take everything under this header out of the scope; the skills stay in the bucket. */
  onRelease?(): void;
}) {
  const deployed = rows.filter(isDeployed).length;
  return (
    <View style={[styles.line, { gap: 6, paddingLeft: depth * 16, paddingVertical: 3 }]}>
      <HintPressable
        styles={styles}
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`${label} ${open ? "접기" : "펼치기"}`}
        hint={group ? "그룹으로 배포됨 · 새로 담는 스킬도 자동으로 포함됩니다" : ""}
        style={[styles.line, { flex: 1, minWidth: 120, gap: 6, paddingVertical: 2, borderRadius: 6 }]}
        onPress={onPress}
      >
        <Chevron styles={styles} open={open} />
        <ToneIcon styles={styles} name={icon} />
        <Text style={[styles.text, { flexShrink: 1, fontWeight: depth ? "400" : "600" }]} numberOfLines={1}>
          {label}
        </Text>
        <Badge styles={styles} label={`${deployed}/${rows.length}`} tone={deployed === rows.length ? "success" : "muted"} icon={group ? "Layers" : undefined} />
        <AttentionBadges styles={styles} rows={rows} />
      </HintPressable>
      {group ? <GroupChips styles={styles} group={group} inherited={inherited} targetModes={targetModes} onToggle={onToggleGroup} /> : null}
      {onRelease ? (
        <IconButton
          styles={styles}
          icon="Undo2"
          label={`${label} 이 범위에서 해제`}
          hint="이 출처의 배포를 이 범위에서 모두 해제합니다(그룹 배포 포함). 미리보기를 거쳐 링크만 지우고, 스킬은 버킷에 남습니다."
          onPress={onRelease}
        />
      ) : (
        <ActionSpace />
      )}
    </View>
  );
}

/** Keeps the action column where a row has no action. */
function ActionSpace() {
  return <View style={{ width: ACTION_WIDTH, flexShrink: 0 }} />;
}

/** A group's switch per folder, with how many of its skills are there. */
function GroupChips({
  styles,
  group,
  inherited,
  targetModes,
  onToggle,
}: {
  styles: Styles;
  group: GroupView;
  inherited: NameSet;
  targetModes: Map<string, "link" | "copy">;
  onToggle(targetId: string, on: boolean): void;
}) {
  const total = group.skills.length;
  return (
    <ChipRow>
      {group.cells.map((cell) => {
        const fromParent = inherited.has(cell.targetId);
        const on = cell.desired || fromParent;
        const complete = cell.deployed === total;
        const mark = on
          ? complete
            ? { icon: "Check", tone: "success" as const }
            : { icon: "Plus", tone: "accent" as const }
          : { icon: cell.deployed ? "CircleDot" : "Circle", tone: "muted" as const };
        const state = cell.desired ? "켜짐" : fromParent ? "상위 그룹으로 켜짐" : "꺼짐";
        return (
          <Chip
            key={cell.targetId}
            styles={styles}
            targetId={cell.targetId}
            mode={targetModes.get(cell.targetId)}
            icon={mark.icon}
            tone={mark.tone}
            label={`${targetLabel(cell.targetId)} ${cell.deployed}/${total}`}
            trailing={fromParent && !cell.desired ? "ArrowUp" : undefined}
            state={`그룹 ${state}, 스킬 ${cell.deployed}/${total}개 배포됨`}
            onPress={() => onToggle(cell.targetId, !cell.desired)}
          />
        );
      })}
    </ChipRow>
  );
}

/** Quiet unless it asks for something: only then the frame takes the tone's color. */
function chipStyle(styles: Styles, tone: Tone) {
  const quiet = tone === "muted" || tone === "success";
  return {
    flexDirection: "row" as const,
    alignItems: "center" as const,
    gap: 4,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: quiet ? styles.colors.border : toneColor(styles, tone),
    backgroundColor: tone === "success" ? styles.colors.surface1 : undefined,
  };
}

/** One folder's state for an item; hover shows the state and which harnesses read the folder. */
function Chip({
  styles,
  targetId,
  mode,
  icon,
  tone,
  label,
  trailing,
  state,
  onPress,
}: {
  styles: Styles;
  targetId: string;
  mode?: "link" | "copy";
  icon: string;
  tone: Tone;
  label: string;
  /** A second, small icon: how the state came about. */
  trailing?: string;
  state: string;
  onPress(): void;
}) {
  const def = targetById(targetId);
  const effectiveMode = mode ?? def?.mode ?? "link";
  const harnesses = harnessList(def?.harnesses ?? []);
  const loud = tone === "accent" || tone === "warning" || tone === "danger";
  return (
    <HintPressable
      styles={styles}
      accessibilityLabel={label}
      hint={`${state} · 읽는 하네스: ${harnesses}${effectiveMode === "copy" ? " · 복사 배포" : " · 링크 배포"}`}
      align="right"
      style={chipStyle(styles, tone)}
      onPress={onPress}
    >
      <ToneIcon styles={styles} name={icon} tone={tone} size={icon === "Circle" ? 8 : 11} />
      <Text style={{ fontSize: 11, color: loud || tone === "success" ? styles.colors.foreground : styles.colors.foregroundMuted }}>{label}</Text>
      {trailing ? <ToneIcon styles={styles} name={trailing} size={10} /> : null}
    </HintPressable>
  );
}

/** Folder chips of one row: wrap onto more lines rather than squeeze the name beside them. */
function ChipRow({ children }: { children: ReactNode }) {
  return <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: 4, flexShrink: 1, maxWidth: "65%" }}>{children}</View>;
}

function GroupDeployRow({
  styles,
  group,
  depth,
  inherited,
  targetModes,
  rows,
  open,
  onExpand,
  onToggle,
  onRemove,
}: {
  styles: Styles;
  group: GroupView;
  depth: number;
  inherited: NameSet;
  targetModes: Map<string, "link" | "copy">;
  rows: Map<string, RowData>;
  open: boolean;
  onExpand(): void;
  onToggle(targetId: string, on: boolean): void;
  onRemove?(): void;
}) {
  const title = depth ? group.label : group.name;
  const members = group.skills.map((skill) => rows.get(skill)).filter((row): row is RowData => Boolean(row));
  const deployed = members.filter(isDeployed).length;
  return (
    <View style={[styles.line, { gap: 6, paddingLeft: depth * 16, paddingVertical: 3 }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`${title} ${open ? "접기" : "펼치기"}`}
        style={[styles.line, { flex: 1, minWidth: 120, gap: 6 }]}
        onPress={onExpand}
      >
        <Chevron styles={styles} open={open} />
        <ToneIcon styles={styles} name="Layers" />
        <Text style={[styles.text, { flexShrink: 1, fontWeight: depth ? "400" : "600" }]} numberOfLines={1}>
          {title}
        </Text>
        <Badge styles={styles} label={`${deployed}/${members.length}`} tone={members.length && deployed === members.length ? "success" : "muted"} />
        <AttentionBadges styles={styles} rows={members} />
      </Pressable>
      <GroupChips styles={styles} group={group} inherited={inherited} targetModes={targetModes} onToggle={onToggle} />
      {onRemove ? <IconButton styles={styles} icon="X" label={`${title} 이 범위에서 해제`} hint="이 그룹의 배포를 이 범위에서 해제 (스킬은 버킷에 남음)" onPress={onRemove} /> : <ActionSpace />}
    </View>
  );
}

/** One quiet line under a skill's name; loud only when something waits or is wrong. */
function rowSummary(row: RowData): { text: string; tone: Tone; hint: string } {
  const count = (state: CellData["state"]) => row.cells.filter((cell) => cell.state === state).length;
  const blocked = row.cells.filter((cell) => cell.desired && cell.state === "foreign").length;
  const copyDuplicate =
    row.duplicateHarnesses.length > 0 && row.cells.some((cell) => cell.state === "deployed" && isCopyKind(cell.entry.kind));
  const readers = row.harnesses.length ? `읽는 하네스: ${harnessList(row.harnesses)}` : "아직 읽는 하네스가 없습니다";
  const twice = row.duplicateHarnesses.length
    ? copyDuplicate
      ? `. ${harnessList(row.duplicateHarnesses)}는 복사본을 포함한 두 경로 이상에서 읽으므로 중복 표시될 수 있습니다`
      : `. ${harnessList(row.duplicateHarnesses)}는 두 경로 이상에서 읽지만, 모두 같은 버킷 원본이라 문제없습니다`
    : "";
  const hint = readers + twice;
  const trouble = [
    count("broken") ? `깨진 링크 ${count("broken")}곳` : "",
    count("drifted") ? `복사본 수정됨 ${count("drifted")}곳` : "",
    blocked ? `다른 항목이 자리를 차지함 ${blocked}곳` : "",
  ].filter(Boolean);
  if (trouble.length) return { text: trouble.join(" · "), tone: count("broken") ? "danger" : "warning", hint };
  const waiting = [
    count("missing") ? `배포 예정 ${count("missing")}곳` : "",
    count("outdated") ? `업데이트 예정 ${count("outdated")}곳` : "",
    count("leftover") ? `제거 예정 ${count("leftover")}곳` : "",
  ].filter(Boolean);
  if (waiting.length) {
    const tone: Tone = count("leftover") && !count("missing") && !count("outdated") ? "warning" : "accent";
    return { text: waiting.join(" · "), tone, hint };
  }
  const foreign = count("foreign");
  const text = row.harnesses.length ? harnessSummary(row.harnesses) : "읽는 하네스 없음";
  return { text: foreign ? `${text} · 버킷 밖 사본 ${foreign}곳` : text, tone: foreign ? "warning" : "muted", hint };
}

function SkillDeployRow({
  styles,
  row,
  depth,
  targetModes,
  open,
  onExpand,
  onToggle,
  onRemove,
}: {
  styles: Styles;
  row: RowData;
  depth: number;
  targetModes: Map<string, "link" | "copy">;
  open: boolean;
  onExpand(): void;
  onToggle(cell: CellData): void;
  onRemove?(): void;
}) {
  const summary = rowSummary(row);
  return (
    <View style={[styles.line, { gap: 6, paddingLeft: depth * 16, paddingVertical: 2 }]}>
      <HintPressable
        styles={styles}
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`${row.skill} 상세 보기`}
        hint={summary.hint}
        align="left"
        style={{ flex: 1, minWidth: 120, paddingVertical: 1, borderRadius: 6 }}
        onPress={onExpand}
      >
        <View style={[styles.line, { gap: 6 }]}>
          <Chevron styles={styles} open={open} />
          {row.inBucket ? null : <ToneIcon styles={styles} name="Ghost" tone="warning" size={13} />}
          <Text style={[styles.text, { flexShrink: 1 }]} numberOfLines={1}>
            {row.skill}
          </Text>
        </View>
        <Text style={{ color: toneColor(styles, summary.tone), fontSize: 12, paddingLeft: 20 }} numberOfLines={1}>
          {summary.text}
        </Text>
      </HintPressable>
      <ChipRow>
        {row.cells.map((cell) => {
          const mark = STATE_MARK[cell.state];
          return (
            <Chip
              key={cell.targetId}
              styles={styles}
              targetId={cell.targetId}
              mode={targetModes.get(cell.targetId)}
              icon={mark.icon}
              tone={mark.tone}
              label={targetLabel(cell.targetId)}
              trailing={cell.viaGroups.length ? "Layers" : undefined}
              state={`${STATE_LABEL[cell.state]}${cell.viaGroups.length ? ` (그룹: ${cell.viaGroups.map(groupTitle).join(", ")})` : ""}`}
              onPress={() => onToggle(cell)}
            />
          );
        })}
      </ChipRow>
      {onRemove ? <IconButton styles={styles} icon="X" label={`${row.skill} 이 범위에서 해제`} hint="이 범위에서 배포 해제 (스킬은 버킷에 남음)" onPress={onRemove} /> : <ActionSpace />}
    </View>
  );
}

function EntryDetails({ styles, row, depth }: { styles: Styles; row: RowData; depth: number }) {
  const copyDuplicate =
    row.duplicateHarnesses.length > 0 && row.cells.some((cell) => cell.state === "deployed" && isCopyKind(cell.entry.kind));
  return (
    <View style={{ marginLeft: depth * 16 + 20, marginBottom: 6, padding: 8, gap: 4, borderRadius: 8, backgroundColor: styles.colors.surface1 }}>
      {row.description ? <Text style={styles.muted}>{row.description}</Text> : null}
      {row.harnesses.length ? <Text style={styles.muted}>읽는 하네스: {harnessList(row.harnesses)}</Text> : null}
      {row.duplicateHarnesses.length ? (
        <Text style={copyDuplicate ? styles.warning : styles.muted}>
          {copyDuplicate ? "두 경로 이상에서 읽음(복사본 포함 · 중복 주의): " : "두 경로 이상에서 읽음(같은 버킷 원본): "}
          {harnessList(row.duplicateHarnesses)}
        </Text>
      ) : null}
      {row.cells.map((cell) => (
        <View key={cell.targetId} style={[styles.line, { gap: 4, alignItems: "flex-start" as const }]}>
          <View style={{ flexShrink: 1, minWidth: 0 }}>
            <IconLine styles={styles} icon={STATE_MARK[cell.state].icon} tone={STATE_MARK[cell.state].tone}>
              <Text style={styles.muted}>
                {STATE_LABEL[cell.state]} · {cell.entry.path}
                {isCopyKind(cell.entry.kind) ? " · 복사본" : ""}
                {cell.entry.linkTarget ? ` · 링크 대상: ${cell.entry.linkTarget}` : ""}
                {cell.viaGroups.length ? ` · 그룹: ${cell.viaGroups.map(groupTitle).join(", ")}` : ""}
              </Text>
            </IconLine>
          </View>
          <CopyButton styles={styles} text={cell.entry.path} label={`${targetLabel(cell.targetId)} 경로 복사`} />
        </View>
      ))}
    </View>
  );
}
