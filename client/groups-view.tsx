import { useRpc } from "@getpaseo/plugin/client";
import { Modal, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { groupDelete, groupSave, groupsList } from "../shared/rpc.ts";
import { Button, errorText, type Styles } from "./ui.tsx";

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
  const shown = (data?.skills ?? []).filter(
    (skill) => !filter || skill.name.toLowerCase().includes(filter.toLowerCase()) || skill.description?.toLowerCase().includes(filter.toLowerCase()),
  );

  return (
    <View style={{ gap: 16 }}>
      <Text style={styles.muted}>
        그룹은 함께 쓰는 스킬 묶음입니다. 배포 탭에서 그룹 행을 켜면 묶인 스킬이 한꺼번에 배포됩니다. 한 스킬이 여러 그룹에 들어갈
        수 있고, 어느 그룹이든 원하는 동안은 배포가 유지됩니다.
      </Text>
      <View style={styles.row}>
        <Button
          styles={styles}
          primary
          label="새 그룹"
          disabled={!data?.skills.length}
          onPress={() => setDraft({ name: "", skills: new Set() })}
        />
        {data && !data.skills.length ? <Text style={styles.muted}>먼저 스킬을 버킷에 담으세요.</Text> : null}
      </View>
      {groups.error ? <Text style={styles.danger}>{errorText(groups.error)}</Text> : null}
      {data?.groups.length === 0 ? <Text style={styles.muted}>아직 그룹이 없습니다.</Text> : null}
      {data?.groups.map((group) => (
        <View key={group.name} style={styles.card}>
          <View style={[styles.row, { justifyContent: "space-between" as const }]}>
            <Text style={styles.heading}>
              📦 {group.name} <Text style={styles.muted}>· 스킬 {group.skills.length}개</Text>
            </Text>
            <View style={styles.row}>
              <Button
                styles={styles}
                label="편집"
                onPress={() => setDraft({ original: group.name, name: group.name, skills: new Set(group.skills) })}
              />
              <Button styles={styles} label="삭제" onPress={() => setConfirmDelete(group.name)} />
            </View>
          </View>
          <Text style={styles.muted}>{group.skills.join(", ") || "비어 있음"}</Text>
        </View>
      ))}

      <Modal title={draft?.original ? `그룹 편집: ${draft.original}` : "새 그룹"} open={draft !== null} onOpenChange={(open) => !open && setDraft(null)}>
        <Modal.Content>
          {draft ? (
            <View style={{ gap: 10 }}>
              <TextInput
                accessibilityLabel="그룹 이름"
                placeholder="그룹 이름 (예: unity-dev)"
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
                      <Text style={styles.text}>{skill.name}</Text>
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
                  disabled={saveDraft.isPending || !draft.name.trim()}
                  onPress={() => saveDraft.mutate(draft)}
                />
              </View>
            </View>
          ) : null}
        </Modal.Content>
      </Modal>

      <Modal title="그룹 삭제" open={confirmDelete !== null} onOpenChange={(open) => !open && setConfirmDelete(null)}>
        <Modal.Content>
          <Text style={styles.text}>
            {confirmDelete} 그룹과 이 그룹의 배포 선언(전역·모든 프로젝트)을 지웁니다. 스킬은 버킷에 남습니다. 다음 "적용" 때 이
            그룹으로만 배포된 링크가 제거됩니다.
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
