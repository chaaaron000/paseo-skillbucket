import type { RpcOutput } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { Modal, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { inboxCollect, type InboxItem, type Scope } from "../shared/rpc.ts";
import { HARNESSES, targetById } from "../shared/targets.ts";
import { Button, errorText, type Styles } from "./ui.tsx";

export type CollectIntent = "copy" | "adopt";
type Mode = "copy" | "adopt" | "consolidate";
type Result = RpcOutput<typeof inboxCollect>["results"][number];

const MODES: { value: Mode; label: string; detail: string }[] = [
  {
    value: "consolidate",
    label: "기본 경로로 정리하며 인수 (추천)",
    detail:
      "버킷 링크는 이 범위의 기본 경로에만 둡니다. 다른 폴더(.codex, .omp, .copilot 등)에 있던 사본·링크는 치웁니다. 다른 도구가 하네스마다 복제해 둔 스킬을 옮길 때 씁니다.",
  },
  {
    value: "adopt",
    label: "있던 자리 그대로 인수",
    detail: "스킬이 보이던 모든 자리를 버킷 링크로 바꿉니다. 지원 중단·관리 밖 폴더(.codex, .junie)만 치웁니다.",
  },
];

const VERB: Record<Result["status"], string> = {
  imported: "버킷에 복사",
  "already-in-bucket": "이미 버킷에 있음",
  adopted: "버킷 링크로 교체",
  removed: "치움",
  deployed: "새 버킷 링크",
  skipped: "다른 도구의 사본이라 둠",
  conflict: "충돌",
  error: "오류",
};

const shortPath = (targetId: string) => targetById(targetId)?.path.replace(/\/skills$/, "") ?? targetId;

/** Confirms collecting or adopting inbox skills, previewing every change per folder first. */
export function CollectDialog({
  styles,
  request,
  onClose,
}: {
  styles: Styles;
  request: { items: InboxItem[]; intent: CollectIntent } | null;
  onClose(): void;
}) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const collect = useRpc(inboxCollect);
  const [adoptMode, setAdoptMode] = useState<Mode>("consolidate");
  const mode: Mode = request?.intent === "copy" ? "copy" : adoptMode;
  const items = request
    ? request.items.flatMap((item) =>
        // Copying needs one place to copy from; adopting touches every place the skill shows up.
        (mode === "copy" ? item.locations.slice(0, 1) : item.locations).map(({ scope, targetId }) => ({ scope, targetId, name: item.name })),
      )
    : [];
  // Results name their scope; show it the way the inbox does.
  const labels = new Map<string, string>();
  for (const item of request?.items ?? []) for (const location of item.locations) labels.set(JSON.stringify(location.scope), location.scopeLabel);
  const scopeLabel = (scope: Scope) => labels.get(JSON.stringify(scope)) ?? (scope.kind === "global" ? "전역" : scope.root);
  const manyScopes = labels.size > 1;

  const preview = useQuery({
    queryKey: ["collect-preview", mode, items],
    queryFn: () => collect({ items, mode, dryRun: true }),
    enabled: request !== null && items.length > 0,
    staleTime: 0,
  });
  const run = useMutation({
    mutationFn: () => collect({ items, mode }),
    onSuccess: ({ results }) => {
      const bad = results.filter((result) => result.status === "error" || result.status === "conflict");
      if (bad.length) toast.error(`${bad.length}건 실패. 예: ${bad[0].name} — ${bad[0].message ?? bad[0].status}`);
      else toast.show(`${new Set(results.map((result) => result.name)).size}개 스킬 처리 완료`, { variant: "success" });
      onClose();
      void queryClient.invalidateQueries();
    },
    onError: (error) => toast.error(errorText(error)),
  });

  const results = preview.data?.results ?? [];
  // Per folder, how many skills each kind of change touches.
  const byFolder = new Map<string, Map<Result["status"], number>>();
  for (const result of results) {
    if (result.status === "error" || result.status === "conflict") continue;
    const folder = manyScopes ? `${scopeLabel(result.scope)} · ${shortPath(result.targetId)}` : shortPath(result.targetId);
    const counts = byFolder.get(folder) ?? new Map();
    counts.set(result.status, (counts.get(result.status) ?? 0) + 1);
    byFolder.set(folder, counts);
  }
  const problems = results.filter((result) => result.status === "error" || result.status === "conflict");
  const skills = new Set(results.map((result) => result.name)).size;

  // Harnesses that see a skill now but would not after this change: clearing a folder can hide a
  // skill from a harness that reads no other folder the skill stays in.
  const harnessesOf = (targetIds: string[]) => new Set(targetIds.flatMap((id) => targetById(id)?.harnesses ?? []));
  const lost = new Map<string, number>();
  // Global and each project are separate places a harness looks, so compare within one scope.
  for (const key of new Set(results.map((result) => `${result.name}::${JSON.stringify(result.scope)}`))) {
    const mine = results.filter((result) => `${result.name}::${JSON.stringify(result.scope)}` === key);
    const before = harnessesOf(mine.filter((result) => result.status !== "deployed").map((result) => result.targetId));
    const after = harnessesOf(
      mine.filter((result) => ["adopted", "deployed", "skipped", "imported", "already-in-bucket", "conflict", "error"].includes(result.status)).map((result) => result.targetId),
    );
    for (const harness of before) if (!after.has(harness)) lost.set(harness, (lost.get(harness) ?? 0) + 1);
  }
  const harnessLabel = (id: string) => HARNESSES.find((harness) => harness.id === id)?.label ?? id;

  return (
    <Modal title={request?.intent === "copy" ? "버킷에 담기" : "인수하기"} open={request !== null} onOpenChange={(open) => !open && onClose()}>
      <Modal.Content>
        {request ? (
          <View style={{ gap: 10 }}>
            {request.intent === "adopt"
              ? MODES.map((option) => {
                  const on = adoptMode === option.value;
                  return (
                    <Pressable
                      key={option.value}
                      accessibilityRole="radio"
                      accessibilityState={{ selected: on }}
                      accessibilityLabel={option.label}
                      style={[styles.row, { alignItems: "flex-start" as const, flexWrap: "nowrap" as const }]}
                      onPress={() => setAdoptMode(option.value)}
                    >
                      <Text style={styles.text}>{on ? "◉" : "○"}</Text>
                      <View style={{ flexShrink: 1 }}>
                        <Text style={styles.text}>{option.label}</Text>
                        <Text style={styles.muted}>{option.detail}</Text>
                      </View>
                    </Pressable>
                  );
                })
              : (
                <Text style={styles.text}>스킬을 버킷으로 복사합니다. 원래 자리는 건드리지 않습니다.</Text>
              )}

            <Text style={styles.heading}>미리보기 · 스킬 {skills || request.items.length}개</Text>
            {preview.isLoading ? <Text style={styles.muted}>계산 중…</Text> : null}
            {preview.error ? <Text style={styles.danger}>{errorText(preview.error)}</Text> : null}
            {[...byFolder].map(([folder, counts]) => (
              <Text key={folder} style={styles.text}>
                {folder}
                <Text style={styles.muted}>
                  {"  "}
                  {[...counts].map(([status, count]) => `${VERB[status]} ${count}`).join(" · ")}
                </Text>
              </Text>
            ))}
            {lost.size ? (
              <View style={[styles.card, { borderColor: styles.colors.statusWarning, padding: 8, gap: 4 }]}>
                <Text style={styles.warning}>이렇게 하면 다음 하네스에서 안 보이게 되는 스킬이 있습니다</Text>
                {[...lost].map(([harness, count]) => (
                  <Text key={harness} style={styles.text}>
                    {harnessLabel(harness)} <Text style={styles.muted}>· 스킬 {count}개</Text>
                  </Text>
                ))}
                <Text style={styles.muted}>
                  쓰는 하네스라면, 오른쪽 위 "놓으면 배포될 경로"에서 그 하네스가 읽는 경로를 켠 뒤 다시 여세요. 쓰지 않는 하네스면 그대로 진행해도 됩니다.
                </Text>
              </View>
            ) : null}
            {problems.slice(0, 20).map((result) => (
              <Text key={`${result.name}:${result.targetId}`} style={styles.warning}>
                ⚠️ {result.name} ({manyScopes ? `${scopeLabel(result.scope)} · ` : ""}{shortPath(result.targetId)}): {result.message ?? VERB[result.status]}
              </Text>
            ))}
            {problems.length > 20 ? <Text style={styles.muted}>…외 {problems.length - 20}건</Text> : null}
            {mode !== "copy" ? (
              <Text style={styles.muted}>
                링크는 링크만 지우고, 실제 폴더는 버킷의 .local/adopted-backup으로 옮겨 둡니다. 다른 도구가 가진 원본은 건드리지 않습니다.
              </Text>
            ) : null}
            <View style={styles.row}>
              <Button
                styles={styles}
                primary
                label={run.isPending ? "처리 중…" : "실행"}
                disabled={run.isPending || !preview.data}
                onPress={() => run.mutate()}
              />
            </View>
          </View>
        ) : null}
      </Modal.Content>
    </Modal>
  );
}
