import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";

// The service reads these on every call, so they only need setting before the first one.
const scratch = await mkdtemp(path.join(tmpdir(), "skillbucket-service-"));
process.env.SKILLBUCKET_HOME = path.join(scratch, "home");
process.env.SKILLBUCKET_DIR = path.join(scratch, "bucket");

const { createBucket } = await import("../server/bucket.ts");
const { inspectEntry } = await import("../server/links.ts");
const { applyScope, collect, loadMatrix, toggleDeploy } = await import("../server/service.ts");

const home = process.env.SKILLBUCKET_HOME;
const bucket = process.env.SKILLBUCKET_DIR;
const global = { kind: "global" as const };

before(async () => {
  await mkdir(home, { recursive: true });
  await createBucket();
});
after(async () => {
  await rm(scratch, { recursive: true, force: true });
});

async function writeSkill(dir: string, body: string) {
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, "SKILL.md"), `---\nname: x\ndescription: ${body}\n---\n${body}\n`);
}

test("collect and adopt a hand-installed skill, then undeploy it without touching the bucket", async () => {
  const original = path.join(home, ".claude", "skills", "hand-made");
  await writeSkill(original, "made by hand");
  await writeSkill(path.join(home, ".agents", "skills", "paseo"), "owned by Paseo");

  let matrix = await loadMatrix(global);
  assert.deepEqual(matrix.inbox.map((item) => item.name), ["hand-made"]);
  assert.deepEqual(matrix.external.map((item) => item.name), ["paseo"]);
  assert.equal(matrix.rows.find((row) => row.skill === "hand-made")?.cells[0].state, "foreign");

  const [result] = await collect(global, [{ targetId: "g-claude", name: "hand-made" }], "adopt");
  assert.equal(result.status, "adopted", result.message);
  assert.equal((await inspectEntry(original, path.join(bucket, "skills"))).kind, "link-bucket");
  const backups = await readdir(path.join(bucket, ".local", "adopted-backup"));
  assert.equal(backups.length, 1);

  matrix = await loadMatrix(global);
  const row = matrix.rows.find((value) => value.skill === "hand-made")!;
  assert.equal(row.inBucket, true);
  assert.equal(row.description, "made by hand");
  assert.deepEqual(row.cells.map((cell) => cell.state), ["deployed", "off", "off"]);
  assert.deepEqual(row.harnesses, ["claude", "opencode"]);
  assert.equal(matrix.inbox.length, 0);

  await toggleDeploy(global, "hand-made", "g-claude", false);
  await toggleDeploy(global, "hand-made", "g-agents", true);
  const results = await applyScope(global);
  assert.ok(results.every((value) => value.ok), JSON.stringify(results));
  assert.equal(existsSync(original), false);
  assert.equal((await inspectEntry(path.join(home, ".agents", "skills", "hand-made"), path.join(bucket, "skills"))).kind, "link-bucket");
  assert.match(await readFile(path.join(bucket, "skills", "hand-made", "SKILL.md"), "utf8"), /made by hand/);
  assert.match(await readFile(path.join(bucket, "global.toml"), "utf8"), /\.agents\/skills/);
});

test("a same-named but different skill is a conflict, not an overwrite", async () => {
  await writeSkill(path.join(home, ".config", "opencode", "skills", "hand-made"), "a different one");
  const [result] = await collect(global, [{ targetId: "g-opencode", name: "hand-made" }], "copy");
  assert.equal(result.status, "conflict");
  assert.match(await readFile(path.join(bucket, "skills", "hand-made", "SKILL.md"), "utf8"), /made by hand/);
});

test("one source shown in several folders is one inbox item; adopting replaces every place", async () => {
  const { createLink } = await import("../server/links.ts");
  const managerCopy = path.join(scratch, "other-manager", "skills", "shared-one");
  await writeSkill(managerCopy, "kept by another manager");
  await createLink(managerCopy, path.join(home, ".claude", "skills", "shared-one"));
  await createLink(managerCopy, path.join(home, ".copilot", "skills", "shared-one"));

  const matrix = await loadMatrix(global, true);
  const item = matrix.inbox.find((value) => value.name === "shared-one")!;
  assert.equal(item.locations.length, 2);

  const results = await collect(global, item.locations.map(({ targetId }) => ({ targetId, name: "shared-one" })), "adopt");
  assert.deepEqual(results.map((value) => value.status), ["adopted", "adopted"], JSON.stringify(results));
  for (const folder of [".claude", ".copilot"]) {
    const entry = await inspectEntry(path.join(home, folder, "skills", "shared-one"), path.join(bucket, "skills"));
    assert.equal(entry.kind, "link-bucket");
  }
  // The other manager's copy is untouched: only links to it were replaced.
  assert.match(await readFile(path.join(managerCopy, "SKILL.md"), "utf8"), /kept by another manager/);
});

test("a real folder that other links point at is adopted after those links", async () => {
  const { createLink } = await import("../server/links.ts");
  const realOne = path.join(home, ".agents", "skills", "root-one");
  await writeSkill(realOne, "real folder");
  await createLink(realOne, path.join(home, ".claude", "skills", "root-one"));

  const item = (await loadMatrix(global)).inbox.find((value) => value.name === "root-one")!;
  assert.equal(item.locations.length, 2);
  // Real folder listed first on purpose: collect must still handle the link before moving it.
  const ordered = [...item.locations].sort((a) => (a.kind === "dir" ? -1 : 1));
  const results = await collect(global, ordered.map(({ targetId }) => ({ targetId, name: "root-one" })), "adopt");
  assert.ok(results.every((value) => value.status === "adopted"), JSON.stringify(results));
  assert.equal((await inspectEntry(realOne, path.join(bucket, "skills"))).kind, "link-bucket");
});

test("groups: deploy as a unit, rename follows deployments, delete removes them", async () => {
  const { saveGroup, deleteGroup, toggleGroupDeploy } = await import("../server/groups.ts");
  await writeSkill(path.join(bucket, "skills", "g-one"), "group member one");
  await writeSkill(path.join(bucket, "skills", "g-two"), "group member two");

  await assert.rejects(saveGroup("unity", ["g-one", "not-there"]), /Not in the bucket/);
  await saveGroup("unity", ["g-one", "g-two"]);
  await toggleGroupDeploy(global, "unity", "g-claude", true);

  let matrix = await loadMatrix(global);
  let group = matrix.groups.find((value) => value.name === "unity")!;
  assert.deepEqual(group.cells[0], { targetId: "g-claude", desired: true, deployed: 0 });
  const cell = matrix.rows.find((row) => row.skill === "g-one")!.cells[0];
  assert.equal(cell.state, "missing");
  assert.deepEqual(cell.viaGroups, ["unity"]);
  assert.equal(cell.direct, false);

  await applyScope(global);
  matrix = await loadMatrix(global);
  group = matrix.groups.find((value) => value.name === "unity")!;
  assert.equal(group.cells[0].deployed, 2);

  await saveGroup("unity-dev", ["g-one", "g-two"], "unity");
  assert.match(await readFile(path.join(bucket, "global.toml"), "utf8"), /group = "unity-dev"/);
  assert.equal((await loadMatrix(global)).rows.find((row) => row.skill === "g-one")!.cells[0].state, "deployed");

  await deleteGroup("unity-dev");
  assert.doesNotMatch(await readFile(path.join(bucket, "global.toml"), "utf8"), /unity/);
  assert.equal((await loadMatrix(global)).rows.find((row) => row.skill === "g-one")!.cells[0].state, "leftover");
  await applyScope(global);
  assert.equal(existsSync(path.join(home, ".claude", "skills", "g-one")), false);
  assert.ok(existsSync(path.join(bucket, "skills", "g-one", "SKILL.md")));
});

test("a project folder linked to a bucket project id uses that id", async () => {
  const { linkProject, projectIdFor } = await import("../server/project-id.ts");
  const folder = path.join(scratch, "no-git-project");
  await mkdir(folder, { recursive: true });
  assert.match(await projectIdFor(folder), /^local:no-git-project-[0-9a-f]{6}$/);
  await linkProject("local:made-on-another-pc-abc123", folder);
  assert.equal(await projectIdFor(folder), "local:made-on-another-pc-abc123");
});

test("collecting a skills-CLI install keeps its source from the lock file", async () => {
  const { computedHash } = await import("../server/hash.ts");
  const { readSkillMeta } = await import("../server/bucket.ts");
  const installed = path.join(home, ".agents", "skills", "from-cli");
  await writeSkill(installed, "installed by npx skills");
  await writeFile(
    path.join(home, ".agents", ".skill-lock.json"),
    JSON.stringify({
      version: 3,
      skills: { "from-cli": { source: "owner/pack", commit: "abc123", computedHash: await computedHash(installed) } },
    }),
  );
  const [result] = await collect(global, [{ targetId: "g-agents", name: "from-cli" }], "copy");
  assert.equal(result.status, "imported");
  const meta = (await readSkillMeta())["from-cli"];
  assert.equal(meta.source, "owner/pack");
  assert.equal(meta.commit, "abc123");
});

test("a drop deploys to the scope's default targets; defaults can change; remove takes it out", async () => {
  const { addToScope, removeFromScope, setDefaultTargets } = await import("../server/service.ts");
  await writeSkill(path.join(bucket, "skills", "dropped"), "dropped skill");

  let matrix = await loadMatrix(global);
  assert.deepEqual(matrix.defaults, ["g-claude", "g-agents"]);
  await addToScope(global, { skill: "dropped" });
  const states = async () => (await loadMatrix(global)).rows.find((row) => row.skill === "dropped")!.cells.map((cell) => `${cell.targetId}:${cell.state}`);
  assert.deepEqual(await states(), ["g-claude:missing", "g-agents:missing", "g-antigravity:off"]);

  await setDefaultTargets(global, ["g-antigravity"]);
  matrix = await loadMatrix(global);
  assert.deepEqual(matrix.defaults, ["g-antigravity"]);
  await addToScope(global, { skill: "dropped" });
  assert.deepEqual(await states(), ["g-claude:missing", "g-agents:missing", "g-antigravity:missing"]);

  await removeFromScope(global, { skill: "dropped" });
  assert.deepEqual(await states(), ["g-claude:off", "g-agents:off", "g-antigravity:off"]);
  await assert.rejects(addToScope(global, { group: "no-such-group" }), /No such group/);
  await setDefaultTargets(global, ["g-claude", "g-agents"]);
});

test("consolidating a manager that linked each skill into many harness folders", async () => {
  const { createLink } = await import("../server/links.ts");
  const manager = path.join(scratch, "skills-manager", "skills");
  await writeSkill(path.join(manager, "spread"), "linked everywhere");
  await writeSkill(path.join(manager, "paseo-plugin"), "paseo skill kept by the manager");
  const folders = [".claude/skills", ".codex/skills", ".omp/agent/skills", ".copilot/skills", ".junie/skills"];
  for (const folder of folders) await createLink(path.join(manager, "spread"), path.join(home, ...folder.split("/"), "spread"));
  await createLink(path.join(manager, "paseo-plugin"), path.join(home, ".claude", "skills", "paseo-plugin"));
  // Paseo's own real install stays out of the inbox.
  await writeSkill(path.join(home, ".agents", "skills", "paseo-help"), "installed by Paseo");

  const matrix = await loadMatrix(global);
  const spread = matrix.inbox.find((item) => item.name === "spread")!;
  assert.equal(spread.locations.length, 5);
  assert.ok(matrix.inbox.some((item) => item.name === "paseo-plugin"), "a link named paseo-* is collectable");
  assert.ok(!matrix.inbox.some((item) => item.name === "paseo-help"), "a real paseo-* folder is Paseo's");

  const items = [...spread.locations.map(({ targetId }) => ({ targetId, name: "spread" })), { targetId: "g-claude", name: "paseo-plugin" }];
  const preview = await collect(global, items, "consolidate", true);
  const summary = (results: typeof preview) => results.map((result) => `${result.name}@${result.targetId}:${result.status}`).sort();
  const expected = [
    "paseo-plugin@g-agents:deployed",
    "paseo-plugin@g-claude:adopted",
    "spread@g-agents:deployed",
    "spread@g-claude:adopted",
    "spread@g-codex-legacy:removed",
    "spread@g-copilot:removed",
    "spread@g-junie:removed",
    "spread@g-omp:removed",
  ];
  assert.deepEqual(summary(preview), expected);
  // A dry run changes nothing.
  assert.equal(existsSync(path.join(bucket, "skills", "spread")), false);
  assert.equal((await inspectEntry(path.join(home, ".codex", "skills", "spread"), path.join(bucket, "skills"))).kind, "link-foreign");

  assert.deepEqual(summary(await collect(global, items, "consolidate")), expected);
  const kind = (folder: string, name = "spread") => inspectEntry(path.join(home, ...folder.split("/"), name), path.join(bucket, "skills")).then((entry) => entry.kind);
  assert.equal(await kind(".claude/skills"), "link-bucket");
  assert.equal(await kind(".agents/skills"), "link-bucket");
  for (const folder of [".codex/skills", ".omp/agent/skills", ".copilot/skills", ".junie/skills"]) assert.equal(await kind(folder), "none", folder);
  assert.equal(await kind(".claude/skills", "paseo-plugin"), "link-bucket");
  // The manager's own copies are untouched, so it can restore its links if needed.
  assert.ok(existsSync(path.join(manager, "spread", "SKILL.md")));
  const row = (await loadMatrix(global)).rows.find((value) => value.skill === "spread")!;
  assert.deepEqual(row.cells.map((cell) => cell.state), ["deployed", "deployed", "off"]);
});

test("two different skills with one name in one batch: the second is a conflict, not dropped", async () => {
  const first = path.join(scratch, "tool-a", "twin");
  const second = path.join(home, ".gemini", "skills", "twin");
  await writeSkill(first, "first twin");
  await writeSkill(second, "second twin, different");
  const { createLink } = await import("../server/links.ts");
  await createLink(first, path.join(home, ".claude", "skills", "twin"));
  const results = await collect(
    global,
    [
      { targetId: "g-claude", name: "twin" },
      { targetId: "g-gemini", name: "twin" },
    ],
    "consolidate",
  );
  assert.ok(results.some((result) => result.targetId === "g-gemini" && result.status === "conflict"), JSON.stringify(results));
  assert.ok(existsSync(path.join(second, "SKILL.md")), "the conflicting folder stays where it was");
  assert.match(await readFile(path.join(bucket, "skills", "twin", "SKILL.md"), "utf8"), /first twin/);
});

test("the inbox spans global and projects; one source in both is one item, collected per scope", async () => {
  const { inboxAcross, collectAcross } = await import("../server/service.ts");
  const { createLink } = await import("../server/links.ts");
  const project = path.join(scratch, "projects", "game");
  await mkdir(project, { recursive: true });
  const shared = path.join(scratch, "other-tool", "both-places");
  await writeSkill(shared, "linked globally and in a project");
  await createLink(shared, path.join(home, ".claude", "skills", "both-places"));
  await createLink(shared, path.join(project, ".claude", "skills", "both-places"));
  await writeSkill(path.join(project, ".agents", "skills", "only-here"), "only in the project");

  const scopes = [
    { scope: global, label: "전역" },
    { scope: { kind: "project" as const, root: project }, label: "game" },
  ];
  const inbox = await inboxAcross(scopes);
  const both = inbox.find((item) => item.name === "both-places")!;
  assert.deepEqual(both.locations.map((location) => location.scopeLabel).sort(), ["game", "전역"]);
  assert.ok(inbox.some((item) => item.name === "only-here" && item.locations[0].scopeLabel === "game"));

  const items = [...both.locations, ...inbox.find((item) => item.name === "only-here")!.locations].map((location) => ({
    scope: location.scope,
    targetId: location.targetId,
    name: inbox.find((item) => item.locations.includes(location))!.name,
  }));
  const results = await collectAcross(items, "consolidate");
  assert.ok(results.every((result) => result.status !== "error" && result.status !== "conflict"), JSON.stringify(results));
  const kind = (base: string, folder: string, name: string) =>
    inspectEntry(path.join(base, ...folder.split("/"), name), path.join(bucket, "skills")).then((entry) => entry.kind);
  assert.equal(await kind(home, ".claude/skills", "both-places"), "link-bucket");
  assert.equal(await kind(project, ".claude/skills", "both-places"), "link-bucket");
  assert.equal(await kind(project, ".agents/skills", "both-places"), "link-bucket");
  assert.equal(await kind(project, ".agents/skills", "only-here"), "link-bucket");
  assert.ok(existsSync(path.join(shared, "SKILL.md")), "the other tool's copy is untouched");
  assert.equal((await inboxAcross(scopes)).filter((item) => ["both-places", "only-here"].includes(item.name)).length, 0);
});

test("removing from the bucket keeps deployed skills and moves the rest to .local/removed", async () => {
  const { removeFromBucket } = await import("../server/remove.ts");
  const { readGroups } = await import("../server/bucket.ts");
  const { saveGroup } = await import("../server/groups.ts");
  const { addToScope } = await import("../server/service.ts");
  await writeSkill(path.join(bucket, "skills", "keep-deployed"), "deployed");
  await writeSkill(path.join(bucket, "skills", "drop-me"), "not deployed");
  await saveGroup("rm-test", ["keep-deployed", "drop-me"]);
  await addToScope(global, { skill: "keep-deployed" });
  await addToScope(global, { skill: "drop-me" });
  // Only keep-deployed gets real links; drop-me is declared but never applied.
  const { createLink } = await import("../server/links.ts");
  await createLink(path.join(bucket, "skills", "keep-deployed"), path.join(home, ".claude", "skills", "keep-deployed"));

  const scopes = [{ scope: global, label: "전역" }];
  const preview = await removeFromBucket(["keep-deployed", "drop-me", "never-there"], scopes, true);
  assert.deepEqual(preview.map((result) => `${result.name}:${result.status}`), ["keep-deployed:in-use", "drop-me:removed", "never-there:missing"]);
  assert.ok(existsSync(path.join(bucket, "skills", "drop-me")), "a dry run moves nothing");

  const results = await removeFromBucket(["keep-deployed", "drop-me"], scopes);
  assert.deepEqual(results.find((result) => result.name === "keep-deployed")?.usedAt, ["전역 · .claude/skills"]);
  assert.equal(existsSync(path.join(bucket, "skills", "drop-me")), false);
  const trash = await readdir(path.join(bucket, ".local", "removed"));
  assert.ok(existsSync(path.join(bucket, ".local", "removed", trash[0], "drop-me", "SKILL.md")));
  assert.deepEqual((await readGroups())["rm-test"], ["keep-deployed"]);
  assert.doesNotMatch(await readFile(path.join(bucket, "global.toml"), "utf8"), /drop-me/);
  assert.ok(existsSync(path.join(bucket, "skills", "keep-deployed", "SKILL.md")));
});

test("folders without a SKILL.md are not skills and never reach the inbox", async () => {
  const { inboxAcross } = await import("../server/service.ts");
  const workspace = path.join(home, ".claude", "skills", "my-skill-workspace", "iteration-1");
  await mkdir(workspace, { recursive: true });
  await writeFile(path.join(workspace, "evals.json"), "{}");
  const inbox = await inboxAcross([{ scope: global, label: "전역" }]);
  assert.ok(!inbox.some((item) => item.name === "my-skill-workspace"));
  assert.ok(!(await loadMatrix(global)).rows.some((row) => row.skill === "my-skill-workspace"));
});

test("identical real copies in two folders are one detected skill; a different version stays apart", async () => {
  const { inboxAcross, collectAcross } = await import("../server/service.ts");
  const project = path.join(scratch, "projects", "comfy-game");
  await writeSkill(path.join(project, ".claude", "skills", "comfy-x"), "same body");
  await writeSkill(path.join(project, ".agents", "skills", "comfy-x"), "same body");
  await writeSkill(path.join(project, ".claude", "skills", "two-versions"), "version one");
  await writeSkill(path.join(project, ".agents", "skills", "two-versions"), "version two");
  const scope = { kind: "project" as const, root: project };
  const inbox = await inboxAcross([{ scope, label: "comfy-game" }]);

  const comfy = inbox.filter((item) => item.name === "comfy-x");
  assert.equal(comfy.length, 1);
  assert.deepEqual(comfy[0].locations.map((location) => location.targetId).sort(), ["p-agents", "p-claude"]);
  assert.equal(comfy[0].otherVersions, 0);
  const versions = inbox.filter((item) => item.name === "two-versions");
  assert.equal(versions.length, 2);
  assert.ok(versions.every((item) => item.otherVersions === 1));

  const results = await collectAcross(comfy[0].locations.map(({ targetId }) => ({ scope, targetId, name: "comfy-x" })), "adopt");
  assert.deepEqual(results.map((result) => result.status), ["adopted", "adopted"], JSON.stringify(results));
  for (const folder of [".claude", ".agents"]) {
    const entry = await inspectEntry(path.join(project, folder, "skills", "comfy-x"), path.join(bucket, "skills"));
    assert.equal(entry.kind, "link-bucket");
  }
});

test("a link to a folder another system manages counts as theirs, not as something to collect", async () => {
  const { createLink } = await import("../server/links.ts");
  // Paseo installs real folders in ~/.agents/skills; ~/.claude/skills/paseo-help links to one.
  await createLink(path.join(home, ".agents", "skills", "paseo-help"), path.join(home, ".claude", "skills", "paseo-help"));
  const matrix = await loadMatrix(global);
  assert.ok(!matrix.inbox.some((item) => item.name === "paseo-help"));
  assert.ok(!matrix.rows.some((row) => row.skill === "paseo-help"));
  assert.ok(matrix.external.some((item) => item.name === "paseo-help" && item.targetId === "g-claude"));
});

test("returning a source's skills to the bucket drops all their own deployments at once", async () => {
  const { addToScope, removeManyFromScope } = await import("../server/service.ts");
  for (const name of ["back-a", "back-b", "stays"]) {
    await writeSkill(path.join(bucket, "skills", name), name);
    await addToScope(global, { skill: name });
  }
  await removeManyFromScope(global, [{ skill: "back-a" }, { skill: "back-b" }]);
  const toml = await readFile(path.join(bucket, "global.toml"), "utf8");
  assert.doesNotMatch(toml, /back-a|back-b/);
  assert.match(toml, /stays/);
  assert.ok(existsSync(path.join(bucket, "skills", "back-a", "SKILL.md")), "still in the bucket");
});
