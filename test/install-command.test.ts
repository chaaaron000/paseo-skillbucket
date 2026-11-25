import assert from "node:assert/strict";
import { test } from "node:test";
import { parseInstallCommand } from "../shared/install-command.ts";

const cases: [string, ReturnType<typeof parseInstallCommand>][] = [
  ["npx skills add https://github.com/upstash/context7 --skill find-docs", { source: "https://github.com/upstash/context7", skills: ["find-docs"] }],
  ["Unity-Technologies/skills", { source: "Unity-Technologies/skills" }],
  [
    "npx skills@1.9.0 add vercel-labs/agent-skills -s web-design-guidelines react -g -a claude-code -y",
    { source: "vercel-labs/agent-skills", skills: ["web-design-guidelines", "react"] },
  ],
  ["npx -y skills add owner/repo --skill '*'", { source: "owner/repo" }],
  ['pnpm dlx skills add owner/repo --skill "my skill"', { source: "owner/repo", skills: ["my skill"] }],
  ["bunx skills a owner/repo --copy", { source: "owner/repo" }],
  ["skills add owner/repo@v1.2.3 --skill x", { source: "owner/repo@v1.2.3", skills: ["x"] }],
  ["npx skills add", undefined],
  ["", undefined],
];
for (const [input, expected] of cases) test(input || "(empty)", () => assert.deepEqual(parseInstallCommand(input), expected));
