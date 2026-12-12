import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const read = (file: string) => readFile(new URL("../" + file, import.meta.url));

test("registry listing includes a PNG, a description and an overview without install instructions", async () => {
  const manifest = JSON.parse(String(await read("paseo-plugin.json")));
  assert.ok(manifest.description.trim());
  assert.deepEqual(manifest.build, [["npm", "ci", "--omit=dev", "--ignore-scripts"]]);
  const image = await read(manifest.media[0]);
  assert.equal(image.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  const overview = String(await read("OVERVIEW.md"));
  assert.doesNotMatch(overview, /paseo plugin add|npm i\b|npm install/i);
  assert.match(overview, /skills\.sh/);
});

for (const root of ["", "server/skills-cli/"]) {
  test(`${root || "plugin"} installs only locked npm packages with integrity data`, async () => {
    const pkg = JSON.parse(String(await read(root + "package.json")));
    const { packages } = JSON.parse(String(await read(root + "package-lock.json")));
    assert.deepEqual(packages[""].dependencies, pkg.dependencies);
    for (const key of Object.keys(packages)) {
      if (!key || packages[key].dev) continue;
      const entry = packages[key];
      assert.match(entry.resolved, /^https:\/\/registry\.npmjs\.org\//, key);
      assert.match(entry.integrity, /^sha512-/, key);
      assert.ok(entry.version, key);
    }
  });
}
