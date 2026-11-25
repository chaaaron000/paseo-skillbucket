import type { RpcOutput } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { importCommit, importDiscard, importStage, updatesApply, updatesCheck, type StagedData } from "../shared/rpc.ts";
import { StagedReview, defaultChoice } from "./staged-review.tsx";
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
      setChosen(defaultChoice(data));
      setGroup("");
    },
    onError,
  });
  const bringIn = useMutation({
    mutationFn: () =>
      commit({
        stageId: staged!.stageId,
        names: [...chosen],
        group: group.trim() || undefined,
        replace: staged!.skills.filter((skill) => skill.bucketMatch === "different" && chosen.has(skill.name)).map((skill) => skill.name),
      }),
    onSuccess: ({ results }) => {
      const bad = results.filter((result) => result.status === "conflict" || result.status === "error");
      if (bad.length) toast.error(`${bad.length}개 실패. 예: ${bad[0].name} — ${bad[0].message ?? bad[0].status}`);
      else {
        const count = (status: string) => results.filter((result) => result.status === status).length;
        const parts = [
          count("added") ? `${count("added")}개 담음` : "",
          count("linked") ? `${count("linked")}개 출처 연결` : "",
          count("updated") ? `${count("updated")}개 교체` : "",
        ].filter(Boolean);
        toast.show(`${parts.join(" · ") || "변경 없음"}. 배포 탭에서 그룹 단위로 배포할 수 있습니다.`, { variant: "success" });
      }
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
            <Text style={styles.muted}>
              출처를 모르는 기존 스킬은 그 저장소를 여기서 다시 받으면 내용을 비교해 출처가 연결되고 출처 그룹으로 묶입니다(복사 없음).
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
        <StagedReview
          styles={styles}
          staged={staged}
          chosen={chosen}
          onChange={setChosen}
          group={group}
          onGroupChange={setGroup}
          pending={bringIn.isPending}
          onCommit={() => bringIn.mutate()}
          onCancel={() => cancel.mutate()}
        />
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
