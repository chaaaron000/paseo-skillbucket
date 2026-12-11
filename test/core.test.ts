import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { lstat, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { computedHash } from "../server/hash.ts";
import { createCopy, createLink, inspectEntry, removeCopy, removeLink, updateCopy } from "../server/links.ts";
import { pruneLedger, readLedger } from "../server/ledger.ts";
import { expandDesired, plan, type TargetSnapshot } from "../server/plan.ts";
import { normalizeRemote } from "../server/project-id.ts";
import { targetById } from "../shared/targets.ts";

let scratch: string;
before(async () => {
  scratch = await mkdtemp(path.join(tmpdir(), "skillbucket-core-"));
});
after(async () => {
  await rm(scratch, { recursive: true, force: true });
});

async function skillFolder(dir: string, files: Record<string, string>): Promise<string> {
  for (const [name, content] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(dir, name)), { recursive: true });
    await writeFile(path.join(dir, name), content);
  }
  return dir;
}

describe("computedHash", () => {
  // Test vectors from the vercel-labs/skills README.
  test("empty folder", async () => {
    const dir = path.join(scratch, "h0");
    await mkdir(dir);
    assert.equal(await computedHash(dir), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  });
  test("one file", async () => {
    const dir = await skillFolder(path.join(scratch, "h1"), { "SKILL.md": "# hi\n" });
    assert.equal(await computedHash(dir), "93c36952d8843b33e68ae970ebabcc03e1687c9bb0dd1ecaf357060318952f55");
  });
  test("nested file", async () => {
    const dir = await skillFolder(path.join(scratch, "h2"), { "SKILL.md": "a\n", "docs/b.md": "b\n" });
    assert.equal(await computedHash(dir), "b22c4d22aa319d2924312fa18fcbfedc88fa89c74dbd8f298c683e1caf7b7f24");
  });
  test("CRLF counts as LF, .git and metadata.json are left out", async () => {
    const dir = await skillFolder(path.join(scratch, "h3"), {
      "SKILL.md": "a\r\n",
      "docs/b.md": "b\n",
      "metadata.json": "{}",
      ".git/HEAD": "x",
    });
    assert.equal(await computedHash(dir), "b22c4d22aa319d2924312fa18fcbfedc88fa89c74dbd8f298c683e1caf7b7f24");
  });
});

describe("normalizeRemote", () => {
  for (const [input, expected] of [
    ["git@github.com:Owner/MyGame.git", "github.com/Owner/MyGame"],
    ["https://github.com/Owner/MyGame", "github.com/Owner/MyGame"],
    ["https://user@GitHub.com/Owner/MyGame.git/", "github.com/Owner/MyGame"],
    ["ssh://git@github.com:22/Owner/MyGame.git", "github.com/Owner/MyGame"],
  ] as const) {
    test(input, () => assert.equal(normalizeRemote(input), expected));
  }
});

describe("links", () => {
  test("removing a link keeps what it points at", async () => {
    const source = await skillFolder(path.join(scratch, "bucket", "skills", "keep-me"), { "SKILL.md": "keep\n" });
    const link = path.join(scratch, "target", "keep-me");
    await createLink(source, link);
    assert.equal((await inspectEntry(link, path.join(scratch, "bucket", "skills"))).kind, "link-bucket");
    await removeLink(link);
    assert.equal(existsSync(link), false);
    assert.equal(await readFile(path.join(source, "SKILL.md"), "utf8"), "keep\n");
  });

  test("refuses to remove a real folder", async () => {
    const dir = await skillFolder(path.join(scratch, "target", "real"), { "SKILL.md": "x\n" });
    await assert.rejects(removeLink(dir), /Not a link/);
    assert.ok(existsSync(path.join(dir, "SKILL.md")));
  });

  test("classifies foreign, broken and real entries", async () => {
    const skills = path.join(scratch, "bucket", "skills");
    const elsewhere = await skillFolder(path.join(scratch, "elsewhere", "other"), { "SKILL.md": "o\n" });
    const foreign = path.join(scratch, "target", "other");
    await createLink(elsewhere, foreign);
    assert.equal((await inspectEntry(foreign, skills)).kind, "link-foreign");

    const gone = await skillFolder(path.join(skills, "gone"), { "SKILL.md": "g\n" });
    const broken = path.join(scratch, "target", "gone");
    await createLink(gone, broken);
    await rm(gone, { recursive: true });
    assert.equal((await inspectEntry(broken, skills)).kind, "link-broken");

    assert.equal((await inspectEntry(path.join(scratch, "target", "real"), skills)).kind, "dir");
    assert.equal((await inspectEntry(path.join(scratch, "target", "nothing"), skills)).kind, "none");
  });
});

describe("plan", () => {
  const claude = targetById("g-claude")!;
  const agents = targetById("g-agents")!;
  const bucketSkillsDir = path.join("B", "skills");
  const snapshot = (def: typeof claude, entries: Record<string, Parameters<typeof plan>[0]["targets"][number]["entries"] extends Map<string, infer E> ? E : never>): TargetSnapshot => ({
    def,
    absPath: path.join("H", ...def.path.split("/")),
    exists: true,
    entries: new Map(Object.entries(entries)),
  });

  test("wanted and missing → create; unwanted bucket link → remove; foreign stays", () => {
    const desired = expandDesired([{ skill: "a", targets: [".claude/skills", ".agents/skills"] }], {}, [claude, agents]);
    const result = plan({
      bucketSkills: new Set(["a", "b"]),
      desired,
      bucketSkillsDir,
      targets: [
        snapshot(claude, {
          a: { kind: "link-bucket", path: "x" },
          b: { kind: "link-bucket", path: "x" },
          c: { kind: "dir", path: "x", realPath: "x" },
        }),
        snapshot(agents, {}),
      ],
    });
    const rowA = result.rows.find((row) => row.skill === "a")!;
    assert.deepEqual(rowA.cells.map((cell) => cell.state), ["deployed", "missing"]);
    assert.deepEqual(
      result.actions.map((action) => `${action.kind}:${action.skill}:${action.targetId}`),
      ["remove-link:b:g-claude", "create-link:a:g-agents"],
    );
    const rowC = result.rows.find((row) => row.skill === "c")!;
    assert.equal(rowC.inBucket, false);
    assert.equal(rowC.cells[0].state, "foreign");
  });

  test("a skill shared by two groups stays while either group wants it", () => {
    const groups = { unity: ["shared", "u"], ui: ["shared"] };
    const desired = expandDesired(
      [
        { group: "unity", targets: [".claude/skills"] },
        { group: "ui", targets: [".claude/skills"] },
      ],
      groups,
      [claude],
    );
    assert.deepEqual(desired.get("shared")?.get("g-claude")?.groups, ["unity", "ui"]);
    const without = expandDesired([{ group: "ui", targets: [".claude/skills"] }], groups, [claude]);
    const result = plan({
      bucketSkills: new Set(["shared", "u"]),
      desired: without,
      bucketSkillsDir,
      targets: [snapshot(claude, { shared: { kind: "link-bucket", path: "x" }, u: { kind: "link-bucket", path: "x" } })],
    });
    assert.deepEqual(result.actions.map((action) => `${action.kind}:${action.skill}`), ["remove-link:u"]);
  });

  test("wanted where something foreign sits → conflict, no action", () => {
    const desired = expandDesired([{ skill: "a", targets: [".claude/skills"] }], {}, [claude]);
    const result = plan({
      bucketSkills: new Set(["a"]),
      desired,
      bucketSkillsDir,
      targets: [snapshot(claude, { a: { kind: "link-foreign", path: "x", realPath: "y" } })],
    });
    assert.deepEqual(result.actions, []);
    assert.equal(result.conflicts[0].reason, "occupied");
  });

  test("externally managed entries are not rows", () => {
    const result = plan({
      bucketSkills: new Set(),
      desired: new Map(),
      bucketSkillsDir,
      targets: [snapshot(agents, { paseo: { kind: "dir", path: "x" }, "paseo-plugin": { kind: "dir", path: "x" } })],
    });
    assert.deepEqual(result.rows, []);
  });

  test("duplicate harnesses are reported", () => {
    const desired = expandDesired([{ skill: "a", targets: [".claude/skills", ".agents/skills"] }], {}, [claude, agents]);
    const result = plan({
      bucketSkills: new Set(["a"]),
      desired,
      bucketSkillsDir,
      targets: [snapshot(claude, { a: { kind: "link-bucket", path: "x" } }), snapshot(agents, { a: { kind: "link-bucket", path: "x" } })],
    });
    assert.deepEqual(result.rows[0].duplicateHarnesses, ["opencode"]);
  });
});

test("lstat sees our links as links (guards removeLink on this platform)", async () => {
  const source = await skillFolder(path.join(scratch, "lstat-src"), { "SKILL.md": "s\n" });
  const link = path.join(scratch, "lstat-link");
  await createLink(source, link);
  assert.ok((await lstat(link)).isSymbolicLink());
});

describe("copies and ledger", () => {
  test("createCopy, 3-way hash classification, updateCopy, drift protection, and removeCopy", async () => {
    const prevDir = process.env.SKILLBUCKET_DIR;
    const bucketDir = path.join(scratch, "copy-bucket");
    process.env.SKILLBUCKET_DIR = bucketDir;
    try {
      const skillsDir = path.join(bucketDir, "skills");
      const source = await skillFolder(path.join(skillsDir, "agy-skill"), { "SKILL.md": "v1\n", ".git/HEAD": "ignore" });
      const copyPath = path.join(scratch, "copy-target", "agy-skill");

      await createCopy(source, copyPath, "g-antigravity", "agy-skill");
      assert.equal((await lstat(copyPath)).isSymbolicLink(), false);
      assert.equal(existsSync(path.join(copyPath, ".git")), false);
      await assert.rejects(createCopy(source, copyPath, "g-antigravity", "agy-skill"), /Already exists/);

      let ledger = await readLedger();
      assert.equal((await inspectEntry(copyPath, skillsDir, { ledger })).kind, "copy-bucket");

      // Bucket changes → copy becomes stale and can be updated safely.
      await writeFile(path.join(source, "SKILL.md"), "v2\n");
      assert.equal((await inspectEntry(copyPath, skillsDir, { ledger })).kind, "copy-stale");
      await updateCopy(source, copyPath, "g-antigravity", "agy-skill");
      assert.equal(await readFile(path.join(copyPath, "SKILL.md"), "utf8"), "v2\n");
      ledger = await readLedger();
      assert.equal((await inspectEntry(copyPath, skillsDir, { ledger })).kind, "copy-bucket");

      // Local edit on the copy → drifted; neither updateCopy nor removeCopy may touch it.
      await writeFile(path.join(copyPath, "SKILL.md"), "local edit\n");
      assert.equal((await inspectEntry(copyPath, skillsDir, { ledger })).kind, "copy-drifted");
      await assert.rejects(updateCopy(source, copyPath, "g-antigravity", "agy-skill"), /modified on disk/);
      await assert.rejects(removeCopy(copyPath), /modified on disk/);
      assert.equal(await readFile(path.join(copyPath, "SKILL.md"), "utf8"), "local edit\n");

      // Restoring the expected content allows removeCopy to succeed cleanly while keeping the bucket.
      await writeFile(path.join(copyPath, "SKILL.md"), "v2\n");
      await removeCopy(copyPath);
      assert.equal(existsSync(copyPath), false);
      assert.equal(await readFile(path.join(source, "SKILL.md"), "utf8"), "v2\n");
      assert.equal(Object.keys((await readLedger()).entries).length, 0);

      // Unrecorded folders and links are never removed by removeCopy.
      const unrecorded = await skillFolder(path.join(scratch, "copy-target", "foreign"), { "SKILL.md": "x\n" });
      await assert.rejects(removeCopy(unrecorded), /Not recorded in ledger/);
      const asLink = path.join(scratch, "copy-target", "as-link");
      await createLink(source, asLink);
      await assert.rejects(removeCopy(asLink), /Not a real copy/);

      // pruneLedger drops entries whose folders disappeared externally.
      const ephemeral = path.join(scratch, "copy-target", "gone-later");
      await createCopy(source, ephemeral, "g-antigravity", "agy-skill");
      await rm(ephemeral, { recursive: true });
      assert.equal(await pruneLedger(), 1);
      assert.equal(Object.keys((await readLedger()).entries).length, 0);
    } finally {
      if (prevDir === undefined) delete process.env.SKILLBUCKET_DIR;
      else process.env.SKILLBUCKET_DIR = prevDir;
    }
  });

  test("plan handles copy targets, stale updates, drift conflicts, and link-to-copy migration", () => {
    const agy = targetById("g-antigravity")!;
    const bucketSkillsDir = path.join("B", "skills");
    const desired = expandDesired(
      [
        { skill: "fresh", targets: [".gemini/config/skills"] },
        { skill: "migrated", targets: [".gemini/config/skills"] },
        { skill: "stale", targets: [".gemini/config/skills"] },
        { skill: "edited", targets: [".gemini/config/skills"] },
      ],
      {},
      [agy],
    );
    const result = plan({
      bucketSkills: new Set(["fresh", "migrated", "stale", "edited", "unused"]),
      desired,
      bucketSkillsDir,
      targets: [
        {
          def: agy,
          absPath: path.join("H", ".gemini", "config", "skills"),
          exists: true,
          entries: new Map([
            ["migrated", { kind: "link-bucket", path: "x" }],
            ["stale", { kind: "copy-stale", path: "x", realPath: "x" }],
            ["edited", { kind: "copy-drifted", path: "x", realPath: "x" }],
            ["unused", { kind: "copy-bucket", path: "x", realPath: "x" }],
          ]),
        },
      ],
    });
    const stateOf = (name: string) => result.rows.find((row) => row.skill === name)!.cells[0].state;
    assert.equal(stateOf("fresh"), "missing");
    assert.equal(stateOf("migrated"), "outdated");
    assert.equal(stateOf("stale"), "outdated");
    assert.equal(stateOf("edited"), "drifted");
    assert.equal(stateOf("unused"), "leftover");
    assert.deepEqual(
      result.actions.map((action) => `${action.kind}:${action.skill}`),
      ["remove-link:migrated", "remove-copy:unused", "update-copy:stale", "create-copy:fresh", "create-copy:migrated"],
    );
    assert.deepEqual(
      result.conflicts.map((conflict) => `${conflict.skill}:${conflict.reason}`),
      ["edited:drifted"],
    );
  });

  test("plan respects per-scope mode overrides in both directions (link ↔ copy)", () => {
    const claude = targetById("g-claude")!;
    const agy = targetById("g-antigravity")!;
    const bucketSkillsDir = path.join("B", "skills");
    const desired = expandDesired(
      [{ skill: "s", targets: [".claude/skills", ".gemini/config/skills"] }],
      {},
      [claude, agy],
    );
    const result = plan({
      bucketSkills: new Set(["s"]),
      desired,
      bucketSkillsDir,
      targets: [
        {
          def: claude,
          absPath: path.join("H", ".claude", "skills"),
          exists: true,
          mode: "copy",
          entries: new Map([["s", { kind: "link-bucket", path: "x" }]]),
        },
        {
          def: agy,
          absPath: path.join("H", ".gemini", "config", "skills"),
          exists: true,
          mode: "link",
          entries: new Map([["s", { kind: "copy-bucket", path: "x", realPath: "x" }]]),
        },
      ],
    });
    assert.deepEqual(result.rows[0].cells.map((cell) => cell.state), ["outdated", "outdated"]);
    assert.deepEqual(
      result.actions.map((action) => `${action.kind}:${action.targetId}`),
      ["remove-link:g-claude", "remove-copy:g-antigravity", "create-copy:g-claude", "create-link:g-antigravity"],
    );
  });
});
