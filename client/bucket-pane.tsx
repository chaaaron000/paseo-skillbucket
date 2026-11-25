import type { RpcOutput } from "@getpaseo/plugin";
import { ScrollView, TextInput } from "@getpaseo/plugin/client/ui";
import { useState, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import type { groupsList, MatrixData } from "../shared/rpc.ts";
import { DiscoverDialog } from "./discover-dialog.tsx";
import { useDraggable, type DragPayload } from "./drag.tsx";
import { Button, useRememberedSet, type Styles } from "./ui.tsx";

type GroupsData = RpcOutput<typeof groupsList>;
type GroupEntry = GroupsData["groups"][number];
type SkillEntry = GroupsData["skills"][number];

/**
 * Everything in the bucket, as a tree: source groups and their subgroups, the user's groups and
 * skills in no group. Rows drag onto the deploy pane, or deploy with their → button. Skills found
 * outside the bucket are shown on the deploy side, per scope.
 */
export function BucketPane({
  styles,
  groups,
  matrix,
  onDeploy,
  onRemove,
  scanning,
  onRescan,
}: {
  styles: Styles;
  groups: GroupsData | undefined;
  matrix: MatrixData | undefined;
  onDeploy(payload: DragPayload): void;
  /** Take skills out of the bucket; absent names means all of them. */
  onRemove(names?: string[]): void;
  /** A scan of the bucket, inbox or deployment is running. */
  scanning: boolean;
  onRescan(): void;
}) {
  const [filter, setFilter] = useState("");
  const [open, setOpen] = useRememberedSet("bucket-tree");
  const [discovering, setDiscovering] = useState(false);
  const toggle = (id: string) => {
    const next = new Set(open);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setOpen(next);
  };

  const all = groups?.groups ?? [];
  const skills = new Map((groups?.skills ?? []).map((skill) => [skill.name, skill]));
  const needle = filter.trim().toLowerCase();
  const matches = (name: string) => {
    if (!needle) return true;
    const skill = skills.get(name);
    return name.toLowerCase().includes(needle) || Boolean(skill?.description?.toLowerCase().includes(needle));
  };
  const deployedSkills = new Set(
    (matrix?.rows ?? []).filter((row) => row.cells.some((cell) => cell.state === "deployed")).map((row) => row.skill),
  );
  const deployedGroups = new Set((matrix?.groups ?? []).filter((group) => group.cells.some((cell) => cell.desired)).map((group) => group.name));
  const grouped = new Set(all.flatMap((group) => group.skills));
  const loose = [...skills.keys()].filter((name) => !grouped.has(name) && matches(name));
  const childrenOf = (id: string | undefined, kind: GroupEntry["kind"]) => all.filter((group) => group.parent === id && group.kind === kind);

  const renderGroup = (group: GroupEntry, depth: number): ReactNode => {
    const visible = group.skills.filter(matches);
    if (needle && !visible.length) return null;
    const isOpen = open.has(group.name) || Boolean(needle);
    const subgroups = all.filter((child) => child.parent === group.name);
    const inSubgroups = new Set(subgroups.flatMap((child) => child.skills));
    return (
      <View key={group.name}>
        <GroupNode
          styles={styles}
          group={group}
          depth={depth}
          open={isOpen}
          deployed={deployedGroups.has(group.name)}
          onToggle={() => toggle(group.name)}
          onDeploy={() => onDeploy(groupPayload(group))}
        />
        {isOpen ? subgroups.map((child) => renderGroup(child, depth + 1)) : null}
        {isOpen
          ? group.skills
              .filter((name) => !inSubgroups.has(name) && matches(name))
              .map((name) => (
                <SkillNode
                  key={`${group.name}:${name}`}
                  styles={styles}
                  skill={skills.get(name) ?? { name }}
                  depth={depth + 1}
                  deployed={deployedSkills.has(name)}
                  onDeploy={() => onDeploy({ kind: "skill", id: name, label: name })}
                  onRemove={() => onRemove([name])}
                />
              ))
          : null}
      </View>
    );
  };

  const sources = childrenOf(undefined, "source");
  const mine = childrenOf(undefined, "user");
  const unsourced = (groups?.skills ?? []).filter((skill) => !skill.repo).map((skill) => skill.name);
  return (
    <View style={{ flex: 1, gap: 8 }}>
      <View style={[styles.row, { justifyContent: "space-between" as const }]}>
        <View style={styles.row}>
          <Text style={styles.heading}>버킷</Text>
          <Text style={styles.muted}>스킬 {groups?.skills.length ?? 0}개 · ✓ = 이 범위에 배포됨</Text>
        </View>
        <View style={styles.row}>
          <Button styles={styles} label={scanning ? "스캔 중…" : "다시 스캔"} disabled={scanning} onPress={onRescan} />
          <Button styles={styles} label="전체 빼기…" disabled={!groups?.skills.length} onPress={() => onRemove()} />
        </View>
      </View>
      <TextInput
        accessibilityLabel="버킷 검색"
        placeholder="검색"
        placeholderTextColor={styles.colors.foregroundMuted}
        style={[styles.input, { minWidth: 0 }]}
        value={filter}
        onChangeText={setFilter}
      />
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ gap: 2, paddingBottom: 24 }}>
        {unsourced.length ? (
          <View style={[styles.card, { padding: 8, gap: 6 }]}>
            <Text style={styles.text}>
              🔎 출처를 모르는 스킬 {unsourced.length}개 <Text style={styles.muted}>· 출처를 찾으면 저장소별로 묶이고 업데이트할 수 있습니다</Text>
            </Text>
            <View style={styles.row}>
              <Button styles={styles} label="출처 자동 찾기…" onPress={() => setDiscovering(true)} />
            </View>
          </View>
        ) : null}
        {sources.length ? <Section styles={styles} label="출처 그룹" /> : null}
        {sources.map((group) => renderGroup(group, 0))}
        {mine.length ? <Section styles={styles} label="내 그룹" /> : null}
        {mine.map((group) => renderGroup(group, 0))}
        {loose.length ? <Section styles={styles} label="그룹 없는 스킬" /> : null}
        {loose.map((name) => (
          <SkillNode
            key={`loose:${name}`}
            styles={styles}
            skill={skills.get(name)!}
            depth={0}
            deployed={deployedSkills.has(name)}
            onDeploy={() => onDeploy({ kind: "skill", id: name, label: name })}
            onRemove={() => onRemove([name])}
          />
        ))}
        {groups && !groups.skills.length ? (
          <Text style={styles.muted}>버킷이 비어 있습니다. 위에서 설치하거나, 오른쪽 "감지됨"에서 이미 설치된 스킬을 담으세요.</Text>
        ) : null}
      </ScrollView>
      <DiscoverDialog styles={styles} open={discovering} unsourced={unsourced} onClose={() => setDiscovering(false)} />
    </View>
  );
}

function groupPayload(group: GroupEntry): DragPayload {
  return { kind: "group", id: group.name, label: group.kind === "source" ? group.name.replace(/^src:[^/]+\//, "") : group.name };
}

function Section({ styles, label }: { styles: Styles; label: string }) {
  return <Text style={[styles.muted, { paddingTop: 10, paddingBottom: 2, fontWeight: "600" as const }]}>{label}</Text>;
}

function DeployButton({ styles, label, onPress }: { styles: Styles; label: string; onPress(): void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label} 배포`}
      hitSlop={6}
      style={{ paddingHorizontal: 8, paddingVertical: 2 }}
      onPress={onPress}
    >
      <Text style={{ color: styles.colors.accent, fontSize: 15 }}>→</Text>
    </Pressable>
  );
}

function GroupNode({
  styles,
  group,
  depth,
  open,
  deployed,
  onToggle,
  onDeploy,
}: {
  styles: Styles;
  group: GroupEntry;
  depth: number;
  open: boolean;
  deployed: boolean;
  onToggle(): void;
  onDeploy(): void;
}) {
  const handlers = useDraggable(groupPayload(group));
  const icon = group.kind === "source" ? (depth ? "📁" : "🔗") : "📦";
  return (
    <View {...handlers} style={[styles.row, { flexWrap: "nowrap" as const, paddingLeft: depth * 14, paddingVertical: 3 }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${group.label} 펼치기`}
        style={{ flex: 1, minWidth: 0 }}
        onPress={onToggle}
      >
        <Text style={styles.text} numberOfLines={1}>
          {open ? "▾" : "▸"} {icon} {group.label} <Text style={styles.muted}>{group.skills.length}</Text>
          {deployed ? <Text style={styles.success}> ✓</Text> : null}
        </Text>
      </Pressable>
      <DeployButton styles={styles} label={group.label} onPress={onDeploy} />
    </View>
  );
}

function SkillNode({
  styles,
  skill,
  depth,
  deployed,
  onDeploy,
  onRemove,
}: {
  styles: Styles;
  skill: SkillEntry;
  depth: number;
  deployed: boolean;
  onDeploy(): void;
  onRemove(): void;
}) {
  const handlers = useDraggable({ kind: "skill", id: skill.name, label: skill.name });
  return (
    <View {...handlers} style={[styles.row, { flexWrap: "nowrap" as const, paddingLeft: depth * 14 + 14, paddingVertical: 3 }]}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={styles.text} numberOfLines={1}>
          {skill.name}
          {deployed ? <Text style={styles.success}> ✓</Text> : null}
        </Text>
        {skill.description ? (
          <Text style={styles.muted} numberOfLines={1}>
            {skill.description}
          </Text>
        ) : null}
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${skill.name} 버킷에서 빼기`}
        hitSlop={6}
        style={{ paddingHorizontal: 6 }}
        onPress={onRemove}
      >
        <Text style={styles.muted}>−</Text>
      </Pressable>
      <DeployButton styles={styles} label={skill.name} onPress={onDeploy} />
    </View>
  );
}
