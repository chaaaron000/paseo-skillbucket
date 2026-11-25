import type { RpcOutput } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { Modal, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { importDiscard, sourcesDiscover, sourcesLink } from "../shared/rpc.ts";
import { Button, errorText, type Styles } from "./ui.tsx";

type Found = RpcOutput<typeof sourcesDiscover>;
type Suggestion = Found["suggestions"][number];

/**
 * Finds where bucket skills of unknown origin came from: searches skills.sh by name, fetches the
 * candidate repositories and compares content. Exact copies are linked on the spot; the rest are
 * offered for confirmation. Repositories the directory does not list can be named by hand.
 */
export function DiscoverDialog({ styles, open, unsourced, onClose }: { styles: Styles; open: boolean; unsourced: string[]; onClose(): void }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const discover = useRpc(sourcesDiscover);
  const link = useRpc(sourcesLink);
  const discard = useRpc(importDiscard);
  const [found, setFound] = useState<Found | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [manual, setManual] = useState("");

  const merge = (next: Found) => {
    setFound((previous) => {
      if (!previous) return next;
      const names = new Set(next.suggestions.map((value) => value.name));
      return {
        linked: [...previous.linked, ...next.linked],
        suggestions: [...previous.suggestions.filter((value) => !names.has(value.name)), ...next.suggestions],
        notFound: next.notFound,
        repositoriesChecked: previous.repositoriesChecked + next.repositoriesChecked,
        errors: [...previous.errors, ...next.errors],
      };
    });
    setChosen((previous) => new Set([...previous, ...next.suggestions.filter((value) => value.confident).map((value) => value.name)]));
    if (next.linked.length) void queryClient.invalidateQueries();
  };

  const search = useMutation({ mutationFn: () => discover({}), onSuccess: merge, onError: (error) => toast.error(errorText(error)) });
  const direct = useMutation({
    mutationFn: () =>
      discover({
        names: found?.notFound ?? unsourced,
        sources: manual.split(/[\s,]+/).map((value) => value.trim()).filter(Boolean),
      }),
    onSuccess: (data) => {
      merge(data);
      setManual("");
    },
    onError: (error) => toast.error(errorText(error)),
  });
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
      close(false);
      void queryClient.invalidateQueries();
    },
    onError: (error) => toast.error(errorText(error)),
  });

  const close = (discardStages = true) => {
    if (discardStages && found) {
      for (const stageId of new Set(found.suggestions.map((value) => value.stageId))) void discard({ stageId }).catch(() => undefined);
    }
    setFound(null);
    setChosen(new Set());
    onClose();
  };

  const busy = search.isPending || direct.isPending;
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

  return (
    <Modal title="출처 자동 찾기" open={open} onOpenChange={(value) => !value && close()}>
      <Modal.Content>
        <View style={{ gap: 10 }}>
          {!found ? (
            <>
              <Text style={styles.text}>출처를 모르는 스킬 {unsourced.length}개의 원래 저장소를 찾습니다.</Text>
              <Text style={styles.muted}>
                스킬 이름을 skills.sh 공개 디렉터리에서 검색하고, 후보 저장소를 임시 폴더에 받아 내용을 비교합니다. 내용이 같으면 바로
                연결하고, 버전이 달라진 것은 아래에서 확인한 뒤 연결합니다. 스킬 이름이 skills.sh로 전송됩니다. 검색 한도 때문에 1~3분 걸릴 수
                있습니다.
              </Text>
              <View style={styles.row}>
                <Button styles={styles} primary label={busy ? "찾는 중… (몇 분 걸릴 수 있음)" : "찾기 시작"} disabled={busy} onPress={() => search.mutate()} />
              </View>
            </>
          ) : (
            <>
              <Text style={styles.text}>
                저장소 {found.repositoriesChecked}곳 확인 · 바로 연결 {found.linked.length} · 확인 필요 {found.suggestions.length} · 못 찾음{" "}
                {found.notFound.length}
              </Text>
              {found.linked.length ? (
                <Text style={styles.success}>
                  ✓ 내용이 같아 바로 연결: {found.linked.map((value) => value.name).join(", ")}
                </Text>
              ) : null}

              {[...byRepo].map(([repo, items]) => {
                const names = items.map((value) => value.name);
                const all = names.every((name) => chosen.has(name));
                return (
                  <View key={repo} style={[styles.card, { padding: 8, gap: 4 }]}>
                    <Pressable
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: all }}
                      accessibilityLabel={`${repo} 전체 선택`}
                      onPress={() => toggle(names, !all)}
                    >
                      <Text style={styles.heading}>
                        {all ? "☑" : names.some((name) => chosen.has(name)) ? "◩" : "☐"} 🔗 {repo} <Text style={styles.muted}>· {items.length}개</Text>
                      </Text>
                    </Pressable>
                    {items.map((value) => {
                      const on = chosen.has(value.name);
                      return (
                        <Pressable
                          key={value.name}
                          accessibilityRole="checkbox"
                          accessibilityState={{ checked: on }}
                          accessibilityLabel={value.name}
                          style={[styles.row, { paddingLeft: 16, flexWrap: "nowrap" as const }]}
                          onPress={() => toggle([value.name], !on)}
                        >
                          <Text style={styles.text}>{on ? "☑" : "☐"}</Text>
                          <View style={{ flexShrink: 1 }}>
                            <Text style={styles.text}>
                              {value.name}
                              {value.upstreamName ? <Text style={styles.muted}> → 저장소에서는 {value.upstreamName}</Text> : null}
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
                <View style={[styles.card, { padding: 8, gap: 6 }]}>
                  <Text style={styles.text}>못 찾음 {found.notFound.length}개</Text>
                  <Text style={styles.muted}>{found.notFound.join(", ")}</Text>
                  <Text style={styles.muted}>디렉터리에 없는 저장소(개인 저장소 등)라면 직접 적어 주세요. 그 저장소들에서만 찾습니다.</Text>
                  <View style={[styles.row, { flexWrap: "nowrap" as const }]}>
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
                    <Button styles={styles} label={direct.isPending ? "찾는 중…" : "여기서 찾기"} disabled={!manual.trim() || busy} onPress={() => direct.mutate()} />
                  </View>
                </View>
              ) : null}

              {found.errors.map((error, index) => (
                <Text key={`${error.source}:${index}`} style={styles.danger} numberOfLines={2}>
                  {error.source}: {error.message}
                </Text>
              ))}

              <View style={styles.row}>
                <Button
                  styles={styles}
                  primary
                  label={confirm.isPending ? "연결 중…" : `선택한 ${chosen.size}개 출처 연결`}
                  disabled={!chosen.size || confirm.isPending || busy}
                  onPress={() => confirm.mutate()}
                />
                <Button styles={styles} label="닫기" onPress={() => close()} />
              </View>
              <Text style={styles.muted}>
                연결해도 스킬 내용은 바뀌지 않습니다. 버전이 다른 것은 "업데이트"에서 새 버전으로 받을 수 있습니다.
              </Text>
            </>
          )}
        </View>
      </Modal.Content>
    </Modal>
  );
}
