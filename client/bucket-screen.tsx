import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { useRpc, useTranslation } from "@getpaseo/plugin/client";
import { Modal, ScrollView, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState, type ReactNode } from "react";
import { Text, View } from "react-native";
import { bucketCreate, bucketInfo } from "../shared/rpc.ts";
import { GroupsView } from "./groups-view.tsx";
import { InstallBar } from "./install-bar.tsx";
import { OverlayRoot } from "./overlay.tsx";
import { setupMessages } from "./setup-messages.ts";
import { RestoreCard, SyncView } from "./sync-view.tsx";
import { Button, CopyButton, LoadingBlock, ToneIcon, errorText, makeStyles, useRememberedValue } from "./ui.tsx";
import { UpdatesView } from "./updates-view.tsx";
import { BucketWorkspace, GLOBAL_KEY, projectKey } from "./workspace.tsx";

type Dialog = "groups" | "updates" | "sync";
const DIALOG_TITLES: Record<Dialog, string> = { groups: "그룹 관리", updates: "업데이트", sync: "백업 · 동기화" };

export function BucketScreen({ theme, layout }: PluginScreenProps) {
  const { t } = useTranslation(setupMessages);
  const styles = useMemo(() => makeStyles(theme, layout.compact), [theme, layout.compact]);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  // Here rather than in the workspace: the sync dialog switches it too, and it outlives the screen.
  const [scopeKey, setScopeKey] = useRememberedValue("scope", GLOBAL_KEY);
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

  if (info.isLoading) {
    return (
      <View style={styles.screen}>
        <LoadingBlock />
      </View>
    );
  }
  if (info.error) {
    return (
      <View style={[styles.screen, styles.body]}>
        <Text style={styles.danger}>{errorText(info.error)}</Text>
      </View>
    );
  }
  if (info.data && !info.data.exists) {
    return (
      <ScrollView style={styles.screen} contentContainerStyle={[styles.body, { maxWidth: 680, width: "100%", alignSelf: "center", gap: 16 }]}>
        <View style={{ gap: 6 }}>
          <View style={styles.line}>
            <ToneIcon styles={styles} name="PackageOpen" size={24} tone="accent" />
            <Text style={styles.title}>Skill Bucket</Text>
          </View>
          <Text style={styles.muted}>{t("intro")}</Text>
        </View>
        <View style={styles.card}>
          <Text style={styles.heading}>{t("newBucket")}</Text>
          <Text style={styles.muted}>{t("location")}</Text>
          <View style={styles.line}>
            <ToneIcon styles={styles} name="Folder" />
            <Text style={[styles.text, { flexShrink: 1 }]}>{info.data.root}</Text>
          </View>
          <View style={styles.row}>
            <Button styles={styles} variant="primary" icon="PackagePlus" label={t("create")} onPress={() => create.mutate()} disabled={create.isPending} />
          </View>
        </View>
        <RestoreCard styles={styles} />
      </ScrollView>
    );
  }

  // The host already titles the screen; this line says which bucket it is.
  const header = (
    <View style={[styles.row, { justifyContent: "space-between" as const }]}>
      <View style={[styles.line, { flexShrink: 1, minWidth: 0, gap: 6 }]}>
        <ToneIcon styles={styles} name="PackageOpen" size={16} />
        <Text style={[styles.muted, { flexShrink: 1 }]} numberOfLines={1}>
          {info.data?.root}
        </Text>
        {info.data ? <CopyButton styles={styles} text={info.data.root} label="버킷 경로 복사" align="left" /> : null}
      </View>
      <View style={[styles.row, { gap: 4 }]}>
        <Button styles={styles} size="sm" variant="ghost" icon="Layers" label="그룹 관리" onPress={() => setDialog("groups")} />
        <Button styles={styles} size="sm" variant="ghost" icon="RefreshCw" label="업데이트" onPress={() => setDialog("updates")} />
        <Button styles={styles} size="sm" variant="ghost" icon="CloudUpload" label="백업 · 동기화" onPress={() => setDialog("sync")} />
      </View>
    </View>
  );

  const content: ReactNode = (
    <>
      {header}
      <InstallBar styles={styles} />
      <BucketWorkspace styles={styles} compact={layout.compact} scopeKey={scopeKey} onScopeChange={setScopeKey} />
    </>
  );

  return (
    <OverlayRoot styles={styles} style={styles.screen}>
      {/* Wide: the two panes fill the screen and scroll on their own. Compact: everything stacks. */}
      {layout.compact ? (
        <ScrollView style={styles.screen} contentContainerStyle={styles.body}>
          {content}
        </ScrollView>
      ) : (
        <View style={[styles.screen, styles.body]}>{content}</View>
      )}
      <Modal title={dialog ? DIALOG_TITLES[dialog] : ""} open={dialog !== null} onOpenChange={(open) => !open && setDialog(null)}>
        <Modal.Content>
          {dialog === "groups" ? <GroupsView styles={styles} /> : null}
          {dialog === "updates" ? <UpdatesView styles={styles} /> : null}
          {dialog === "sync" ? (
            <SyncView
              styles={styles}
              emptyBucket={(info.data?.skills ?? 0) === 0}
              onOpenProject={(root) => {
                setDialog(null);
                setScopeKey(projectKey(root));
              }}
            />
          ) : null}
        </Modal.Content>
      </Modal>
    </OverlayRoot>
  );
}
