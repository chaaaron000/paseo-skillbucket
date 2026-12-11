/**
 * Reads the one frontmatter field the screens show. Not a YAML parser: it knows the ways a string
 * is written in SKILL.md files (plain, quoted, folded over lines, block scalars).
 */

/** `>` or `|`, optionally with chomping and indentation indicators and a comment. */
const BLOCK_SCALAR = /^[>|](?:[+-]?[1-9]?|[1-9][+-])(?:\s+#.*)?$/;

/** The `description` of a SKILL.md, as one line for display. */
export function frontmatterDescription(text: string): string | undefined {
  const front = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1];
  const lines = front?.split(/\r?\n/) ?? [];
  const at = lines.findIndex((line) => /^description\s*:/.test(line));
  if (at < 0) return undefined;
  const first = lines[at].replace(/^description\s*:/, "").trim();

  // The value goes on over indented (and blank) lines, up to the next key.
  const more: string[] = [];
  for (const line of lines.slice(at + 1)) {
    if (line.trim() && !/^[ \t]/.test(line)) break;
    more.push(line.trim());
  }
  const block = BLOCK_SCALAR.test(first);
  const value = [block ? "" : first, ...more].join(" ").replace(/\s+/g, " ").trim();
  return (block ? value : unquote(value)) || undefined;
}

function unquote(value: string): string {
  if (/^".*"$/.test(value)) return value.slice(1, -1).replace(/\\(["\\])/g, "$1").trim();
  if (/^'.*'$/.test(value)) return value.slice(1, -1).replace(/''/g, "'").trim();
  return value;
}
