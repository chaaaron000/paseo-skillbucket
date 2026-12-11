import { useRpc } from "@getpaseo/plugin/client";
import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { jobCancel } from "../shared/rpc.ts";

export interface JobProgress {
  done: number;
  total: number;
}

export type JobStateData<Result> =
  | { state: "running"; progress?: JobProgress }
  | { state: "done"; result: Result }
  | { state: "failed"; message: string };

type Outcome<Result = unknown> = { ok: true; result: Result } | { ok: false; message: string };

interface Entry<Meta = unknown> {
  jobId?: string;
  startedAt: number;
  meta: Meta;
  progress?: JobProgress;
  outcome?: Outcome;
  /** Set once a poll loop is running for this entry, so a remount does not start a second one. */
  polling?: boolean;
}

/**
 * Jobs in flight, kept outside the components for as long as the app runs: leaving the screen or
 * closing a dialog does not lose a download; coming back picks up where it is.
 */
const entries = new Map<string, Entry>();
const listeners = new Map<string, Set<() => void>>();

function notify(key: string): void {
  for (const listener of listeners.get(key) ?? []) listener();
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Runs a server job (a start RPC gives a job id, a poll RPC its state) under `key`. `onDone` and `onFailed` run in
 * whichever component instance is mounted when the outcome is delivered.
 */
export function useJob<Input, Result, Meta = undefined>(
  key: string,
  start: (input: Input) => Promise<{ jobId: string }>,
  poll: (input: { jobId: string }) => Promise<JobStateData<Result>>,
  handlers: {
    onDone(result: Result, meta: Meta): void;
    onFailed(message: string): void;
    /** Throws away a result that arrived after the job was cancelled. */
    discard?(result: Result): void;
  },
) {
  const cancelRpc = useRpc(jobCancel);
  const [, rerender] = useReducer((count: number) => count + 1, 0);
  const [now, setNow] = useState(Date.now());
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;
  const entry = entries.get(key) as Entry<Meta> | undefined;

  useEffect(() => {
    const set = listeners.get(key) ?? new Set();
    set.add(rerender);
    listeners.set(key, set);
    return () => void set.delete(rerender);
  }, [key]);

  const deliver = useCallback(() => {
    const current = entries.get(key) as Entry<Meta> | undefined;
    if (!current?.outcome) return;
    entries.delete(key);
    notify(key);
    if (current.outcome.ok) handlersRef.current.onDone(current.outcome.result as Result, current.meta);
    else handlersRef.current.onFailed(current.outcome.message);
  }, [key]);

  // A finished outcome waiting from an earlier visit is delivered on mount and whenever one lands.
  useEffect(() => {
    if (entry?.outcome && listeners.get(key)?.size) deliver();
  });

  const pollLoop = useCallback(
    async (mine: Entry<Meta>) => {
      mine.polling = true;
      try {
        for (let delay = 400; ; delay = Math.min(delay * 1.5, 1500)) {
          await sleep(delay);
          if (entries.get(key) !== mine || !mine.jobId) return;
          const state = await poll({ jobId: mine.jobId });
          if (entries.get(key) !== mine) {
            // Cancelled while this poll was in flight; the result is nobody's now.
            if (state.state === "done") handlersRef.current.discard?.(state.result);
            return;
          }
          if (state.state === "running") {
            mine.progress = state.progress;
            notify(key);
            continue;
          }
          mine.outcome = state.state === "done" ? { ok: true, result: state.result } : { ok: false, message: state.message };
          notify(key);
          return;
        }
      } catch (error) {
        if (entries.get(key) !== mine) return;
        mine.outcome = { ok: false, message: error instanceof Error ? error.message : String(error) };
        notify(key);
      } finally {
        mine.polling = false;
      }
    },
    [key, poll],
  );

  // Resume polling a job started on an earlier visit.
  useEffect(() => {
    if (entry?.jobId && !entry.outcome && !entry.polling) void pollLoop(entry);
  }, [entry, pollLoop]);

  const running = Boolean(entry && !entry.outcome);
  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running]);

  const run = useCallback(
    async (input: Input, meta: Meta) => {
      if (entries.get(key) && !entries.get(key)!.outcome) return;
      const mine: Entry<Meta> = { startedAt: Date.now(), meta };
      entries.set(key, mine as Entry);
      notify(key);
      try {
        const { jobId } = await start(input);
        if (entries.get(key) !== mine) {
          void cancelRpc({ jobId }).catch(() => undefined);
          return;
        }
        mine.jobId = jobId;
        notify(key);
        await pollLoop(mine);
      } catch (error) {
        if (entries.get(key) !== mine) return;
        mine.outcome = { ok: false, message: error instanceof Error ? error.message : String(error) };
        notify(key);
      }
    },
    [key, start, cancelRpc, pollLoop],
  );

  const cancel = useCallback(() => {
    const current = entries.get(key);
    if (!current) return;
    entries.delete(key);
    notify(key);
    if (current.jobId) void cancelRpc({ jobId: current.jobId }).catch(() => undefined);
  }, [key, cancelRpc]);

  return {
    run,
    cancel,
    running,
    progress: running ? entry?.progress : undefined,
    elapsedSeconds: running && entry ? Math.max(0, Math.floor((now - entry.startedAt) / 1000)) : 0,
  };
}

/** `0초`, `42초`, `3분 5초`. */
export function formatElapsed(seconds: number): string {
  return seconds < 60 ? `${seconds}초` : `${Math.floor(seconds / 60)}분 ${seconds % 60}초`;
}
