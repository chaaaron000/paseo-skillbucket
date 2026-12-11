import { ScrollView } from "@getpaseo/plugin/client/ui";
import { useState, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import type { GroupEntry, GroupsData, MatrixData, SkillEntry } from "../shared/rpc.ts";
import { bucketSearch } from "./bucket-search.ts";
import { countDeployed, isDeployed, rowStatus, type DeployCount, type DeployStatus } from "./deploy-state.ts";
import { DiscoverDialog } from "./discover-dialog.tsx";
import { unlessDragged, useDraggable, type DragPayload } from "./drag.tsx";
import { groupTitle } from "./labels.ts";
import {
  Badge,
  Button,
  Chevron,
  ExpandAllButton,
  IconButton,
  LoadingBlock,
  SearchInput,
  SectionHeader,
  ToneIcon,
  useFolds,
  type Styles,
} from "./ui.tsx";

/**
 * Everything in the bucket, as a tree: source groups and their subgroups, the user's groups and
 * skills in no group. Rows drag onto the deploy pane, or deploy with their arrow button. Skills
 * found outside the bucket are shown on the deploy side, per scope.
 */
export function BucketPane({
  styles,
  compact,
  groups,
  matrix,
  onDeploy,
  onRemove,
  scanning,
  onRescan,
  error,
}: {
  styles: Styles;
  /** The deploy pane is below rather than beside this one. */
  compact: boolean;
  groups: GroupsData | undefined;
  matrix: MatrixData | undefined;
  onDeploy(payload: DragPayload): void;
  /** Delete skills from the bucket; absent names means all of them. */
  onRemove(names?: string[]): void;
  /** A scan of the bucket, inbox or deployment is running. */
  scanning: boolean;
  onRescan(): void;
  error?: string;
}) {
  const [filter, setFilter] = useState("");
  const folds = useFolds("bucket-tree", false);
  const details = useFolds("bucket-details", false);
  const [discovering, setDiscovering] = useState(false);

  const all = groups?.groups ?? [];
  const skills = new Map((groups?.skills ?? []).map((skill) => [skill.name, skill]));
  const search = bucketSearch(filter, groups);
  const rows = new Map((matrix?.rows ?? []).map((row) => [row.skill, row]));
  const grouped = new Set(all.flatMap((group) => group.skills));
  const loose = [...skills.keys()].filter((name) => !grouped.has(name) && search.skill(name));
  const roots = (kind: GroupEntry["kind"]) => all.filter((group) => !group.parent && group.kind === kind && search.group(group));
  const allOpen = all.length > 0 && all.every((group) => folds.isOpen(group.name));

  const skillNode = (name: string, depth: number, key: string) => (
    <SkillNode
      key={key}
      styles={styles}
      compact={compact}
      skill={skills.get(name) ?? { name }}
      depth={depth}
      open={details.isOpen(key)}
      onExpand={() => details.toggle(key)}
      status={rowStatus(rows.get(name))}
      deployed={isDeployed(rows.get(name))}
      onDeploy={() => onDeploy({ kind: "skill", id: name, label: name })}
      onRemove={() => onRemove([name])}
    />
  );

  const renderGroup = (group: GroupEntry, depth: number): ReactNode => {
    if (!search.group(group)) return null;
    const isOpen = search.active || folds.isOpen(group.name);
    const subgroups = all.filter((child) => child.parent === group.name);
    const inSubgroups = new Set(subgroups.flatMap((child) => child.skills));
    return (
      <View key={group.name}>
        <GroupNode
          styles={styles}
          compact={compact}
          group={group}
          depth={depth}
          open={isOpen}
          count={countDeployed(group.skills, rows)}
          onToggle={() => folds.toggle(group.name)}
          onDeploy={() => onDeploy(groupPayload(group))}
        />
        {isOpen ? subgroups.map((child) => renderGroup(child, depth + 1)) : null}
        {isOpen
          ? group.skills
              .filter((name) => !inSubgroups.has(name) && search.skill(name, group))
              .map((name) => skillNode(name, depth + 1, `${group.name}:${name}`))
          : null}
      </View>
    );
  };

  const sources = roots("source");
  const mine = roots("user");
  const unsourced = (groups?.skills ?? []).filter((skill) => !skill.repo).map((skill) => skill.name);
  const nothingFound = search.active && !sources.length && !mine.length && !loose.length;
  return (
    <View style={{ flex: 1, minHeight: 0, gap: 8 }}>
      <View style={[styles.row, { justifyContent: "space-between" as const }]}>
        <View style={styles.line}>
          <Text style={styles.heading}>버킷</Text>
          {groups ? <Badge styles={styles} label={`스킬 ${groups.skills.length}개`} /> : null}
        </View>
        <View style={[styles.line, { gap: 4 }]}>
          <Button styles={styles} size="sm" variant="ghost" icon="RefreshCw" label={scanning ? "스캔 중…" : "다시 스캔"} disabled={scanning} onPress={onRescan} />
          <Button
            styles={styles}
            size="sm"
            variant="danger"
            icon="Trash2"
            label="전체 비우기…"
            accessibilityLabel="버킷 전체 비우기"
            disabled={!groups?.skills.length}
            onPress={() => onRemove()}
          />
        </View>
      </View>
      <View style={styles.line}>
        <SearchInput styles={styles} value={filter} onChange={setFilter} placeholder="스킬, 설명, 저장소, 그룹 검색" accessibilityLabel="버킷 검색" />
        <ExpandAllButton styles={styles} expanded={allOpen} disabled={search.active} onPress={() => folds.setAll(all.map((group) => group.name), !allOpen)} />
      </View>
      {error ? <Text style={styles.danger}>{error}</Text> : null}
      {!groups ? (
        error ? null : <LoadingBlock />
      ) : (
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ gap: 1, paddingBottom: 24 }} nestedScrollEnabled>
          {unsourced.length && !search.active ? (
            <View style={[styles.line, { paddingLeft: 10, paddingRight: 4, paddingVertical: 4, borderRadius: 8, backgroundColor: styles.colors.surface1 }]}>
              <ToneIcon styles={styles} name="CircleHelp" />
              <Text style={[styles.muted, { flex: 1, minWidth: 0 }]} numberOfLines={1}>
                출처를 모르는 스킬 {unsourced.length}개
              </Text>
              <Button styles={styles} size="sm" variant="ghost" icon="Search" label="출처 자동 찾기…" onPress={() => setDiscovering(true)} />
            </View>
          ) : null}
          {sources.length ? <SectionHeader styles={styles} label="출처 그룹" /> : null}
          {sources.map((group) => renderGroup(group, 0))}
          {mine.length ? <SectionHeader styles={styles} label="내 그룹" /> : null}
          {mine.map((group) => renderGroup(group, 0))}
          {loose.length ? <SectionHeader styles={styles} label="그룹 없는 스킬" /> : null}
          {loose.map((name) => skillNode(name, 0, `loose:${name}`))}
          {nothingFound ? <Text style={[styles.muted, { padding: 12 }]}>"{filter.trim()}"와 일치하는 스킬이나 그룹이 없습니다.</Text> : null}
          {!groups.skills.length ? (
            <Text style={[styles.muted, { padding: 12 }]}>
              버킷이 비어 있습니다. 스킬을 가져오거나, {compact ? "아래" : "오른쪽"} 배포 패널의 "감지됨"에서 이미 설치된 스킬을 담으세요.
            </Text>
          ) : null}
        </ScrollView>
      )}
      <DiscoverDialog styles={styles} open={discovering} unsourced={unsourced} onClose={() => setDiscovering(false)} />
    </View>
  );
}

function groupPayload(group: GroupEntry): DragPayload {
  return { kind: "group", id: group.name, label: group.kind === "source" ? groupTitle(group.name) : group.name };
}

/** Shows the row can be dragged; the whole row is the handle. */
function Grip({ styles }: { styles: Styles }) {
  return <ToneIcon styles={styles} name="GripVertical" size={13} />;
}

function DeployButton({ styles, compact, label, onPress }: { styles: Styles; compact: boolean; label: string; onPress(): void }) {
  return (
    <IconButton
      styles={styles}
      icon={compact ? "ArrowDown" : "ArrowRight"}
      tone="accent"
      align="auto"
      label={`${label} 배포 목록에 추가`}
      hint="이 범위의 배포 목록에 추가"
      onPress={onPress}
    />
  );
}

function GroupNode({
  styles,
  compact,
  group,
  depth,
  open,
  count,
  onToggle,
  onDeploy,
}: {
  styles: Styles;
  compact: boolean;
  group: GroupEntry;
  depth: number;
  open: boolean;
  count: DeployCount;
  onToggle(): void;
  onDeploy(): void;
}) {
  const handlers = useDraggable(groupPayload(group));
  const icon = group.kind === "source" ? (depth ? "Folder" : "GitBranch") : "Layers";
  return (
    <View {...handlers} style={[styles.line, { gap: 6, paddingLeft: depth * 16, paddingVertical: 2 }]}>
      <Grip styles={styles} />
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`${group.label} ${open ? "접기" : "펼치기"}`}
        style={[styles.line, { flex: 1, minWidth: 0, gap: 6 }]}
        onPress={unlessDragged(onToggle)}
      >
        <Chevron styles={styles} open={open} />
        <ToneIcon styles={styles} name={icon} />
        <Text style={[styles.text, { flexShrink: 1 }]} numberOfLines={1}>
          {group.label}
        </Text>
        <GroupBadges styles={styles} count={count} />
      </Pressable>
      <DeployButton styles={styles} compact={compact} label={group.label} onPress={onDeploy} />
    </View>
  );
}

/** Deployed skills out of all, however they were deployed, and how many still wait for "apply". */
function GroupBadges({ styles, count }: { styles: Styles; count: DeployCount }) {
  if (!count.deployed && !count.waiting) return <Text style={styles.muted}>{count.total}</Text>;
  const complete = count.deployed === count.total;
  return (
    <>
      <Badge
        styles={styles}
        label={`${complete ? "배포됨" : "일부 배포"} ${count.deployed}/${count.total}`}
        tone={complete ? "success" : "muted"}
        icon={complete ? "Check" : undefined}
      />
      {count.waiting ? <Badge styles={styles} label={`대기 ${count.waiting}`} tone="accent" /> : null}
    </>
  );
}

function SkillBadge({ styles, status, deployed }: { styles: Styles; status: DeployStatus; deployed: boolean }) {
  if (status === "problem") return <Badge styles={styles} label="확인 필요" tone="warning" icon="CircleAlert" />;
  if (status === "pending") return <Badge styles={styles} label="대기" tone="accent" />;
  return deployed ? <Badge styles={styles} label="배포됨" tone="success" icon="Check" /> : null;
}

function SkillNode({
  styles,
  compact,
  skill,
  depth,
  open,
  onExpand,
  status,
  deployed,
  onDeploy,
  onRemove,
}: {
  styles: Styles;
  compact: boolean;
  skill: SkillEntry;
  depth: number;
  /** Shows the whole description and the source. */
  open: boolean;
  onExpand(): void;
  status: DeployStatus;
  deployed: boolean;
  onDeploy(): void;
  onRemove(): void;
}) {
  const handlers = useDraggable({ kind: "skill", id: skill.name, label: skill.name });
  return (
    <View {...handlers} style={[styles.line, { gap: 6, paddingLeft: depth * 16, paddingVertical: 3 }]}>
      <Grip styles={styles} />
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`${skill.name} 설명 ${open ? "접기" : "펼치기"}`}
        style={{ flex: 1, minWidth: 0 }}
        onPress={unlessDragged(onExpand)}
      >
        <View style={[styles.line, { gap: 6 }]}>
          <Chevron styles={styles} open={open} />
          <Text style={[styles.text, { flexShrink: 1 }]} numberOfLines={1}>
            {skill.name}
          </Text>
          <SkillBadge styles={styles} status={status} deployed={deployed} />
        </View>
        {skill.description || open ? (
          <Text style={[styles.muted, { paddingLeft: 20 }]} numberOfLines={open ? undefined : 1}>
            {skill.description ?? "설명이 없습니다."}
          </Text>
        ) : null}
        {open ? (
          <View style={[styles.line, { gap: 6, paddingLeft: 20, paddingTop: 4 }]}>
            <ToneIcon styles={styles} name={skill.repo ? "GitBranch" : "CircleHelp"} size={12} />
            <Text style={[styles.muted, { flexShrink: 1 }]} numberOfLines={1}>
              {skill.repo ?? "출처를 모름"}
            </Text>
          </View>
        ) : null}
      </Pressable>
      <IconButton styles={styles} icon="Trash2" align="auto" label={`${skill.name} 버킷에서 삭제`} hint="버킷에서 삭제… (확인 후 진행)" onPress={onRemove} />
      {/* Keeps the destructive action apart from the one used all the time. */}
      <View style={{ width: 1, height: 18, marginHorizontal: 4, backgroundColor: styles.colors.border }} />
      <DeployButton styles={styles} compact={compact} label={skill.name} onPress={onDeploy} />
    </View>
  );
}
