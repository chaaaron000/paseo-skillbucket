import { useRpc } from "@getpaseo/plugin/client";
import { Modal, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { View } from "react-native";
import { importCommit, importDiscard, importPoll, importStart, type StagedData } from "../shared/rpc.ts";
import type { NameSet } from "../shared/types.ts";
import { parseInstallCommand } from "../shared/install-command.ts";
import { useDownloadConfirmation } from "./download-confirmation.tsx";
import { StagedReview, defaultChoice } from "./staged-review.tsx";
import { Button, Dropdown, HintPressable, ToneIcon, errorText, type Styles } from "./ui.tsx";
import { formatElapsed, useJob } from "./use-job.ts";

type Method = "remote" | "local";

const KEY = "install-fetch";

const METHODS: { value: Method; label: string; hint: string; placeholder: string }[] = [
  {
    value: "remote",
    label: "원격 저장소",
    hint: "owner/repo · 저장소 URL · skills add 명령",
    placeholder: "owner/repo, owner/repo@태그, 저장소 URL 또는 README의 설치 명령",
  },
  { value: "local", label: "로컬 폴더", hint: "스킬 폴더 또는 여러 스킬의 상위 폴더", placeholder: "스킬 폴더 경로 (예: D:\\my-skills)" },
];

/**
 * Fetches skills into a staging folder and reviews them before anything reaches the bucket.
 * Fetching a repository whose skills are already in the bucket links them to it instead.
 * Fetching runs as a server job: a large repository takes longer than one RPC may.
 */
export function InstallBar({ styles }: { styles: Styles }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const commit = useRpc(importCommit);
  const discard = useRpc(importDiscard);
  const [method, setMethod] = useState<Method>("remote");
  const [source, setSource] = useState("");
  const download = useDownloadConfirmation(styles);
  const [staged, setStaged] = useState<StagedData | null>(null);
  const [chosen, setChosen] = useState<NameSet>(new Set());
  const [group, setGroup] = useState("");

  const fetchSource = useJob(KEY, useRpc(importStart), useRpc(importPoll), {
    onDone: (data: StagedData, wanted: string[] | undefined) => {
      setStaged(data);
      setGroup("");
      if (!wanted) return setChosen(defaultChoice(data));
      const present = new Set(data.skills.map((skill) => skill.name));
      setChosen(new Set(wanted.filter((name) => present.has(name))));
      const missing = wanted.filter((name) => !present.has(name));
      if (missing.length) toast.show(`이 저장소에 없는 스킬: ${missing.join(", ")}`, { variant: "warning" });
    },
    onFailed: (message) => toast.error(message),
    discard: (data) => void discard({ stageId: data.stageId }).catch(() => undefined),
  });
  const startFetch = () => {
    if (!source.trim() || fetchSource.running) return;
    // A pasted `skills add owner/repo --skill a b` command works as well as a bare source.
    const parsed = method === "remote" ? parseInstallCommand(source) : undefined;
    const target = parsed?.source ?? source.trim();
    const run = () => void fetchSource.run({ kind: method, source: target }, parsed?.skills);
    if (method === "remote") download.ask(target, run);
    else run();
  };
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

  if (download.prompt) return download.prompt;
  const current = METHODS.find((value) => value.value === method)!;
  return (
    <View>
      <View style={styles.line}>
        <Dropdown<Method>
          styles={styles}
          icon={method === "remote" ? "GitBranch" : "Folder"}
          accessibilityLabel="가져오는 방식"
          value={method}
          options={METHODS}
          onChange={setMethod}
        />
        <TextInput
          accessibilityLabel="가져올 스킬 소스"
          placeholder={current.placeholder}
          placeholderTextColor={styles.colors.foregroundMuted}
          autoCapitalize="none"
          autoCorrect={false}
          style={[styles.input, { flex: 1, minWidth: 0 }]}
          value={source}
          onChangeText={setSource}
          onSubmitEditing={startFetch}
        />
        <Button
          styles={styles}
          variant="primary"
          icon="Download"
          label={fetchSource.running ? `${method === "remote" ? "받는 중" : "읽는 중"}… ${formatElapsed(fetchSource.elapsedSeconds)}` : "가져오기"}
          disabled={!source.trim() || fetchSource.running}
          onPress={startFetch}
        />
        {fetchSource.running ? <Button styles={styles} variant="ghost" label="취소" onPress={fetchSource.cancel} /> : null}
        <HintPressable
          styles={styles}
          accessibilityLabel="가져오기 안내"
          hint={`${current.hint}. 받은 스킬은 확인한 뒤 버킷에만 담기고, 하네스에는 배포할 때 들어갑니다.`}
          align="right"
          style={{ padding: 4 }}
        >
          <ToneIcon styles={styles} name="Info" size={16} />
        </HintPressable>
      </View>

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
