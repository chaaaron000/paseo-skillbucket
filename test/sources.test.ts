import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { expandGroups, orderGroups, parseSource, sourceGroups, subgroupOf, userGroups } from "../server/sources.ts";

describe("parseSource", () => {
  const cases: [string, ReturnType<typeof parseSource>][] = [
    ["Unity-Technologies/skills", { repo: "github.com/unity-technologies/skills" }],
    ["owner/repo@v1.2.3", { repo: "github.com/owner/repo" }],
    ["https://github.com/Unity-Technologies/skills", { repo: "github.com/unity-technologies/skills" }],
    ["https://github.com/Unity-Technologies/skills.git", { repo: "github.com/unity-technologies/skills" }],
    [
      "https://github.com/Unity-Technologies/skills/tree/main/skills/2d-pixel-perfect",
      { repo: "github.com/unity-technologies/skills", subpath: "skills/2d-pixel-perfect" },
    ],
    ["git@gitlab.com:group/pack.git", { repo: "gitlab.com/group/pack" }],
    ["C:\\Users\\me\\skills", undefined],
    ["/home/me/skills", undefined],
  ];
  for (const [input, expected] of cases) test(input, () => assert.deepEqual(parseSource(input), expected));

  test("owner and repository case does not split a GitHub repository", () => {
    assert.equal(parseSource("Unity-Technologies/skills")?.repo, parseSource("unity-technologies/skills")?.repo);
  });

  test("a repository named by shorthand and by URL is the same group", () => {
    assert.equal(parseSource("Unity-Technologies/skills")?.repo, parseSource("https://github.com/Unity-Technologies/skills/tree/main/skills/ui")?.repo);
  });
});

describe("subgroupOf", () => {
  const cases: [string | undefined, string | undefined][] = [
    ["skills/godot/godot-physics/SKILL.md", "godot"],
    ["skills/other-engines/bevy-ecs/SKILL.md", "other-engines"],
    ["skills/2d-pixel-perfect/SKILL.md", undefined],
    ["router/SKILL.md", undefined],
    ["SKILL.md", undefined],
    [".agents/skills/x/SKILL.md", undefined],
    ["skills/productivity/grill-me/SKILL.md", "productivity"],
    ["packs/web/deep/one/SKILL.md", "packs"],
    ["plugins/obsidian/skills/obsidian-cli/SKILL.md", "obsidian"],
    [undefined, undefined],
  ];
  for (const [input, expected] of cases) test(String(input), () => assert.equal(subgroupOf(input), expected));
});

test("source groups: a repository with engine folders becomes a group with subgroups", () => {
  const repo = "github.com/gamedev-skills/awesome-gamedev-agent-skills";
  const meta = {
    router: { repo, skillPath: "router/SKILL.md" },
    "godot-physics": { repo, skillPath: "skills/godot/godot-physics/SKILL.md" },
    "godot-tilemap": { repo, skillPath: "skills/godot/godot-tilemap/SKILL.md" },
    "unity-navmesh": { repo, skillPath: "skills/unity/unity-navmesh/SKILL.md" },
    ui: { repo: "github.com/Unity-Technologies/skills", skillPath: "skills/ui/SKILL.md" },
    "hand-made": {},
  };
  const defs = orderGroups(sourceGroups(meta, Object.keys(meta)));
  assert.deepEqual(
    defs.map((def) => `${def.id} [${def.own.join(",")}]`),
    [
      "src:github.com/gamedev-skills/awesome-gamedev-agent-skills [router]",
      "src:github.com/gamedev-skills/awesome-gamedev-agent-skills/godot [godot-physics,godot-tilemap]",
      "src:github.com/gamedev-skills/awesome-gamedev-agent-skills/unity [unity-navmesh]",
      "src:github.com/unity-technologies/skills [ui]",
    ].sort((a, b) => a.localeCompare(b)),
  );
  const members = expandGroups(defs);
  assert.deepEqual(members[`src:${repo}`].sort(), ["godot-physics", "godot-tilemap", "router", "unity-navmesh"]);
  assert.equal(defs.find((def) => def.id.endsWith("/godot"))?.parent, `src:${repo}`);
  assert.equal(defs.find((def) => def.id.endsWith("/godot"))?.label, "godot");
});

test("user groups: a slash makes a subgroup, and a missing parent still exists", () => {
  const defs = userGroups({ "my-game/ui": ["ui-uitk"], "my-game/art": ["sprite-editor"], tools: ["graft"] });
  const members = expandGroups(defs);
  assert.deepEqual(members["my-game"].sort(), ["sprite-editor", "ui-uitk"]);
  assert.equal(defs.find((def) => def.id === "my-game/ui")?.parent, "my-game");
  assert.deepEqual(members.tools, ["graft"]);
});

test("similarity: shared SKILL.md lines over all distinct lines", async () => {
  const { similarity } = await import("../server/discover.ts");
  assert.equal(similarity(new Set(["a", "b"]), new Set(["a", "b"])), 1);
  assert.equal(similarity(new Set(["a", "b"]), new Set(["c"])), 0);
  assert.equal(similarity(new Set(["a", "b", "c"]), new Set(["a", "b", "d"])), 0.5);
});
