import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { frontmatterDescription } from "../server/frontmatter.ts";

const skill = (body: string) => `---\nname: x\n${body}\nlicense: MIT\n---\n\n# Title\n`;
const folded = "\n  First line, then\n  the second one.\n\n  A new paragraph.";
const joined = "First line, then the second one. A new paragraph.";

for (const indicator of [">", ">-", ">+", "|", "|-", "|+", ">2", ">2-", "|-2", "> # folded"]) {
  test(`description written as a block scalar: ${indicator}`, () => {
    assert.equal(frontmatterDescription(skill(`description: ${indicator}${folded}`)), joined);
    assert.equal(frontmatterDescription(skill(`description: ${indicator}${folded}`).replace(/\n/g, "\r\n")), joined);
  });
}

test("a block scalar as the last key ends with the frontmatter", () => {
  assert.equal(frontmatterDescription("---\nname: x\ndescription: >\n  Only line: with a colon\n---\nbody\n  not this"), "Only line: with a colon");
});

test("one-line descriptions: plain and quoted", () => {
  assert.equal(frontmatterDescription(skill("description: Plain: text, isn't it?")), "Plain: text, isn't it?");
  assert.equal(frontmatterDescription(skill('description: "Says \\"hi\\" here"')), 'Says "hi" here');
  assert.equal(frontmatterDescription(skill("description: 'It''s fine'")), "It's fine");
  assert.equal(frontmatterDescription(skill("description: > 5 items")), "> 5 items");
});

test("plain and quoted descriptions that go on over indented lines", () => {
  assert.equal(frontmatterDescription(skill("description: starts here\n  and ends here")), "starts here and ends here");
  assert.equal(frontmatterDescription(skill("description:\n  on the next line")), "on the next line");
  assert.equal(frontmatterDescription(skill('description: "starts here\n  and ends here"')), "starts here and ends here");
});

test("nothing to show: no frontmatter, no description, or an empty one", () => {
  assert.equal(frontmatterDescription("# Title\ndescription: not frontmatter"), undefined);
  assert.equal(frontmatterDescription("---\nname: x\n---\n"), undefined);
  assert.equal(frontmatterDescription(skill("description:")), undefined);
  assert.equal(frontmatterDescription(skill("description: >")), undefined);
});

test("bucket skills and staged downloads both read block descriptions", async () => {
  const scratch = await mkdtemp(path.join(tmpdir(), "skillbucket-frontmatter-"));
  const before = process.env.SKILLBUCKET_DIR;
  process.env.SKILLBUCKET_DIR = path.join(scratch, "bucket");
  try {
    const { createBucket, readDescription } = await import("../server/bucket.ts");
    const { stageLocal } = await import("../server/importer.ts");
    await createBucket();
    for (const dir of [path.join(scratch, "bucket", "skills", "folded"), path.join(scratch, "incoming", "folded")]) {
      await mkdir(dir, { recursive: true });
      await writeFile(path.join(dir, "SKILL.md"), skill(`description: >-${folded}`));
    }
    assert.equal(await readDescription("folded"), joined);
    assert.equal(await readDescription("missing"), undefined);
    const staged = await stageLocal(path.join(scratch, "incoming"));
    assert.deepEqual(staged.skills.map((value) => value.description), [joined]);
  } finally {
    if (before === undefined) delete process.env.SKILLBUCKET_DIR;
    else process.env.SKILLBUCKET_DIR = before;
    await rm(scratch, { recursive: true, force: true });
  }
});
