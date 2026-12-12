import { useRpc } from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { importDiscard, updatesApply, updatesPoll, updatesStart, type UpdateCheckData } from "../shared/rpc.ts";
import type { NameSet } from "../shared/types.ts";
import { useDownloadConfirmation } from "./download-confirmation.tsx";
import { Button, CheckMark, IconLine, errorText, type Styles } from "./ui.tsx";
import { formatElapsed, useJob } from "./use-job.ts";

type Updates = UpdateCheckData;

/**
 * Fetches every recorded source and offers the skills whose content changed. The check runs as a
 * server job, so closing the dialog does not stop it; reopening shows where it is.
 */
export function UpdatesView({ styles }: { styles: Styles }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const discard = useRpc(importDiscard);
  const apply = useRpc(updatesApply);
  const [updates, setUpdates] = useState<Updates | null>(null);
  const [chosen, setChosen] = useState<NameSet>(new Set());
  const download = useDownloadConfirmation(styles);

  const runCheck = useJob("updates-check", useRpc(updatesStart), useRpc(updatesPoll), {
    onDone: (data: Updates) => {
      setUpdates(data);
      setChosen(new Set(data.updates.filter((update) => !update.locallyModified).map((update) => update.name)));
      if (!data.updates.length && !data.errors.length) toast.show("모든 스킬이 최신입니다.", { variant: "success" });
    },
    onFailed: (message) => toast.error(message),
    discard: (data) => {
      for (const stageId of new Set(data.updates.map((update) => update.stageId))) void discard({ stageId }).catch(() => undefined);
    },
  });
  const checkLabel = () => {
    const progress = runCheck.progress;
    const count = progress && progress.total ? ` ${Math.min(progress.done + 1, progress.total)}/${progress.total}` : "";
    return `확인 중${count}… ${formatElapsed(runCheck.elapsedSeconds)}`;
  };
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

  if (download.prompt) return download.prompt;
  return (
    <View style={{ gap: 10 }}>
      <Text style={styles.muted}>
        출처가 기록된 스킬의 저장소를 다시 받아 비교합니다. 업데이트하면 버킷 원본이 바뀌고, 배포된 링크에 바로 반영됩니다. 출처를 모르는
        스킬은 버킷 패널의 "출처 자동 찾기"로 연결하거나, 그 저장소를 다시 가져오면 연결됩니다.
      </Text>
      <View style={styles.row}>
        <Button
          styles={styles}
          icon="RefreshCw"
          label={runCheck.running ? checkLabel() : "업데이트 확인"}
          disabled={runCheck.running}
          onPress={() => download.ask("등록된 원격 저장소에서 최신 스킬을 받아 버킷과 비교합니다.", () => void runCheck.run({}, undefined))}
        />
        {runCheck.running ? <Button styles={styles} variant="ghost" label="취소" onPress={runCheck.cancel} /> : null}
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
            style={[styles.line, { alignItems: "flex-start" as const }]}
            onPress={() => {
              const next = new Set(chosen);
              if (on) next.delete(update.name);
              else next.add(update.name);
              setChosen(next);
            }}
          >
            <View style={{ paddingTop: 1 }}>
              <CheckMark styles={styles} state={on ? "on" : "off"} />
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.text}>
                {update.name} <Text style={styles.muted}>· {update.source}</Text>
              </Text>
              {update.locallyModified ? (
                <IconLine styles={styles} icon="TriangleAlert" tone="warning">
                  <Text style={styles.warning}>버킷에서 직접 고친 내용이 있습니다. 업데이트하면 덮어씁니다(Git 백업에는 남음).</Text>
                </IconLine>
              ) : null}
            </View>
          </Pressable>
        );
      })}
      {updates?.updates.length ? (
        <View style={styles.row}>
          <Button
            styles={styles}
            variant="primary"
            label={runApply.isPending ? "업데이트 중…" : `선택한 ${chosen.size}개 업데이트`}
            disabled={!chosen.size || runApply.isPending}
            onPress={() => runApply.mutate()}
          />
        </View>
      ) : null}
    </View>
  );
}
