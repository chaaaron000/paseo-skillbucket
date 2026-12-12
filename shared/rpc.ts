import { defineRpc, type RpcOutput } from "@getpaseo/plugin";
import { z } from "zod";

export const scopeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("global") }),
  z.object({ kind: z.literal("project"), root: z.string().min(1) }),
]);
export type Scope = z.infer<typeof scopeSchema>;

/** What is on disk at `<target>/<name>`. */
export const ENTRY_KINDS = [
  "none",
  "link-bucket",
  "link-foreign",
  "link-broken",
  "copy-bucket",
  "copy-stale",
  "copy-drifted",
  "dir",
] as const;
export type EntryKind = (typeof ENTRY_KINDS)[number];

/**
 * deployed: wanted and matches the bucket (via link or up-to-date owned copy). off: not wanted, nothing there.
 * missing: wanted, nothing there. outdated: bucket updated or target switched mode (safe to update/replace).
 * drifted: an owned copy was edited on disk (protected from automatic overwrite/removal).
 * broken: a link whose target is gone. leftover: a bucket link or clean owned copy that is no longer wanted.
 * foreign: something the bucket does not own.
 */
export const CELL_STATES = ["deployed", "off", "missing", "outdated", "drifted", "broken", "leftover", "foreign"] as const;
export type CellState = (typeof CELL_STATES)[number];

const entrySchema = z.object({
  kind: z.enum(ENTRY_KINDS),
  path: z.string(),
  linkTarget: z.string().optional(),
});
export type EntryData = z.infer<typeof entrySchema>;

const cellSchema = z.object({
  targetId: z.string(),
  state: z.enum(CELL_STATES),
  desired: z.boolean(),
  /** The skill's own declaration asks for this cell (as opposed to only a group). */
  direct: z.boolean(),
  /** Groups that ask for this cell. */
  viaGroups: z.array(z.string()),
  entry: entrySchema,
});
export type CellData = z.infer<typeof cellSchema>;

const rowSchema = z.object({
  skill: z.string(),
  inBucket: z.boolean(),
  description: z.string().optional(),
  cells: z.array(cellSchema),
  /** Harnesses that read this skill through a deployed cell. */
  harnesses: z.array(z.string()),
  /** Harnesses that read it from more than one deployed cell. */
  duplicateHarnesses: z.array(z.string()),
});
export type RowData = z.infer<typeof rowSchema>;

const targetViewSchema = z.object({
  id: z.string(),
  path: z.string(),
  absPath: z.string(),
  harnesses: z.array(z.string()),
  exists: z.boolean(),
  mode: z.enum(["link", "copy"]),
  defaultMode: z.enum(["link", "copy"]).optional(),
});
export type TargetView = z.infer<typeof targetViewSchema>;

/** One skill found outside the bucket, with every place in this scope that shows it. */
const inboxItemSchema = z.object({
  name: z.string(),
  /** Where the content really lives; locations that resolve here are grouped. */
  source: z.string(),
  /** Every place the skill shows up, across scopes: the whole inbox covers global and every project. */
  locations: z.array(
    z.object({
      targetId: z.string(),
      path: z.string(),
      kind: z.enum(["link-foreign", "dir"]),
      scope: scopeSchema,
      /** "전역" or the project's name. */
      scopeLabel: z.string(),
    }),
  ),
  /** Compared with the bucket's skill of the same name. */
  bucketMatch: z.enum(["none", "same", "different"]),
  /** Other items carry the same name with different content (two versions lying around). */
  otherVersions: z.number(),
});
export type InboxItem = z.infer<typeof inboxItemSchema>;

/** A group's deployment in this scope, summarized per target. */
const groupViewSchema = z.object({
  /** Group id: a user group's name, or `src:<repo>[/<subgroup>]`. */
  name: z.string(),
  label: z.string(),
  kind: z.enum(["source", "user"]),
  parent: z.string().optional(),
  /** Members including every subgroup's. */
  skills: z.array(z.string()),
  cells: z.array(
    z.object({
      targetId: z.string(),
      /** The group's own declaration asks for this target. */
      desired: z.boolean(),
      /** Member skills that are deployed there, by any declaration. */
      deployed: z.number(),
    }),
  ),
});
export type GroupView = z.infer<typeof groupViewSchema>;

const externalSchema = z.object({ name: z.string(), targetId: z.string(), owner: z.string() });

const matrixSchema = z.object({
  scope: scopeSchema,
  /** Absolute folder relative target paths resolve against. */
  base: z.string(),
  /** Target ids a drop into this scope deploys to. */
  defaults: z.array(z.string()),
  targets: z.array(targetViewSchema),
  rows: z.array(rowSchema),
  groups: z.array(groupViewSchema),
  inbox: z.array(inboxItemSchema),
  external: z.array(externalSchema),
  /**
   * Disk actions waiting for "apply" over every deployable target of the scope, also the advanced
   * ones this view may not show.
   */
  pendingCount: z.number(),
  /** Wanted deployments that cannot be applied because something is in the way. */
  conflictCount: z.number(),
  scannedAt: z.string(),
});
export type MatrixData = z.infer<typeof matrixSchema>;
export type ExternalItem = z.infer<typeof externalSchema>;

const actionSchema = z.object({
  kind: z.enum(["create-link", "remove-link", "create-copy", "update-copy", "remove-copy"]),
  skill: z.string(),
  targetId: z.string(),
  path: z.string(),
});
export type ActionData = z.infer<typeof actionSchema>;

const conflictSchema = z.object({
  skill: z.string(),
  targetId: z.string(),
  path: z.string(),
  reason: z.enum(["occupied", "not-in-bucket", "broken-foreign", "drifted"]),
});
export type ConflictData = z.infer<typeof conflictSchema>;

const bucketInfoSchema = z.object({
  root: z.string(),
  exists: z.boolean(),
  skills: z.number(),
  groups: z.number(),
});
export type BucketInfo = z.infer<typeof bucketInfoSchema>;

export const bucketInfo = defineRpc({
  name: "skillbucket.bucket.info",
  input: z.object({}),
  output: bucketInfoSchema,
});

export const bucketCreate = defineRpc({
  name: "skillbucket.bucket.create",
  input: z.object({}),
  output: bucketInfoSchema,
});

export const scopesList = defineRpc({
  name: "skillbucket.scopes.list",
  input: z.object({}),
  output: z.object({
    projects: z.array(
      z.object({
        root: z.string(),
        name: z.string(),
        projectId: z.string(),
        /** The bucket holds deployments for this project. */
        declared: z.boolean(),
        /** Disk actions waiting for "apply", e.g. after restoring the bucket on a new PC. */
        pending: z.number(),
      }),
    ),
    /** Project deployments in the bucket that match no project Paseo knows on this PC. */
    orphans: z.array(z.object({ projectId: z.string(), display: z.string().optional() })),
  }),
});

export const projectLink = defineRpc({
  name: "skillbucket.projects.link",
  input: z.object({ projectId: z.string().min(1), root: z.string().min(1) }),
  output: z.object({ ok: z.literal(true) }),
});

const syncStatusSchema = z.object({
  isRepo: z.boolean(),
  remote: z.string().optional(),
  branch: z.string().optional(),
  changes: z.number(),
  ahead: z.number().optional(),
  behind: z.number().optional(),
  lastCommit: z.object({ hash: z.string(), subject: z.string(), date: z.string() }).optional(),
  lastSync: z.object({ at: z.string(), ok: z.boolean(), message: z.string() }).optional(),
});
export type SyncStatusData = z.infer<typeof syncStatusSchema>;

export const syncStatusRpc = defineRpc({
  name: "skillbucket.sync.status",
  input: z.object({}),
  output: syncStatusSchema,
});

export const githubAccountRpc = defineRpc({
  name: "skillbucket.sync.github-account",
  input: z.object({}),
  output: z.object({ owner: z.string() }),
});

export const syncSetRemote = defineRpc({
  name: "skillbucket.sync.set-remote",
  input: z.object({ url: z.string().min(1) }),
  output: syncStatusSchema,
});

export const syncRun = defineRpc({
  name: "skillbucket.sync.run",
  input: z.object({}),
  output: z.object({
    ok: z.boolean(),
    committed: z.boolean(),
    pulled: z.number(),
    pushed: z.boolean(),
    conflicts: z.array(z.string()),
    message: z.string(),
  }),
});

export const syncResetRemote = defineRpc({
  name: "skillbucket.sync.reset-to-remote",
  input: z.object({}),
  output: z.object({ backupBranch: z.string() }),
});

export const bucketRestore = defineRpc({
  name: "skillbucket.bucket.restore",
  input: z.object({ url: z.string().min(1) }),
  output: z.object({ ok: z.literal(true) }),
});

export const matrixLoad = defineRpc({
  name: "skillbucket.matrix.load",
  input: z.object({ scope: scopeSchema, advanced: z.boolean().optional() }),
  output: matrixSchema,
});

export const deployToggle = defineRpc({
  name: "skillbucket.deploy.toggle",
  input: z.object({ scope: scopeSchema, skill: z.string(), targetId: z.string(), on: z.boolean() }),
  output: z.object({ ok: z.literal(true) }),
});

export const deployPlan = defineRpc({
  name: "skillbucket.deploy.plan",
  input: z.object({ scope: scopeSchema, advanced: z.boolean().optional() }),
  output: z.object({ actions: z.array(actionSchema), conflicts: z.array(conflictSchema) }),
});

const deployApplyResultSchema = z.object({
  results: z.array(z.object({ action: actionSchema, ok: z.boolean(), error: z.string().optional() })),
  matrix: matrixSchema,
});
export type DeployApplyResult = z.infer<typeof deployApplyResultSchema>;

export const deployApply = defineRpc({
  name: "skillbucket.deploy.apply",
  input: z.object({ scope: scopeSchema, advanced: z.boolean().optional() }),
  output: deployApplyResultSchema,
});

export const inboxCollect = defineRpc({
  name: "skillbucket.inbox.collect",
  input: z.object({
    /** Each place to collect from, with the scope it lies in; scopes are handled one by one. */
    items: z.array(z.object({ scope: scopeSchema, targetId: z.string(), name: z.string() })).min(1),
    /**
     * copy: originals stay. adopt: each original becomes a bucket link. consolidate: bucket links
     * only in each scope's default folders, the skill cleared from every other folder there.
     */
    mode: z.enum(["copy", "adopt", "consolidate"]),
    /** Report what would happen without changing anything. */
    dryRun: z.boolean().optional(),
  }),
  output: z.object({
    results: z.array(
      z.object({
        name: z.string(),
        targetId: z.string(),
        scope: scopeSchema,
        status: z.enum(["imported", "already-in-bucket", "conflict", "adopted", "removed", "deployed", "skipped", "error"]),
        message: z.string().optional(),
      }),
    ),
  }),
});

export type CollectResult = RpcOutput<typeof inboxCollect>["results"][number];

export const groupsList = defineRpc({
  name: "skillbucket.groups.list",
  input: z.object({}),
  output: z.object({
    groups: z.array(
      z.object({
        name: z.string(),
        label: z.string(),
        kind: z.enum(["source", "user"]),
        parent: z.string().optional(),
        /** Skills listed on the group itself. */
        own: z.array(z.string()),
        /** Including subgroups. */
        skills: z.array(z.string()),
      }),
    ),
    skills: z.array(z.object({ name: z.string(), description: z.string().optional(), repo: z.string().optional() })),
  }),
});

export type GroupsData = RpcOutput<typeof groupsList>;
export type GroupEntry = GroupsData["groups"][number];
export type SkillEntry = GroupsData["skills"][number];

export const groupSave = defineRpc({
  name: "skillbucket.groups.save",
  input: z.object({ name: z.string().min(1), skills: z.array(z.string()), renameFrom: z.string().optional() }),
  output: z.object({ ok: z.literal(true) }),
});

export const groupDelete = defineRpc({
  name: "skillbucket.groups.delete",
  input: z.object({ name: z.string().min(1) }),
  output: z.object({ ok: z.literal(true) }),
});

export const deployToggleGroup = defineRpc({
  name: "skillbucket.deploy.toggle-group",
  input: z.object({ scope: scopeSchema, group: z.string(), targetId: z.string(), on: z.boolean() }),
  output: z.object({ ok: z.literal(true) }),
});

const stagedSchema = z.object({
  stageId: z.string(),
  source: z.string(),
  suggestedGroup: z.string().optional(),
  skills: z.array(
    z.object({
      name: z.string(),
      description: z.string().optional(),
      files: z.number(),
      scripts: z.array(z.string()),
      hash: z.string(),
      bucketMatch: z.enum(["none", "same", "different"]),
      skillPath: z.string().optional(),
      /** Source subgroup the skill lands in. */
      sub: z.string().optional(),
    }),
  ),
  /** Normalized repository; brought-in skills join its source group. */
  repo: z.string().optional(),
});
export type StagedData = z.infer<typeof stagedSchema>;

const commitResultSchema = z.object({
  name: z.string(),
  status: z.enum(["added", "updated", "linked", "same", "conflict", "error"]),
  message: z.string().optional(),
});

/**
 * Slow work (downloading a repository can take minutes) runs as a job: a start RPC answers with a
 * job id at once and the client polls, so no single RPC outlasts Paseo's RPC timeout.
 */
const jobStartedSchema = z.object({ jobId: z.string() });

function jobStateSchema<Result extends z.ZodType>(result: Result) {
  return z.discriminatedUnion("state", [
    z.object({ state: z.literal("running"), progress: z.object({ done: z.number(), total: z.number() }).optional() }),
    z.object({ state: z.literal("done"), result }),
    z.object({ state: z.literal("failed"), message: z.string() }),
  ]);
}

export const githubBackupStart = defineRpc({
  name: "skillbucket.sync.github-start",
  input: z.object({ owner: z.string().min(1), name: z.string().min(1).max(100) }),
  output: jobStartedSchema,
});

export const githubBackupPoll = defineRpc({
  name: "skillbucket.sync.github-poll",
  input: z.object({ jobId: z.string() }),
  output: jobStateSchema(z.string()),
});

/** Starts applying planned link/copy actions as a job so large copy batches never hit RPC timeout. */
export const deployApplyStart = defineRpc({
  name: "skillbucket.deploy.apply-start",
  input: z.object({ scope: scopeSchema, advanced: z.boolean().optional() }),
  output: jobStartedSchema,
});

export const deployApplyPoll = defineRpc({
  name: "skillbucket.deploy.apply-poll",
  input: z.object({ jobId: z.string() }),
  output: jobStateSchema(deployApplyResultSchema),
});

/** Stops a job and deletes what it downloaded. */
export const jobCancel = defineRpc({
  name: "skillbucket.job.cancel",
  input: z.object({ jobId: z.string() }),
  output: z.object({ ok: z.literal(true) }),
});

/** Starts fetching a source into a staging folder. */
export const importStart = defineRpc({
  name: "skillbucket.import.start",
  input: z.object({ kind: z.enum(["remote", "local"]), source: z.string().min(1) }),
  output: jobStartedSchema,
});

export const importPoll = defineRpc({
  name: "skillbucket.import.poll",
  input: z.object({ jobId: z.string() }),
  output: jobStateSchema(stagedSchema),
});

export const importCommit = defineRpc({
  name: "skillbucket.import.commit",
  input: z.object({
    stageId: z.string(),
    names: z.array(z.string()).min(1),
    /** Also add them to this user group. */
    group: z.string().optional(),
    /** Names whose different bucket copy may be replaced by the downloaded one. */
    replace: z.array(z.string()).optional(),
  }),
  output: z.object({ results: z.array(commitResultSchema) }),
});

export const importDiscard = defineRpc({
  name: "skillbucket.import.discard",
  input: z.object({ stageId: z.string() }),
  output: z.object({ ok: z.literal(true) }),
});

const updateCheckSchema = z.object({
  updates: z.array(z.object({ name: z.string(), source: z.string(), stageId: z.string(), locallyModified: z.boolean() })),
  errors: z.array(z.object({ source: z.string(), message: z.string() })),
});
export type UpdateCheckData = z.infer<typeof updateCheckSchema>;

/** Starts fetching every recorded source to compare it with the bucket; progress counts sources. */
export const updatesStart = defineRpc({
  name: "skillbucket.updates.start",
  input: z.object({}),
  output: jobStartedSchema,
});

export const updatesPoll = defineRpc({
  name: "skillbucket.updates.poll",
  input: z.object({ jobId: z.string() }),
  output: jobStateSchema(updateCheckSchema),
});

export const updatesApply = defineRpc({
  name: "skillbucket.updates.apply",
  input: z.object({ items: z.array(z.object({ stageId: z.string(), name: z.string() })).min(1) }),
  output: z.object({ results: z.array(commitResultSchema) }),
});

/** Skills found outside the bucket, in the global folders and every Paseo project at once. */
export const inboxLoad = defineRpc({
  name: "skillbucket.inbox.load",
  input: z.object({}),
  output: z.object({ items: z.array(inboxItemSchema), scannedAt: z.string() }),
});

/** New skills detected and pending disk actions in the global scope, for the sidebar badge. */
export const bucketAttention = defineRpc({
  name: "skillbucket.bucket.attention",
  input: z.object({}),
  output: z.object({ inbox: z.number(), pending: z.number() }),
});

const deployItemSchema = z
  .object({ skill: z.string().optional(), group: z.string().optional() })
  .refine((value) => Boolean(value.skill) !== Boolean(value.group), "Name exactly one skill or one group.");

/** Deploy a skill or a group to the scope's default targets (a drop on the deploy pane). */
export const deployAdd = defineRpc({
  name: "skillbucket.deploy.add",
  input: z.object({ scope: scopeSchema, item: deployItemSchema }),
  output: z.object({ ok: z.literal(true) }),
});

/** Take a skill's own or a group's deployment out of the scope. */
export const deployRemove = defineRpc({
  name: "skillbucket.deploy.remove",
  input: z.object({ scope: scopeSchema, item: deployItemSchema }),
  output: z.object({ ok: z.literal(true) }),
});

/** Take many skills and groups out of the scope at once (e.g. everything from one source). */
export const deployRemoveMany = defineRpc({
  name: "skillbucket.deploy.remove-many",
  input: z.object({ scope: scopeSchema, items: z.array(deployItemSchema).min(1) }),
  output: z.object({ ok: z.literal(true) }),
});

export const deploySetDefaults = defineRpc({
  name: "skillbucket.deploy.set-defaults",
  input: z.object({ scope: scopeSchema, targetIds: z.array(z.string()) }),
  output: z.object({ ok: z.literal(true) }),
});

/** Overrides how one target folder in this scope deploys skills: link (junction/symlink) or copy. */
export const deploySetTargetMode = defineRpc({
  name: "skillbucket.deploy.set-target-mode",
  input: z.object({ scope: scopeSchema, targetId: z.string(), mode: z.enum(["link", "copy"]) }),
  output: z.object({ ok: z.literal(true) }),
});

const discoverSchema = z.object({
  linked: z.array(z.object({ name: z.string(), source: z.string() })),
  suggestions: z.array(
    z.object({
      name: z.string(),
      source: z.string(),
      stageId: z.string(),
      /** Share of SKILL.md lines in common with the source's version (0..1). */
      similarity: z.number(),
      /** Set when the source has the skill under another name. */
      upstreamName: z.string().optional(),
      /** Similar content, or a repository already confirmed for several other skills. */
      confident: z.boolean(),
      /** The fork the skill was found in, when `source` is the repository it was forked from. */
      foundIn: z.string().optional(),
    }),
  ),
  notFound: z.array(z.string()),
  repositoriesChecked: z.number(),
  errors: z.array(z.object({ source: z.string(), message: z.string() })),
});
export type DiscoverData = z.infer<typeof discoverSchema>;

/**
 * Starts finding sources for bucket skills that have none, through the skills.sh directory: sends
 * the skill names there, fetches candidate repositories and links skills whose content matches.
 * A job, because searches wait out a rate limit and downloads are slow; progress counts skills.
 */
export const discoverStart = defineRpc({
  name: "skillbucket.sources.discover-start",
  input: z.object({
    names: z.array(z.string()).optional(),
    /** Check only these repositories (owner/repo or URL), without searching. */
    sources: z.array(z.string()).optional(),
  }),
  output: jobStartedSchema,
});

export const discoverPoll = defineRpc({
  name: "skillbucket.sources.discover-poll",
  input: z.object({ jobId: z.string() }),
  output: jobStateSchema(discoverSchema),
});

export const sourcesLink = defineRpc({
  name: "skillbucket.sources.link",
  input: z.object({
    items: z
      .array(z.object({ name: z.string(), stageId: z.string(), upstreamName: z.string().optional(), source: z.string().optional() }))
      .min(1),
  }),
  output: z.object({ results: z.array(z.object({ name: z.string(), ok: z.boolean(), message: z.string().optional() })) }),
});

/**
 * Takes skills out of the bucket (all of them when `names` is absent). Skills still deployed
 * through a bucket link anywhere are kept and reported. Removed folders go to `.local/removed`.
 */
export const bucketRemove = defineRpc({
  name: "skillbucket.bucket.remove",
  input: z.object({ names: z.array(z.string()).optional(), dryRun: z.boolean().optional() }),
  output: z.object({
    results: z.array(
      z.object({
        name: z.string(),
        status: z.enum(["removed", "in-use", "missing", "error"]),
        usedAt: z.array(z.string()).optional(),
        message: z.string().optional(),
      }),
    ),
  }),
});
