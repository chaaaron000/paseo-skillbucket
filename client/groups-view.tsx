import { useRpc } from "@getpaseo/plugin/client";
import { ScrollView, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { groupDelete, groupSave, groupsList, type GroupEntry, type SkillEntry } from "../shared/rpc.ts";
import type { MaybeText, NameSet } from "../shared/types.ts";
import {
  Badge,
  Button,
  CheckMark,
  Chevron,
  IconLine,
  LoadingBlock,
  SearchInput,
  SectionHeader,
  SubViewHeader,
  ToneIcon,
  errorText,
  useFolds,
  useRememberedFlag,
  type Styles,
} from "./ui.tsx";

interface Draft {
  /** Name the group had when editing began; absent for a new group. */
  original?: string;
  name: string;
  skills: NameSet;
}

/**
 * The user's groups to edit, and below them the source groups, which follow imports on their own.
 * Editing and deleting replace this view in place, so there is never a modal over the modal.
 */
export function GroupsView({ styles }: { styles: Styles }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const list = useRpc(groupsList);
  const save = useRpc(groupSave);
  const remove = useRpc(groupDelete);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<MaybeText>(null);
  const [sourcesOpen, setSourcesOpen] = useRememberedFlag("groups-sources", false);
  const folds = useFolds("groups-view", false);

  const groups = useQuery({ queryKey: ["groups"], queryFn: () => list({}) });
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["groups"] });
    void queryClient.invalidateQueries({ queryKey: ["matrix"] });
    void queryClient.invalidateQueries({ queryKey: ["bucket-info"] });
  };

  const saveDraft = useMutation({
    mutationFn: (value: Draft) =>
      save({ name: value.name.trim(), skills: [...value.skills].sort(), renameFrom: value.original }),
    onSuccess: () => {
      toast.show("그룹을 저장했습니다.", { variant: "success" });
      setDraft(null);
      refresh();
    },
    onError: (error) => toast.error(errorText(error)),
  });
  const deleteGroup = useMutation({
    mutationFn: (name: string) => remove({ name }),
    onSuccess: () => {
      toast.show("그룹을 삭제했습니다. 스킬은 버킷에 그대로 있습니다.", { variant: "success" });
      setConfirmDelete(null);
      refresh();
    },
    onError: (error) => toast.error(errorText(error)),
  });

  const data = groups.data;
  if (!data) return groups.error ? <Text style={styles.danger}>{errorText(groups.error)}</Text> : <LoadingBlock />;

  if (draft) {
    // Mounted per edit, so its search and "selected only" start fresh every time.
    return (
      <GroupEditor
        key={draft.original ?? `new:${draft.name}`}
        styles={styles}
        initial={draft}
        skills={data.skills}
        saving={saveDraft.isPending}
        onSave={(value) => saveDraft.mutate(value)}
        onBack={() => setDraft(null)}
      />
    );
  }

  if (confirmDelete) {
    return (
      <View style={{ gap: 14 }}>
        <SubViewHeader styles={styles} title={`그룹 삭제: ${confirmDelete}`} onBack={() => setConfirmDelete(null)} />
        <Text style={styles.text}>
          {confirmDelete} 그룹과 하위 그룹, 그리고 이 그룹들의 배포 선언(전역·모든 프로젝트)을 지웁니다. 스킬은 버킷에 남습니다. 다음
          "적용" 때 이 그룹으로만 배포된 링크가 제거됩니다.
        </Text>
        <View style={styles.row}>
          <Button
            styles={styles}
            variant="danger"
            icon="Trash2"
            label={deleteGroup.isPending ? "삭제 중…" : "그룹 삭제"}
            disabled={deleteGroup.isPending}
            onPress={() => deleteGroup.mutate(confirmDelete)}
          />
          <Button styles={styles} variant="ghost" label="취소" onPress={() => setConfirmDelete(null)} />
        </View>
      </View>
    );
  }

  const childrenOf = (id: string | undefined, kind: GroupEntry["kind"]) => data.groups.filter((group) => group.parent === id && group.kind === kind);
  const unsourced = data.skills.filter((skill) => !skill.repo);
  const mine = childrenOf(undefined, "user");
  const sources = childrenOf(undefined, "source");

  const renderSource = (group: GroupEntry, depth: number) => {
    const open = folds.isOpen(group.name);
    return (
      <View key={group.name} style={{ paddingLeft: depth ? 20 : 0, gap: 4 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          accessibilityLabel={`${group.label} ${open ? "접기" : "펼치기"}`}
          style={[styles.line, { gap: 6, paddingVertical: 3 }]}
          onPress={() => folds.toggle(group.name)}
        >
          <Chevron styles={styles} open={open} />
          <ToneIcon styles={styles} name={depth ? "Folder" : "GitBranch"} />
          <Text style={[styles.text, { flex: 1, minWidth: 0 }]} numberOfLines={1}>
            {group.label}
          </Text>
          <Badge styles={styles} label={`${group.skills.length}개`} />
        </Pressable>
        {open ? childrenOf(group.name, "source").map((child) => renderSource(child, depth + 1)) : null}
        {open && group.own.length ? <Text style={[styles.muted, { paddingLeft: 20 }]}>{group.own.join(", ")}</Text> : null}
      </View>
    );
  };

  const renderUser = (group: GroupEntry, depth: number) => (
    <View key={group.name} style={{ paddingLeft: depth ? 20 : 0, gap: 4, paddingVertical: 4 }}>
      <View style={styles.row}>
        <View style={[styles.line, { flex: 1, minWidth: 160, gap: 6 }]}>
          <ToneIcon styles={styles} name="Layers" />
          <Text style={[styles.text, { flex: 1, minWidth: 0, fontWeight: depth ? "400" : "600" }]} numberOfLines={1}>
            {group.label}
          </Text>
          <Badge styles={styles} label={`${group.skills.length}개`} />
        </View>
        <View style={[styles.line, { gap: 4 }]}>
          <Button styles={styles} size="sm" variant="ghost" icon="FolderPlus" label="하위 그룹" onPress={() => setDraft({ name: `${group.name}/`, skills: new Set() })} />
          <Button
            styles={styles}
            size="sm"
            icon="Pencil"
            label="편집"
            onPress={() => setDraft({ original: group.name, name: group.name, skills: new Set(group.own) })}
          />
          <Button styles={styles} size="sm" variant="danger" icon="Trash2" label="삭제" accessibilityLabel={`${group.label} 그룹 삭제`} onPress={() => setConfirmDelete(group.name)} />
        </View>
      </View>
      <Text style={[styles.muted, { paddingLeft: 20 }]} numberOfLines={2}>
        {group.own.join(", ") || "직접 넣은 스킬 없음"}
      </Text>
      {childrenOf(group.name, "user").map((child) => renderUser(child, depth + 1))}
    </View>
  );

  return (
    <View style={{ gap: 16 }}>
      <View style={{ gap: 8 }}>
        <View style={[styles.row, { justifyContent: "space-between" as const }]}>
          <View style={styles.line}>
            <Text style={styles.heading}>내 그룹</Text>
            {mine.length ? <Badge styles={styles} label={`${mine.length}개`} /> : null}
          </View>
          <Button
            styles={styles}
            variant="primary"
            icon="Plus"
            label="새 그룹"
            disabled={!data.skills.length}
            onPress={() => setDraft({ name: "", skills: new Set() })}
          />
        </View>
        <Text style={styles.muted}>
          여러 출처의 스킬을 직접 묶습니다. 이름에 /를 넣으면 하위 그룹이 되고(예: my-game/ui), 상위 그룹을 켜면 하위 그룹도 배포됩니다.
        </Text>
        {!data.skills.length ? <Text style={styles.muted}>먼저 스킬을 버킷에 담으세요.</Text> : null}
        {data.skills.length && !mine.length ? <Text style={styles.muted}>아직 만든 그룹이 없습니다.</Text> : null}
        {mine.map((group) => renderUser(group, 0))}
      </View>

      <View style={[styles.section, { paddingTop: 6 }]}>
        <SectionHeader styles={styles} label="출처 그룹 · 자동으로 관리됨" count={sources.length} open={sourcesOpen} onPress={() => setSourcesOpen(!sourcesOpen)} />
        {sourcesOpen ? (
          <View style={{ gap: 4 }}>
            <Text style={styles.muted}>
              스킬을 받아 온 저장소별로 자동으로 묶이고, 저장소 안의 폴더(예: skills/godot)는 하위 그룹이 됩니다. 버킷 패널에서 배포 쪽으로
              끌어다 놓으면 그룹째 배포됩니다.
            </Text>
            {sources.map((group) => renderSource(group, 0))}
            {!sources.length ? <Text style={styles.muted}>아직 출처가 기록된 스킬이 없습니다.</Text> : null}
            {unsourced.length ? (
              <IconLine styles={styles} icon="CircleHelp">
                <Text style={styles.muted}>
                  출처를 모르는 스킬 {unsourced.length}개: {unsourced.map((skill) => skill.name).join(", ")}
                </Text>
                <Text style={styles.muted}>버킷 패널의 "출처 자동 찾기"로 연결하거나, 그 저장소를 다시 가져오면 여기에 묶입니다.</Text>
              </IconLine>
            ) : null}
          </View>
        ) : null}
      </View>
    </View>
  );
}

function GroupEditor({
  styles,
  initial,
  skills,
  saving,
  onSave,
  onBack,
}: {
  styles: Styles;
  initial: Draft;
  skills: SkillEntry[];
  saving: boolean;
  onSave(draft: Draft): void;
  onBack(): void;
}) {
  const [draft, setDraft] = useState(initial);
  const [filter, setFilter] = useState("");
  const [selectedOnly, setSelectedOnly] = useState(false);
  const needle = filter.trim().toLowerCase();
  const shown = skills.filter(
    (skill) =>
      (!selectedOnly || draft.skills.has(skill.name)) &&
      (!needle ||
        skill.name.toLowerCase().includes(needle) ||
        skill.description?.toLowerCase().includes(needle) ||
        skill.repo?.toLowerCase().includes(needle)),
  );
  const name = draft.name.trim();
  const shownOn = shown.filter((skill) => draft.skills.has(skill.name)).length;
  const setShown = (on: boolean) => {
    const next = new Set(draft.skills);
    for (const skill of shown) {
      if (on) next.add(skill.name);
      else next.delete(skill.name);
    }
    setDraft({ ...draft, skills: next });
  };
  return (
    <View style={{ gap: 10 }}>
      <SubViewHeader styles={styles} title={draft.original ? `그룹 편집: ${draft.original}` : "새 그룹"} onBack={onBack} />
      <View style={styles.line}>
        <TextInput
          accessibilityLabel="그룹 이름"
          placeholder="그룹 이름 (예: my-game 또는 my-game/ui)"
          placeholderTextColor={styles.colors.foregroundMuted}
          autoCapitalize="none"
          autoCorrect={false}
          style={[styles.input, { flex: 1, minWidth: 0 }]}
          value={draft.name}
          onChangeText={(value) => setDraft({ ...draft, name: value })}
        />
        <Button styles={styles} variant="primary" label={saving ? "저장 중…" : "저장"} disabled={saving || !name || name.endsWith("/")} onPress={() => onSave(draft)} />
      </View>
      <View style={styles.line}>
        <SearchInput styles={styles} value={filter} onChange={setFilter} placeholder="스킬, 설명, 저장소 검색" accessibilityLabel="스킬 검색" />
        <Pressable
          accessibilityRole="checkbox"
          accessibilityState={{ checked: selectedOnly }}
          accessibilityLabel="선택된 스킬만 보기"
          style={[styles.line, { gap: 6 }]}
          onPress={() => setSelectedOnly(!selectedOnly)}
        >
          <CheckMark styles={styles} state={selectedOnly ? "on" : "off"} />
          <Text style={styles.muted}>선택된 스킬만 보기</Text>
          <Badge styles={styles} label={`${draft.skills.size}/${skills.length}`} tone={draft.skills.size ? "accent" : "muted"} />
        </Pressable>
      </View>
      <View style={[styles.row, { gap: 4 }]}>
        <Button
          styles={styles}
          size="sm"
          variant="ghost"
          icon="SquareCheck"
          label={`표시된 ${shown.length}개 모두 선택`}
          disabled={shownOn === shown.length}
          onPress={() => setShown(true)}
        />
        <Button styles={styles} size="sm" variant="ghost" icon="Square" label={`표시된 ${shown.length}개 모두 해제`} disabled={!shownOn} onPress={() => setShown(false)} />
      </View>
      {/* Only the list scrolls, so the name, the search and saving stay in reach. */}
      <ScrollView
        style={{ maxHeight: 360, borderWidth: 1, borderColor: styles.colors.border, borderRadius: 8 }}
        contentContainerStyle={{ padding: 10, gap: 8 }}
        keyboardShouldPersistTaps="handled"
        nestedScrollEnabled
      >
        {shown.map((skill) => {
          const on = draft.skills.has(skill.name);
          return (
            <Pressable
              key={skill.name}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: on }}
              accessibilityLabel={skill.name}
              style={[styles.line, { alignItems: "flex-start" as const }]}
              onPress={() => {
                const next = new Set(draft.skills);
                if (on) next.delete(skill.name);
                else next.add(skill.name);
                setDraft({ ...draft, skills: next });
              }}
            >
              <View style={{ paddingTop: 1 }}>
                <CheckMark styles={styles} state={on ? "on" : "off"} />
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.text} numberOfLines={1}>
                  {skill.name}
                  {skill.repo ? <Text style={styles.muted}> · {skill.repo.replace(/^[^/]+\//, "")}</Text> : null}
                </Text>
                {skill.description ? (
                  <Text style={styles.muted} numberOfLines={1}>
                    {skill.description}
                  </Text>
                ) : null}
              </View>
            </Pressable>
          );
        })}
        {shown.length ? null : <Text style={styles.muted}>{selectedOnly && !needle ? "아직 선택한 스킬이 없습니다." : "일치하는 스킬이 없습니다."}</Text>}
      </ScrollView>
    </View>
  );
}
