import { useRpc } from "@getpaseo/plugin/client";
import { TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { bucketRestore, projectLink, scopesList, syncResetRemote, syncRun, syncSetRemote, syncStatusRpc } from "../shared/rpc.ts";
import type { MaybeText } from "../shared/types.ts";
import { Badge, Button, IconLine, LoadingBlock, SubViewHeader, ToneIcon, errorText, type Styles } from "./ui.tsx";

/** Clones a backed-up bucket into this PC's empty bucket. `framed` on a screen, plain in a modal. */
export function RestoreCard({ styles, framed = true }: { styles: Styles; framed?: boolean }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const restore = useRpc(bucketRestore);
  const [url, setUrl] = useState("");
  const run = useMutation({
    mutationFn: () => restore({ url: url.trim() }),
    onSuccess: () => {
      toast.show("버킷을 복원했습니다. 배포 패널에서 적용할 내용을 확인하세요.", { variant: "success", durationMs: 8000 });
      void queryClient.invalidateQueries();
    },
    onError: (error) => toast.error(errorText(error)),
  });
  return (
    <View style={framed ? styles.card : { gap: 8 }}>
      <Text style={styles.heading}>다른 PC에서 백업한 버킷 복원</Text>
      <Text style={styles.muted}>Git 원격에 올려 둔 버킷을 받아옵니다. 받은 뒤 배포 패널에서 미리보기를 확인하고 적용하면 이전 환경이 재현됩니다.</Text>
      <View style={styles.row}>
        <TextInput
          accessibilityLabel="복원할 원격 저장소 URL"
          placeholder="https://github.com/me/my-skills.git"
          placeholderTextColor={styles.colors.foregroundMuted}
          autoCapitalize="none"
          autoCorrect={false}
          style={[styles.input, { flexGrow: 1, minWidth: 200 }]}
          value={url}
          onChangeText={setUrl}
        />
        <Button styles={styles} variant="primary" icon="Download" label={run.isPending ? "받는 중…" : "복원"} disabled={!url.trim() || run.isPending} onPress={() => run.mutate()} />
      </View>
    </View>
  );
}

/**
 * Git backup of the bucket and what it leaves to do on this PC. A conflict and linking a folder
 * take over this view in place, so there is never a modal over the modal.
 */
export function SyncView({
  styles,
  emptyBucket,
  onOpenProject,
}: {
  styles: Styles;
  emptyBucket: boolean;
  /** Close this and show the project's deployment. */
  onOpenProject(root: string): void;
}) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const getStatus = useRpc(syncStatusRpc);
  const setRemote = useRpc(syncSetRemote);
  const run = useRpc(syncRun);
  const resetRemote = useRpc(syncResetRemote);
  const listScopes = useRpc(scopesList);
  const link = useRpc(projectLink);

  const status = useQuery({ queryKey: ["sync-status"], queryFn: () => getStatus({}) });
  const scopes = useQuery({ queryKey: ["scopes"], queryFn: () => listScopes({}) });
  const [url, setUrl] = useState<MaybeText>(null);
  const [conflicts, setConflicts] = useState<string[] | null>(null);
  const [linkDraft, setLinkDraft] = useState<{ projectId: string; root: string } | null>(null);

  const refreshAll = () => void queryClient.invalidateQueries();
  const onError = (error: unknown) => toast.error(errorText(error));

  const saveRemote = useMutation({
    mutationFn: (value: string) => setRemote({ url: value }),
    onSuccess: (data) => {
      queryClient.setQueryData(["sync-status"], data);
      setUrl(null);
      toast.show("원격 저장소를 설정했습니다.", { variant: "success" });
    },
    onError,
  });
  const doSync = useMutation({
    mutationFn: () => run({}),
    onSuccess: (result) => {
      if (result.ok) toast.show(result.message, { variant: "success" });
      else if (result.conflicts.length) setConflicts(result.conflicts);
      else toast.error(result.message);
      refreshAll();
    },
    onError: (error) => {
      onError(error);
      refreshAll();
    },
  });
  const takeRemote = useMutation({
    mutationFn: () => resetRemote({}),
    onSuccess: ({ backupBranch }) => {
      toast.show(`원격 버전으로 맞췄습니다. 이 PC의 변경은 ${backupBranch} 브랜치에 남아 있습니다.`, { variant: "success", durationMs: 10000 });
      setConflicts(null);
      refreshAll();
    },
    onError,
  });
  const saveLink = useMutation({
    mutationFn: (value: { projectId: string; root: string }) => link(value),
    onSuccess: () => {
      toast.show("프로젝트를 연결했습니다. 배포 패널에서 적용하세요.", { variant: "success" });
      setLinkDraft(null);
      refreshAll();
    },
    onError,
  });

  if (conflicts) {
    return (
      <View style={{ gap: 12 }}>
        <SubViewHeader styles={styles} title="동기화 충돌" onBack={() => setConflicts(null)} />
        <Text style={styles.text}>원격에서도 같은 파일이 바뀌었습니다. 아무것도 올리지 않았고, 이 PC의 버킷은 그대로입니다.</Text>
        <View style={{ gap: 4 }}>
          {conflicts.map((file) => (
            <IconLine key={file} styles={styles} icon="TriangleAlert" tone="warning">
              <Text style={styles.warning}>{file}</Text>
            </IconLine>
          ))}
        </View>
        <Text style={styles.muted}>
          버킷 폴더에서 Git으로 직접 해결하거나, 원격 버전을 받으세요. 원격 버전을 받으면 이 PC의 변경은 백업 브랜치에 남습니다.
        </Text>
        <View style={styles.row}>
          <Button
            styles={styles}
            variant="danger"
            icon="Download"
            label={takeRemote.isPending ? "처리 중…" : "원격 버전 받기"}
            disabled={takeRemote.isPending}
            onPress={() => takeRemote.mutate()}
          />
          <Button styles={styles} variant="ghost" label="취소" onPress={() => setConflicts(null)} />
        </View>
      </View>
    );
  }

  if (linkDraft) {
    return (
      <View style={{ gap: 12 }}>
        <SubViewHeader styles={styles} title="프로젝트 폴더 연결" onBack={() => setLinkDraft(null)} />
        <Text style={styles.muted}>{linkDraft.projectId}의 배포 선언을 이 PC의 폴더에 적용합니다.</Text>
        <View style={styles.row}>
          <TextInput
            accessibilityLabel="프로젝트 폴더 경로"
            placeholder="W:\projects\my-game"
            placeholderTextColor={styles.colors.foregroundMuted}
            autoCapitalize="none"
            autoCorrect={false}
            style={[styles.input, { flexGrow: 1, minWidth: 200 }]}
            value={linkDraft.root}
            onChangeText={(root) => setLinkDraft({ ...linkDraft, root })}
          />
          <Button
            styles={styles}
            variant="primary"
            label={saveLink.isPending ? "연결 중…" : "연결"}
            disabled={!linkDraft.root.trim() || saveLink.isPending}
            onPress={() => saveLink.mutate({ projectId: linkDraft.projectId, root: linkDraft.root.trim() })}
          />
        </View>
      </View>
    );
  }

  const data = status.data;
  const pendingProjects = scopes.data?.projects.filter((project) => project.pending > 0) ?? [];
  const orphans = scopes.data?.orphans ?? [];
  return (
    <View style={{ gap: 18 }}>
      {emptyBucket && data && !data.isRepo ? <RestoreCard styles={styles} framed={false} /> : null}
      <View style={{ gap: 8 }}>
        <Text style={styles.heading}>Git 백업</Text>
        <Text style={styles.muted}>
          버킷 폴더 전체(스킬 원본, 그룹, 전역·프로젝트 배포 선언)를 Git 원격 저장소에 올립니다. 이 PC 전용 상태(.local)는 올리지
          않습니다. 인증은 이 PC의 Git 설정을 그대로 씁니다. 원격은 private 저장소를 권장합니다.
        </Text>
        {status.error ? <Text style={styles.danger}>{errorText(status.error)}</Text> : null}
        {status.isLoading ? <LoadingBlock minHeight={80} /> : null}
        {data ? (
          <View style={{ gap: 4 }}>
            <Text style={styles.text}>원격: {data.remote ?? "설정 안 됨"}</Text>
            {data.isRepo ? (
              <Text style={styles.muted}>
                브랜치 {data.branch} · 커밋 안 된 변경 {data.changes}개
                {data.ahead !== undefined ? ` · 올릴 커밋 ${data.ahead} · 받을 커밋 ${data.behind}` : ""}
              </Text>
            ) : null}
            {data.lastCommit ? (
              <Text style={styles.muted}>
                마지막 커밋 {data.lastCommit.hash} {data.lastCommit.subject}
              </Text>
            ) : null}
            {data.lastSync ? (
              <IconLine styles={styles} icon={data.lastSync.ok ? "Check" : "CircleAlert"} tone={data.lastSync.ok ? "success" : "danger"}>
                <Text style={data.lastSync.ok ? styles.muted : styles.danger}>
                  마지막 동기화 {new Date(data.lastSync.at).toLocaleString()} · {data.lastSync.message}
                </Text>
              </IconLine>
            ) : null}
          </View>
        ) : null}

        {url !== null ? (
          <View style={styles.row}>
            <TextInput
              accessibilityLabel="원격 저장소 URL"
              placeholder="https://github.com/me/my-skills.git"
              placeholderTextColor={styles.colors.foregroundMuted}
              autoCapitalize="none"
              autoCorrect={false}
              style={[styles.input, { flexGrow: 1, minWidth: 200 }]}
              value={url}
              onChangeText={setUrl}
            />
            <Button styles={styles} variant="primary" label="저장" disabled={!url.trim() || saveRemote.isPending} onPress={() => saveRemote.mutate(url)} />
            <Button styles={styles} variant="ghost" label="취소" onPress={() => setUrl(null)} />
          </View>
        ) : (
          <View style={styles.row}>
            <Button
              styles={styles}
              variant="primary"
              icon="RefreshCw"
              label={doSync.isPending ? "동기화 중…" : "지금 동기화"}
              disabled={!data?.remote || doSync.isPending}
              onPress={() => doSync.mutate()}
            />
            <Button styles={styles} label={data?.remote ? "원격 바꾸기" : "원격 설정"} onPress={() => setUrl(data?.remote ?? "")} />
          </View>
        )}
      </View>

      {pendingProjects.length ? (
        <View style={styles.section}>
          <Text style={styles.heading}>적용을 기다리는 프로젝트</Text>
          <Text style={styles.muted}>버킷의 배포 선언과 디스크가 다릅니다. 복원했거나 다른 PC에서 바꾼 경우입니다. 누르면 그 프로젝트의 배포 패널이 열립니다.</Text>
          {pendingProjects.map((project) => (
            <Pressable
              key={project.root}
              accessibilityRole="button"
              accessibilityLabel={`${project.name} 배포 열기, 작업 ${project.pending}개`}
              style={({ pressed }) => [styles.line, { padding: 8, borderRadius: 8, backgroundColor: pressed ? styles.colors.surface2 : styles.colors.surface1 }]}
              onPress={() => onOpenProject(project.root)}
            >
              <ToneIcon styles={styles} name="Folder" />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.text} numberOfLines={1}>
                  {project.name}
                </Text>
                <Text style={styles.muted} numberOfLines={1}>
                  {project.root}
                </Text>
              </View>
              <Badge styles={styles} label={`작업 ${project.pending}개`} tone="accent" />
              <ToneIcon styles={styles} name="ChevronRight" />
            </Pressable>
          ))}
        </View>
      ) : null}

      {orphans.length ? (
        <View style={styles.section}>
          <Text style={styles.heading}>이 PC에서 찾지 못한 프로젝트</Text>
          <Text style={styles.muted}>
            버킷에 배포 선언이 있지만 이 PC의 Paseo 프로젝트와 연결되지 않았습니다. Git 원격이 있는 프로젝트는 Paseo에서 열면 자동으로
            연결됩니다. 그렇지 않으면 폴더를 직접 연결하세요.
          </Text>
          {orphans.map((orphan) => (
            <View key={orphan.projectId} style={styles.line}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.text} numberOfLines={1}>
                  {orphan.display ?? orphan.projectId}
                </Text>
                <Text style={styles.muted} numberOfLines={1}>
                  {orphan.projectId}
                </Text>
              </View>
              <Button styles={styles} size="sm" icon="FolderOpen" label="폴더 연결" onPress={() => setLinkDraft({ projectId: orphan.projectId, root: "" })} />
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}
