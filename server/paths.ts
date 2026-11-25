import { homedir } from "node:os";
import path from "node:path";

/** Tests point these at temporary folders. */
export function homeDir(): string {
  return process.env.SKILLBUCKET_HOME ?? homedir();
}

export function bucketRoot(): string {
  return process.env.SKILLBUCKET_DIR ?? path.join(homeDir(), ".skillbucket");
}

export function bucketSkillsDir(): string {
  return path.join(bucketRoot(), "skills");
}

export function bucketSkillDir(skill: string): string {
  return path.join(bucketSkillsDir(), skill);
}

export function localDir(): string {
  return path.join(bucketRoot(), ".local");
}

/** Resolves a catalog path (always `/`-separated) against a base folder. */
export function resolveUnder(base: string, relative: string): string {
  return path.join(base, ...relative.split("/"));
}

/** True when `child` is `parent` itself or inside it. Case-insensitive on Windows. */
export function isInside(parent: string, child: string): boolean {
  const norm = (value: string) => {
    const resolved = path.resolve(value);
    return process.platform === "win32" ? resolved.toLowerCase() : resolved;
  };
  const relative = path.relative(norm(parent), norm(child));
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

/** A skill id is one folder name: no separators, no dot-names. */
export function isValidSkillId(id: string): boolean {
  return /^[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(id);
}
