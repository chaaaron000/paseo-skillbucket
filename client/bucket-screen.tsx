import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { useRpc } from "@getpaseo/plugin/client";
import { ScrollView, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Text, View } from "react-native";
import { bucketCreate, bucketInfo, scopesList, type Scope } from "../shared/rpc.ts";
import { AddView } from "./add-view.tsx";
import { DeployView } from "./deploy-view.tsx";
import { GroupsView } from "./groups-view.tsx";
import { RestoreCard, SyncView } from "./sync-view.tsx";
import { Button, Chip, Tabs, errorText, makeStyles } from "./ui.tsx";

type Tab = "deploy" | "add" | "groups" | "sync";

export function BucketScreen({ theme, layout }: PluginScreenProps) {
  const styles = useMemo(() => makeStyles(theme, layout.compact), [theme, layout.compact]);
  const [tab, setTab] = useState<Tab>("deploy");
  const [scope, setScope] = useState<Scope>({ kind: "global" });
  const toast = useToast();
  const queryClient = useQueryClient();

  const getInfo = useRpc(bucketInfo);
  const createBucket = useRpc(bucketCreate);
  const listScopes = useRpc(scopesList);
  const info = useQuery({ queryKey: ["bucket-info"], queryFn: () => getInfo({}) });
  const scopes = useQuery({ queryKey: ["scopes"], queryFn: () => listScopes({}), enabled: info.data?.exists === true });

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
      <View style={styles.screen}>
        <View style={styles.body}>
          <Text style={styles.title}>Skill Bucket</Text>
          <View style={styles.card}>
            <Text style={styles.text}>아직 버킷이 없습니다. 스킬 원본을 모아 둘 폴더를 만듭니다.</Text>
            <Text style={styles.muted}>{info.data.root}</Text>
            <View style={styles.row}>
              <Button styles={styles} primary label="버킷 만들기" onPress={() => create.mutate()} disabled={create.isPending} />
            </View>
          </View>
          <RestoreCard styles={styles} />
        </View>
      </View>
    );
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.body}>
      <View style={{ gap: 4 }}>
        <Text style={styles.title}>Skill Bucket</Text>
        <Text style={styles.muted}>
          {info.data?.root} · 스킬 {info.data?.skills ?? 0}개 · 그룹 {info.data?.groups ?? 0}개
        </Text>
      </View>

      <Tabs<Tab>
        styles={styles}
        value={tab}
        onChange={setTab}
        tabs={[
          { id: "deploy", label: "배포" },
          { id: "add", label: "담기" },
          { id: "groups", label: "그룹" },
          { id: "sync", label: "동기화" },
        ]}
      />

      {tab === "deploy" ? (
        <>
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <View style={styles.row}>
              <Chip styles={styles} label="전역" active={scope.kind === "global"} onPress={() => setScope({ kind: "global" })} />
              {scopes.data?.projects.map((project) => (
                <Chip
                  key={project.root}
                  styles={styles}
                  label={project.pending ? `${project.name} · ${project.pending}` : project.name}
                  active={scope.kind === "project" && scope.root === project.root}
                  onPress={() => setScope({ kind: "project", root: project.root })}
                />
              ))}
            </View>
          </ScrollView>
          <DeployView styles={styles} scope={scope} />
        </>
      ) : null}
      {tab === "add" ? <AddView styles={styles} /> : null}
      {tab === "groups" ? <GroupsView styles={styles} /> : null}
      {tab === "sync" ? <SyncView styles={styles} emptyBucket={(info.data?.skills ?? 0) === 0} /> : null}
    </ScrollView>
  );
}
