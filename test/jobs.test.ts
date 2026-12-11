import assert from "node:assert/strict";
import { test } from "node:test";
import { UNCOLLECTED_TTL_MS, cancelJob, pollJob, startJob, sweepJobsForTest } from "../server/jobs.ts";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

test("a job answers running with progress, then hands its result out once", async () => {
  const gate = deferred<string>();
  const id = startJob("demo", async ({ progress }) => {
    progress({ done: 1, total: 3 });
    return gate.promise;
  });
  assert.deepEqual(pollJob("demo", id), { state: "running", progress: { done: 1, total: 3 } });
  gate.resolve("fetched");
  await settle();
  assert.deepEqual(pollJob("demo", id), { state: "done", result: "fetched" });
  assert.throws(() => pollJob("demo", id), /no longer known/);
});

test("a failure is reported with its message", async () => {
  const id = startJob("demo", async () => {
    throw new Error("skills CLI exited with 1");
  });
  await settle();
  assert.deepEqual(pollJob("demo", id), { state: "failed", message: "skills CLI exited with 1" });
});

test("a job of another kind is not handed out", () => {
  const id = startJob("import", () => new Promise(() => undefined));
  assert.throws(() => pollJob("updates", id), /no longer known/);
  cancelJob(id);
});

test("cancelling aborts the work and cleans up what it still produced", async () => {
  const cleaned: string[] = [];
  const gate = deferred<string>();
  let aborted = false;
  const id = startJob(
    "demo",
    async ({ signal }) => {
      signal.addEventListener("abort", () => (aborted = true));
      return gate.promise;
    },
    async (result) => void cleaned.push(result),
  );
  cancelJob(id);
  assert.ok(aborted);
  gate.resolve("stage-1");
  await settle();
  assert.deepEqual(cleaned, ["stage-1"]);
  assert.throws(() => pollJob("demo", id), /no longer known/);
});

test("cancelling a finished, uncollected job cleans up its result", async () => {
  const cleaned: string[] = [];
  const id = startJob("demo", async () => "stage-2", async (result) => void cleaned.push(result));
  await settle();
  cancelJob(id);
  await settle();
  assert.deepEqual(cleaned, ["stage-2"]);
});

test("a result nobody collects is dropped and cleaned up after a while", async () => {
  const cleaned: string[] = [];
  const id = startJob("demo", async () => "stage-3", async (result) => void cleaned.push(result));
  await settle();
  sweepJobsForTest(UNCOLLECTED_TTL_MS - 1000);
  assert.deepEqual(cleaned, []);
  sweepJobsForTest(UNCOLLECTED_TTL_MS + 1000);
  await settle();
  assert.deepEqual(cleaned, ["stage-3"]);
  assert.throws(() => pollJob("demo", id), /no longer known/);
});
