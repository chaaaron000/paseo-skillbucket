/**
 * Which folders harnesses read skills from. Data, not logic: harnesses change these paths
 * often. Source: docs/research/harness-skill-paths.md (checked 2026-11-25).
 */

export type ScopeKind = "global" | "project";

/** default: offered for deployment; advanced: hidden unless asked; scan: only scanned for existing skills. */
export type TargetTier = "default" | "advanced" | "scan";

/** link: directory junction/symlink to the bucket. copy: real folder copy tracked by the local ledger. */
export type DeployMode = "link" | "copy";

export interface HarnessDef {
  id: string;
  label: string;
  /** Paseo provider ids that run this harness, used to highlight what the user has enabled. */
  providers: string[];
  /** Needs a manual reload command after deployment; absent when it picks changes up itself. */
  reload?: string;
}

export interface TargetDef {
  id: string;
  scope: ScopeKind;
  /** Global: relative to the home folder. Project: relative to the project root. Always `/`. */
  path: string;
  harnesses: string[];
  tier: TargetTier;
  /** Defaults to "link". Use "copy" where a harness ignores junctions/symlinks or blocks reads outside its root. */
  mode?: DeployMode;
  note?: string;
}

export const HARNESSES: HarnessDef[] = [
  { id: "claude", label: "Claude Code", providers: ["claude"] },
  { id: "codex", label: "Codex", providers: ["codex"] },
  { id: "opencode", label: "OpenCode", providers: ["opencode"] },
  { id: "copilot", label: "Copilot CLI", providers: ["copilot"], reload: "/skills reload" },
  { id: "omp", label: "Oh My Pi", providers: ["omp"] },
  { id: "pi", label: "Pi", providers: ["pi"], reload: "/reload" },
  { id: "antigravity", label: "Antigravity", providers: ["antigravity"], reload: "/skills reload" },
  { id: "gemini", label: "Gemini CLI", providers: [], reload: "/skills reload" },
  { id: "junie", label: "Junie", providers: [] },
];

export const TARGETS: TargetDef[] = [
  // Global, offered by default
  { id: "g-claude", scope: "global", path: ".claude/skills", harnesses: ["claude", "opencode"], tier: "default" },
  {
    id: "g-agents",
    scope: "global",
    path: ".agents/skills",
    harnesses: ["codex", "opencode", "copilot", "omp", "pi", "gemini"],
    tier: "default",
  },
  { id: "g-gemini", scope: "global", path: ".gemini/skills", harnesses: ["gemini"], tier: "default" },
  {
    id: "g-antigravity",
    scope: "global",
    path: ".gemini/config/skills",
    harnesses: ["antigravity"],
    tier: "default",
    mode: "copy",
    note: "Antigravity ignores Windows directory junctions and blocks read_file outside ~/.gemini, so skills are copied here.",
  },
  // Global, harness-specific
  { id: "g-opencode", scope: "global", path: ".config/opencode/skills", harnesses: ["opencode"], tier: "advanced" },
  { id: "g-copilot", scope: "global", path: ".copilot/skills", harnesses: ["copilot"], tier: "advanced" },
  { id: "g-omp", scope: "global", path: ".omp/agent/skills", harnesses: ["omp"], tier: "advanced" },
  { id: "g-pi", scope: "global", path: ".pi/agent/skills", harnesses: ["pi"], tier: "advanced" },
  {
    id: "g-codex-legacy",
    scope: "global",
    path: ".codex/skills",
    harnesses: ["codex"],
    tier: "scan",
    note: "Deprecated by Codex; still read.",
  },
  // Not offered: no Paseo provider uses it. Scanned so links other tools left there are seen.
  { id: "g-junie", scope: "global", path: ".junie/skills", harnesses: ["junie"], tier: "scan" },
  // Project, offered by default
  { id: "p-claude", scope: "project", path: ".claude/skills", harnesses: ["claude", "opencode", "copilot", "omp"], tier: "default" },
  {
    id: "p-agents",
    scope: "project",
    path: ".agents/skills",
    harnesses: ["codex", "opencode", "copilot", "omp", "pi", "antigravity", "gemini"],
    tier: "default",
  },
  { id: "p-gemini", scope: "project", path: ".gemini/skills", harnesses: ["gemini"], tier: "default" },
  // Project, harness-specific
  { id: "p-opencode", scope: "project", path: ".opencode/skills", harnesses: ["opencode"], tier: "advanced" },
  { id: "p-github", scope: "project", path: ".github/skills", harnesses: ["copilot", "omp"], tier: "advanced" },
  { id: "p-omp", scope: "project", path: ".omp/skills", harnesses: ["omp"], tier: "advanced" },
  { id: "p-pi", scope: "project", path: ".pi/skills", harnesses: ["pi"], tier: "advanced" },
];

/**
 * Entries another system owns. They are never collected or offered for adoption.
 * `target` limits a rule to one target id; `name` is the entry's folder name.
 */
export const EXTERNALLY_MANAGED: { target?: string; name: RegExp; owner: string; kinds?: string[] }[] = [
  { name: /^\./, owner: "hidden" },
  { target: "g-claude", name: /^synced$/, owner: "claude.ai" },
  // Paseo installs its orchestration skills as real folders and updates them itself. A link with
  // such a name was put there by another tool, so it is collected like any other skill.
  { name: /^paseo(-[a-z-]+)?$/, owner: "Paseo", kinds: ["dir"] },
];

export function targetsFor(scope: ScopeKind, tiers: TargetTier[] = ["default"]): TargetDef[] {
  return TARGETS.filter((target) => target.scope === scope && tiers.includes(target.tier));
}

export function targetById(id: string): TargetDef | undefined {
  return TARGETS.find((target) => target.id === id);
}

export function deployModeOf(target: Pick<TargetDef, "mode">): DeployMode {
  return target.mode ?? "link";
}

/** `kind` is the entry's kind on disk; rules limited to some kinds match only those. */
export function managedBy(targetId: string, name: string, kind?: string): string | undefined {
  return EXTERNALLY_MANAGED.find(
    (rule) =>
      (!rule.target || rule.target === targetId) && rule.name.test(name) && (!rule.kinds || (kind !== undefined && rule.kinds.includes(kind))),
  )?.owner;
}
