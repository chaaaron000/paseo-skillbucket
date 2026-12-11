/**
 * Work that outlasts one plugin RPC. Paseo stops waiting on an RPC long before a large repository
 * finishes downloading, so slow work starts here, answers with a job id at once, and the client
 * polls for the result with short RPCs. A result is handed out once; one nobody collects is
 * cleaned up (its staged downloads deleted) after a while.
 */
import { randomBytes } from "node:crypto";

export interface JobProgress {
  done: number;
  total: number;
}

export interface JobContext {
  signal: AbortSignal;
  progress(progress: JobProgress): void;
}

export type JobState<T> =
  | { state: "running"; progress?: JobProgress }
  | { state: "done"; result: T }
  | { state: "failed"; message: string };

interface Job {
  kind: string;
  controller: AbortController;
  progress?: JobProgress;
  outcome?: { ok: true; result: unknown } | { ok: false; message: string };
  finishedAt?: number;
  cleanup?: (result: never) => Promise<void>;
}

/** How long a finished job waits to be collected before it is dropped and cleaned up. */
export const UNCOLLECTED_TTL_MS = 30 * 60 * 1000;

const jobs = new Map<string, Job>();

export function startJob<T>(kind: string, run: (context: JobContext) => Promise<T>, cleanup?: (result: T) => Promise<void>): string {
  sweep();
  const id = `${Date.now().toString(36)}-${randomBytes(4).toString("hex")}`;
  const controller = new AbortController();
  const job: Job = { kind, controller, cleanup: cleanup as Job["cleanup"] };
  jobs.set(id, job);
  const context: JobContext = { signal: controller.signal, progress: (progress) => (job.progress = progress) };
  run(context).then(
    (result) => finish(id, job, { ok: true, result }),
    (error: unknown) => finish(id, job, { ok: false, message: error instanceof Error ? error.message : String(error) }),
  );
  return id;
}

function finish(id: string, job: Job, outcome: NonNullable<Job["outcome"]>): void {
  if (job.controller.signal.aborted) {
    // Cancelled: nobody will collect it; whatever it still produced is thrown away.
    jobs.delete(id);
    if (outcome.ok) void discardResult(job, outcome.result);
    return;
  }
  job.outcome = outcome;
  job.finishedAt = Date.now();
}

/** The job's state; a finished job is handed out once and then forgotten. */
export function pollJob<T>(kind: string, id: string): JobState<T> {
  sweep();
  const job = jobs.get(id);
  if (!job || job.kind !== kind) throw new Error("This job is no longer known (the plugin may have restarted). Try again.");
  if (!job.outcome) return job.progress ? { state: "running", progress: job.progress } : { state: "running" };
  jobs.delete(id);
  return job.outcome.ok ? { state: "done", result: job.outcome.result as T } : { state: "failed", message: job.outcome.message };
}

/** Stops a job; anything it already produced is cleaned up. Unknown ids are ignored. */
export function cancelJob(id: string): void {
  const job = jobs.get(id);
  if (!job) return;
  if (job.outcome) {
    jobs.delete(id);
    if (job.outcome.ok) void discardResult(job, job.outcome.result);
    return;
  }
  job.controller.abort();
}

function sweep(now = Date.now()): void {
  for (const [id, job] of jobs) {
    if (!job.outcome || now - (job.finishedAt ?? now) < UNCOLLECTED_TTL_MS) continue;
    jobs.delete(id);
    if (job.outcome.ok) void discardResult(job, job.outcome.result);
  }
}

async function discardResult(job: Job, result: unknown): Promise<void> {
  await job.cleanup?.(result as never).catch(() => undefined);
}

/** For tests: drop finished jobs as if `ms` had passed. */
export function sweepJobsForTest(ms: number): void {
  sweep(Date.now() + ms);
}
