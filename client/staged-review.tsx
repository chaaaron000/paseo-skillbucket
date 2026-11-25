import { TextInput } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { StagedData } from "../shared/rpc.ts";
import { Button, type Styles } from "./ui.tsx";

type StagedSkill = StagedData["skills"][number];

/**
 * Which skills to bring in by default. Skills already in the bucket are linked to the source
 * (nothing is copied). New skills are preselected only for small sources: in a large collection
 * people usually want one folder of it.
 */
export function defaultChoice(staged: StagedData): Set<string> {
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
  chosen: Set<string>;
  onChange(next: Set<string>): void;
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
  const [open, setOpen] = useState<Set<string>>(() => new Set(folders.size <= 1 ? [...folders.keys()] : []));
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
    <View style={styles.card}>
      <Text style={styles.heading}>받은 스킬 {staged.skills.length}개 검토</Text>
      <Text style={styles.muted}>{staged.source}</Text>
      {clashing.length ? (
        <View
          accessibilityRole="alert"
          style={{
            borderWidth: 1,
            borderRadius: 8,
            padding: 10,
            gap: 6,
            borderColor: overwriting.length ? styles.colors.statusDanger : styles.colors.statusWarning,
            backgroundColor: styles.colors.surface2,
          }}
        >
          <Text style={[overwriting.length ? styles.danger : styles.warning, { fontSize: 13, fontWeight: "600" as const }]}>
            {overwriting.length
              ? `⚠️ ${overwriting.length}개가 버킷의 기존 스킬을 덮어씁니다`
              : `⚠️ 버킷에 같은 이름의 다른 스킬 ${clashing.length}개`}
          </Text>
          <Text style={styles.text}>
            {clashing.map((skill) => `${chosen.has(skill.name) ? "☑" : "☐"} ${skill.name}`).join("   ")}
          </Text>
          <Text style={styles.muted}>
            선택하면 버킷의 기존 내용이 이 버전으로 바뀌고, 그 스킬이 배포된 모든 곳에 바로 반영됩니다. 이전 내용은 Git 백업에만 남습니다.
            전체 선택에는 포함되지 않으니, 덮어쓸 것만 아래에서 하나씩 고르세요.
          </Text>
          {overwriting.length ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="덮어쓰기 선택 모두 해제"
              onPress={() => set(overwriting.map((skill) => skill.name), false)}
            >
              <Text style={[styles.text, { textDecorationLine: "underline" as const }]}>덮어쓰기 선택 모두 해제</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {repoLabel ? (
        <Text style={styles.text}>
          출처 그룹 🔗 {repoLabel}
          {folders.size > 1 ? ` · 하위 그룹 ${[...folders.keys()].filter(Boolean).length}개` : ""}
          <Text style={styles.muted}> — 담거나 연결한 스킬은 자동으로 이 그룹에 들어갑니다.</Text>
        </Text>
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
          <Text style={styles.text}>{allChosen ? "☑" : chosen.size ? "◩" : "☐"}</Text>
          <Text style={styles.text}>
            전체 선택 <Text style={styles.muted}>· {chosen.size}/{staged.skills.length}</Text>
          </Text>
        </Pressable>
        {folders.size > 1 ? (
          <Pressable accessibilityRole="button" accessibilityLabel="모든 폴더 펼치기" onPress={() => setOpen(open.size === folders.size ? new Set() : new Set(folders.keys()))}>
            <Text style={styles.muted}>{open.size === folders.size ? "모두 접기" : "모두 펼치기"}</Text>
          </Pressable>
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
              <View style={styles.row}>
                <Pressable
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: all }}
                  accessibilityLabel={`${folder || "최상위"} 폴더 전체 선택`}
                  onPress={() => set(selectable, !all)}
                >
                  <Text style={styles.text}>{all ? "☑" : selected ? "◩" : "☐"}</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${folder || "최상위"} 펼치기`}
                  onPress={() => {
                    const next = new Set(open);
                    if (next.has(folder)) next.delete(folder);
                    else next.add(folder);
                    setOpen(next);
                  }}
                >
                  <Text style={styles.heading}>
                    {isOpen ? "▾" : "▸"} 📁 {folder || "(최상위)"} <Text style={styles.muted}>· {selected}/{skills.length} 선택</Text>
                  </Text>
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
          primary
          label={pending ? "처리 중…" : summary(counts)}
          disabled={!chosen.size || pending}
          onPress={onCommit}
        />
        <Button styles={styles} label="취소" onPress={onCancel} />
      </View>
    </View>
  );
}

function summary(counts: { add: number; link: number; replace: number }): string {
  const parts = [
    counts.add ? `${counts.add}개 담기` : "",
    counts.link ? `${counts.link}개 출처 연결` : "",
    counts.replace ? `⚠️ ${counts.replace}개 덮어쓰기` : "",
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
      style={[styles.row, { alignItems: "flex-start" as const, paddingLeft: indent ? 24 : 0 }]}
      onPress={onPress}
    >
      <Text style={styles.text}>{on ? "☑" : "☐"}</Text>
      <View style={{ flexShrink: 1, gap: 2 }}>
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
          <Text style={styles.warning}>⚠️ 버킷에 같은 이름의 다른 내용이 있음 · 선택하면 이 버전으로 교체(이전 내용은 Git 백업에만 남음)</Text>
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
