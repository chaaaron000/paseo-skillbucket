import { useRpc, useWorkspace, type PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { ScrollView } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { Text, View } from "react-native";
import { bucketInfo } from "../shared/rpc.ts";
import { makeStyles } from "./ui.tsx";
import { BucketWorkspace } from "./workspace.tsx";

/** The bucket and this workspace's own folder (its worktree, when it has one), side by side. */
export function SkillsPanel({ theme, layout, workspaceId }: PluginWorkspacePanelProps) {
  const styles = useMemo(() => makeStyles(theme, layout.compact), [theme, layout.compact]);
  const directory = useWorkspace(workspaceId, (workspace) => workspace.directory);
  const name = useWorkspace(workspaceId, (workspace) => workspace.projectDisplayName);
  const getInfo = useRpc(bucketInfo);
  const info = useQuery({ queryKey: ["bucket-info"], queryFn: () => getInfo({}) });
  const scope = useMemo(() => (directory ? { kind: "project" as const, root: directory } : undefined), [directory]);

  const body = (
    <>
      <View style={{ gap: 2 }}>
        <Text style={styles.title}>Skills · {name}</Text>
        <Text style={styles.muted}>왼쪽 버킷에서 오른쪽으로 끌어다 놓으면 이 프로젝트에 배포됩니다. 설치·그룹·백업은 사이드바의 Skill Bucket에서 합니다.</Text>
      </View>
      {info.data && !info.data.exists ? (
        <Text style={styles.text}>버킷이 아직 없습니다. 사이드바의 Skill Bucket에서 만드세요.</Text>
      ) : scope ? (
        <BucketWorkspace styles={styles} compact={layout.compact} lockedScope={scope} />
      ) : null}
    </>
  );
  return layout.compact ? (
    <ScrollView style={styles.screen} contentContainerStyle={styles.body}>
      {body}
    </ScrollView>
  ) : (
    <View style={[styles.screen, styles.body]}>{body}</View>
  );
}
