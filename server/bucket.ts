import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { parse, stringify } from "smol-toml";
import type { DeployMode } from "../shared/targets.ts";
import { frontmatterDescription } from "./frontmatter.ts";
import { bucketRoot, bucketSkillDir, bucketSkillsDir, isValidSkillId } from "./paths.ts";

/** One `[[deploy]]` entry: a skill or a group, to target paths of its scope. */
export interface DeployEntry {
  skill?: string;
  group?: string;
  targets: string[];
}

export interface DeployFile {
  project?: { id: string; display?: string };
  /** Target paths a skill or group dropped into this scope goes to. */
  defaults?: string[];
  /** Per-target deploy mode overrides for this scope (`target.path` → `"link"` | `"copy"`). */
  modes?: Record<string, DeployMode>;
  deploy: DeployEntry[];
}

export interface SkillMeta {
  hash?: string;
  /** What the user or a lock file named, e.g. `owner/repo`. */
  source?: string;
  /** Normalized repository, e.g. `github.com/owner/repo`; source groups are built from it. */
  repo?: string;
  /** Path of the skill's SKILL.md inside the repository; subgroups are built from it. */
  skillPath?: string;
  /** The source's name for this skill when it differs from the bucket's (renamed upstream). */
  upstreamName?: string;
  ref?: string;
  commit?: string;
  importedFrom?: string;
  importedAt?: string;
}

const GITIGNORE = "# Machine-specific state of Skill Bucket\n.local/\n";

export function bucketExists(): boolean {
  return existsSync(bucketSkillsDir());
}

export async function createBucket(): Promise<void> {
  const root = bucketRoot();
  await mkdir(path.join(root, "skills"), { recursive: true });
  await mkdir(path.join(root, "projects"), { recursive: true });
  if (!existsSync(path.join(root, ".gitignore"))) await writeFile(path.join(root, ".gitignore"), GITIGNORE);
}

export async function listBucketSkills(): Promise<string[]> {
  if (!bucketExists()) return [];
  const entries = await readdir(bucketSkillsDir(), { withFileTypes: true });
  return entries
    .filter((entry) => entry.isDirectory() && isValidSkillId(entry.name))
    .filter((entry) => existsSync(path.join(bucketSkillsDir(), entry.name, "SKILL.md")))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));
}

/** The frontmatter `description`, for display only. */
export async function readDescription(skill: string): Promise<string | undefined> {
  try {
    return frontmatterDescription(await readFile(path.join(bucketSkillDir(skill), "SKILL.md"), "utf8"));
  } catch {
    return undefined;
  }
}

async function readToml(file: string): Promise<Record<string, unknown>> {
  if (!existsSync(file)) return {};
  try {
    return parse(await readFile(file, "utf8")) as Record<string, unknown>;
  } catch (error) {
    throw new Error(`${file} is not valid TOML: ${(error as Error).message}`);
  }
}

/** Writes through a temporary file so a crash never leaves half a file. */
async function writeToml(file: string, value: Record<string, unknown>): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.tmp`;
  await writeFile(temp, `${stringify(value)}\n`);
  await rename(temp, file);
}

// ---- Deployment declarations -------------------------------------------------------------

export function globalDeployFile(): string {
  return path.join(bucketRoot(), "global.toml");
}

export function projectDeployFile(projectId: string): string {
  return path.join(bucketRoot(), "projects", `${projectId.replace(/[^A-Za-z0-9._-]/g, "__")}.toml`);
}

export async function readDeployFile(file: string): Promise<DeployFile> {
  const data = await readToml(file);
  const deploy = Array.isArray(data.deploy) ? data.deploy : [];
  const project = data.project as DeployFile["project"] | undefined;
  const rawModes = data.modes && typeof data.modes === "object" && !Array.isArray(data.modes) ? (data.modes as Record<string, unknown>) : undefined;
  const modes: Record<string, DeployMode> = {};
  if (rawModes) {
    for (const [targetPath, mode] of Object.entries(rawModes)) {
      if (mode === "link" || mode === "copy") modes[targetPath] = mode;
    }
  }
  return {
    project: project ? { id: String(project.id), display: project.display } : undefined,
    defaults: Array.isArray(data.defaults) ? data.defaults.map(String) : undefined,
    ...(Object.keys(modes).length ? { modes } : {}),
    deploy: deploy.map((entry: Record<string, unknown>) => ({
      skill: typeof entry.skill === "string" ? entry.skill : undefined,
      group: typeof entry.group === "string" ? entry.group : undefined,
      targets: Array.isArray(entry.targets) ? entry.targets.map(String) : [],
    })),
  };
}

export async function writeDeployFile(file: string, value: DeployFile): Promise<void> {
  const out: Record<string, unknown> = {};
  if (value.defaults) out.defaults = value.defaults;
  if (value.modes && Object.keys(value.modes).length) {
    const sorted: Record<string, DeployMode> = {};
    for (const key of Object.keys(value.modes).sort((a, b) => a.localeCompare(b))) sorted[key] = value.modes[key];
    out.modes = sorted;
  }
  if (value.project) out.project = { ...value.project };
  out.deploy = value.deploy
    .filter((entry) => entry.targets.length > 0)
    .map((entry) => ({
      ...(entry.skill ? { skill: entry.skill } : {}),
      ...(entry.group ? { group: entry.group } : {}),
      targets: entry.targets,
    }));
  await writeToml(file, out);
}

// ---- Groups and skill metadata ------------------------------------------------------------

export async function readGroups(): Promise<Record<string, string[]>> {
  const data = await readToml(path.join(bucketRoot(), "groups.toml"));
  const groups = (data.groups ?? {}) as Record<string, { skills?: unknown }>;
  const out: Record<string, string[]> = {};
  for (const [name, group] of Object.entries(groups)) {
    out[name] = Array.isArray(group.skills) ? group.skills.map(String) : [];
  }
  return out;
}

export async function writeGroups(groups: Record<string, string[]>): Promise<void> {
  const out: Record<string, { skills: string[] }> = {};
  for (const name of Object.keys(groups).sort((a, b) => a.localeCompare(b))) out[name] = { skills: [...new Set(groups[name])] };
  await writeToml(path.join(bucketRoot(), "groups.toml"), { groups: out });
}

/** Every deployment file in the bucket: global and each project. */
export async function allDeployFiles(): Promise<string[]> {
  const dir = path.join(bucketRoot(), "projects");
  const projects = existsSync(dir) ? (await readdir(dir)).filter((name) => name.endsWith(".toml")) : [];
  return [globalDeployFile(), ...projects.map((name) => path.join(dir, name))];
}

export async function readSkillMeta(): Promise<Record<string, SkillMeta>> {
  const data = await readToml(path.join(bucketRoot(), "bucket.toml"));
  return JSON.parse(JSON.stringify(data.skills ?? {})) as Record<string, SkillMeta>;
}

export async function recordSkillMeta(skill: string, meta: SkillMeta): Promise<void> {
  const file = path.join(bucketRoot(), "bucket.toml");
  const data = await readToml(file);
  const skills = { ...((data.skills ?? {}) as Record<string, SkillMeta>) };
  skills[skill] = { ...skills[skill], ...meta };
  await writeToml(file, { ...data, skills });
}

export async function forgetSkillMeta(names: string[]): Promise<void> {
  const file = path.join(bucketRoot(), "bucket.toml");
  const data = await readToml(file);
  const skills = { ...((data.skills ?? {}) as Record<string, SkillMeta>) };
  for (const name of names) delete skills[name];
  await writeToml(file, { ...data, skills });
}
