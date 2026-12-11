import { TextInput } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { StagedData } from "../shared/rpc.ts";
import type { NameSet } from "../shared/types.ts";
import { Badge, Button, CheckMark, Chevron, ExpandAllButton, IconLine, Notice, ToneIcon, type Styles } from "./ui.tsx";

type StagedSkill = StagedData["skills"][number];

/**
 * Which skills to bring in by default. Skills already in the bucket are linked to the source
 * (nothing is copied). New skills are preselected only for small sources: in a large collection
 * people usually want one folder of it.
 */
export function defaultChoice(staged: StagedData): NameSet {
  const fresh = staged.skills.filter((skill) => skill.bucketMatch === "none");
  return new Set(
    staged.skills
      .filter((skill) => skill.bucketMatch === "same" || (skill.bucketMatch === "none" && fresh.length <= 12))
      .map((skill) => skill.name),
  );
}

export function StagedReview({
  styles,
  staged,
  chosen,
  onChange,
  group,
  onGroupChange,
  pending,
  onCommit,
  onCancel,
}: {
  styles: Styles;
  staged: StagedData;
  chosen: NameSet;
  onChange(next: NameSet): void;
  group: string;
  onGroupChange(value: string): void;
  pending: boolean;
  onCommit(): void;
  onCancel(): void;
}) {
  const folders = new Map<string, StagedSkill[]>();
  for (const skill of staged.skills) {
    const key = skill.sub ?? "";
    folders.set(key, [...(folders.get(key) ?? []), skill]);
  }
  const [open, setOpen] = useState<NameSet>(() => new Set(folders.size <= 1 ? [...folders.keys()] : []));
  const counts = {
    add: staged.skills.filter((skill) => chosen.has(skill.name) && skill.bucketMatch === "none").length,
    link: staged.skills.filter((skill) => chosen.has(skill.name) && skill.bucketMatch === "same").length,
    replace: staged.skills.filter((skill) => chosen.has(skill.name) && skill.bucketMatch === "different").length,
  };
  const set = (names: string[], on: boolean) => {
    const next = new Set(chosen);
    for (const name of names) {
      if (on) next.add(name);
      else next.delete(name);
    }
    onChange(next);
  };
  const everySelectable = staged.skills.filter((skill) => skill.bucketMatch !== "different").map((skill) => skill.name);
  const allChosen = everySelectable.length > 0 && everySelectable.every((name) => chosen.has(name));
  const repoLabel = staged.repo?.replace(/^[^/]+\//, "");

  // Same name as a different bucket skill: choosing one overwrites the bucket's copy.
  const clashing = staged.skills.filter((skill) => skill.bucketMatch === "different");
  const overwriting = clashing.filter((skill) => chosen.has(skill.name));

  return (
    <View style={{ gap: 12 }}>
      <View style={styles.line}>
        <Text style={[styles.muted, { flex: 1, minWidth: 0 }]} numberOfLines={1}>
          {staged.source}
        </Text>
        <Badge styles={styles} label={`스킬 ${staged.skills.length}개`} />
      </View>
      {clashing.length ? (
        <Notice
          styles={styles}
          tone={overwriting.length ? "danger" : "warning"}
          title={
            overwriting.length
              ? `${overwriting.length}개가 버킷의 기존 스킬을 덮어씁니다`
              : `버킷에 같은 이름의 다른 스킬 ${clashing.length}개`
          }
        >
          <View style={[styles.row, { columnGap: 12, rowGap: 4 }]}>
            {clashing.map((skill) => (
              <View key={skill.name} style={[styles.line, { gap: 4 }]}>
                <CheckMark styles={styles} state={chosen.has(skill.name) ? "on" : "off"} />
                <Text style={styles.text}>{skill.name}</Text>
              </View>
            ))}
          </View>
          <Text style={styles.muted}>
            선택하면 버킷의 기존 내용이 이 버전으로 바뀌고, 그 스킬이 배포된 모든 곳에 바로 반영됩니다. 이전 내용은 Git 백업에만 남습니다.
            전체 선택에는 포함되지 않으니, 덮어쓸 것만 아래에서 하나씩 고르세요.
          </Text>
          {overwriting.length ? (
            <View style={styles.row}>
              <Button styles={styles} size="sm" label="덮어쓰기 선택 모두 해제" onPress={() => set(overwriting.map((skill) => skill.name), false)} />
            </View>
          ) : null}
        </Notice>
      ) : null}
      {repoLabel ? (
        <IconLine styles={styles} icon="GitBranch">
          <Text style={styles.text}>
            출처 그룹 {repoLabel}
            {folders.size > 1 ? ` · 하위 그룹 ${[...folders.keys()].filter(Boolean).length}개` : ""}
          </Text>
          <Text style={styles.muted}>담거나 연결한 스킬은 자동으로 이 그룹에 들어갑니다.</Text>
        </IconLine>
      ) : null}
      <View style={styles.row}>
        <Text style={styles.text}>내 그룹에도 추가</Text>
        <TextInput
          accessibilityLabel="내 그룹 이름"
          placeholder="선택 사항"
          placeholderTextColor={styles.colors.foregroundMuted}
          style={styles.input}
          value={group}
          onChangeText={onGroupChange}
        />
      </View>

      {/* Whole download at once. Skills whose name the bucket uses for other content stay out:
          choosing one replaces the bucket's copy, so that remains a deliberate, single choice. */}
      <View style={[styles.row, { justifyContent: "space-between" as const }]}>
        <Pressable
          accessibilityRole="checkbox"
          accessibilityState={{ checked: allChosen }}
          accessibilityLabel="전체 선택"
          style={styles.row}
          onPress={() => onChange(allChosen ? new Set() : new Set(everySelectable))}
        >
          <CheckMark styles={styles} state={allChosen ? "on" : chosen.size ? "mixed" : "off"} />
          <Text style={styles.text}>
            전체 선택 <Text style={styles.muted}>· {chosen.size}/{staged.skills.length}</Text>
          </Text>
        </Pressable>
        {folders.size > 1 ? (
          <ExpandAllButton styles={styles} expanded={open.size === folders.size} onPress={() => setOpen(open.size === folders.size ? new Set() : new Set(folders.keys()))} />
        ) : null}
      </View>

      {[...folders.entries()].map(([folder, skills]) => {
        const isOpen = open.has(folder);
        const selectable = skills.filter((skill) => skill.bucketMatch !== "different").map((skill) => skill.name);
        const selected = skills.filter((skill) => chosen.has(skill.name)).length;
        const all = selectable.length > 0 && selectable.every((name) => chosen.has(name));
        return (
          <View key={folder || "(root)"} style={{ gap: 6 }}>
            {folders.size > 1 ? (
              <View style={styles.line}>
                <Pressable
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: all }}
                  accessibilityLabel={`${folder || "최상위"} 폴더 전체 선택`}
                  onPress={() => set(selectable, !all)}
                >
                  <CheckMark styles={styles} state={all ? "on" : selected ? "mixed" : "off"} />
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded: isOpen }}
                  accessibilityLabel={`${folder || "최상위"} ${isOpen ? "접기" : "펼치기"}`}
                  style={[styles.line, { flex: 1, minWidth: 0, gap: 6 }]}
                  onPress={() => {
                    const next = new Set(open);
                    if (next.has(folder)) next.delete(folder);
                    else next.add(folder);
                    setOpen(next);
                  }}
                >
                  <Chevron styles={styles} open={isOpen} />
                  <ToneIcon styles={styles} name="Folder" />
                  <Text style={[styles.heading, { flex: 1, minWidth: 0 }]} numberOfLines={1}>
                    {folder || "(최상위)"}
                  </Text>
                  <Badge styles={styles} label={`${selected}/${skills.length} 선택`} />
                </Pressable>
              </View>
            ) : null}
            {isOpen
              ? skills.map((skill) => (
                  <SkillChoice
                    key={skill.name}
                    styles={styles}
                    skill={skill}
                    on={chosen.has(skill.name)}
                    indent={folders.size > 1}
                    onPress={() => set([skill.name], !chosen.has(skill.name))}
                  />
                ))
              : null}
          </View>
        );
      })}

      <Text style={styles.muted}>스킬은 에이전트 권한으로 실행됩니다. 담기 전에 내용을 확인하세요.</Text>
      <View style={styles.row}>
        <Button
          styles={styles}
          variant={counts.replace ? "danger" : "primary"}
          icon={counts.replace ? "TriangleAlert" : undefined}
          label={pending ? "처리 중…" : summary(counts)}
          disabled={!chosen.size || pending}
          onPress={onCommit}
        />
        <Button styles={styles} variant="ghost" label="취소" onPress={onCancel} />
      </View>
    </View>
  );
}

function summary(counts: { add: number; link: number; replace: number }): string {
  const parts = [
    counts.add ? `${counts.add}개 담기` : "",
    counts.link ? `${counts.link}개 출처 연결` : "",
    counts.replace ? `${counts.replace}개 덮어쓰기` : "",
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : "선택한 스킬 없음";
}

function SkillChoice({
  styles,
  skill,
  on,
  indent,
  onPress,
}: {
  styles: Styles;
  skill: StagedSkill;
  on: boolean;
  indent: boolean;
  onPress(): void;
}) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: on }}
      accessibilityLabel={skill.name}
      style={[styles.line, { alignItems: "flex-start" as const, paddingLeft: indent ? 24 : 0 }]}
      onPress={onPress}
    >
      <View style={{ paddingTop: 1 }}>
        <CheckMark styles={styles} state={on ? "on" : "off"} />
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text style={styles.text}>
          {skill.name} <Text style={styles.muted}>· 파일 {skill.files}개</Text>
        </Text>
        {skill.description ? (
          <Text style={styles.muted} numberOfLines={2}>
            {skill.description}
          </Text>
        ) : null}
        {skill.bucketMatch === "same" ? (
          <Text style={styles.success}>버킷에 같은 내용이 있음 · 선택하면 복사 없이 출처만 연결</Text>
        ) : null}
        {skill.bucketMatch === "different" ? (
          <IconLine styles={styles} icon="TriangleAlert" tone="warning">
            <Text style={styles.warning}>버킷에 같은 이름의 다른 내용이 있음 · 선택하면 이 버전으로 교체(이전 내용은 Git 백업에만 남음)</Text>
          </IconLine>
        ) : null}
        {skill.scripts.length ? (
          <Text style={styles.warning}>
            실행 가능한 파일 {skill.scripts.length}개: {skill.scripts.slice(0, 5).join(", ")}
            {skill.scripts.length > 5 ? " …" : ""}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}
