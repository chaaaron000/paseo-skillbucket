import { useRpc, useWorkspace, type PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { ScrollView } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { Text, View } from "react-native";
import { bucketInfo } from "../shared/rpc.ts";
import { DeployView } from "./deploy-view.tsx";
import { makeStyles } from "./ui.tsx";

/** The deploy matrix for the workspace's own folder (its worktree, when it has one). */
export function SkillsPanel({ theme, layout, workspaceId }: PluginWorkspacePanelProps) {
  const styles = useMemo(() => makeStyles(theme, layout.compact), [theme, layout.compact]);
  const directory = useWorkspace(workspaceId, (workspace) => workspace.directory);
  const name = useWorkspace(workspaceId, (workspace) => workspace.projectDisplayName);
  const getInfo = useRpc(bucketInfo);
  const info = useQuery({ queryKey: ["bucket-info"], queryFn: () => getInfo({}) });

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.body}>
      <View style={{ gap: 4 }}>
        <Text style={styles.title}>Skills · {name}</Text>
        <Text style={styles.muted}>이 프로젝트에 배포된 스킬. 전역 배포와 그룹 편집은 사이드바의 Skill Bucket 화면에서 합니다.</Text>
      </View>
      {info.data && !info.data.exists ? (
        <Text style={styles.text}>버킷이 아직 없습니다. 사이드바의 Skill Bucket에서 만드세요.</Text>
      ) : directory ? (
        <DeployView styles={styles} scope={{ kind: "project", root: directory }} />
      ) : null}
    </ScrollView>
  );
}
