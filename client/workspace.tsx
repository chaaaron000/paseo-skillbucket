import { useRpc } from "@getpaseo/plugin/client";
import { Modal, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Text, View } from "react-native";
import {
  deployAdd,
  deployApply,
  deployPlan,
  deployRemove,
  deployRemoveMany,
  deploySetDefaults,
  deployToggle,
  deployToggleGroup,
  groupsList,
  matrixLoad,
  scopesList,
  type InboxItem,
  type MatrixData,
  type Scope,
} from "../shared/rpc.ts";
import { HARNESSES } from "../shared/targets.ts";
import { BucketPane } from "./bucket-pane.tsx";
import { CollectDialog, type CollectIntent } from "./collect-dialog.tsx";
import { RemoveDialog } from "./remove-dialog.tsx";
import { DeployPane, type ScopeOption } from "./deploy-pane.tsx";
import { DragRoot, type DragPayload } from "./drag.tsx";
import { CONFLICT_LABEL } from "./labels.ts";
import { Button, errorText, type Styles } from "./ui.tsx";

const PENDING = new Set(["missing", "leftover", "broken"]);

/**
 * The bucket on the left, one scope's deployment on the right; drag from left to right to
 * deploy. With `lockedScope` (the workspace panel) the scope cannot be switched.
 */
export function BucketWorkspace({ styles, compact, lockedScope }: { styles: Styles; compact: boolean; lockedScope?: Scope }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [scopeKey, setScopeKey] = useState("global");
  const [advanced, setAdvanced] = useState(false);
  const [planOpen, setPlanOpen] = useState(false);
  const [removeRequest, setRemoveRequest] = useState<{ names?: string[] } | null>(null);
  const [collectRequest, setCollectRequest] = useState<{ items: InboxItem[]; intent: CollectIntent } | null>(null);

  const listGroups = useRpc(groupsList);
  const listScopes = useRpc(scopesList);
  const loadMatrix = useRpc(matrixLoad);
  const add = useRpc(deployAdd);
  const remove = useRpc(deployRemove);
  const setDefaults = useRpc(deploySetDefaults);
  const toggle = useRpc(deployToggle);
  const toggleGroup = useRpc(deployToggleGroup);
  const getPlan = useRpc(deployPlan);
  const apply = useRpc(deployApply);

  const groups = useQuery({ queryKey: ["groups"], queryFn: () => listGroups({}) });
  const scopes = useQuery({ queryKey: ["scopes"], queryFn: () => listScopes({}), enabled: !lockedScope });
  const scopeOptions: ScopeOption[] | undefined = useMemo(() => {
    if (lockedScope) return undefined;
    return [
      { key: "global", label: "전역", hint: "모든 프로젝트 공통", scope: { kind: "global" } as Scope },
      ...(scopes.data?.projects ?? []).map((project) => ({
        key: `p:${project.root}`,
        label: project.pending ? `${project.name} · 적용 대기 ${project.pending}` : project.name,
        hint: project.root,
        scope: { kind: "project", root: project.root } as Scope,
      })),
    ];
  }, [lockedScope, scopes.data]);
  const scope: Scope = lockedScope ?? scopeOptions?.find((option) => option.key === scopeKey)?.scope ?? { kind: "global" };

  const matrixKey = ["matrix", scope, advanced];
  const matrix = useQuery({ queryKey: matrixKey, queryFn: () => loadMatrix({ scope, advanced }) });
  const plan = useQuery({ queryKey: ["plan", scope], queryFn: () => getPlan({ scope }), enabled: planOpen, staleTime: 0 });

  const refresh = () => void queryClient.invalidateQueries();
  const onError = (error: unknown) => toast.error(errorText(error));
  const changed = { onSuccess: refresh, onError };

  const addItem = useMutation({ mutationFn: (payload: DragPayload) => add({ scope, item: payload.kind === "skill" ? { skill: payload.id } : { group: payload.id } }), ...changed });
  const removeItem = useMutation({ mutationFn: (item: { skill?: string; group?: string }) => remove({ scope, item }), ...changed });
  const removeMany = useRpc(deployRemoveMany);
  // Taking a whole source back to the bucket: drop the declarations, then show the link removals.
  const returnToBucket = useMutation({
    mutationFn: (items: { skill?: string; group?: string }[]) => removeMany({ scope, items }),
    onSuccess: async () => {
      await queryClient.invalidateQueries();
      setPlanOpen(true);
    },
    onError,
  });
  const saveDefaults = useMutation({ mutationFn: (targetIds: string[]) => setDefaults({ scope, targetIds }), ...changed });
  const toggleCell = useMutation({ mutationFn: (input: { skill: string; targetId: string; on: boolean }) => toggle({ scope, ...input }), ...changed });
  const toggleGroupCell = useMutation({ mutationFn: (input: { group: string; targetId: string; on: boolean }) => toggleGroup({ scope, ...input }), ...changed });
  const runApply = useMutation({
    mutationFn: () => apply({ scope, advanced }),
    onSuccess: (data) => {
      queryClient.setQueryData(matrixKey, data.matrix);
      const failed = data.results.filter((result) => !result.ok);
      if (failed.length) toast.error(`${failed.length}개 작업 실패: ${failed[0].error ?? ""}`);
      else toast.show(`${data.results.length}개 작업 완료. 디스크를 다시 읽어 확인했습니다.`, { variant: "success" });
      const reload = reloadHint(data.results.filter((result) => result.ok).map((result) => result.action.targetId), data.matrix);
      if (reload) toast.show(reload, { variant: "info", durationMs: 8000 });
      setPlanOpen(false);
      refresh();
    },
    onError,
  });
  const data = matrix.data;
  const pending = data ? data.rows.flatMap((row) => row.cells).filter((cell) => PENDING.has(cell.state)).length : 0;

  const bucketPane = (
    <BucketPane
      styles={styles}
      groups={groups.data}
      matrix={data}
      scanning={matrix.isFetching || groups.isFetching}
      onRescan={() => {
        // Everything on screen comes from the disk; read it all again.
        void queryClient.invalidateQueries();
      }}
      onDeploy={(payload) => addItem.mutate(payload)}
      onRemove={(names) => setRemoveRequest({ names })}
    />
  );
  const deployPane = (
    <DeployPane
      styles={styles}
      matrix={data}
      scopeKey={scopeKey}
      scopeOptions={scopeOptions}
      onScopeChange={setScopeKey}
      advanced={advanced}
      onAdvancedChange={setAdvanced}
      pending={pending}
      onApply={() => setPlanOpen(true)}
      onDrop={(payload) => addItem.mutate(payload)}
      onToggleDefault={(targetId) => {
        if (!data) return;
        const next = data.defaults.includes(targetId) ? data.defaults.filter((id) => id !== targetId) : [...data.defaults, targetId];
        saveDefaults.mutate(next);
      }}
      onToggleSkill={(row, cell) => {
        if (!row.inBucket) return toast.show("아래 감지됨 목록에서 먼저 버킷에 담아야 배포할 수 있습니다.");
        if (cell.desired && !cell.direct) {
          const names = cell.viaGroups.map((id) => id.replace(/^src:[^/]+\//, "")).join(", ");
          return toast.show(`그룹(${names})으로 배포된 경로입니다. 그룹 쪽에서 끄세요.`);
        }
        toggleCell.mutate({ skill: row.skill, targetId: cell.targetId, on: !cell.desired });
      }}
      onToggleGroup={(group, targetId, on) => toggleGroupCell.mutate({ group, targetId, on })}
      onRemove={(item) => removeItem.mutate(item)}
      onReturnToBucket={(items) => items.length && returnToBucket.mutate(items)}
      onCollect={(items, intent) => setCollectRequest({ items, intent })}
      error={matrix.error ? errorText(matrix.error) : undefined}
    />
  );

  return (
    <DragRoot styles={styles}>
      <View style={{ flex: 1, flexDirection: compact ? "column" : "row", gap: compact ? 16 : 0 }}>
        <View style={compact ? { height: 420 } : { flex: 1, paddingRight: 16 }}>{bucketPane}</View>
        {compact ? null : <View style={{ width: 2, backgroundColor: styles.colors.border }} />}
        <View style={compact ? { minHeight: 480 } : { flex: 1.3, paddingLeft: 16 }}>{deployPane}</View>
      </View>

      <Modal title="변경 미리보기" open={planOpen} onOpenChange={setPlanOpen}>
        <Modal.Content>
          {plan.isLoading ? <Text style={styles.muted}>계획 계산 중…</Text> : null}
          {plan.error ? <Text style={styles.danger}>{errorText(plan.error)}</Text> : null}
          {plan.data ? (
            <View style={{ gap: 8 }}>
              {plan.data.actions.map((action) => (
                <Text key={`${action.kind}:${action.path}`} style={styles.text}>
                  {action.kind === "create-link" ? "➕ 링크 생성" : "➖ 링크 제거"} · {action.skill}
                  {"\n"}
                  <Text style={styles.muted}>{action.path}</Text>
                </Text>
              ))}
              {plan.data.conflicts.map((conflict) => (
                <Text key={`c:${conflict.path}`} style={styles.warning}>
                  ⚠️ {conflict.skill}: {CONFLICT_LABEL[conflict.reason]} — {conflict.path}
                </Text>
              ))}
              {plan.data.actions.length === 0 ? <Text style={styles.muted}>바꿀 것이 없습니다.</Text> : null}
              <View style={styles.row}>
                <Button
                  styles={styles}
                  primary
                  label={runApply.isPending ? "적용 중…" : `${plan.data.actions.length}개 실행`}
                  disabled={runApply.isPending || plan.data.actions.length === 0}
                  onPress={() => runApply.mutate()}
                />
              </View>
            </View>
          ) : null}
        </Modal.Content>
      </Modal>

      <CollectDialog styles={styles} request={collectRequest} onClose={() => setCollectRequest(null)} />
      <RemoveDialog styles={styles} request={removeRequest} onClose={() => setRemoveRequest(null)} />
    </DragRoot>
  );
}

/** Harnesses touched by the change that only see it after a manual reload. */
function reloadHint(targetIds: string[], matrix: MatrixData): string | undefined {
  const touched = new Set(matrix.targets.filter((target) => targetIds.includes(target.id)).flatMap((target) => target.harnesses));
  const manual = HARNESSES.filter((harness) => harness.reload && touched.has(harness.id));
  if (!manual.length) return undefined;
  return `열려 있는 세션에 반영하려면: ${manual.map((harness) => `${harness.label} ${harness.reload}`).join(" · ")}`;
}
