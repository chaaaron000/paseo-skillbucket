import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { useRpc } from "@getpaseo/plugin/client";
import { Modal, ScrollView, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState, type ReactNode } from "react";
import { Text, View } from "react-native";
import { bucketCreate, bucketInfo } from "../shared/rpc.ts";
import { GroupsView } from "./groups-view.tsx";
import { InstallBar } from "./install-bar.tsx";
import { RestoreCard, SyncView } from "./sync-view.tsx";
import { Button, errorText, makeStyles } from "./ui.tsx";
import { UpdatesView } from "./updates-view.tsx";
import { BucketWorkspace } from "./workspace.tsx";

type Dialog = "groups" | "updates" | "sync";
const DIALOG_TITLES: Record<Dialog, string> = { groups: "그룹 관리", updates: "업데이트", sync: "백업 · 동기화" };

export function BucketScreen({ theme, layout }: PluginScreenProps) {
  const styles = useMemo(() => makeStyles(theme, layout.compact), [theme, layout.compact]);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const toast = useToast();
  const queryClient = useQueryClient();

  const getInfo = useRpc(bucketInfo);
  const createBucket = useRpc(bucketCreate);
  const info = useQuery({ queryKey: ["bucket-info"], queryFn: () => getInfo({}) });
  const create = useMutation({
    mutationFn: () => createBucket({}),
    onSuccess: () => void queryClient.invalidateQueries(),
    onError: (error) => toast.error(errorText(error)),
  });

  if (info.isLoading) return <View style={styles.screen} />;
  if (info.error) {
    return (
      <View style={[styles.screen, styles.body]}>
        <Text style={styles.danger}>{errorText(info.error)}</Text>
      </View>
    );
  }
  if (info.data && !info.data.exists) {
    return (
      <ScrollView style={styles.screen} contentContainerStyle={styles.body}>
        <Text style={styles.title}>Skill Bucket</Text>
        <View style={styles.card}>
          <Text style={styles.text}>아직 버킷이 없습니다. 스킬 원본을 모아 둘 폴더를 만듭니다.</Text>
          <Text style={styles.muted}>{info.data.root}</Text>
          <View style={styles.row}>
            <Button styles={styles} primary label="버킷 만들기" onPress={() => create.mutate()} disabled={create.isPending} />
          </View>
        </View>
        <RestoreCard styles={styles} />
      </ScrollView>
    );
  }

  const header = (
    <View style={[styles.row, { justifyContent: "space-between" as const }]}>
      <View style={{ gap: 2 }}>
        <Text style={styles.title}>Skill Bucket</Text>
        <Text style={styles.muted}>
          {info.data?.root} · 스킬 {info.data?.skills ?? 0}개
        </Text>
      </View>
      <View style={styles.row}>
        <Button styles={styles} label="그룹 관리" onPress={() => setDialog("groups")} />
        <Button styles={styles} label="업데이트" onPress={() => setDialog("updates")} />
        <Button styles={styles} label="백업 · 동기화" onPress={() => setDialog("sync")} />
      </View>
    </View>
  );

  const content: ReactNode = (
    <>
      {header}
      <InstallBar styles={styles} />
      <BucketWorkspace styles={styles} compact={layout.compact} />
      <Modal title={dialog ? DIALOG_TITLES[dialog] : ""} open={dialog !== null} onOpenChange={(open) => !open && setDialog(null)}>
        <Modal.Content>
          {dialog === "groups" ? <GroupsView styles={styles} /> : null}
          {dialog === "updates" ? <UpdatesView styles={styles} /> : null}
          {dialog === "sync" ? <SyncView styles={styles} emptyBucket={(info.data?.skills ?? 0) === 0} /> : null}
        </Modal.Content>
      </Modal>
    </>
  );

  // Wide: the two panes fill the screen and scroll on their own. Compact: everything stacks.
  return layout.compact ? (
    <ScrollView style={styles.screen} contentContainerStyle={styles.body}>
      {content}
    </ScrollView>
  ) : (
    <View style={[styles.screen, styles.body]}>{content}</View>
  );
}
