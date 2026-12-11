import { useRpc, useWorkspace, type PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { ScrollView } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { Text, View } from "react-native";
import { bucketInfo } from "../shared/rpc.ts";
import { OverlayRoot } from "./overlay.tsx";
import { Button, LoadingBlock, errorText, makeStyles } from "./ui.tsx";
import { BucketWorkspace } from "./workspace.tsx";

/**
 * The bucket and this workspace's own folder (its worktree, when it has one), side by side.
 * Panels get no navigation from the host, so the entry passes `openBucket` in.
 */
export function SkillsPanel({ theme, layout, workspaceId, openBucket }: PluginWorkspacePanelProps & { openBucket(): void }) {
  const styles = useMemo(() => makeStyles(theme, layout.compact), [theme, layout.compact]);
  const directory = useWorkspace(workspaceId, (workspace) => workspace.directory);
  const name = useWorkspace(workspaceId, (workspace) => workspace.projectDisplayName);
  const getInfo = useRpc(bucketInfo);
  const info = useQuery({ queryKey: ["bucket-info"], queryFn: () => getInfo({}) });
  const scope = useMemo(() => (directory ? { kind: "project" as const, root: directory } : undefined), [directory]);

  const body = (
    <>
      <View style={[styles.row, { justifyContent: "space-between" as const }]}>
        <View style={{ flexShrink: 1, minWidth: 0 }}>
          <Text style={styles.heading} numberOfLines={1}>
            Skills · {name}
          </Text>
          <Text style={styles.muted}>{layout.compact ? "위" : "왼쪽"} 버킷에서 배포 쪽으로 끌어다 놓으면 이 프로젝트에 배포됩니다.</Text>
        </View>
        <Button styles={styles} size="sm" variant="ghost" icon="PackageOpen" label="Skill Bucket 열기" onPress={openBucket} />
      </View>
      {info.isLoading ? <LoadingBlock /> : null}
      {info.error ? <Text style={styles.danger}>{errorText(info.error)}</Text> : null}
      {info.data && !info.data.exists ? (
        <View style={styles.card}>
          <Text style={styles.text}>버킷이 아직 없습니다. Skill Bucket 화면에서 만들거나 백업에서 복원하세요.</Text>
          <View style={styles.row}>
            <Button styles={styles} variant="primary" icon="PackagePlus" label="Skill Bucket에서 만들기" onPress={openBucket} />
          </View>
        </View>
      ) : null}
      {info.data?.exists && scope ? <BucketWorkspace styles={styles} compact={layout.compact} lockedScope={scope} /> : null}
    </>
  );
  return (
    <OverlayRoot styles={styles} style={styles.screen}>
      {layout.compact ? (
        <ScrollView style={styles.screen} contentContainerStyle={styles.body}>
          {body}
        </ScrollView>
      ) : (
        <View style={[styles.screen, styles.body]}>{body}</View>
      )}
    </OverlayRoot>
  );
}
