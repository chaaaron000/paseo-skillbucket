import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { localDir } from "./paths.ts";

const run = promisify(execFile);

async function git(cwd: string, args: string[]): Promise<string | undefined> {
  try {
    const { stdout } = await run("git", ["-C", cwd, ...args], { windowsHide: true, timeout: 10_000 });
    return stdout.trim() || undefined;
  } catch {
    return undefined;
  }
}

/**
 * `git@github.com:a/b.git`, `https://user@github.com/a/b/`, `ssh://git@github.com/a/b` → `github.com/a/b`.
 */
export function normalizeRemote(url: string): string {
  let value = url.trim().replace(/\.git\/?$/i, "").replace(/\/+$/, "");
  const scp = /^[^@/]+@([^:/]+):(.+)$/.exec(value);
  if (scp) return `${scp[1].toLowerCase()}/${scp[2]}`;
  value = value.replace(/^[a-z+]+:\/\//i, "").replace(/^[^@/]+@/, "");
  const slash = value.indexOf("/");
  return slash < 0 ? value.toLowerCase() : `${value.slice(0, slash).toLowerCase().replace(/:\d+$/, "")}${value.slice(slash)}`;
}

/** The main checkout of a repository, also when `root` is a linked worktree. */
export async function mainCheckout(root: string): Promise<string> {
  const common = await git(root, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  if (common && path.basename(common).toLowerCase() === ".git") return path.dirname(common);
  return root;
}

/**
 * A project id that survives moving to another PC: the normalized `origin` URL. Projects without
 * one get `local:<folder>-<hash of the main checkout path>`, which only this PC can resolve.
 */
export async function projectIdFor(root: string): Promise<string> {
  const linked = await linkedIdFor(root);
  if (linked) return linked;
  const origin = await git(root, ["config", "--get", "remote.origin.url"]);
  if (origin) return normalizeRemote(origin);
  const main = await mainCheckout(root);
  const digest = createHash("sha1").update(path.resolve(main).toLowerCase()).digest("hex").slice(0, 6);
  return `local:${path.basename(main)}-${digest}`;
}

const BEGIN = "# >>> skillbucket (managed, do not edit)";
const END = "# <<< skillbucket";

/**
 * Keeps deployed links out of Git through `info/exclude`, which is never committed and is shared
 * by every worktree of the repository. Does nothing outside a Git repository.
 */
export async function writeGitExclude(root: string, relativePaths: string[]): Promise<void> {
  const common = await git(root, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  if (!common) return;
  const file = path.join(common, "info", "exclude");
  const current = existsSync(file) ? await readFile(file, "utf8") : "";
  const start = current.indexOf(BEGIN);
  const end = current.indexOf(END);
  const hasBlock = start >= 0 && end > start;
  const lines = [...new Set(relativePaths)].sort().map((value) => `/${value}`);
  if (!hasBlock && lines.length === 0) return;
  const outside = hasBlock ? current.slice(0, start) + current.slice(end + END.length) : current;
  const block = lines.length ? `${BEGIN}\n${lines.join("\n")}\n${END}\n` : "";
  const next = `${outside.replace(/\n*$/, "\n")}${block}`.replace(/^\n/, "");
  if (next === current) return;
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, next);
}

// ---- Links from bucket project ids to folders on this PC (.local/paths.json) ---------------

const norm = (value: string) => {
  const resolved = path.resolve(value);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
};

export async function readLinks(): Promise<Record<string, string>> {
  try {
    return JSON.parse(await readFile(path.join(localDir(), "paths.json"), "utf8")) as Record<string, string>;
  } catch {
    return {};
  }
}

/**
 * Makes `root` (and its worktrees) use `projectId`. For a project whose id this PC cannot work
 * out itself, such as a `local:` id made on another PC.
 */
export async function linkProject(projectId: string, root: string): Promise<void> {
  const links = await readLinks();
  for (const [id, linkedRoot] of Object.entries(links)) if (norm(linkedRoot) === norm(root)) delete links[id];
  links[projectId] = path.resolve(root);
  await mkdir(localDir(), { recursive: true });
  await writeFile(path.join(localDir(), "paths.json"), `${JSON.stringify(links, null, 2)}\n`);
}

async function linkedIdFor(root: string): Promise<string | undefined> {
  const links = await readLinks();
  if (!Object.keys(links).length) return undefined;
  const candidates = new Set([norm(root), norm(await mainCheckout(root))]);
  return Object.entries(links).find(([, linkedRoot]) => candidates.has(norm(linkedRoot)))?.[0];
}
