import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

const scratch = await mkdtemp(path.join(tmpdir(), "skillbucket-import-"));
process.env.SKILLBUCKET_HOME = path.join(scratch, "home");
process.env.SKILLBUCKET_DIR = path.join(scratch, "bucket");
const bucket = process.env.SKILLBUCKET_DIR;

const { createBucket, readGroups, readSkillMeta } = await import("../server/bucket.ts");
const { commitStage, isRemoteSource, stageLocal, suggestedGroupName } = await import("../server/importer.ts");
const { createLink } = await import("../server/links.ts");

after(async () => {
  await rm(scratch, { recursive: true, force: true });
});

async function writeSkill(dir: string, body: string, extra: Record<string, string> = {}) {
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, "SKILL.md"), `---\nname: x\ndescription: ${body}\n---\n${body}\n`);
  for (const [name, content] of Object.entries(extra)) {
    await mkdir(path.dirname(path.join(dir, name)), { recursive: true });
    await writeFile(path.join(dir, name), content);
  }
}

test("source parsing", () => {
  assert.ok(isRemoteSource("Unity-Technologies/unity-skills"));
  assert.ok(isRemoteSource("https://github.com/vercel-labs/agent-skills/tree/main/skills/web-design-guidelines"));
  assert.ok(isRemoteSource("owner/repo@v1.2.3"));
  assert.equal(isRemoteSource('owner/repo" & del *'), false);
  assert.equal(isRemoteSource("--help"), false);
  assert.equal(isRemoteSource("%PATH%/x"), false);
  assert.equal(suggestedGroupName("Unity-Technologies/unity-skills"), "unity-skills");
  assert.equal(suggestedGroupName("https://github.com/a/b.git"), "b");
  assert.equal(suggestedGroupName("git@github.com:a/pack.git"), "pack");
  assert.equal(suggestedGroupName("https://github.com/a/repo/tree/main/skills/x"), "repo");
});

test("stage a local pack, review it, and bring the chosen skills in as a group", async () => {
  await createBucket();
  const pack = path.join(scratch, "unity-pack");
  await writeSkill(path.join(pack, "unity-editor"), "editor helper", { "scripts/run.ps1": "Write-Host hi" });
  await writeSkill(path.join(pack, "unity-build"), "build helper");
  await writeSkill(path.join(pack, "unity-extra"), "not wanted");

  const staged = await stageLocal(pack);
  assert.deepEqual(staged.skills.map((skill) => skill.name), ["unity-build", "unity-editor", "unity-extra"]);
  assert.deepEqual(staged.skills.find((skill) => skill.name === "unity-editor")?.scripts, ["scripts/run.ps1"]);
  assert.equal(staged.suggestedGroup, "unity-pack");

  const results = await commitStage(staged.stageId, ["unity-editor", "unity-build"], { group: "unity" });
  assert.deepEqual(results.map((result) => result.status), ["added", "added"]);
  assert.deepEqual((await readGroups()).unity, ["unity-editor", "unity-build"]);
  assert.ok(existsSync(path.join(bucket, "skills", "unity-editor", "scripts", "run.ps1")));
  assert.equal(existsSync(path.join(bucket, "skills", "unity-extra")), false);
  assert.equal((await readSkillMeta())["unity-editor"].importedFrom, pack);
  // The staging folder is gone once committed.
  assert.equal(existsSync(path.join(bucket, ".local", "staging", staged.stageId)), false);
});

test("a different skill under a taken name is a conflict; an update replaces it in place", async () => {
  const changed = path.join(scratch, "changed", "unity-build");
  await writeSkill(changed, "build helper v2");
  const deployed = path.join(scratch, "home", ".claude", "skills", "unity-build");
  await createLink(path.join(bucket, "skills", "unity-build"), deployed);

  const staged = await stageLocal(changed);
  assert.equal(staged.skills[0].bucketMatch, "different");
  const [conflict] = await commitStage(staged.stageId, ["unity-build"]);
  assert.equal(conflict.status, "conflict");

  const again = await stageLocal(changed);
  const [updated] = await commitStage(again.stageId, ["unity-build"], { replace: ["unity-build"] });
  assert.equal(updated.status, "updated");
  // The deployed link follows the update, because the bucket folder was replaced in place.
  assert.match(await readFile(path.join(deployed, "SKILL.md"), "utf8"), /v2/);
});

test("re-fetching a repository links skills already in the bucket and builds source subgroups", async () => {
  const { loadGroupDefs, toggleGroupDeploy } = await import("../server/groups.ts");
  const { loadMatrix } = await import("../server/service.ts");
  const repoSource = "gamedev-skills/awesome-gamedev-agent-skills";

  // A skill already in the bucket, with no known source (e.g. collected from the inbox).
  const existing = await stageLocal(await writeSkillDir("pre/godot-physics", "physics"));
  await commitStage(existing.stageId, ["godot-physics"]);
  assert.equal((await readSkillMeta())["godot-physics"].repo, undefined);

  // The same repository fetched again: simulate what the skills CLI leaves in the stage.
  const pack = path.join(scratch, "gamedev");
  await writeSkill(path.join(pack, "godot-physics"), "physics");
  await writeSkill(path.join(pack, "godot-tilemap"), "tilemap");
  await writeSkill(path.join(pack, "unity-navmesh"), "navmesh");
  const staged = await stageLocal(pack);
  const stage = path.join(bucket, ".local", "staging", staged.stageId);
  await writeFile(path.join(stage, "source.txt"), repoSource);
  await writeFile(
    path.join(stage, "skills-lock.json"),
    JSON.stringify({
      version: 2,
      skills: {
        "godot-physics": { source: repoSource, skillPath: "skills/godot/godot-physics/SKILL.md", commit: "c1" },
        "godot-tilemap": { source: repoSource, skillPath: "skills/godot/godot-tilemap/SKILL.md", commit: "c1" },
        "unity-navmesh": { source: repoSource, skillPath: "skills/unity/unity-navmesh/SKILL.md", commit: "c1" },
      },
    }),
  );
  assert.equal(staged.skills.find((skill) => skill.name === "godot-physics")?.bucketMatch, "same");

  const results = await commitStage(staged.stageId, ["godot-physics", "godot-tilemap", "unity-navmesh"]);
  assert.deepEqual(results.map((result) => `${result.name}:${result.status}`), ["godot-physics:linked", "godot-tilemap:added", "unity-navmesh:added"]);
  const meta = (await readSkillMeta())["godot-physics"];
  assert.equal(meta.repo, "github.com/gamedev-skills/awesome-gamedev-agent-skills");
  assert.equal(meta.skillPath, "skills/godot/godot-physics/SKILL.md");

  const root = "src:github.com/gamedev-skills/awesome-gamedev-agent-skills";
  const { members } = await loadGroupDefs();
  assert.deepEqual(members[`${root}/godot`].sort(), ["godot-physics", "godot-tilemap"]);
  assert.deepEqual(members[`${root}/unity`], ["unity-navmesh"]);

  // Turning on one engine subgroup wants only its skills; the repository group wants them all.
  const global = { kind: "global" as const };
  await toggleGroupDeploy(global, `${root}/godot`, "g-claude", true);
  let rows = (await loadMatrix(global)).rows;
  const state = (skill: string) => rows.find((row) => row.skill === skill)!.cells[0].state;
  assert.equal(state("godot-tilemap"), "missing");
  assert.equal(state("unity-navmesh"), "off");
  await toggleGroupDeploy(global, root, "g-claude", true);
  rows = (await loadMatrix(global)).rows;
  assert.equal(state("unity-navmesh"), "missing");
  const group = (await loadMatrix(global)).groups.find((value) => value.name === `${root}/godot`)!;
  assert.equal(group.parent, root);
  assert.equal(group.kind, "source");
});

async function writeSkillDir(relative: string, body: string): Promise<string> {
  const dir = path.join(scratch, relative);
  await writeSkill(dir, body);
  return dir;
}
