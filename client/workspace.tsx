import { useRpc } from "@getpaseo/plugin/client";
import { Modal, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Text, View } from "react-native";
import {
  deployAdd,
  deployApplyPoll,
  deployApplyStart,
  deployPlan,
  deployRemove,
  deployRemoveMany,
  deploySetDefaults,
  deploySetTargetMode,
  deployToggle,
  deployToggleGroup,
  groupsList,
  matrixLoad,
  scopesList,
  type DeployApplyResult,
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
import { ACTION_META, CONFLICT_LABEL, groupTitle, targetLabel } from "./labels.ts";
import { Button, IconLine, errorText, type Styles } from "./ui.tsx";
import { formatElapsed, useJob } from "./use-job.ts";

/** Scope keys are `global` or `p:` and the project's root. */
export const GLOBAL_KEY = "global";
export const projectKey = (root: string) => `p:${root}`;
const scopeOfKey = (key: string): Scope => (key.startsWith("p:") ? { kind: "project", root: key.slice(2) } : { kind: "global" });

/**
 * The bucket on the left, one scope's deployment on the right; drag from left to right to
 * deploy. With `lockedScope` (the workspace panel) the scope cannot be switched; otherwise the
 * screen holds the chosen scope, so other parts of it can switch it too.
 */
export function BucketWorkspace({
  styles,
  compact,
  lockedScope,
  scopeKey: chosenKey = GLOBAL_KEY,
  onScopeChange = () => undefined,
}: {
  styles: Styles;
  compact: boolean;
  lockedScope?: Scope;
  scopeKey?: string;
  onScopeChange?(key: string): void;
}) {
  const toast = useToast();
  const queryClient = useQueryClient();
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
  const setTargetMode = useRpc(deploySetTargetMode);
  const toggle = useRpc(deployToggle);
  const toggleGroup = useRpc(deployToggleGroup);
  const getPlan = useRpc(deployPlan);
  const startApply = useRpc(deployApplyStart);
  const pollApply = useRpc(deployApplyPoll);

  const groups = useQuery({ queryKey: ["groups"], queryFn: () => listGroups({}) });
  const scopes = useQuery({ queryKey: ["scopes"], queryFn: () => listScopes({}), enabled: !lockedScope });
  const scopeOptions: ScopeOption[] | undefined = useMemo(() => {
    if (lockedScope) return undefined;
    const projects = scopes.data?.projects ?? [];
    // Projects the bucket already deploys to come first; the server sorted each part by name.
    const ordered = [...projects.filter((project) => project.declared), ...projects.filter((project) => !project.declared)];
    return [
      { key: GLOBAL_KEY, label: "전역", hint: "모든 프로젝트 공통", scope: scopeOfKey(GLOBAL_KEY) },
      ...ordered.map((project) => ({
        key: projectKey(project.root),
        label: project.name,
        hint: project.root,
        scope: scopeOfKey(projectKey(project.root)),
        badges: [
          ...(project.pending ? [{ label: `적용 대기 ${project.pending}`, tone: "accent" as const }] : []),
          ...(project.declared ? [{ label: "배포 있음", tone: "success" as const }] : []),
        ],
      })),
    ];
  }, [lockedScope, scopes.data]);
  // A remembered project is used right away; only once the list is here can it turn out to be gone.
  const scopeKey = scopes.data && !scopeOptions?.some((option) => option.key === chosenKey) ? GLOBAL_KEY : chosenKey;
  const scope: Scope = lockedScope ?? scopeOfKey(scopeKey);

  const matrixKey = ["matrix", scope, advanced];
  const matrix = useQuery({
    queryKey: matrixKey,
    queryFn: () => loadMatrix({ scope, advanced }),
    // Switching the columns keeps the list on screen; another scope's list must not show.
    placeholderData: (previous) => (previous && JSON.stringify(previous.scope) === JSON.stringify(scope) ? previous : undefined),
  });
  const plan = useQuery({ queryKey: ["plan", scope], queryFn: () => getPlan({ scope }), enabled: planOpen, staleTime: 0 });

  const refresh = () => void queryClient.invalidateQueries();
  const onError = (error: unknown) => toast.error(errorText(error));
  const changed = { onSuccess: refresh, onError };

  const addItem = useMutation({
    mutationFn: async (payload: DragPayload) => {
      const known = alreadyDeclared(payload, matrix.data);
      await add({ scope, item: payload.kind === "skill" ? { skill: payload.id } : { group: payload.id } });
      return known;
    },
    onSuccess: (known, payload) => {
      if (known) toast.show(`${payload.label}: 이미 배포 목록에 있습니다.`, { variant: "info" });
      else toast.show(`${payload.label}: 배포 목록에 추가됨 · 적용을 눌러 반영하세요.`, { variant: "success" });
      refresh();
    },
    onError,
  });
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
  const saveTargetMode = useMutation({
    mutationFn: (input: { targetId: string; mode: "link" | "copy" }) => setTargetMode({ scope, ...input }),
    onSuccess: (_data, { targetId, mode }) => {
      toast.show(`${targetLabel(targetId)}: ${mode === "copy" ? "복사" : "링크"} 방식으로 변경됨 · 기존 배포가 있으면 적용을 눌러 전환하세요.`, {
        variant: "info",
      });
      refresh();
    },
    onError,
  });
  const toggleCell = useMutation({ mutationFn: (input: { skill: string; targetId: string; on: boolean }) => toggle({ scope, ...input }), ...changed });
  const toggleGroupCell = useMutation({ mutationFn: (input: { group: string; targetId: string; on: boolean }) => toggleGroup({ scope, ...input }), ...changed });
  const applyJob = useJob<{ scope: Scope; advanced: boolean }, DeployApplyResult>(
    `apply:${scopeKey}`,
    startApply,
    pollApply,
    {
      onDone: (result) => {
        queryClient.setQueryData(matrixKey, result.matrix);
        const failed = result.results.filter((entry) => !entry.ok);
        if (failed.length) toast.error(`${failed.length}개 작업 실패: ${failed[0].error ?? ""}`);
        else toast.show(`${result.results.length}개 작업 완료. 디스크를 다시 읽어 확인했습니다.`, { variant: "success" });
        const reload = reloadHint(result.results.filter((entry) => entry.ok).map((entry) => entry.action.targetId), result.matrix);
        if (reload) toast.show(reload, { variant: "info", durationMs: 8000 });
        setPlanOpen(false);
        refresh();
      },
      onFailed: (message) => {
        toast.error(message);
        refresh();
      },
    },
  );
  const data = matrix.data;

  const bucketPane = (
    <BucketPane
      styles={styles}
      compact={compact}
      groups={groups.data}
      matrix={data}
      scanning={matrix.isFetching || groups.isFetching}
      onRescan={() => {
        // Everything on screen comes from the disk; read it all again.
        void queryClient.invalidateQueries();
      }}
      onDeploy={(payload) => addItem.mutate(payload)}
      onRemove={(names) => setRemoveRequest({ names })}
      error={groups.error ? errorText(groups.error) : undefined}
    />
  );
  const deployPane = (
    <DeployPane
      styles={styles}
      compact={compact}
      matrix={data}
      scopeKey={scopeKey}
      scopeOptions={scopeOptions}
      onScopeChange={onScopeChange}
      advanced={advanced}
      onAdvancedChange={setAdvanced}
      onApply={() => setPlanOpen(true)}
      onDrop={(payload) => addItem.mutate(payload)}
      onToggleDefault={(targetId) => {
        if (!data) return;
        const next = data.defaults.includes(targetId) ? data.defaults.filter((id) => id !== targetId) : [...data.defaults, targetId];
        saveDefaults.mutate(next);
      }}
      onToggleMode={(targetId, mode) => saveTargetMode.mutate({ targetId, mode })}
      onToggleSkill={(row, cell) => {
        if (!row.inBucket) return toast.show("감지됨 목록에서 먼저 버킷에 담아야 배포할 수 있습니다.");
        if (cell.desired && !cell.direct) {
          const names = cell.viaGroups.map(groupTitle).join(", ");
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
      <View style={{ flex: 1, minHeight: 0, flexDirection: compact ? "column" : "row", gap: compact ? 16 : 0 }}>
        <View style={compact ? { height: 420 } : { flex: 1, minWidth: 0, paddingRight: 14 }}>{bucketPane}</View>
        {compact ? null : <View style={{ width: 1, backgroundColor: styles.colors.border }} />}
        {/* A fixed height when stacked, so the apply bar stays in view below the list. */}
        <View style={compact ? { height: 560 } : { flex: 1.3, minWidth: 0, paddingLeft: 14 }}>{deployPane}</View>
      </View>

      <Modal title="변경 미리보기" open={planOpen} onOpenChange={setPlanOpen}>
        <Modal.Content>
          {plan.isLoading ? <Text style={styles.muted}>계획 계산 중…</Text> : null}
          {plan.error ? <Text style={styles.danger}>{errorText(plan.error)}</Text> : null}
          {plan.data ? (
            <View style={{ gap: 8 }}>
              {plan.data.actions.map((action) => {
                const meta = ACTION_META[action.kind];
                return (
                  <IconLine key={`${action.kind}:${action.path}`} styles={styles} icon={meta.icon} tone={meta.tone}>
                    <Text style={styles.text}>
                      {action.skill} <Text style={styles.muted}>· {meta.label}</Text>
                    </Text>
                    <Text style={styles.muted}>{action.path}</Text>
                  </IconLine>
                );
              })}
              {plan.data.conflicts.map((conflict) => (
                <IconLine key={`c:${conflict.path}`} styles={styles} icon="TriangleAlert" tone="warning">
                  <Text style={styles.warning}>
                    {conflict.skill}: {CONFLICT_LABEL[conflict.reason]}
                  </Text>
                  <Text style={styles.muted}>{conflict.path}</Text>
                </IconLine>
              ))}
              {plan.data.actions.length === 0 ? <Text style={styles.muted}>바꿀 것이 없습니다.</Text> : null}
              <View style={styles.row}>
                <Button
                  styles={styles}
                  variant="primary"
                  label={
                    applyJob.running
                      ? applyJob.progress && applyJob.progress.total > 0
                        ? `적용 중… ${applyJob.progress.done}/${applyJob.progress.total}`
                        : `적용 중… (${formatElapsed(applyJob.elapsedSeconds)})`
                      : `${plan.data.actions.length}개 실행`
                  }
                  disabled={applyJob.running || plan.data.actions.length === 0}
                  onPress={() => void applyJob.run({ scope, advanced }, undefined)}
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

/** Dropping it again would change nothing: every default folder is already asked for. */
function alreadyDeclared(payload: DragPayload, matrix: MatrixData | undefined): boolean {
  if (!matrix?.defaults.length) return false;
  const cells =
    payload.kind === "skill"
      ? matrix.rows.find((row) => row.skill === payload.id)?.cells.map((cell) => ({ targetId: cell.targetId, on: cell.direct }))
      : matrix.groups.find((group) => group.name === payload.id)?.cells.map((cell) => ({ targetId: cell.targetId, on: cell.desired }));
  return matrix.defaults.every((id) => cells?.some((cell) => cell.targetId === id && cell.on));
}

/** Harnesses touched by the change that only see it after a manual reload. */
function reloadHint(targetIds: string[], matrix: MatrixData): string | undefined {
  const touched = new Set(matrix.targets.filter((target) => targetIds.includes(target.id)).flatMap((target) => target.harnesses));
  const manual = HARNESSES.filter((harness) => harness.reload && touched.has(harness.id));
  if (!manual.length) return undefined;
  return `열려 있는 세션에 반영하려면: ${manual.map((harness) => `${harness.label} ${harness.reload}`).join(" · ")}`;
}
