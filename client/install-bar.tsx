import { useRpc } from "@getpaseo/plugin/client";
import { Modal, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Text, View } from "react-native";
import { importCommit, importDiscard, importStage, type StagedData } from "../shared/rpc.ts";
import { parseInstallCommand } from "../shared/install-command.ts";
import { StagedReview, defaultChoice } from "./staged-review.tsx";
import { Button, Dropdown, errorText, type Styles } from "./ui.tsx";

type Method = "remote" | "local";

const METHODS: { value: Method; label: string; hint: string; placeholder: string }[] = [
  {
    value: "remote",
    label: "skills add",
    hint: "owner/repo, 저장소 URL, owner/repo@태그, 또는 README의 설치 명령을 그대로 붙여넣기",
    placeholder: "Unity-Technologies/skills",
  },
  { value: "local", label: "로컬 폴더", hint: "SKILL.md가 있는 폴더, 또는 그런 폴더들의 상위 폴더", placeholder: "D:\\my-skills" },
];

/**
 * Fetches skills into a staging folder and reviews them before anything reaches the bucket.
 * Fetching a repository whose skills are already in the bucket links them to it instead.
 */
export function InstallBar({ styles }: { styles: Styles }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const stage = useRpc(importStage);
  const commit = useRpc(importCommit);
  const discard = useRpc(importDiscard);
  const [method, setMethod] = useState<Method>("remote");
  const [source, setSource] = useState("");
  const [staged, setStaged] = useState<StagedData | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [group, setGroup] = useState("");

  const fetchSource = useMutation({
    mutationFn: async () => {
      // A pasted `skills add <source> --skill a b` command works as well as a bare source.
      const parsed = method === "remote" ? parseInstallCommand(source) : undefined;
      const data = await stage({ kind: method, source: parsed?.source ?? source.trim() });
      return { data, wanted: parsed?.skills };
    },
    onSuccess: ({ data, wanted }) => {
      setStaged(data);
      setGroup("");
      if (!wanted) return setChosen(defaultChoice(data));
      const present = new Set(data.skills.map((skill) => skill.name));
      setChosen(new Set(wanted.filter((name) => present.has(name))));
      const missing = wanted.filter((name) => !present.has(name));
      if (missing.length) toast.show(`이 저장소에 없는 스킬: ${missing.join(", ")}`, { variant: "warning" });
    },
    onError: (error) => toast.error(errorText(error)),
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
      const count = (status: string) => results.filter((result) => result.status === status).length;
      const parts = [
        count("added") ? `${count("added")}개 담음` : "",
        count("linked") ? `${count("linked")}개 출처 연결` : "",
        count("updated") ? `${count("updated")}개 교체` : "",
      ].filter(Boolean);
      if (bad.length) toast.error(`${bad.length}개 실패. 예: ${bad[0].name} — ${bad[0].message ?? bad[0].status}`);
      else toast.show(`${parts.join(" · ") || "변경 없음"}. 버킷에서 배포 쪽으로 끌어다 놓으면 배포됩니다.`, { variant: "success" });
      setStaged(null);
      setSource("");
      void queryClient.invalidateQueries();
    },
    onError: (error) => toast.error(errorText(error)),
  });
  const close = () => {
    if (staged) void discard({ stageId: staged.stageId }).catch(() => undefined);
    setStaged(null);
  };

  const current = METHODS.find((value) => value.value === method)!;
  return (
    <View style={{ gap: 4, zIndex: 10 }}>
      <View style={[styles.row, { flexWrap: "nowrap" as const }]}>
        <Dropdown<Method>
          styles={styles}
          accessibilityLabel="설치 방식"
          value={method}
          options={METHODS}
          onChange={setMethod}
        />
        <TextInput
          accessibilityLabel="설치할 스킬 소스"
          placeholder={current.placeholder}
          placeholderTextColor={styles.colors.foregroundMuted}
          autoCapitalize="none"
          autoCorrect={false}
          style={[styles.input, { flex: 1, minWidth: 0 }]}
          value={source}
          onChangeText={setSource}
          onSubmitEditing={() => source.trim() && !fetchSource.isPending && fetchSource.mutate()}
        />
        <Button
          styles={styles}
          primary
          label={fetchSource.isPending ? (method === "remote" ? "받는 중…" : "읽는 중…") : "설치"}
          disabled={!source.trim() || fetchSource.isPending}
          onPress={() => fetchSource.mutate()}
        />
      </View>
      <Text style={styles.muted}>
        {current.hint}. 받은 스킬은 확인한 뒤 버킷에만 담기고, 하네스에는 배포할 때 들어갑니다.
      </Text>

      <Modal title="받은 스킬 검토" open={staged !== null} onOpenChange={(open) => !open && close()}>
        <Modal.Content>
          {staged ? (
            <StagedReview
              styles={styles}
              staged={staged}
              chosen={chosen}
              onChange={setChosen}
              group={group}
              onGroupChange={setGroup}
              pending={bringIn.isPending}
              onCommit={() => bringIn.mutate()}
              onCancel={close}
            />
          ) : null}
        </Modal.Content>
      </Modal>
    </View>
  );
}
