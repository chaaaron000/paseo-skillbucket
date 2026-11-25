import type { PluginTheme } from "@getpaseo/plugin";
import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { useRpc } from "@getpaseo/plugin/client";
import { Modal, ScrollView, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import {
  bucketCreate,
  bucketInfo,
  deployApply,
  deployPlan,
  deployToggle,
  inboxCollect,
  matrixLoad,
  scopesList,
  type CellData,
  type InboxItem,
  type MatrixData,
  type RowData,
  type Scope,
} from "../shared/rpc.ts";
import { CONFLICT_LABEL, STATE_GLYPH, STATE_LABEL, harnessList } from "./labels.ts";

const PENDING = new Set(["missing", "leftover", "broken"]);

function makeStyles(theme: PluginTheme, compact: boolean) {
  const c = theme.colors;
  return {
    screen: { flex: 1, backgroundColor: c.surface0 },
    body: { padding: compact ? 12 : 20, gap: 16 },
    title: { color: c.foreground, fontSize: compact ? 18 : 20, fontWeight: "600" as const },
    text: { color: c.foreground },
    muted: { color: c.foregroundMuted, fontSize: 12 },
    danger: { color: c.statusDanger, fontSize: 12 },
    warning: { color: c.statusWarning, fontSize: 12 },
    row: { flexDirection: "row" as const, alignItems: "center" as const, gap: 8, flexWrap: "wrap" as const },
    card: { borderWidth: 1, borderColor: c.border, borderRadius: 10, backgroundColor: c.surface1, padding: 12, gap: 8 },
    chip: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999, borderWidth: 1, borderColor: c.border },
    chipActive: { backgroundColor: c.accent, borderColor: c.accent },
    chipText: { color: c.foreground, fontSize: 13 },
    chipTextActive: { color: c.accentForeground, fontSize: 13 },
    button: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8, backgroundColor: c.surface2 },
    buttonPrimary: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8, backgroundColor: c.accent },
    buttonText: { color: c.foreground, fontSize: 13 },
    buttonPrimaryText: { color: c.accentForeground, fontSize: 13, fontWeight: "600" as const },
    gridRow: { flexDirection: "row" as const, borderBottomWidth: 1, borderColor: c.border, alignItems: "stretch" as const },
    nameCell: { width: compact ? 170 : 260, paddingVertical: 8, paddingRight: 8, gap: 2 },
    targetCell: { width: compact ? 96 : 140, paddingVertical: 8, alignItems: "center" as const, justifyContent: "center" as const },
    glyph: { fontSize: 18 },
  };
}
type Styles = ReturnType<typeof makeStyles>;

export function BucketScreen({ theme, layout }: PluginScreenProps) {
  const styles = useMemo(() => makeStyles(theme, layout.compact), [theme, layout.compact]);
  const [scope, setScope] = useState<Scope>({ kind: "global" });
  const [advanced, setAdvanced] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [planOpen, setPlanOpen] = useState(false);
  const [inboxConfirm, setInboxConfirm] = useState<{ items: InboxItem[]; adopt: boolean } | null>(null);
  const toast = useToast();
  const queryClient = useQueryClient();

  const getInfo = useRpc(bucketInfo);
  const createBucket = useRpc(bucketCreate);
  const listScopes = useRpc(scopesList);
  const loadMatrix = useRpc(matrixLoad);
  const toggle = useRpc(deployToggle);
  const getPlan = useRpc(deployPlan);
  const apply = useRpc(deployApply);
  const collect = useRpc(inboxCollect);

  const info = useQuery({ queryKey: ["bucket-info"], queryFn: () => getInfo({}) });
  const scopes = useQuery({ queryKey: ["scopes"], queryFn: () => listScopes({}) });
  const matrixKey = ["matrix", scope, advanced];
  const matrix = useQuery({
    queryKey: matrixKey,
    queryFn: () => loadMatrix({ scope, advanced }),
    enabled: info.data?.exists === true,
  });
  const plan = useQuery({
    queryKey: ["plan", scope],
    queryFn: () => getPlan({ scope }),
    enabled: planOpen,
    staleTime: 0,
  });

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["matrix"] });
    void queryClient.invalidateQueries({ queryKey: ["bucket-info"] });
  };

  const create = useMutation({
    mutationFn: () => createBucket({}),
    onSuccess: () => refresh(),
    onError: (error) => toast.error(String((error as Error).message)),
  });
  const toggleCell = useMutation({
    mutationFn: (input: { skill: string; targetId: string; on: boolean }) => toggle({ scope, ...input }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["matrix"] }),
    onError: (error) => toast.error(String((error as Error).message)),
  });
  const runApply = useMutation({
    mutationFn: () => apply({ scope, advanced }),
    onSuccess: (data) => {
      queryClient.setQueryData(matrixKey, data.matrix);
      const failed = data.results.filter((result) => !result.ok);
      if (failed.length) toast.error(`${failed.length}개 작업 실패: ${failed[0].error ?? ""}`);
      else toast.show(`${data.results.length}개 작업 완료. 디스크를 다시 읽어 확인했습니다.`, { variant: "success" });
      setPlanOpen(false);
      refresh();
    },
    onError: (error) => toast.error(String((error as Error).message)),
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
    onError: (error) => toast.error(String((error as Error).message)),
  });

  if (info.isLoading) return <View style={styles.screen} />;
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
        </View>
      </View>
    );
  }

  const data = matrix.data;
  const pending = data ? data.rows.flatMap((row) => row.cells).filter((cell) => PENDING.has(cell.state)).length : 0;

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.body}>
      <View style={{ gap: 4 }}>
        <Text style={styles.title}>Skill Bucket</Text>
        <Text style={styles.muted}>
          {info.data?.root} · 스킬 {info.data?.skills ?? 0}개 · 그룹 {info.data?.groups ?? 0}개
        </Text>
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <View style={styles.row}>
          <Chip styles={styles} label="전역" active={scope.kind === "global"} onPress={() => setScope({ kind: "global" })} />
          {scopes.data?.projects.map((project) => (
            <Chip
              key={project.root}
              styles={styles}
              label={project.name}
              active={scope.kind === "project" && scope.root === project.root}
              onPress={() => setScope({ kind: "project", root: project.root })}
            />
          ))}
        </View>
      </ScrollView>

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
      </View>

      {matrix.error ? <Text style={styles.danger}>{String((matrix.error as Error).message)}</Text> : null}
      {data && data.inbox.length > 0 ? (
        <Inbox
          styles={styles}
          items={data.inbox}
          onCollect={(items, adopt) => setInboxConfirm({ items, adopt })}
        />
      ) : null}
      {data ? (
        <Matrix
          styles={styles}
          data={data}
          expanded={expanded}
          onExpand={(skill) => setExpanded(expanded === skill ? null : skill)}
          onToggle={(row, cell) => {
            if (!row.inBucket) return toast.show("먼저 버킷에 담아야 배포할 수 있습니다.");
            if (cell.desired && !cell.direct) {
              return toast.show(`그룹(${cell.viaGroups.join(", ")})으로 배포된 셀입니다.`);
            }
            toggleCell.mutate({ skill: row.skill, targetId: cell.targetId, on: !cell.desired });
          }}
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
                  ? " 그리고 원래 자리를 버킷을 가리키는 링크로 바꿉니다. 실제 폴더는 버킷의 .local/adopted-backup으로 옮겨 두고 지우지 않습니다."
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
    </ScrollView>
  );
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
  const fresh = items.filter((item) => item.bucketMatch !== "different");
  return (
    <View style={styles.card}>
      <Text style={styles.text}>📥 수신함 · 버킷 밖에서 발견한 스킬 {items.length}개</Text>
      <Text style={styles.muted}>
        다른 도구로 설치했거나 직접 만든 스킬입니다. 담으면 버킷에 복사되고, 인수하면 원래 자리가 버킷 링크로 바뀌어 여기서
        관리됩니다.
      </Text>
      <View style={styles.row}>
        <Button styles={styles} label={`모두 담기 (${fresh.length})`} disabled={!fresh.length} onPress={() => onCollect(fresh, false)} />
        <Button styles={styles} primary label={`모두 담고 인수 (${fresh.length})`} disabled={!fresh.length} onPress={() => onCollect(fresh, true)} />
      </View>
      {items.slice(0, 50).map((item) => (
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
            <Button styles={styles} label="담고 인수" disabled={item.bucketMatch === "different"} onPress={() => onCollect([item], true)} />
          </View>
        </View>
      ))}
      {items.length > 50 ? <Text style={styles.muted}>…외 {items.length - 50}개</Text> : null}
    </View>
  );
}

function Matrix({
  styles,
  data,
  expanded,
  onExpand,
  onToggle,
}: {
  styles: Styles;
  data: MatrixData;
  expanded: string | null;
  onExpand(skill: string): void;
  onToggle(row: RowData, cell: CellData): void;
}) {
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
        {data.rows.length === 0 ? <Text style={styles.muted}>이 범위에는 스킬이 없습니다.</Text> : null}
        {data.rows.map((row) => (
          <View key={row.skill}>
            <View style={styles.gridRow}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${row.skill} 상세 보기`}
                style={styles.nameCell}
                onPress={() => onExpand(row.skill)}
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
                  {cell.viaGroups.length ? <Text style={styles.muted}>{cell.viaGroups.join(",")}</Text> : null}
                </Pressable>
              ))}
            </View>
            {expanded === row.skill ? (
              <View style={{ paddingVertical: 8, gap: 4 }}>
                {row.description ? <Text style={styles.muted}>{row.description}</Text> : null}
                {row.cells.map((cell) => (
                  <Text key={cell.targetId} style={styles.muted}>
                    {STATE_GLYPH[cell.state]} {STATE_LABEL[cell.state]} · {cell.entry.path}
                    {cell.entry.linkTarget ? ` → ${cell.entry.linkTarget}` : ""}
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

function Chip({ styles, label, active, onPress }: { styles: Styles; label: string; active: boolean; onPress(): void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      accessibilityLabel={label}
      style={[styles.chip, active ? styles.chipActive : null]}
      onPress={onPress}
    >
      <Text style={active ? styles.chipTextActive : styles.chipText}>{label}</Text>
    </Pressable>
  );
}

function Button({
  styles,
  label,
  onPress,
  primary,
  disabled,
}: {
  styles: Styles;
  label: string;
  onPress(): void;
  primary?: boolean;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: Boolean(disabled) }}
      disabled={disabled}
      style={[primary ? styles.buttonPrimary : styles.button, disabled ? { opacity: 0.4 } : null]}
      onPress={onPress}
    >
      <Text style={primary ? styles.buttonPrimaryText : styles.buttonText}>{label}</Text>
    </Pressable>
  );
}
