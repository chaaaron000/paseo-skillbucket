import type { RpcOutput } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { updatesApply, updatesCheck } from "../shared/rpc.ts";
import { Button, errorText, type Styles } from "./ui.tsx";

type Updates = RpcOutput<typeof updatesCheck>;

/** Fetches every recorded source and offers the skills whose content changed. */
export function UpdatesView({ styles }: { styles: Styles }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const check = useRpc(updatesCheck);
  const apply = useRpc(updatesApply);
  const [updates, setUpdates] = useState<Updates | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());

  const runCheck = useMutation({
    mutationFn: () => check({}),
    onSuccess: (data) => {
      setUpdates(data);
      setChosen(new Set(data.updates.filter((update) => !update.locallyModified).map((update) => update.name)));
      if (!data.updates.length && !data.errors.length) toast.show("모든 스킬이 최신입니다.", { variant: "success" });
    },
    onError: (error) => toast.error(errorText(error)),
  });
  const runApply = useMutation({
    mutationFn: () =>
      apply({ items: (updates?.updates ?? []).filter((update) => chosen.has(update.name)).map(({ stageId, name }) => ({ stageId, name })) }),
    onSuccess: ({ results }) => {
      const bad = results.filter((result) => result.status === "error");
      if (bad.length) toast.error(`${bad.length}개 실패: ${bad[0].message ?? ""}`);
      else toast.show(`${results.length}개를 업데이트했습니다. 배포된 링크에 바로 반영됩니다.`, { variant: "success" });
      setUpdates(null);
      void queryClient.invalidateQueries();
    },
    onError: (error) => toast.error(errorText(error)),
  });

  return (
    <View style={{ gap: 10 }}>
      <Text style={styles.muted}>
        출처가 기록된 스킬의 저장소를 다시 받아 비교합니다. 업데이트하면 버킷 원본이 바뀌고, 배포된 링크에 바로 반영됩니다. 출처를 모르는
        스킬은 그 저장소를 설치창에서 다시 받으면 출처가 연결됩니다.
      </Text>
      <View style={styles.row}>
        <Button styles={styles} label={runCheck.isPending ? "확인 중…" : "업데이트 확인"} disabled={runCheck.isPending} onPress={() => runCheck.mutate()} />
      </View>
      {updates?.errors.map((error) => (
        <Text key={error.source} style={styles.danger}>
          {error.source}: {error.message}
        </Text>
      ))}
      {updates?.updates.map((update) => {
        const on = chosen.has(update.name);
        return (
          <Pressable
            key={update.name}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: on }}
            accessibilityLabel={update.name}
            style={styles.row}
            onPress={() => {
              const next = new Set(chosen);
              if (on) next.delete(update.name);
              else next.add(update.name);
              setChosen(next);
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
            label={runApply.isPending ? "업데이트 중…" : `선택한 ${chosen.size}개 업데이트`}
            disabled={!chosen.size || runApply.isPending}
            onPress={() => runApply.mutate()}
          />
        </View>
      ) : null}
    </View>
  );
}
