/**
 * Local ledger of copied skill folders (`.local/ledger.json`). Links prove ownership through their
 * target; copies have no link target, so this file records which real folders the bucket created
 * and their content hash at copy time so local edits are never overwritten or deleted.
 */
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { localDir } from "./paths.ts";

export interface LedgerEntry {
  skill: string;
  targetId: string;
  /** `computedHash` of the copied folder when the bucket wrote it. */
  hash: string;
  copiedAt: string;
}

export interface LedgerData {
  version: 1;
  entries: Record<string, LedgerEntry>;
}

export function ledgerFile(): string {
  return path.join(localDir(), "ledger.json");
}

/** Normalized absolute path used as the ledger key (case-insensitive on Windows). */
export function ledgerKey(entryPath: string): string {
  const resolved = path.resolve(entryPath);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

export function emptyLedger(): LedgerData {
  return { version: 1, entries: {} };
}

export async function readLedger(): Promise<LedgerData> {
  const file = ledgerFile();
  if (!existsSync(file)) return emptyLedger();
  const raw = await readFile(file, "utf8");
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(`${file} is not valid JSON: ${(error as Error).message}`);
  }
  const obj = parsed as { version?: unknown; entries?: unknown };
  if (!obj || typeof obj !== "object" || !obj.entries || typeof obj.entries !== "object") {
    throw new Error(`${file} has an unexpected ledger format.`);
  }
  return { version: 1, entries: { ...(obj.entries as Record<string, LedgerEntry>) } };
}

/** Writes atomically via a temp file so a crash never leaves a half-written ledger. */
export async function writeLedger(data: LedgerData): Promise<void> {
  const file = ledgerFile();
  await mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(temp, `${JSON.stringify(data, null, 2)}\n`);
  await rename(temp, file);
}

export function getLedgerEntry(data: LedgerData, entryPath: string): LedgerEntry | undefined {
  return data.entries[ledgerKey(entryPath)];
}

export async function recordCopy(entryPath: string, info: Omit<LedgerEntry, "copiedAt">): Promise<LedgerEntry> {
  const data = await readLedger();
  const entry: LedgerEntry = { ...info, copiedAt: new Date().toISOString() };
  data.entries[ledgerKey(entryPath)] = entry;
  await writeLedger(data);
  return entry;
}

export async function forgetCopy(entryPath: string): Promise<void> {
  const data = await readLedger();
  const key = ledgerKey(entryPath);
  if (!(key in data.entries)) return;
  delete data.entries[key];
  await writeLedger(data);
}

/** Drops ledger entries whose folders no longer exist on disk (e.g. removed worktrees). */
export async function pruneLedger(): Promise<number> {
  const file = ledgerFile();
  if (!existsSync(file)) return 0;
  const data = await readLedger();
  let removed = 0;
  for (const key of Object.keys(data.entries)) {
    if (!existsSync(key)) {
      delete data.entries[key];
      removed++;
    }
  }
  if (removed > 0) await writeLedger(data);
  return removed;
}
