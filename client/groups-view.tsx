import type { RpcOutput } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { Modal, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { groupDelete, groupSave, groupsList } from "../shared/rpc.ts";
import { Button, errorText, useRememberedSet, type Styles } from "./ui.tsx";

type GroupEntry = RpcOutput<typeof groupsList>["groups"][number];

interface Draft {
  /** Name the group had when editing began; absent for a new group. */
  original?: string;
  name: string;
  skills: Set<string>;
}

export function GroupsView({ styles }: { styles: Styles }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const list = useRpc(groupsList);
  const save = useRpc(groupSave);
  const remove = useRpc(groupDelete);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [filter, setFilter] = useState("");
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [open, setOpen] = useRememberedSet("groups-view");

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
  const all = data?.groups ?? [];
  const childrenOf = (id: string | undefined, kind: GroupEntry["kind"]) =>
    all.filter((group) => group.parent === id && group.kind === kind);
  const unsourced = (data?.skills ?? []).filter((skill) => !skill.repo);
  const shown = (data?.skills ?? []).filter(
    (skill) =>
      !filter ||
      skill.name.toLowerCase().includes(filter.toLowerCase()) ||
      skill.description?.toLowerCase().includes(filter.toLowerCase()),
  );
  const toggleOpen = (id: string) => {
    const next = new Set(open);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setOpen(next);
  };

  const renderSource = (group: GroupEntry, depth: number) => {
    const subgroups = childrenOf(group.name, "source");
    const isOpen = open.has(group.name);
    return (
      <View key={group.name} style={{ paddingLeft: depth * 16, gap: 4 }}>
        <Pressable accessibilityRole="button" accessibilityLabel={`${group.label} 펼치기`} onPress={() => toggleOpen(group.name)}>
          <Text style={depth ? styles.text : styles.heading}>
            {isOpen ? "▾" : "▸"} {depth ? "📁" : "🔗"} {group.label} <Text style={styles.muted}>· 스킬 {group.skills.length}개</Text>
          </Text>
        </Pressable>
        {isOpen ? (
          <>
            {subgroups.map((child) => renderSource(child, depth + 1))}
            {group.own.length ? (
              <Text style={[styles.muted, { paddingLeft: 16 }]}>{group.own.join(", ")}</Text>
            ) : null}
          </>
        ) : null}
      </View>
    );
  };

  const renderUser = (group: GroupEntry, depth: number) => (
    <View key={group.name} style={[styles.card, { marginLeft: depth * 16 }]}>
      <View style={[styles.row, { justifyContent: "space-between" as const }]}>
        <Text style={styles.heading}>
          📦 {group.label} <Text style={styles.muted}>· 스킬 {group.skills.length}개</Text>
        </Text>
        <View style={styles.row}>
          <Button
            styles={styles}
            label="하위 그룹"
            onPress={() => setDraft({ name: `${group.name}/`, skills: new Set() })}
          />
          <Button
            styles={styles}
            label="편집"
            onPress={() => setDraft({ original: group.name, name: group.name, skills: new Set(group.own) })}
          />
          <Button styles={styles} label="삭제" onPress={() => setConfirmDelete(group.name)} />
        </View>
      </View>
      <Text style={styles.muted}>{group.own.join(", ") || "직접 넣은 스킬 없음"}</Text>
      {childrenOf(group.name, "user").map((child) => renderUser(child, 1))}
    </View>
  );

  return (
    <View style={{ gap: 16 }}>
      {groups.error ? <Text style={styles.danger}>{errorText(groups.error)}</Text> : null}

      <View style={styles.card}>
        <Text style={styles.heading}>출처 그룹</Text>
        <Text style={styles.muted}>
          스킬을 받아 온 저장소별로 자동으로 묶입니다. 저장소 안의 폴더(예: skills/godot)는 하위 그룹이 됩니다. 담기 탭에서 받거나 이미 있는
          스킬의 저장소를 다시 받아 "출처 연결"하면 여기에 나타납니다. 배포 탭에서 그룹 단위로 켜고 끌 수 있습니다.
        </Text>
        {childrenOf(undefined, "source").map((group) => renderSource(group, 0))}
        {!childrenOf(undefined, "source").length ? <Text style={styles.muted}>아직 출처가 기록된 스킬이 없습니다.</Text> : null}
        {unsourced.length ? (
          <Text style={styles.muted}>출처를 모르는 스킬 {unsourced.length}개: {unsourced.map((skill) => skill.name).join(", ")}</Text>
        ) : null}
      </View>

      <View style={{ gap: 8 }}>
        <View style={[styles.row, { justifyContent: "space-between" as const }]}>
          <Text style={styles.heading}>내 그룹</Text>
          <Button
            styles={styles}
            primary
            label="새 그룹"
            disabled={!data?.skills.length}
            onPress={() => setDraft({ name: "", skills: new Set() })}
          />
        </View>
        <Text style={styles.muted}>
          여러 출처의 스킬을 직접 묶습니다. 이름에 /를 넣으면 하위 그룹이 됩니다(예: my-game/ui). 상위 그룹을 켜면 하위 그룹의 스킬도
          배포됩니다. 한 스킬이 여러 그룹에 들어갈 수 있고, 어느 그룹이든 원하는 동안은 배포가 유지됩니다.
        </Text>
        {data && !data.skills.length ? <Text style={styles.muted}>먼저 스킬을 버킷에 담으세요.</Text> : null}
        {childrenOf(undefined, "user").map((group) => renderUser(group, 0))}
      </View>

      <Modal
        title={draft?.original ? `그룹 편집: ${draft.original}` : "새 그룹"}
        open={draft !== null}
        onOpenChange={(value) => !value && setDraft(null)}
      >
        <Modal.Content>
          {draft ? (
            <View style={{ gap: 10 }}>
              <TextInput
                accessibilityLabel="그룹 이름"
                placeholder="그룹 이름 (예: my-game 또는 my-game/ui)"
                placeholderTextColor={styles.colors.foregroundMuted}
                style={styles.input}
                value={draft.name}
                onChangeText={(name) => setDraft({ ...draft, name })}
              />
              <TextInput
                accessibilityLabel="스킬 검색"
                placeholder="스킬 검색"
                placeholderTextColor={styles.colors.foregroundMuted}
                style={styles.input}
                value={filter}
                onChangeText={setFilter}
              />
              <Text style={styles.muted}>선택됨 {draft.skills.size}개</Text>
              {shown.map((skill) => {
                const on = draft.skills.has(skill.name);
                return (
                  <Pressable
                    key={skill.name}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: on }}
                    accessibilityLabel={skill.name}
                    style={styles.row}
                    onPress={() => {
                      const skills = new Set(draft.skills);
                      if (on) skills.delete(skill.name);
                      else skills.add(skill.name);
                      setDraft({ ...draft, skills });
                    }}
                  >
                    <Text style={styles.text}>{on ? "☑" : "☐"}</Text>
                    <View style={{ flexShrink: 1 }}>
                      <Text style={styles.text}>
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
              <View style={styles.row}>
                <Button
                  styles={styles}
                  primary
                  label={saveDraft.isPending ? "저장 중…" : "저장"}
                  disabled={saveDraft.isPending || !draft.name.trim() || draft.name.trim().endsWith("/")}
                  onPress={() => saveDraft.mutate(draft)}
                />
              </View>
            </View>
          ) : null}
        </Modal.Content>
      </Modal>

      <Modal title="그룹 삭제" open={confirmDelete !== null} onOpenChange={(value) => !value && setConfirmDelete(null)}>
        <Modal.Content>
          <Text style={styles.text}>
            {confirmDelete} 그룹과 하위 그룹, 그리고 이 그룹들의 배포 선언(전역·모든 프로젝트)을 지웁니다. 스킬은 버킷에 남습니다. 다음
            "적용" 때 이 그룹으로만 배포된 링크가 제거됩니다.
          </Text>
          <View style={styles.row}>
            <Button
              styles={styles}
              primary
              label={deleteGroup.isPending ? "삭제 중…" : "삭제"}
              disabled={deleteGroup.isPending}
              onPress={() => confirmDelete && deleteGroup.mutate(confirmDelete)}
            />
          </View>
        </Modal.Content>
      </Modal>
    </View>
  );
}
