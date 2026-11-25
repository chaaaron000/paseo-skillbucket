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
  deploySetDefaults,
  deployToggle,
  deployToggleGroup,
  groupsList,
  inboxCollect,
  matrixLoad,
  scopesList,
  type InboxItem,
  type MatrixData,
  type Scope,
} from "../shared/rpc.ts";
import { HARNESSES } from "../shared/targets.ts";
import { BucketPane } from "./bucket-pane.tsx";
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
  const [inboxConfirm, setInboxConfirm] = useState<{ items: InboxItem[]; adopt: boolean } | null>(null);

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
  const collect = useRpc(inboxCollect);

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
  const runCollect = useMutation({
    mutationFn: (input: { items: InboxItem[]; adopt: boolean }) =>
      collect({
        scope,
        adopt: input.adopt,
        // Collecting copies once; adopting replaces every place the skill shows up.
        items: input.items.flatMap((item) =>
          (input.adopt ? item.locations : item.locations.slice(0, 1)).map(({ targetId }) => ({ targetId, name: item.name })),
        ),
      }),
    onSuccess: (data) => {
      const bad = data.results.filter((result) => result.status === "error" || result.status === "conflict");
      if (bad.length) toast.error(`${bad.length}개 실패. 예: ${bad[0].name} — ${bad[0].message ?? bad[0].status}`);
      else toast.show(`${data.results.length}개 처리 완료`, { variant: "success" });
      setInboxConfirm(null);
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
      onDeploy={(payload) => addItem.mutate(payload)}
      onCollect={(items, adopt) => setInboxConfirm({ items, adopt })}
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
        if (!row.inBucket) return toast.show("먼저 왼쪽 수신함에서 버킷에 담아야 배포할 수 있습니다.");
        if (cell.desired && !cell.direct) {
          const names = cell.viaGroups.map((id) => id.replace(/^src:[^/]+\//, "")).join(", ");
          return toast.show(`그룹(${names})으로 배포된 경로입니다. 그룹 쪽에서 끄세요.`);
        }
        toggleCell.mutate({ skill: row.skill, targetId: cell.targetId, on: !cell.desired });
      }}
      onToggleGroup={(group, targetId, on) => toggleGroupCell.mutate({ group, targetId, on })}
      onRemove={(item) => removeItem.mutate(item)}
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

      <Modal
        title={inboxConfirm?.adopt ? "담고 인수하기" : "버킷에 담기"}
        open={inboxConfirm !== null}
        onOpenChange={(open) => !open && setInboxConfirm(null)}
      >
        <Modal.Content>
          {inboxConfirm ? (
            <View style={{ gap: 8 }}>
              <Text style={styles.text}>
                {inboxConfirm.items.length}개 스킬을 버킷으로 복사합니다.
                {inboxConfirm.adopt
                  ? " 그리고 스킬이 보이는 모든 자리를 버킷을 가리키는 링크로 바꿉니다. 실제 폴더는 버킷의 .local/adopted-backup으로 옮겨 두고 지우지 않습니다."
                  : " 원래 자리는 건드리지 않습니다."}
              </Text>
              {inboxConfirm.items.slice(0, 30).map((item) => (
                <Text key={`${item.name}:${item.source}`} style={styles.muted}>
                  {item.name} — 원본 {item.source}
                  {inboxConfirm.adopt ? ` · ${item.locations.length}곳을 링크로 교체` : ""}
                </Text>
              ))}
              {inboxConfirm.items.length > 30 ? <Text style={styles.muted}>…외 {inboxConfirm.items.length - 30}개</Text> : null}
              <View style={styles.row}>
                <Button
                  styles={styles}
                  primary
                  label={runCollect.isPending ? "처리 중…" : "실행"}
                  disabled={runCollect.isPending}
                  onPress={() => runCollect.mutate(inboxConfirm)}
                />
              </View>
            </View>
          ) : null}
        </Modal.Content>
      </Modal>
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
