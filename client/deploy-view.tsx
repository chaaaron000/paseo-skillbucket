import { useRpc } from "@getpaseo/plugin/client";
import { Modal, ScrollView, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import {
  deployApply,
  deployPlan,
  deployToggle,
  deployToggleGroup,
  inboxCollect,
  matrixLoad,
  type CellData,
  type GroupView,
  type InboxItem,
  type MatrixData,
  type RowData,
  type Scope,
} from "../shared/rpc.ts";
import { HARNESSES } from "../shared/targets.ts";
import { CONFLICT_LABEL, STATE_GLYPH, STATE_LABEL, harnessList } from "./labels.ts";
import { Button, errorText, type Styles } from "./ui.tsx";

const PENDING = new Set(["missing", "leftover", "broken"]);

/** The deployment matrix and inbox for one scope. Used by the bucket screen and the workspace panel. */
export function DeployView({ styles, scope }: { styles: Styles; scope: Scope }) {
  const [advanced, setAdvanced] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [planOpen, setPlanOpen] = useState(false);
  const [inboxConfirm, setInboxConfirm] = useState<{ items: InboxItem[]; adopt: boolean } | null>(null);
  const toast = useToast();
  const queryClient = useQueryClient();

  const loadMatrix = useRpc(matrixLoad);
  const toggle = useRpc(deployToggle);
  const toggleGroup = useRpc(deployToggleGroup);
  const getPlan = useRpc(deployPlan);
  const apply = useRpc(deployApply);
  const collect = useRpc(inboxCollect);

  const matrixKey = ["matrix", scope, advanced];
  const matrix = useQuery({ queryKey: matrixKey, queryFn: () => loadMatrix({ scope, advanced }) });
  const plan = useQuery({ queryKey: ["plan", scope], queryFn: () => getPlan({ scope }), enabled: planOpen, staleTime: 0 });

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["matrix"] });
    void queryClient.invalidateQueries({ queryKey: ["bucket-info"] });
    void queryClient.invalidateQueries({ queryKey: ["groups"] });
    void queryClient.invalidateQueries({ queryKey: ["scopes"] });
  };
  const onError = (error: unknown) => toast.error(errorText(error));

  const toggleCell = useMutation({
    mutationFn: (input: { skill: string; targetId: string; on: boolean }) => toggle({ scope, ...input }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["matrix"] }),
    onError,
  });
  const toggleGroupCell = useMutation({
    mutationFn: (input: { group: string; targetId: string; on: boolean }) => toggleGroup({ scope, ...input }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["matrix"] }),
    onError,
  });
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

  return (
    <View style={{ gap: 16 }}>
      <View style={styles.row}>
        <Button styles={styles} label={matrix.isFetching ? "스캔 중…" : "다시 스캔"} onPress={refresh} />
        <Button styles={styles} label={advanced ? "고급 경로 숨기기" : "고급 경로 보기"} onPress={() => setAdvanced(!advanced)} />
        <Button
          styles={styles}
          primary
          label={pending ? `적용 (${pending})` : "적용"}
          disabled={!pending}
          onPress={() => setPlanOpen(true)}
        />
        {data ? <Text style={styles.muted}>{data.base}</Text> : null}
      </View>

      {matrix.error ? <Text style={styles.danger}>{errorText(matrix.error)}</Text> : null}
      {data && data.inbox.length > 0 ? (
        <Inbox styles={styles} items={data.inbox} onCollect={(items, adopt) => setInboxConfirm({ items, adopt })} />
      ) : null}
      {data ? (
        <Matrix
          styles={styles}
          data={data}
          expanded={expanded}
          onExpand={(key) => {
            const next = new Set(expanded);
            if (next.has(key)) next.delete(key);
            else next.add(key);
            setExpanded(next);
          }}
          onToggle={(row, cell) => {
            if (!row.inBucket) return toast.show("먼저 버킷에 담아야 배포할 수 있습니다.");
            if (cell.desired && !cell.direct) {
              return toast.show(`그룹(${cell.viaGroups.map((id) => id.replace(/^src:[^/]+\//, "")).join(", ")})으로 배포된 칸입니다. 그룹 행에서 끄세요.`);
            }
            toggleCell.mutate({ skill: row.skill, targetId: cell.targetId, on: !cell.desired });
          }}
          onToggleGroup={(group, targetId, on) => toggleGroupCell.mutate({ group, targetId, on })}
        />
      ) : null}
      {data && data.external.length > 0 ? (
        <Text style={styles.muted}>
          다른 도구가 관리하는 항목 {data.external.length}개는 건드리지 않습니다 (
          {[...new Set(data.external.map((item) => item.owner))].join(", ")}).
        </Text>
      ) : null}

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
    </View>
  );
}

/** Harnesses touched by the change that only see it after a manual reload. */
function reloadHint(targetIds: string[], matrix: MatrixData): string | undefined {
  const touched = new Set(
    matrix.targets.filter((target) => targetIds.includes(target.id)).flatMap((target) => target.harnesses),
  );
  const manual = HARNESSES.filter((harness) => harness.reload && touched.has(harness.id));
  if (!manual.length) return undefined;
  return `열려 있는 세션에 반영하려면: ${manual.map((harness) => `${harness.label} ${harness.reload}`).join(" · ")}`;
}

function Inbox({
  styles,
  items,
  onCollect,
}: {
  styles: Styles;
  items: InboxItem[];
  onCollect(items: InboxItem[], adopt: boolean): void;
}) {
  const [open, setOpen] = useState(items.length <= 10);
  const fresh = items.filter((item) => item.bucketMatch !== "different");
  return (
    <View style={styles.card}>
      <Pressable accessibilityRole="button" accessibilityLabel="수신함 펼치기" onPress={() => setOpen(!open)}>
        <Text style={styles.heading}>
          {open ? "▾" : "▸"} 📥 수신함 · 버킷 밖에서 발견한 스킬 {items.length}개
        </Text>
      </Pressable>
      <Text style={styles.muted}>
        다른 도구로 설치했거나 직접 만든 스킬입니다. 담으면 버킷에 복사되고, 인수하면 원래 자리가 버킷 링크로 바뀌어 여기서
        관리됩니다.
      </Text>
      <View style={styles.row}>
        <Button styles={styles} label={`모두 담기 (${fresh.length})`} disabled={!fresh.length} onPress={() => onCollect(fresh, false)} />
        <Button styles={styles} primary label={`모두 담고 인수 (${fresh.length})`} disabled={!fresh.length} onPress={() => onCollect(fresh, true)} />
      </View>
      {open
        ? items.map((item) => (
            <View key={`${item.name}:${item.source}`} style={[styles.row, { justifyContent: "space-between" as const }]}>
              <View style={{ flexShrink: 1 }}>
                <Text style={styles.text}>
                  {item.name}
                  {item.bucketMatch === "same" ? "  (버킷에 같은 내용 있음)" : ""}
                  {item.bucketMatch === "different" ? "  ⚠️ 버킷의 같은 이름과 내용이 다름" : ""}
                </Text>
                <Text style={styles.muted}>원본 {item.source}</Text>
                <Text style={styles.muted}>
                  {item.locations.length}곳에서 보임: {item.locations.map((location) => location.path).join(", ")}
                </Text>
              </View>
              <View style={styles.row}>
                <Button styles={styles} label="담기" disabled={item.bucketMatch === "different"} onPress={() => onCollect([item], false)} />
                <Button
                  styles={styles}
                  label="담고 인수"
                  disabled={item.bucketMatch === "different"}
                  onPress={() => onCollect([item], true)}
                />
              </View>
            </View>
          ))
        : null}
    </View>
  );
}

function Matrix({
  styles,
  data,
  expanded,
  onExpand,
  onToggle,
  onToggleGroup,
}: {
  styles: Styles;
  data: MatrixData;
  expanded: Set<string>;
  onExpand(key: string): void;
  onToggle(row: RowData, cell: CellData): void;
  onToggleGroup(group: string, targetId: string, on: boolean): void;
}) {
  const rowsBySkill = new Map(data.rows.map((row) => [row.skill, row]));
  const byId = new Map(data.groups.map((group) => [group.name, group]));
  const childrenOf = (id: string | undefined) => data.groups.filter((group) => group.parent === id);
  const topLevel = childrenOf(undefined);
  const label = (id: string) => groupLabel(id, byId);

  /** Targets an ancestor group already turns on, so a subgroup shows them as inherited. */
  const inherited = (group: GroupView): Set<string> => {
    const out = new Set<string>();
    let parent = group.parent ? byId.get(group.parent) : undefined;
    while (parent) {
      for (const cell of parent.cells) if (cell.desired) out.add(cell.targetId);
      parent = parent.parent ? byId.get(parent.parent) : undefined;
    }
    return out;
  };

  const renderGroup = (group: GroupView, depth: number): ReactNode => {
    const key = `g:${group.name}`;
    const open = expanded.has(key);
    const subgroups = childrenOf(group.name);
    // With subgroups, a group lists only the skills directly on it; the rest sit in subgroups.
    const inSubgroups = new Set(subgroups.flatMap((child) => child.skills));
    const direct = group.skills.filter((skill) => !inSubgroups.has(skill));
    return (
      <View key={key}>
        <GroupRow
          styles={styles}
          group={group}
          depth={depth}
          open={open}
          inherited={inherited(group)}
          onExpand={() => onExpand(key)}
          onToggle={(targetId, on) => onToggleGroup(group.name, targetId, on)}
        />
        {open ? subgroups.map((child) => renderGroup(child, depth + 1)) : null}
        {open
          ? direct.map((skill) => {
              const row = rowsBySkill.get(skill);
              return row ? (
                <SkillRow
                  key={`${key}:${skill}`}
                  styles={styles}
                  row={row}
                  depth={depth + 1}
                  groupLabel={label}
                  onExpand={() => undefined}
                  onToggle={onToggle}
                />
              ) : null;
            })
          : null}
      </View>
    );
  };

  const sourceRoots = topLevel.filter((group) => group.kind === "source");
  const userRoots = topLevel.filter((group) => group.kind === "user");
  return (
    <ScrollView horizontal>
      <View>
        <View style={styles.gridRow}>
          <View style={styles.nameCell}>
            <Text style={styles.muted}>스킬 · 보는 하네스</Text>
          </View>
          {data.targets.map((target) => (
            <View key={target.id} style={[styles.targetCell, { justifyContent: "flex-start" as const }]}>
              <Text style={styles.text} numberOfLines={1}>
                {target.path.replace(/\/skills$/, "")}
              </Text>
              <Text style={[styles.muted, { textAlign: "center" as const }]} numberOfLines={3}>
                {harnessList(target.harnesses)}
              </Text>
            </View>
          ))}
        </View>

        {sourceRoots.length ? <SectionLabel styles={styles} label="출처 그룹" /> : null}
        {sourceRoots.map((group) => renderGroup(group, 0))}
        {userRoots.length ? <SectionLabel styles={styles} label="내 그룹" /> : null}
        {userRoots.map((group) => renderGroup(group, 0))}

        <SectionLabel styles={styles} label={`스킬 ${data.rows.length}개`} />
        {data.rows.length === 0 ? <Text style={styles.muted}>이 범위에는 스킬이 없습니다.</Text> : null}
        {data.rows.map((row) => (
          <View key={row.skill}>
            <SkillRow styles={styles} row={row} groupLabel={label} onExpand={() => onExpand(row.skill)} onToggle={onToggle} />
            {expanded.has(row.skill) ? (
              <View style={{ paddingVertical: 8, gap: 4 }}>
                {row.description ? <Text style={styles.muted}>{row.description}</Text> : null}
                {row.cells.map((cell) => (
                  <Text key={cell.targetId} style={styles.muted}>
                    {STATE_GLYPH[cell.state]} {STATE_LABEL[cell.state]} · {cell.entry.path}
                    {cell.entry.linkTarget ? ` → ${cell.entry.linkTarget}` : ""}
                    {cell.viaGroups.length ? ` · 그룹: ${cell.viaGroups.map(label).join(", ")}` : ""}
                  </Text>
                ))}
              </View>
            ) : null}
          </View>
        ))}
      </View>
    </ScrollView>
  );
}

/** `owner/repo/godot` for a source group, the name for a user group. */
function groupLabel(id: string, byId: Map<string, GroupView>): string {
  return byId.get(id)?.kind === "source" ? id.replace(/^src:[^/]+\//, "") : id;
}

function SectionLabel({ styles, label }: { styles: Styles; label: string }) {
  return (
    <View style={{ paddingTop: 12, paddingBottom: 4 }}>
      <Text style={styles.heading}>{label}</Text>
    </View>
  );
}

function GroupRow({
  styles,
  group,
  depth,
  open,
  inherited,
  onExpand,
  onToggle,
}: {
  styles: Styles;
  group: GroupView;
  depth: number;
  open: boolean;
  /** Targets an ancestor already turns on for every member. */
  inherited: Set<string>;
  onExpand(): void;
  onToggle(targetId: string, on: boolean): void;
}) {
  const total = group.skills.length;
  const icon = group.kind === "source" ? (depth ? "📁" : "🔗") : "📦";
  return (
    <View style={styles.gridRow}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${group.label} 그룹 펼치기`}
        style={[styles.nameCell, { paddingLeft: depth * 16 }]}
        onPress={onExpand}
      >
        <Text style={styles.text} numberOfLines={1}>
          {open ? "▾" : "▸"} {icon} {group.label}
        </Text>
        <Text style={styles.muted}>스킬 {total}개</Text>
      </Pressable>
      {group.cells.map((cell) => {
        const fromParent = inherited.has(cell.targetId);
        // The group's own switch (or an ancestor's), plus how many members are deployed there.
        const on = cell.desired || fromParent;
        const glyph = on ? (cell.deployed === total ? "✅" : "➕") : cell.deployed > 0 ? "◐" : "⬜";
        const state = cell.desired ? "켜짐" : fromParent ? "상위 그룹으로 켜짐" : "꺼짐";
        return (
          <Pressable
            key={cell.targetId}
            accessibilityRole="button"
            accessibilityLabel={`${group.label} ${cell.targetId}: ${state}, ${cell.deployed}/${total} 배포됨`}
            style={styles.targetCell}
            onPress={() => onToggle(cell.targetId, !cell.desired)}
          >
            <Text style={styles.glyph}>{glyph}</Text>
            <Text style={styles.muted}>
              {cell.deployed}/{total}
              {fromParent && !cell.desired ? " ↑" : ""}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function SkillRow({
  styles,
  row,
  depth = 0,
  groupLabel,
  onExpand,
  onToggle,
}: {
  styles: Styles;
  row: RowData;
  depth?: number;
  groupLabel(id: string): string;
  onExpand(): void;
  onToggle(row: RowData, cell: CellData): void;
}) {
  return (
    <View style={styles.gridRow}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${row.skill} 상세 보기`}
        style={[styles.nameCell, depth ? { paddingLeft: depth * 16 + 4 } : null]}
        onPress={onExpand}
      >
        <Text style={styles.text} numberOfLines={1}>
          {row.inBucket ? "" : "👻 "}
          {row.skill}
        </Text>
        <Text style={styles.muted} numberOfLines={1}>
          {row.harnesses.length ? `→ ${harnessList(row.harnesses)}` : row.inBucket ? "배포 안 됨" : "버킷에 없음"}
        </Text>
        {row.duplicateHarnesses.length ? (
          <Text style={styles.warning} numberOfLines={1}>
            중복 노출: {harnessList(row.duplicateHarnesses)}
          </Text>
        ) : null}
      </Pressable>
      {row.cells.map((cell) => (
        <Pressable
          key={cell.targetId}
          accessibilityRole="button"
          accessibilityLabel={`${row.skill} ${cell.targetId}: ${STATE_LABEL[cell.state]}`}
          style={styles.targetCell}
          onPress={() => onToggle(row, cell)}
        >
          <Text style={styles.glyph}>{STATE_GLYPH[cell.state]}</Text>
          {cell.viaGroups.length ? (
            <Text style={styles.muted} numberOfLines={1}>
              📦
            </Text>
          ) : null}
        </Pressable>
      ))}
    </View>
  );
}
