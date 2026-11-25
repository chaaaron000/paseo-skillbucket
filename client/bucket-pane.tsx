import type { RpcOutput } from "@getpaseo/plugin";
import { ScrollView, TextInput } from "@getpaseo/plugin/client/ui";
import { useState, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import type { groupsList, InboxItem, MatrixData } from "../shared/rpc.ts";
import type { CollectIntent } from "./collect-dialog.tsx";
import { DiscoverDialog } from "./discover-dialog.tsx";
import { useDraggable, type DragPayload } from "./drag.tsx";
import { Button, type Styles } from "./ui.tsx";

type GroupsData = RpcOutput<typeof groupsList>;
type GroupEntry = GroupsData["groups"][number];
type SkillEntry = GroupsData["skills"][number];

/**
 * Everything in the bucket, as a tree: source groups and their subgroups, the user's groups,
 * skills in no group, and the inbox of skills found outside the bucket. Rows drag onto the
 * deploy pane, or deploy with their → button.
 */
export function BucketPane({
  styles,
  groups,
  matrix,
  inbox,
  onDeploy,
  onCollect,
  scanning,
  onRescan,
}: {
  styles: Styles;
  groups: GroupsData | undefined;
  matrix: MatrixData | undefined;
  /** Skills found outside the bucket, across every scope. */
  inbox: InboxItem[];
  onDeploy(payload: DragPayload): void;
  onCollect(items: InboxItem[], intent: CollectIntent): void;
  /** A scan of the bucket, inbox or deployment is running. */
  scanning: boolean;
  onRescan(): void;
}) {
  const [filter, setFilter] = useState("");
  const [open, setOpen] = useState<Set<string>>(new Set());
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
        <Button styles={styles} label={scanning ? "스캔 중…" : "다시 스캔"} disabled={scanning} onPress={onRescan} />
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
        {inbox.length ? <InboxSection styles={styles} items={inbox} onCollect={onCollect} /> : null}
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
          />
        ))}
        {groups && !groups.skills.length && !inbox.length ? (
          <Text style={styles.muted}>버킷이 비어 있습니다. 위에서 설치하거나, 다른 도구로 설치된 스킬이 수신함에 나타나면 담으세요.</Text>
        ) : null}
      </ScrollView>
      <DiscoverDialog styles={styles} open={discovering} unsourced={unsourced} onClose={() => setDiscovering(false)} />
    </View>
  );
}

/** Where an inbox skill was found: "전역", project names. */
function scopesOf(item: InboxItem): string {
  return [...new Set(item.locations.map((location) => location.scopeLabel))].join(", ");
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
}: {
  styles: Styles;
  skill: SkillEntry;
  depth: number;
  deployed: boolean;
  onDeploy(): void;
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
      <DeployButton styles={styles} label={skill.name} onPress={onDeploy} />
    </View>
  );
}

/**
 * Skills found outside the bucket, as two steps in one direction: the inbox holds skills the
 * bucket does not have yet, and collecting copies them in. Collected skills move on to pending
 * adoption, where their original places are still another tool's; adopting turns those places
 * into bucket links.
 */
function InboxSection({
  styles,
  items,
  onCollect,
}: {
  styles: Styles;
  items: InboxItem[];
  onCollect(items: InboxItem[], intent: CollectIntent): void;
}) {
  const [open, setOpen] = useState(false);
  const [openHeld, setOpenHeld] = useState(false);
  const fresh = items.filter((item) => item.bucketMatch === "none");
  const held = items.filter((item) => item.bucketMatch === "same");
  const clashing = items.filter((item) => item.bucketMatch === "different");
  const locations = (list: InboxItem[]) => list.reduce((sum, item) => sum + item.locations.length, 0);

  return (
    <View style={{ gap: 6 }}>
      {fresh.length || clashing.length ? (
        <View style={[styles.card, { padding: 8, gap: 6 }]}>
          <Pressable accessibilityRole="button" accessibilityLabel="수신함 펼치기" onPress={() => setOpen(!open)}>
            <Text style={styles.text}>
              {open ? "▾" : "▸"} 📥 ① 수신함 <Text style={styles.muted}>· 버킷에 없는 스킬 {fresh.length}개</Text>
              {clashing.length ? <Text style={styles.warning}> · 이름 충돌 {clashing.length}개</Text> : null}
            </Text>
          </Pressable>
          {fresh.length ? (
            <>
              <Text style={styles.muted}>담으면 버킷에 복사되고 ② 인수 대기로 넘어갑니다. 원래 자리는 그대로입니다.</Text>
              <View style={styles.row}>
                <Button styles={styles} primary label={`모두 담기 (${fresh.length})`} onPress={() => onCollect(fresh, "copy")} />
              </View>
            </>
          ) : null}
          {open
            ? [...fresh, ...clashing].map((item) => (
                <View key={`${item.name}:${item.source}`} style={[styles.row, { flexWrap: "nowrap" as const }]}>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={styles.text} numberOfLines={1}>
                      {item.name}
                      {item.bucketMatch === "different" ? <Text style={styles.warning}> ⚠️ 버킷의 같은 이름과 내용이 다름</Text> : null}
                    </Text>
                    <Text style={styles.muted} numberOfLines={1}>
                      {scopesOf(item)} · {item.locations.length}곳 · {item.source}
                    </Text>
                  </View>
                  {item.bucketMatch === "none" ? <Button styles={styles} label="담기" onPress={() => onCollect([item], "copy")} /> : null}
                </View>
              ))
            : null}
        </View>
      ) : null}

      {held.length ? (
        <View style={[styles.card, { padding: 8, gap: 6 }]}>
          <Pressable accessibilityRole="button" accessibilityLabel="인수 대기 목록 펼치기" onPress={() => setOpenHeld(!openHeld)}>
            <Text style={styles.text}>
              {openHeld ? "▾" : "▸"} 🔁 ② 인수 대기 <Text style={styles.muted}>· 버킷에 담김 {held.length}개</Text>
            </Text>
          </Pressable>
          <Text style={styles.muted}>
            버킷에는 이미 같은 내용이 있지만, 하네스는 아직 다른 도구가 만든 {locations(held)}개 위치에서 읽고 있습니다. 인수하면 그 자리가 버킷
            링크로 바뀌어 여기서 관리됩니다.
          </Text>
          <View style={styles.row}>
            <Button styles={styles} primary label={`모두 인수… (${held.length})`} onPress={() => onCollect(held, "adopt")} />
          </View>
          {openHeld
            ? held.map((item) => (
                <View key={`${item.name}:${item.source}`} style={[styles.row, { flexWrap: "nowrap" as const }]}>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={styles.text} numberOfLines={1}>
                      {item.name}
                    </Text>
                    <Text style={styles.muted} numberOfLines={1}>
                      {scopesOf(item)} · {item.locations.length}곳 · {item.source}
                    </Text>
                  </View>
                  <Button styles={styles} label="인수…" onPress={() => onCollect([item], "adopt")} />
                </View>
              ))
            : null}
        </View>
      ) : null}
    </View>
  );
}
