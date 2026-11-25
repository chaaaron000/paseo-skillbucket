import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

const scratch = await mkdtemp(path.join(tmpdir(), "skillbucket-sync-"));
process.env.SKILLBUCKET_HOME = path.join(scratch, "home");
const remote = path.join(scratch, "remote.git");
const bucketA = path.join(scratch, "pc-a", ".skillbucket");
const bucketB = path.join(scratch, "pc-b", ".skillbucket");
execFileSync("git", ["init", "--bare", "-b", "main", remote], { windowsHide: true });

const { createBucket } = await import("../server/bucket.ts");
const { resetToRemote, restore, setRemote, sync, syncStatus } = await import("../server/sync.ts");

/** The bucket functions read this on every call. */
function onPc(bucket: string) {
  process.env.SKILLBUCKET_DIR = bucket;
}

after(async () => {
  await rm(scratch, { recursive: true, force: true });
});

async function writeSkill(bucket: string, name: string, body: string) {
  await mkdir(path.join(bucket, "skills", name), { recursive: true });
  await writeFile(path.join(bucket, "skills", name, "SKILL.md"), `---\nname: ${name}\ndescription: ${body}\n---\n${body}\n`);
}

test("back up on one PC, restore on another, and stop on a conflict without losing local state", async () => {
  onPc(bucketA);
  await createBucket();
  await writeSkill(bucketA, "alpha", "first");
  await writeFile(path.join(bucketA, "global.toml"), '[[deploy]]\nskill = "alpha"\ntargets = [".claude/skills"]\n');
  await mkdir(path.join(bucketA, ".local"), { recursive: true });
  await writeFile(path.join(bucketA, ".local", "paths.json"), "{}");

  await assert.rejects(sync(), /Set a Git remote/);
  await setRemote(remote);
  const first = await sync();
  assert.equal(first.ok, true, first.message);
  assert.equal(first.pushed, true);
  let status = await syncStatus();
  assert.equal(status.changes, 0);
  assert.equal(status.ahead, 0);

  // A second PC with an empty bucket restores everything except machine-local state.
  onPc(bucketB);
  await createBucket();
  await restore(remote);
  assert.match(await readFile(path.join(bucketB, "skills", "alpha", "SKILL.md"), "utf8"), /first/);
  assert.match(await readFile(path.join(bucketB, "global.toml"), "utf8"), /alpha/);
  assert.equal(existsSync(path.join(bucketB, ".local", "paths.json")), false);
  await assert.rejects(restore(remote), /empty bucket/);

  // B changes the skill and syncs; A changes the same line and syncs: a conflict.
  await writeSkill(bucketB, "alpha", "changed on B");
  assert.equal((await sync()).ok, true);

  onPc(bucketA);
  await writeSkill(bucketA, "alpha", "changed on A");
  const clash = await sync();
  assert.equal(clash.ok, false);
  assert.equal(clash.pushed, false);
  assert.deepEqual(clash.conflicts, ["skills/alpha/SKILL.md"]);
  assert.match(await readFile(path.join(bucketA, "skills", "alpha", "SKILL.md"), "utf8"), /changed on A/);
  assert.equal(existsSync(path.join(bucketA, ".git", "rebase-merge")), false);
  status = await syncStatus();
  assert.equal(status.lastSync?.ok, false);

  // Taking the remote resolves it; A's version survives on a backup branch.
  const { backupBranch } = await resetToRemote();
  assert.match(await readFile(path.join(bucketA, "skills", "alpha", "SKILL.md"), "utf8"), /changed on B/);
  const saved = execFileSync("git", ["show", `${backupBranch}:skills/alpha/SKILL.md`], { cwd: bucketA, windowsHide: true });
  assert.match(String(saved), /changed on A/);

  // From there, changes on different files merge cleanly both ways.
  onPc(bucketB);
  await writeSkill(bucketB, "beta", "new on B");
  assert.equal((await sync()).ok, true);
  onPc(bucketA);
  await writeSkill(bucketA, "gamma", "new on A");
  const merged = await sync();
  assert.equal(merged.ok, true, merged.message);
  assert.equal(merged.pulled, 1);
  assert.ok(existsSync(path.join(bucketA, "skills", "beta", "SKILL.md")));
});
