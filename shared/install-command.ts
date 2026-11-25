/**
 * Reads what a user pastes into the install bar: a bare source, or a whole `skills add` command
 * as published in READMEs. Install-location flags (-g, -a, -y, --copy) are dropped: the bucket
 * only fetches, and deploying happens on the deploy pane.
 */
export interface InstallRequest {
  source: string;
  /** Skills named with --skill / -s, to preselect; absent means "let the user choose". */
  skills?: string[];
}

const RUNNERS = new Set(["npx", "bunx", "pnpx"]);

function tokenize(text: string): string[] {
  const out: string[] = [];
  const pattern = /"([^"]*)"|'([^']*)'|(\S+)/g;
  for (let match = pattern.exec(text); match; match = pattern.exec(text)) out.push(match[1] ?? match[2] ?? match[3]);
  return out;
}

export function parseInstallCommand(text: string): InstallRequest | undefined {
  let tokens = tokenize(text.trim());
  if (!tokens.length) return undefined;

  // npx / bunx / pnpx skills …, pnpm dlx skills …, or a bare skills … ; then the add verb.
  if (tokens[0] === "pnpm" && tokens[1] === "dlx") tokens = tokens.slice(2);
  else if (RUNNERS.has(tokens[0])) tokens = tokens.slice(1);
  while (tokens[0] === "-y" || tokens[0] === "--yes") tokens = tokens.slice(1);
  if (/^skills(@[\w.-]+)?$/.test(tokens[0] ?? "")) {
    tokens = tokens.slice(1);
    if (tokens[0] === "add" || tokens[0] === "a" || tokens[0] === "install" || tokens[0] === "i") tokens = tokens.slice(1);
  }

  let source: string | undefined;
  const skills: string[] = [];
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index];
    if (token === "--skill" || token === "-s") {
      while (index + 1 < tokens.length && !tokens[index + 1].startsWith("-")) skills.push(tokens[++index]);
      continue;
    }
    if (token === "--agent" || token === "-a" || token === "--rename") {
      while (index + 1 < tokens.length && !tokens[index + 1].startsWith("-")) index++;
      continue;
    }
    if (token.startsWith("-")) continue;
    if (!source) source = token;
  }
  if (!source) return undefined;
  const wanted = skills.filter((skill) => skill !== "*");
  return wanted.length ? { source, skills: wanted } : { source };
}
