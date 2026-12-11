/**
 * Finds where bucket skills of unknown origin came from. Candidates come from the public
 * skills.sh directory, searched by exact skill name; a candidate counts only after its repository
 * is fetched and the skill's content hash matches the bucket copy. Same name with other content
 * (an older or edited copy) is returned as a suggestion for the user to confirm.
 */
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";
import { listBucketSkills, readSkillMeta, recordSkillMeta } from "./bucket.ts";
import { computedHash } from "./hash.ts";
import { commitStage, discardStage, readLock, readStageSource, sourceMeta, stagedSkillsDir, stageRemote } from "./importer.ts";
import { bucketSkillDir } from "./paths.ts";

const run = promisify(execFile);
const SEARCH_URL = process.env.SKILLS_API_URL ?? "https://skills.sh";
const CANDIDATES_PER_SKILL = 3;
const MAX_REPOSITORIES = 20;

interface Hit {
  source: string;
  skillId: string;
  installs: number;
}

/** skills.sh allows 30 searches a minute; beyond that it answers 429 with Retry-After. */
const MAX_WAITS = 3;

class SearchLimited extends Error {}

function stopIfCancelled(signal?: AbortSignal): void {
  if (signal?.aborted) throw new Error("Cancelled.");
}

/** Exact-name hits for one skill, most installed first. Waits out the rate limit a few times. */
async function search(name: string, waits: { left: number }, signal?: AbortSignal): Promise<Hit[]> {
  for (;;) {
    stopIfCancelled(signal);
    const controller = new AbortController();
    const abort = () => controller.abort();
    const timer = setTimeout(abort, 10_000);
    signal?.addEventListener("abort", abort, { once: true });
    let response: Response;
    try {
      response = await fetch(`${SEARCH_URL}/api/search?${new URLSearchParams({ q: name })}`, { signal: controller.signal });
    } catch {
      stopIfCancelled(signal);
      return [];
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
    }
    if (response.status === 429) {
      if (waits.left-- <= 0) throw new SearchLimited("skills.sh search limit reached; try again in a minute.");
      const seconds = Math.min(Number(response.headers.get("retry-after")) || 60, 90);
      await sleep(seconds * 1000, undefined, { signal }).catch(() => stopIfCancelled(signal));
      continue;
    }
    if (!response.ok) return [];
    const body = (await response.json()) as { skills?: { source?: string; skillId?: string; name?: string; installs?: number }[] };
    return (body.skills ?? [])
      // Only GitHub-style owner/repo sources can be fetched and verified.
      .filter((skill) => skill.source && /^[\w.-]+\/[\w.-]+$/.test(skill.source) && (skill.skillId === name || skill.name === name))
      .map((skill) => ({ source: skill.source!, skillId: skill.skillId ?? name, installs: skill.installs ?? 0 }))
      .sort((a, b) => b.installs - a.installs)
      .slice(0, CANDIDATES_PER_SKILL);
  }
}

/**
 * The repository a GitHub repository was forked from, if any. Asks the GitHub CLI first, which is
 * signed in and not held to the anonymous limit of 60 requests an hour; failures give none.
 */
async function forkParent(source: string): Promise<string | undefined> {
  try {
    const { stdout } = await run("gh", ["api", `repos/${source}`, "--jq", "[.fork, .parent.full_name]"], {
      windowsHide: true,
      timeout: 15_000,
    });
    const [fork, parent] = JSON.parse(stdout.trim()) as [boolean, string | null];
    return fork && parent ? parent : undefined;
  } catch {
    // No gh, or not signed in: fall through to the anonymous API.
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  try {
    const response = await fetch(`https://api.github.com/repos/${source}`, {
      signal: controller.signal,
      headers: { accept: "application/vnd.github+json", "user-agent": "paseo-skillbucket" },
    });
    if (!response.ok) return undefined;
    const body = (await response.json()) as { fork?: boolean; parent?: { full_name?: string } };
    return body.fork ? body.parent?.full_name : undefined;
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

/** Lines of SKILL.md, trimmed and lower-cased, blank lines dropped. */
async function skillLines(dir: string): Promise<Set<string>> {
  const text = await readFile(path.join(dir, "SKILL.md"), "utf8").catch(() => "");
  return new Set(text.split(/\r?\n/).map((line) => line.trim().toLowerCase()).filter(Boolean));
}

/** How much two SKILL.md files share: shared lines over all distinct lines (0..1). */
export function similarity(a: Set<string>, b: Set<string>): number {
  if (!a.size && !b.size) return 1;
  let shared = 0;
  for (const line of a) if (b.has(line)) shared++;
  return shared / (a.size + b.size - shared);
}

/** Below this, a same-named skill is likely a different skill that happens to share the name. */
export const LIKELY_SAME = 0.4;
/** A differently named skill this similar is taken as the same skill renamed upstream. */
const RENAMED = 0.6;

export interface DiscoverResult {
  /** Linked automatically: the repository holds the exact same content. */
  linked: { name: string; source: string }[];
  /** The repository has a skill of this name with other content; linking needs a yes. */
  suggestions: {
    name: string;
    source: string;
    stageId: string;
    similarity: number;
    upstreamName?: string;
    /** Similar content, or a repository already confirmed for several other skills. */
    confident: boolean;
    /** The fork the skill was found in, when `source` is the repository it was forked from. */
    foundIn?: string;
  }[];
  notFound: string[];
  repositoriesChecked: number;
  errors: { source: string; message: string }[];
}

/** Deletes the downloads a finished search kept for its suggestions. */
export async function discardDiscoverStages(result: DiscoverResult): Promise<void> {
  for (const stageId of new Set(result.suggestions.map((value) => value.stageId))) await discardStage(stageId);
}

export interface DiscoverOptions {
  signal?: AbortSignal;
  /** Counts skills settled (linked, suggested or given up on) out of those looked for. */
  progress?(progress: { done: number; total: number }): void;
}

/**
 * One search per unresolved skill, but every fetched repository is checked against all skills
 * still unresolved, so a collection like Unity's settles most of its skills with one search.
 *
 * With `sources`, only those repositories are fetched and checked, without searching: for skills
 * the directory does not know, such as private or unlisted repositories.
 *
 * Cancelling or failing deletes every download kept so far; links already recorded stay.
 */
export async function discoverSources(names?: string[], sources?: string[], options: DiscoverOptions = {}): Promise<DiscoverResult> {
  /** Every download not deleted yet, also one whose suggestion a better repository took over. */
  const kept = new Set<string>();
  let needed = new Set<string>();
  try {
    const result = await runDiscovery(names, sources, options, kept);
    needed = new Set(result.suggestions.map((value) => value.stageId));
    return result;
  } finally {
    for (const stageId of kept) if (!needed.has(stageId)) await discardStage(stageId).catch(() => undefined);
  }
}

async function runDiscovery(
  names: string[] | undefined,
  sources: string[] | undefined,
  { signal, progress }: DiscoverOptions,
  kept: Set<string>,
): Promise<DiscoverResult> {
  const meta = await readSkillMeta();
  const pending = new Set((names ?? (await listBucketSkills())).filter((name) => !meta[name]?.repo && existsSync(bucketSkillDir(name))));
  const result: DiscoverResult = { linked: [], suggestions: [], notFound: [], repositoriesChecked: 0, errors: [] };
  const suggested = new Map<string, { source: string; stageId: string; similarity: number; upstreamName?: string; foundIn?: string }>();
  const hashes = new Map<string, string>();
  const lines = new Map<string, Set<string>>();
  const linesOf = async (name: string) => {
    if (!lines.has(name)) lines.set(name, await skillLines(bucketSkillDir(name)));
    return lines.get(name)!;
  };
  const checked = new Set<string>();
  const waits = { left: MAX_WAITS };
  /** Installs per repository, from every search: the official repository outranks its forks. */
  const rank = new Map<string, number>();
  const rankOf = (source: string) => rank.get(source.toLowerCase()) ?? 0;
  const unresolved = () => [...pending].filter((name) => !suggested.has(name));
  const total = pending.size;
  const report = () => progress?.({ done: total - unresolved().length, total });
  report();

  /** Fetches a repository and settles every pending skill it holds. */
  const check = async (source: string) => {
    stopIfCancelled(signal);
    checked.add(source.toLowerCase());
    result.repositoriesChecked++;
    let staged;
    try {
      staged = await stageRemote(source, signal);
    } catch (error) {
      stopIfCancelled(signal);
      result.errors.push({ source, message: (error as Error).message });
      return;
    }
    kept.add(staged.stageId);
    const exact: string[] = [];
    let keep = false;
    const stagedDir = stagedSkillsDir(staged.stageId);
    for (const candidate of staged.skills) {
      const name = candidate.name;
      if (!pending.has(name)) continue;
      if (!hashes.has(name)) hashes.set(name, await computedHash(bucketSkillDir(name)));
      if (candidate.hash === hashes.get(name)) exact.push(name);
      else {
        const score = similarity(await linesOf(name), await skillLines(path.join(stagedDir, name)));
        // Of the repositories holding this name, the most installed wins: a fork often holds an
        // older, more similar copy, but the user installed from the original. A same-name match
        // always beats a rename guess.
        const current = suggested.get(name);
        const better =
          !current ||
          current.upstreamName !== undefined ||
          rankOf(source) > rankOf(current.source) ||
          (rankOf(source) === rankOf(current.source) && score > current.similarity);
        if (better) {
          suggested.set(name, { source, stageId: staged.stageId, similarity: score });
          keep = true;
        }
      }
    }
    // Skills renamed upstream: an unresolved bucket skill very close to a staged skill of another name.
    const stagedNames = new Set(staged.skills.map((skill) => skill.name));
    for (const name of unresolved()) {
      if (stagedNames.has(name)) continue;
      let best: { upstreamName: string; score: number } | undefined;
      for (const candidate of staged.skills) {
        if (pending.has(candidate.name)) continue;
        const score = similarity(await linesOf(name), await skillLines(path.join(stagedDir, candidate.name)));
        if (score >= RENAMED && (!best || score > best.score)) best = { upstreamName: candidate.name, score };
      }
      if (best) {
        suggested.set(name, { source, stageId: staged.stageId, similarity: best.score, upstreamName: best.upstreamName });
        keep = true;
      }
    }
    if (exact.length) {
      // The bucket copies are identical: committing only records the source ("linked").
      for (const entry of await commitStage(staged.stageId, exact, { keepStage: true })) {
        if (entry.status !== "linked") continue;
        pending.delete(entry.name);
        suggested.delete(entry.name);
        result.linked.push({ name: entry.name, source });
      }
    }
    if (!keep) {
      await discardStage(staged.stageId);
      kept.delete(staged.stageId);
    }
    report();
  };

  if (sources?.length) {
    for (const source of sources) if (!checked.has(source.toLowerCase())) await check(source.trim());
    for (const name of unresolved()) {
      pending.delete(name);
      result.notFound.push(name);
    }
  }

  try {
    for (let name = sources?.length ? undefined : unresolved()[0]; name !== undefined; name = unresolved()[0]) {
      const hits = await search(name, waits, signal);
      for (const hit of hits) rank.set(hit.source.toLowerCase(), Math.max(rankOf(hit.source), hit.installs));
      for (const hit of hits) {
        if (!pending.has(name) || suggested.has(name)) break;
        if (checked.has(hit.source.toLowerCase()) || result.repositoriesChecked >= MAX_REPOSITORIES) continue;
        await check(hit.source);
      }
      // Searched and not in any candidate: give up on this one.
      if (pending.has(name) && !suggested.has(name)) {
        pending.delete(name);
        result.notFound.push(name);
      }
      report();
    }
  } catch (error) {
    if (!(error instanceof SearchLimited)) throw error;
    result.errors.push({ source: "skills.sh", message: error.message });
    result.notFound.push(...unresolved());
  }

  // A more installed repository seen in some search, never fetched because a fork claimed its
  // skills first: fetch it now so it can take them back.
  const lowestClaim = () => Math.min(...[...suggested.values()].map((value) => rankOf(value.source)));
  for (const [source] of [...rank].sort(([, a], [, b]) => b - a)) {
    if (!suggested.size || result.repositoriesChecked >= MAX_REPOSITORIES) break;
    if (checked.has(source) || rankOf(source) <= lowestClaim()) continue;
    await check(source);
  }

  // A skill only a fork still has (the original renamed or dropped it) came from the original.
  // Attribute it there when the original is a repository this run already confirmed.
  const confirmed = new Set([...result.linked.map((value) => value.source), ...[...suggested.values()].map((value) => value.source)].map((value) => value.toLowerCase()));
  const parents = new Map<string, string | undefined>();
  for (const value of suggested.values()) {
    const key = value.source.toLowerCase();
    stopIfCancelled(signal);
    if (!parents.has(key)) parents.set(key, await forkParent(value.source));
    const parent = parents.get(key);
    if (parent && confirmed.has(parent.toLowerCase())) {
      value.foundIn = value.source;
      value.source = parent;
    }
  }

  const affinity = new Map<string, number>();
  const credit = (source: string) => affinity.set(source, (affinity.get(source) ?? 0) + 1);
  for (const { source } of result.linked) credit(source);
  for (const value of suggested.values()) if (value.similarity >= LIKELY_SAME) credit(value.source);
  for (const [name, value] of suggested) {
    if (!pending.has(name)) continue;
    const confident = value.similarity >= LIKELY_SAME || (!value.upstreamName && (affinity.get(value.source) ?? 0) >= 3);
    result.suggestions.push({ name, ...value, confident });
  }
  result.notFound.sort();
  return result;
}

/**
 * Records a suggested source for skills whose content differs from it. The bucket copy stays as
 * it is; because its recorded hash is its own, the update check then offers the source's version.
 */
export async function linkSuggested(
  items: { name: string; stageId: string; upstreamName?: string; source?: string }[],
): Promise<{ name: string; ok: boolean; message?: string }[]> {
  const out = [];
  for (const { name, stageId, upstreamName, source } of items) {
    try {
      const lock = await readLock(stageId);
      const stageSource = (await readStageSource(stageId)) ?? "";
      // Found in a fork: keep the path inside it (same layout), but name the original as the source.
      const entry = lock[upstreamName ?? name];
      const provenance = sourceMeta(source && entry ? { ...entry, source } : entry, source ?? stageSource);
      if (!provenance.repo) throw new Error("The download does not say where it came from.");
      await recordSkillMeta(name, {
        ...provenance,
        hash: await computedHash(bucketSkillDir(name)),
        ...(upstreamName && upstreamName !== name ? { upstreamName } : {}),
      });
      out.push({ name, ok: true });
    } catch (error) {
      out.push({ name, ok: false, message: (error as Error).message });
    }
  }
  for (const stageId of new Set(items.map((item) => item.stageId))) await discardStage(stageId).catch(() => undefined);
  return out;
}
