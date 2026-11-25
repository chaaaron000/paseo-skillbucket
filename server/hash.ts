import { createHash } from "node:crypto";
import { readdir, readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { isInside } from "./paths.ts";

const SKIPPED_DIRS = new Set([".git", "__pycache__", "__pypackages__"]);

/**
 * The `computedHash` of vercel-labs/skills (skills-lock.json v2), so bucket hashes can be compared
 * with lock files that tool writes. Spec: README "Lock File Content Hash".
 */
export async function computedHash(skillDir: string): Promise<string> {
  const root = await realpath(skillDir);
  const files: { rel: string; abs: string }[] = [];
  await collect(root, root, "", files, new Set([root]));
  files.sort((a, b) => Buffer.compare(Buffer.from(a.rel, "utf8"), Buffer.from(b.rel, "utf8")));

  const hash = createHash("sha256");
  for (const file of files) {
    let content = await readFile(file.abs);
    if (!content.includes(0)) content = Buffer.from(content.toString("latin1").replace(/\r\n/g, "\n"), "latin1");
    hash.update(file.rel, "utf8");
    hash.update(Buffer.from([0]));
    hash.update(String(content.length), "ascii");
    hash.update(Buffer.from([0]));
    hash.update(content);
  }
  return hash.digest("hex");
}

async function collect(
  root: string,
  dir: string,
  prefix: string,
  out: { rel: string; abs: string }[],
  visiting: Set<string>,
): Promise<void> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    const rel = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    let isDir = entry.isDirectory();
    let isFile = entry.isFile();
    let real = abs;
    if (entry.isSymbolicLink()) {
      // A link counts as what it points to, unless it is broken, loops, or leaves the skill.
      try {
        real = await realpath(abs);
      } catch {
        continue;
      }
      if (!isInside(root, real)) continue;
      const info = await stat(real);
      isDir = info.isDirectory();
      isFile = info.isFile();
    }
    if (isDir) {
      if (SKIPPED_DIRS.has(entry.name) || visiting.has(real)) continue;
      visiting.add(real);
      await collect(root, real, rel, out, visiting);
      visiting.delete(real);
    } else if (isFile && entry.name !== "metadata.json") {
      out.push({ rel, abs: real });
    }
  }
}
