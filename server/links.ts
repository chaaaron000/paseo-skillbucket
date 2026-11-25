import { lstat, mkdir, readlink, realpath, rmdir, symlink, unlink } from "node:fs/promises";
import path from "node:path";
import type { EntryKind } from "../shared/rpc.ts";
import { isInside } from "./paths.ts";

export interface EntryInfo {
  kind: EntryKind;
  path: string;
  /** What a link points at, as stored in the link. */
  linkTarget?: string;
  /** Where the content really lives. Absent for none and broken links. */
  realPath?: string;
  /**
   * Set when this entry is a link to a folder another system manages in the same scope (e.g.
   * ~/.claude/skills/paseo pointing at Paseo's own ~/.agents/skills/paseo): it is theirs too.
   */
  owner?: string;
}

/**
 * Classifies `<target>/<name>`. A link is the bucket's only when it resolves to the bucket skill
 * of the same name; a link to another bucket skill counts as foreign.
 */
export async function inspectEntry(entryPath: string, bucketSkillsDir: string): Promise<EntryInfo> {
  let info;
  try {
    info = await lstat(entryPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { kind: "none", path: entryPath };
    throw error;
  }
  if (info.isSymbolicLink()) {
    const linkTarget = await readlink(entryPath);
    let real: string;
    try {
      real = await realpath(entryPath);
    } catch {
      return { kind: "link-broken", path: entryPath, linkTarget };
    }
    const own = path.join(bucketSkillsDir, path.basename(entryPath));
    const kind = isInside(own, real) && isInside(real, own) ? "link-bucket" : "link-foreign";
    return { kind, path: entryPath, linkTarget, realPath: real };
  }
  return { kind: "dir", path: entryPath, realPath: entryPath };
}

/** True when a broken link used to point into the bucket. */
export function pointsIntoBucket(linkTarget: string | undefined, linkPath: string, bucketSkillsDir: string): boolean {
  if (!linkTarget) return false;
  return isInside(bucketSkillsDir, path.resolve(path.dirname(linkPath), linkTarget));
}

/** Directory junction on Windows (no admin rights needed), symlink elsewhere. */
export async function createLink(target: string, linkPath: string): Promise<void> {
  await mkdir(path.dirname(linkPath), { recursive: true });
  await symlink(target, linkPath, process.platform === "win32" ? "junction" : "dir");
}

/**
 * Removes the link itself, never what it points at. Refuses anything that is not a link, so a
 * mistake cannot recurse into the bucket.
 */
export async function removeLink(linkPath: string): Promise<void> {
  const info = await lstat(linkPath);
  if (!info.isSymbolicLink()) throw new Error(`Not a link, refusing to remove: ${linkPath}`);
  try {
    await unlink(linkPath);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "EPERM" && code !== "EISDIR") throw error;
    // Some Windows setups remove directory junctions only with rmdir, which never recurses.
    await rmdir(linkPath);
  }
}
