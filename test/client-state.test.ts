import assert from "node:assert/strict";
import { test } from "node:test";
import { bucketSearch } from "../client/bucket-search.ts";
import { buildSourceTree, countDeployed, groupExternal, isDeployed, releaseItems, rowStatus } from "../client/deploy-state.ts";
import { harnessSummary } from "../client/labels.ts";
import type { CellData, CellState, GroupsData, GroupView, RowData } from "../shared/rpc.ts";

function cell(state: CellState, desired: boolean, direct = desired): CellData {
  return { targetId: "g-claude", state, desired, direct, viaGroups: [], entry: { kind: "none", path: "" } };
}
function row(skill: string, cells: CellData[]): RowData {
  return { skill, inBucket: true, cells, harnesses: [], duplicateHarnesses: [] };
}

test("status of a row: duplicates of one bucket source are plain deployed, only real trouble stands out", () => {
  const twice = { ...row("a", [cell("deployed", true), cell("deployed", true)]), duplicateHarnesses: ["opencode"] };
  assert.equal(rowStatus(twice), "deployed");
  assert.equal(rowStatus(row("a", [cell("off", false)])), "none");
  assert.equal(rowStatus(row("a", [cell("deployed", true), cell("missing", true)])), "pending");
  assert.equal(rowStatus(row("a", [cell("outdated", true)])), "pending");
  assert.equal(rowStatus(row("a", [cell("leftover", false)])), "pending");
  assert.equal(rowStatus(row("a", [cell("broken", false)])), "problem");
  assert.equal(rowStatus(row("a", [cell("drifted", true)])), "problem");
  assert.equal(rowStatus(row("a", [cell("drifted", false)])), "problem");
  assert.equal(rowStatus(row("a", [cell("foreign", true)])), "problem");
  assert.equal(rowStatus(row("a", [cell("foreign", false)])), "none");
  assert.equal(rowStatus(undefined), "none");
});

test("a group counts skills deployed one by one as well as those waiting", () => {
  const rows = new Map(
    [row("a", [cell("deployed", true)]), row("b", [cell("missing", true)]), row("c", [cell("off", false)])].map((value) => [value.skill, value]),
  );
  assert.deepEqual(countDeployed(["a", "b", "c", "unknown"], rows), { total: 4, deployed: 1, waiting: 1 });
  assert.equal(isDeployed(rows.get("a")), true);
  assert.equal(isDeployed(rows.get("b")), false);
});

test("source tree: skills go under their repository and subfolder, unsourced ones last", () => {
  const groups: GroupView[] = [
    { name: "src:o/pack", label: "pack", kind: "source", skills: ["a", "b"], cells: [{ targetId: "g-claude", desired: false, deployed: 0 }] },
    { name: "src:o/pack/ui", label: "ui", kind: "source", parent: "src:o/pack", skills: ["b"], cells: [{ targetId: "g-claude", desired: true, deployed: 1 }] },
  ];
  const tree = buildSourceTree([row("z", [cell("deployed", true)]), row("a", [cell("deployed", true)]), row("b", [cell("deployed", true, false)])], groups);
  assert.deepEqual(tree.map((section) => section.id), ["src:o/pack", ""]);
  assert.deepEqual(tree[0].rows.map((value) => value.skill), ["a"]);
  assert.deepEqual(tree[0].subs.map((sub) => [sub.label, sub.rows.map((value) => value.skill)]), [["ui", ["b"]]]);
  assert.deepEqual(releaseItems(tree[0]), [{ group: "src:o/pack/ui" }, { skill: "a" }]);
});

test("external skills are listed once with every folder they show up in", () => {
  const items = [
    { name: "paseo", owner: "Paseo", targetId: "g-claude" },
    { name: "paseo", owner: "Paseo", targetId: "g-agents" },
    { name: "synced", owner: "claude.ai", targetId: "g-claude" },
  ];
  assert.deepEqual(groupExternal(items).map((item) => [item.name, item.targetIds.length]), [
    ["synced", 1],
    ["paseo", 2],
  ]);
});

test("bucket search matches skills, descriptions, repositories and the user's groups", () => {
  const data: GroupsData = {
    groups: [
      { name: "src:unity/skills", label: "unity/skills", kind: "source", own: [], skills: ["shader", "audio"] },
      { name: "src:unity/skills/fx", label: "fx", kind: "source", parent: "src:unity/skills", own: ["shader"], skills: ["shader"] },
      { name: "my-game", label: "my-game", kind: "user", own: ["loose"], skills: ["loose"] },
    ],
    skills: [{ name: "shader", description: "Writes HLSL" }, { name: "audio" }, { name: "loose" }],
  };
  const [repo, sub, mine] = data.groups;
  const byRepo = bucketSearch("unity", data);
  assert.ok(byRepo.group(repo) && byRepo.group(sub) && byRepo.skill("audio", repo));
  assert.equal(byRepo.group(mine), false);
  assert.ok(bucketSearch("MY-GAME", data).skill("loose", mine));
  const byText = bucketSearch("hlsl", data);
  assert.ok(byText.group(repo) && byText.skill("shader", repo));
  assert.equal(byText.skill("audio", repo), false);
  const bySub = bucketSearch("fx", data);
  assert.ok(bySub.group(repo) && bySub.group(sub) && bySub.skill("shader", sub));
  assert.equal(bySub.skill("audio", repo), false);
  assert.equal(bucketSearch("  ", data).active, false);
});

test("a row names up to three harnesses and counts more", () => {
  assert.equal(harnessSummary(["claude", "codex"]), "Claude Code, Codex");
  assert.equal(harnessSummary(["claude", "codex", "opencode", "pi"]), "4개 하네스");
});
