import type { RpcOutput } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { importCommit, importDiscard, importStage, updatesApply, updatesCheck, type StagedData } from "../shared/rpc.ts";
import { Button, errorText, type Styles } from "./ui.tsx";

type Updates = RpcOutput<typeof updatesCheck>;

export function AddView({ styles }: { styles: Styles }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const stage = useRpc(importStage);
  const commit = useRpc(importCommit);
  const discard = useRpc(importDiscard);
  const check = useRpc(updatesCheck);
  const applyUpdates = useRpc(updatesApply);

  const [remote, setRemote] = useState("");
  const [local, setLocal] = useState("");
  const [staged, setStaged] = useState<StagedData | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [group, setGroup] = useState("");
  const [updates, setUpdates] = useState<Updates | null>(null);
  const [chosenUpdates, setChosenUpdates] = useState<Set<string>>(new Set());

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["matrix"] });
    void queryClient.invalidateQueries({ queryKey: ["groups"] });
    void queryClient.invalidateQueries({ queryKey: ["bucket-info"] });
  };
  const onError = (error: unknown) => toast.error(errorText(error));

  const fetchSource = useMutation({
    mutationFn: (input: { kind: "remote" | "local"; source: string }) => stage(input),
    onSuccess: (data) => {
      setStaged(data);
      setChosen(new Set(data.skills.filter((skill) => skill.bucketMatch === "none").map((skill) => skill.name)));
      setGroup(data.suggestedGroup ?? "");
    },
    onError,
  });
  const bringIn = useMutation({
    mutationFn: () => commit({ stageId: staged!.stageId, names: [...chosen], group: group.trim() || undefined }),
    onSuccess: ({ results }) => {
      const bad = results.filter((result) => result.status === "conflict" || result.status === "error");
      if (bad.length) toast.error(`${bad.length}개 실패. 예: ${bad[0].name} — ${bad[0].message ?? bad[0].status}`);
      else toast.show(`${results.length}개를 버킷에 담았습니다. 배포 탭에서 배포하세요.`, { variant: "success" });
      setStaged(null);
      setRemote("");
      setLocal("");
      refresh();
    },
    onError,
  });
  const cancel = useMutation({
    mutationFn: () => discard({ stageId: staged!.stageId }),
    onSettled: () => setStaged(null),
  });
  const runCheck = useMutation({
    mutationFn: () => check({}),
    onSuccess: (data) => {
      setUpdates(data);
      setChosenUpdates(new Set(data.updates.filter((update) => !update.locallyModified).map((update) => update.name)));
      if (!data.updates.length && !data.errors.length) toast.show("모든 스킬이 최신입니다.", { variant: "success" });
    },
    onError,
  });
  const runUpdates = useMutation({
    mutationFn: () =>
      applyUpdates({
        items: (updates?.updates ?? []).filter((update) => chosenUpdates.has(update.name)).map(({ stageId, name }) => ({ stageId, name })),
      }),
    onSuccess: ({ results }) => {
      const bad = results.filter((result) => result.status === "error");
      if (bad.length) toast.error(`${bad.length}개 실패: ${bad[0].message ?? ""}`);
      else toast.show(`${results.length}개를 업데이트했습니다. 배포된 링크에 바로 반영됩니다.`, { variant: "success" });
      setUpdates(null);
      refresh();
    },
    onError,
  });

  const busy = fetchSource.isPending;
  return (
    <View style={{ gap: 16 }}>
      {!staged ? (
        <>
          <View style={styles.card}>
            <Text style={styles.heading}>원격에서 담기</Text>
            <Text style={styles.muted}>
              GitHub 단축형(owner/repo), 저장소 URL, 하위 경로 URL, 태그·커밋 고정(owner/repo@v1.0)을 받습니다. vercel-labs skills CLI로
              임시 폴더에 받기만 하고, 확인한 것만 버킷에 넣습니다. 하네스 폴더에는 아무것도 설치하지 않습니다.
            </Text>
            <View style={styles.row}>
              <TextInput
                accessibilityLabel="스킬 소스"
                placeholder="Unity-Technologies/unity-skills"
                placeholderTextColor={styles.colors.foregroundMuted}
                autoCapitalize="none"
                autoCorrect={false}
                style={styles.input}
                value={remote}
                onChangeText={setRemote}
              />
              <Button
                styles={styles}
                primary
                label={busy ? "받는 중…" : "받아서 보기"}
                disabled={!remote.trim() || busy}
                onPress={() => fetchSource.mutate({ kind: "remote", source: remote.trim() })}
              />
            </View>
          </View>
          <View style={styles.card}>
            <Text style={styles.heading}>로컬 폴더에서 담기</Text>
            <Text style={styles.muted}>SKILL.md가 있는 폴더, 또는 그런 폴더들을 담은 상위 폴더.</Text>
            <View style={styles.row}>
              <TextInput
                accessibilityLabel="로컬 폴더 경로"
                placeholder="D:\my-skills"
                placeholderTextColor={styles.colors.foregroundMuted}
                autoCapitalize="none"
                autoCorrect={false}
                style={styles.input}
                value={local}
                onChangeText={setLocal}
              />
              <Button
                styles={styles}
                label={busy ? "읽는 중…" : "읽어서 보기"}
                disabled={!local.trim() || busy}
                onPress={() => fetchSource.mutate({ kind: "local", source: local.trim() })}
              />
            </View>
          </View>
        </>
      ) : (
        <View style={styles.card}>
          <Text style={styles.heading}>받은 스킬 {staged.skills.length}개 검토</Text>
          <Text style={styles.muted}>{staged.source}</Text>
          <View style={styles.row}>
            <Text style={styles.text}>그룹으로 묶기</Text>
            <TextInput
              accessibilityLabel="그룹 이름"
              placeholder="그룹 없음"
              placeholderTextColor={styles.colors.foregroundMuted}
              style={styles.input}
              value={group}
              onChangeText={setGroup}
            />
          </View>
          {staged.skills.map((skill) => {
            const on = chosen.has(skill.name);
            const disabled = skill.bucketMatch === "same";
            return (
              <Pressable
                key={skill.name}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: on, disabled }}
                accessibilityLabel={skill.name}
                disabled={disabled}
                style={[styles.row, { alignItems: "flex-start" as const }]}
                onPress={() => {
                  const next = new Set(chosen);
                  if (on) next.delete(skill.name);
                  else next.add(skill.name);
                  setChosen(next);
                }}
              >
                <Text style={styles.text}>{disabled ? "✓" : on ? "☑" : "☐"}</Text>
                <View style={{ flexShrink: 1, gap: 2 }}>
                  <Text style={styles.text}>
                    {skill.name} <Text style={styles.muted}>· 파일 {skill.files}개</Text>
                  </Text>
                  {skill.description ? (
                    <Text style={styles.muted} numberOfLines={2}>
                      {skill.description}
                    </Text>
                  ) : null}
                  {skill.bucketMatch === "same" ? <Text style={styles.muted}>버킷에 같은 내용이 이미 있음</Text> : null}
                  {skill.bucketMatch === "different" ? (
                    <Text style={styles.warning}>⚠️ 버킷에 같은 이름의 다른 스킬이 있음. 담으면 충돌로 건너뜁니다.</Text>
                  ) : null}
                  {skill.scripts.length ? (
                    <Text style={styles.warning}>
                      실행 가능한 파일 {skill.scripts.length}개: {skill.scripts.slice(0, 5).join(", ")}
                      {skill.scripts.length > 5 ? " …" : ""}
                    </Text>
                  ) : null}
                </View>
              </Pressable>
            );
          })}
          <Text style={styles.muted}>스킬은 에이전트 권한으로 실행됩니다. 담기 전에 내용을 확인하세요.</Text>
          <View style={styles.row}>
            <Button
              styles={styles}
              primary
              label={bringIn.isPending ? "담는 중…" : `선택한 ${chosen.size}개 담기`}
              disabled={!chosen.size || bringIn.isPending}
              onPress={() => bringIn.mutate()}
            />
            <Button styles={styles} label="취소" onPress={() => cancel.mutate()} />
          </View>
        </View>
      )}

      <View style={styles.card}>
        <Text style={styles.heading}>업데이트</Text>
        <Text style={styles.muted}>출처가 기록된 스킬의 원격 최신 내용을 받아 비교합니다. 업데이트하면 버킷 원본이 바뀌고, 배포된 링크에 바로 반영됩니다.</Text>
        <View style={styles.row}>
          <Button styles={styles} label={runCheck.isPending ? "확인 중…" : "업데이트 확인"} disabled={runCheck.isPending} onPress={() => runCheck.mutate()} />
        </View>
        {updates?.errors.map((error) => (
          <Text key={error.source} style={styles.danger}>
            {error.source}: {error.message}
          </Text>
        ))}
        {updates?.updates.map((update) => {
          const on = chosenUpdates.has(update.name);
          return (
            <Pressable
              key={update.name}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: on }}
              accessibilityLabel={update.name}
              style={styles.row}
              onPress={() => {
                const next = new Set(chosenUpdates);
                if (on) next.delete(update.name);
                else next.add(update.name);
                setChosenUpdates(next);
              }}
            >
              <Text style={styles.text}>{on ? "☑" : "☐"}</Text>
              <View style={{ flexShrink: 1 }}>
                <Text style={styles.text}>
                  {update.name} <Text style={styles.muted}>· {update.source}</Text>
                </Text>
                {update.locallyModified ? (
                  <Text style={styles.warning}>⚠️ 버킷에서 직접 고친 내용이 있습니다. 업데이트하면 덮어씁니다(Git 백업에는 남음).</Text>
                ) : null}
              </View>
            </Pressable>
          );
        })}
        {updates?.updates.length ? (
          <View style={styles.row}>
            <Button
              styles={styles}
              primary
              label={runUpdates.isPending ? "업데이트 중…" : `선택한 ${chosenUpdates.size}개 업데이트`}
              disabled={!chosenUpdates.size || runUpdates.isPending}
              onPress={() => runUpdates.mutate()}
            />
          </View>
        ) : null}
      </View>
    </View>
  );
}
