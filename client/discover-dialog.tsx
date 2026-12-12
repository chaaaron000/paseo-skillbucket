import { useRpc } from "@getpaseo/plugin/client";
import { Modal, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { discoverPoll, discoverStart, importDiscard, sourcesLink, type DiscoverData } from "../shared/rpc.ts";
import type { NameSet } from "../shared/types.ts";
import { useDownloadConfirmation } from "./download-confirmation.tsx";
import { Badge, Button, CheckMark, IconLine, ToneIcon, errorText, useRememberedSet, useRememberedValue, type Styles } from "./ui.tsx";
import { formatElapsed, useJob } from "./use-job.ts";

type Suggestion = DiscoverData["suggestions"][number];

/** Adds one search's outcome to what earlier ones found; the stages of replaced suggestions are orphaned. */
function mergeFound(previous: DiscoverData | null, next: DiscoverData): DiscoverData {
  if (!previous) return next;
  const replaced = new Set([...next.suggestions, ...next.linked].map((value) => value.name));
  return {
    linked: [...previous.linked, ...next.linked],
    suggestions: [...previous.suggestions.filter((value) => !replaced.has(value.name)), ...next.suggestions],
    notFound: next.notFound,
    repositoriesChecked: previous.repositoriesChecked + next.repositoriesChecked,
    errors: [...previous.errors, ...next.errors],
  };
}

const stagesOf = (data: DiscoverData | null) => new Set((data?.suggestions ?? []).map((value) => value.stageId));

/**
 * Finds where bucket skills of unknown origin came from: searches skills.sh by name, fetches the
 * candidate repositories and compares content. Exact copies are linked on the spot; the rest are
 * offered for confirmation. Repositories the directory does not list can be named by hand.
 *
 * The search is a server job and its outcome is remembered, so closing the dialog or leaving the
 * screen neither stops it nor throws away minutes of searching.
 */
export function DiscoverDialog({ styles, open, unsourced, onClose }: { styles: Styles; open: boolean; unsourced: string[]; onClose(): void }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const link = useRpc(sourcesLink);
  const discard = useRpc(importDiscard);
  const [found, setFound] = useRememberedValue<DiscoverData | null>("discover-found", null);
  const [chosen, setChosen] = useRememberedSet("discover-chosen");
  const [manual, setManual] = useState("");
  const download = useDownloadConfirmation(styles);

  const discardStages = (stageIds: NameSet) => {
    for (const stageId of stageIds) void discard({ stageId }).catch(() => undefined);
  };

  const job = useJob("discover", useRpc(discoverStart), useRpc(discoverPoll), {
    onDone: (data: DiscoverData, kind: "search" | "direct") => {
      const merged = mergeFound(found, data);
      const kept = stagesOf(merged);
      discardStages(new Set([...stagesOf(found)].filter((stageId) => !kept.has(stageId))));
      setFound(merged);
      const valid = new Set(merged.suggestions.map((value) => value.name));
      setChosen(new Set([...chosen, ...data.suggestions.filter((value) => value.confident).map((value) => value.name)].filter((name) => valid.has(name))));
      if (kind === "direct") setManual("");
      if (data.linked.length) void queryClient.invalidateQueries();
      if (!open) toast.show(`출처 찾기 완료: 바로 연결 ${data.linked.length}개, 확인 필요 ${data.suggestions.length}개`, { variant: "success" });
    },
    onFailed: (message) => toast.error(message),
    discard: (data) => discardStages(stagesOf(data)),
  });

  const reset = () => {
    setFound(null);
    setChosen(new Set());
    setManual("");
  };
  const throwAway = () => {
    discardStages(stagesOf(found));
    reset();
    onClose();
  };
  const confirm = useMutation({
    mutationFn: () =>
      link({
        items: (found?.suggestions ?? [])
          .filter((value) => chosen.has(value.name))
          .map((value) => ({ name: value.name, stageId: value.stageId, upstreamName: value.upstreamName, source: value.foundIn ? value.source : undefined })),
      }),
    onSuccess: ({ results }) => {
      const bad = results.filter((result) => !result.ok);
      if (bad.length) toast.error(`${bad.length}개 연결 실패: ${bad[0].name} — ${bad[0].message ?? ""}`);
      else toast.show(`${results.length}개 스킬의 출처를 연결했습니다. 출처 그룹으로 묶였습니다.`, { variant: "success" });
      // Linking deleted the downloads it used; those of suggestions left out go too.
      const used = new Set((found?.suggestions ?? []).filter((value) => chosen.has(value.name)).map((value) => value.stageId));
      discardStages(new Set([...stagesOf(found)].filter((stageId) => !used.has(stageId))));
      reset();
      onClose();
      void queryClient.invalidateQueries();
    },
    onError: (error) => toast.error(errorText(error)),
  });

  const byRepo = new Map<string, Suggestion[]>();
  for (const value of found?.suggestions ?? []) byRepo.set(value.source, [...(byRepo.get(value.source) ?? []), value]);
  const toggle = (names: string[], on: boolean) => {
    const next = new Set(chosen);
    for (const name of names) {
      if (on) next.add(name);
      else next.delete(name);
    }
    setChosen(next);
  };

  const progress = job.progress?.total ? ` ${job.progress.done}/${job.progress.total}` : "";
  const status = job.running ? (
    <View style={styles.row}>
      <Button styles={styles} icon="Search" label={`찾는 중${progress}… ${formatElapsed(job.elapsedSeconds)}`} disabled onPress={() => undefined} />
      <Button styles={styles} variant="ghost" label="취소" accessibilityLabel="출처 찾기 취소" onPress={job.cancel} />
      <Text style={styles.muted}>창을 닫아도 계속 찾습니다.</Text>
    </View>
  ) : null;

  return (
    <Modal title="출처 자동 찾기" open={open} onOpenChange={(value) => !value && onClose()}>
      <Modal.Content>
        <View style={{ gap: 12 }}>
          {download.prompt ?? (!found ? (
            <>
              <Text style={styles.text}>출처를 모르는 스킬 {unsourced.length}개의 원래 저장소를 찾습니다.</Text>
              <Text style={styles.muted}>
                스킬 이름을 skills.sh 공개 디렉터리에서 검색하고, 후보 저장소를 임시 폴더에 받아 내용을 비교합니다. 내용이 같으면 바로
                연결하고, 버전이 달라진 것은 아래에서 확인한 뒤 연결합니다. 스킬 이름이 skills.sh로 전송됩니다. 검색 한도 때문에 몇 분 걸릴 수
                있습니다.
              </Text>
              {status ?? (
                <View style={styles.row}>
                  <Button styles={styles} variant="primary" icon="Search" label="찾기 시작"
                    onPress={() => download.ask("스킬 이름을 skills.sh에 전송하고 검색된 GitHub 저장소에서 스킬을 받습니다.", () => void job.run({}, "search"))} />
                </View>
              )}
            </>
          ) : (
            <>
              <View style={[styles.row, { gap: 6 }]}>
                <Badge styles={styles} label={`저장소 ${found.repositoriesChecked}곳 확인`} />
                <Badge styles={styles} label={`바로 연결 ${found.linked.length}`} tone={found.linked.length ? "success" : "muted"} />
                <Badge styles={styles} label={`확인 필요 ${found.suggestions.length}`} tone={found.suggestions.length ? "accent" : "muted"} />
                <Badge styles={styles} label={`못 찾음 ${found.notFound.length}`} />
              </View>
              {status}
              {found.linked.length ? (
                <IconLine styles={styles} icon="Check" tone="success">
                  <Text style={styles.success}>내용이 같아 바로 연결: {found.linked.map((value) => value.name).join(", ")}</Text>
                </IconLine>
              ) : null}

              {[...byRepo].map(([repo, items]) => {
                const names = items.map((value) => value.name);
                const all = names.every((name) => chosen.has(name));
                const some = names.some((name) => chosen.has(name));
                return (
                  <View key={repo} style={[styles.section, { paddingTop: 10, gap: 6 }]}>
                    <Pressable
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: all }}
                      accessibilityLabel={`${repo} 전체 선택`}
                      style={styles.line}
                      onPress={() => toggle(names, !all)}
                    >
                      <CheckMark styles={styles} state={all ? "on" : some ? "mixed" : "off"} />
                      <ToneIcon styles={styles} name="GitBranch" />
                      <Text style={[styles.heading, { flex: 1, minWidth: 0 }]} numberOfLines={1}>
                        {repo}
                      </Text>
                      <Badge styles={styles} label={`${items.length}개`} />
                    </Pressable>
                    {items.map((value) => {
                      const on = chosen.has(value.name);
                      return (
                        <Pressable
                          key={value.name}
                          accessibilityRole="checkbox"
                          accessibilityState={{ checked: on }}
                          accessibilityLabel={value.name}
                          style={[styles.line, { paddingLeft: 24, alignItems: "flex-start" as const }]}
                          onPress={() => toggle([value.name], !on)}
                        >
                          <View style={{ paddingTop: 1 }}>
                            <CheckMark styles={styles} state={on ? "on" : "off"} />
                          </View>
                          <View style={{ flex: 1, minWidth: 0 }}>
                            <Text style={styles.text}>
                              {value.name}
                              {value.upstreamName ? <Text style={styles.muted}> · 저장소에서의 이름: {value.upstreamName}</Text> : null}
                              <Text style={value.confident ? styles.muted : styles.warning}> · 내용 {Math.round(value.similarity * 100)}% 일치</Text>
                            </Text>
                            {value.foundIn ? <Text style={styles.muted}>원본에서는 이름이 바뀌었거나 빠져서, 포크 {value.foundIn}에서 찾음</Text> : null}
                            {!value.confident ? <Text style={styles.warning}>이름만 같은 다른 스킬일 수 있습니다</Text> : null}
                          </View>
                        </Pressable>
                      );
                    })}
                  </View>
                );
              })}

              {found.notFound.length ? (
                <View style={[styles.section, { paddingTop: 10, gap: 6 }]}>
                  <Text style={styles.text}>못 찾음 {found.notFound.length}개</Text>
                  <Text style={styles.muted}>{found.notFound.join(", ")}</Text>
                  <Text style={styles.muted}>디렉터리에 없는 저장소(개인 저장소 등)라면 직접 적어 주세요. 그 저장소들에서만 찾습니다.</Text>
                  <View style={styles.line}>
                    <TextInput
                      accessibilityLabel="직접 찾을 저장소"
                      placeholder="owner/repo, owner/repo2"
                      placeholderTextColor={styles.colors.foregroundMuted}
                      autoCapitalize="none"
                      autoCorrect={false}
                      style={[styles.input, { flex: 1, minWidth: 0 }]}
                      value={manual}
                      onChangeText={setManual}
                    />
                    <Button
                      styles={styles}
                      label="여기서 찾기"
                      disabled={!manual.trim() || job.running}
                      onPress={() =>
                        download.ask(manual, () =>
                          void job.run({ names: found.notFound, sources: manual.split(/[\s,]+/).map((value) => value.trim()).filter(Boolean) }, "direct")
                        )
                      }
                    />
                  </View>
                </View>
              ) : null}

              {found.errors.map((error, index) => (
                <IconLine key={`${error.source}:${index}`} styles={styles} icon="CircleAlert" tone="danger">
                  <Text style={styles.danger} numberOfLines={2}>
                    {error.source}: {error.message}
                  </Text>
                </IconLine>
              ))}

              <View style={[styles.row, styles.section]}>
                {found.suggestions.length ? (
                  <Button
                    styles={styles}
                    variant="primary"
                    icon="Link2"
                    label={confirm.isPending ? "연결 중…" : `선택한 ${chosen.size}개 출처 연결`}
                    disabled={!chosen.size || confirm.isPending || job.running}
                    onPress={() => confirm.mutate()}
                  />
                ) : null}
                <Button styles={styles} label="닫기" onPress={found.suggestions.length || job.running ? onClose : throwAway} />
                {found.suggestions.length ? (
                  <Button styles={styles} variant="ghost" label="결과 버리기" disabled={job.running || confirm.isPending} onPress={throwAway} />
                ) : null}
              </View>
              <Text style={styles.muted}>
                연결해도 스킬 내용은 바뀌지 않습니다. 버전이 다른 것은 "업데이트"에서 새 버전으로 받을 수 있습니다.
              </Text>
            </>
          ))}
        </View>
      </Modal.Content>
    </Modal>
  );
}
