import type { PluginServerContext } from "@getpaseo/plugin/server";

type PaseoApi = Parameters<Parameters<PluginServerContext["handle"]>[1]>[1]["paseo"];
import {
  bucketAttention,
  bucketRemove,
  bucketCreate,
  bucketInfo,
  deployAdd,
  deployApply,
  deployApplyPoll,
  deployApplyStart,
  deployRemove,
  deployRemoveMany,
  deploySetDefaults,
  deploySetTargetMode,
  deployPlan,
  deployToggle,
  deployToggleGroup,
  discoverPoll,
  discoverStart,
  githubAccountRpc,
  githubBackupPoll,
  githubBackupStart,
  groupDelete,
  groupSave,
  groupsList,
  bucketRestore,
  importCommit,
  importDiscard,
  importPoll,
  importStart,
  jobCancel,
  updatesApply,
  updatesPoll,
  updatesStart,
  inboxCollect,
  inboxLoad,
  matrixLoad,
  projectLink,
  scopesList,
  sourcesLink,
  syncResetRemote,
  syncRun,
  syncSetRemote,
  syncStatusRpc,
} from "../shared/rpc.ts";
import { existsSync } from "node:fs";
import {
  allDeployFiles,
  bucketExists,
  createBucket,
  listBucketSkills,
  projectDeployFile,
  readDeployFile,
  readDescription,
  readGroups,
  readSkillMeta,
} from "./bucket.ts";
import { discardDiscoverStages, discoverSources, linkSuggested, type DiscoverResult } from "./discover.ts";
import { githubAccount } from "./github.ts";
import { bucketFolders, removeFromBucket } from "./remove.ts";
import { deleteGroup, loadGroupDefs, saveGroup, toggleGroupDeploy } from "./groups.ts";
import { checkUpdates, commitStage, discardStage, discardUpdateStages, stageLocal, stageRemote, type Staged, type UpdateCheck } from "./importer.ts";
import { cancelJob, pollJob, startJob } from "./jobs.ts";
import { bucketRoot } from "./paths.ts";
import { linkProject, projectIdFor } from "./project-id.ts";
import { backupToGitHub, resetToRemote, restore, setRemote, sync, syncStatus, withGitLock } from "./sync.ts";
import {
  addToScope,
  applyScope,
  attention,
  collectAcross,
  inboxAcross,
  type LabeledScope,
  loadMatrix,
  planScope,
  removeFromScope,
  removeManyFromScope,
  setDefaultTargets,
  setTargetMode,
  toggleDeploy,
} from "./service.ts";

/** Global plus every Paseo project whose folder exists, labeled for display. */
async function allScopes(paseo: PaseoApi): Promise<LabeledScope[]> {
  const { projects } = await paseo.projects.list();
  return [
    { scope: { kind: "global" }, label: "전역" },
    ...projects
      .filter((project) => existsSync(project.projectRootPath))
      .map((project) => ({
        scope: { kind: "project" as const, root: project.projectRootPath },
        label: project.projectCustomName || project.projectDisplayName,
      })),
  ];
}

async function info() {
  return {
    root: bucketRoot(),
    exists: bucketExists(),
    skills: (await listBucketSkills()).length,
    groups: Object.keys(await readGroups()).length,
  };
}

export function registerRpcs(server: PluginServerContext): void {
  server.handle(bucketInfo, info);

  server.handle(bucketAttention, () => attention());

  server.handle(inboxLoad, async (_input, { paseo }) => ({
    items: await inboxAcross(await allScopes(paseo)),
    scannedAt: new Date().toISOString(),
  }));

  server.handle(bucketRemove, async ({ names, dryRun }, { paseo }) => ({
    results: await removeFromBucket(names ?? (await bucketFolders()), await allScopes(paseo), dryRun),
  }));

  server.handle(bucketCreate, async () => {
    await createBucket();
    return info();
  });

  server.handle(scopesList, async (_input, { paseo }) => {
    const { projects } = await paseo.projects.list();
    const out = [];
    const matched = new Set<string>();
    for (const project of projects) {
      const root = project.projectRootPath;
      if (!existsSync(root)) continue;
      const projectId = await projectIdFor(root).catch(() => "");
      const declared = projectId !== "" && existsSync(projectDeployFile(projectId));
      if (declared) matched.add(projectId);
      // A project restored from the bucket shows how much is waiting to be applied.
      const pending = declared ? await planScope({ kind: "project", root }).then((plan) => plan.actions.length, () => 0) : 0;
      out.push({ root, name: project.projectCustomName || project.projectDisplayName, projectId, declared, pending });
    }
    const orphans = [];
    for (const file of (await allDeployFiles()).slice(1)) {
      const data = await readDeployFile(file).catch(() => undefined);
      if (data?.project && !matched.has(data.project.id) && data.deploy.length) {
        orphans.push({ projectId: data.project.id, display: data.project.display });
      }
    }
    return { projects: out.sort((a, b) => a.name.localeCompare(b.name)), orphans };
  });

  server.handle(projectLink, async ({ projectId, root }) => {
    if (!existsSync(root)) throw new Error(`Folder does not exist: ${root}`);
    await linkProject(projectId, root);
    return { ok: true as const };
  });

  server.handle(syncStatusRpc, () => syncStatus());

  server.handle(githubAccountRpc, async () => ({ owner: await githubAccount() }));
  server.handle(githubBackupStart, ({ owner, name }) => ({
    jobId: startJob("github-backup", () => withGitLock(() => backupToGitHub(owner, name))),
  }));
  server.handle(githubBackupPoll, ({ jobId }) => pollJob<string>("github-backup", jobId));

  server.handle(syncSetRemote, async ({ url }) => {
    await withGitLock(() => setRemote(url));
    return syncStatus();
  });

  server.handle(syncRun, () => withGitLock(sync));

  server.handle(syncResetRemote, () => withGitLock(resetToRemote));

  server.handle(bucketRestore, async ({ url }) => {
    await withGitLock(() => restore(url));
    return { ok: true as const };
  });

  server.handle(matrixLoad, ({ scope, advanced }) => loadMatrix(scope, advanced));

  server.handle(deployToggle, async ({ scope, skill, targetId, on }) => {
    await toggleDeploy(scope, skill, targetId, on);
    return { ok: true as const };
  });

  server.handle(deployAdd, async ({ scope, item }) => {
    await addToScope(scope, item);
    return { ok: true as const };
  });

  server.handle(deployRemove, async ({ scope, item }) => {
    await removeFromScope(scope, item);
    return { ok: true as const };
  });

  server.handle(deployRemoveMany, async ({ scope, items }) => {
    await removeManyFromScope(scope, items);
    return { ok: true as const };
  });

  server.handle(deploySetDefaults, async ({ scope, targetIds }) => {
    await setDefaultTargets(scope, targetIds);
    return { ok: true as const };
  });

  server.handle(deploySetTargetMode, async ({ scope, targetId, mode }) => {
    await setTargetMode(scope, targetId, mode);
    return { ok: true as const };
  });

  server.handle(deployPlan, async ({ scope }) => {
    const { actions, conflicts } = await planScope(scope);
    return { actions, conflicts };
  });

  server.handle(deployApply, async ({ scope, advanced }) => {
    const results = await applyScope(scope);
    return { results, matrix: await loadMatrix(scope, advanced) };
  });

  server.handle(deployApplyStart, ({ scope, advanced }) => ({
    jobId: startJob("apply", async ({ progress }) => {
      const results = await applyScope(scope, undefined, { onProgress: (done, total) => progress({ done, total }) });
      return { results, matrix: await loadMatrix(scope, advanced) };
    }),
  }));

  server.handle(deployApplyPoll, ({ jobId }) => pollJob("apply", jobId));

  server.handle(groupsList, async () => {
    const names = await listBucketSkills();
    const { defs, members } = await loadGroupDefs(names);
    const meta = await readSkillMeta();
    const skills = [];
    for (const name of names) skills.push({ name, description: await readDescription(name), repo: meta[name]?.repo });
    return {
      groups: defs.map((def) => ({
        name: def.id,
        label: def.label,
        kind: def.kind,
        parent: def.parent,
        own: def.own,
        skills: members[def.id] ?? [],
      })),
      skills,
    };
  });

  server.handle(groupSave, async ({ name, skills, renameFrom }) => {
    await saveGroup(name, skills, renameFrom);
    return { ok: true as const };
  });

  server.handle(groupDelete, async ({ name }) => {
    await deleteGroup(name);
    return { ok: true as const };
  });

  server.handle(deployToggleGroup, async ({ scope, group, targetId, on }) => {
    await toggleGroupDeploy(scope, group, targetId, on);
    return { ok: true as const };
  });

  server.handle(importStart, ({ kind, source }) => ({
    jobId: startJob<Staged>(
      "import",
      ({ signal }) => (kind === "remote" ? stageRemote(source, signal) : stageLocal(source)),
      (staged) => discardStage(staged.stageId),
    ),
  }));

  server.handle(importPoll, ({ jobId }) => pollJob<Staged>("import", jobId));

  server.handle(jobCancel, ({ jobId }) => {
    cancelJob(jobId);
    return { ok: true as const };
  });

  server.handle(importCommit, async ({ stageId, names, group, replace }) => ({
    results: await commitStage(stageId, names, { group: group?.trim() || undefined, replace }),
  }));

  server.handle(importDiscard, async ({ stageId }) => {
    await discardStage(stageId);
    return { ok: true as const };
  });

  server.handle(updatesStart, () => ({
    jobId: startJob<UpdateCheck>("updates", ({ signal, progress }) => checkUpdates({ signal, progress }), discardUpdateStages),
  }));

  server.handle(updatesPoll, ({ jobId }) => pollJob<UpdateCheck>("updates", jobId));

  server.handle(discoverStart, ({ names, sources }) => ({
    jobId: startJob<DiscoverResult>(
      "discover",
      ({ signal, progress }) => discoverSources(names, sources, { signal, progress }),
      discardDiscoverStages,
    ),
  }));

  server.handle(discoverPoll, ({ jobId }) => pollJob<DiscoverResult>("discover", jobId));

  server.handle(sourcesLink, async ({ items }) => ({ results: await linkSuggested(items) }));

  server.handle(updatesApply, async ({ items }) => {
    const byStage = new Map<string, string[]>();
    for (const { stageId, name } of items) byStage.set(stageId, [...(byStage.get(stageId) ?? []), name]);
    const results = [];
    for (const [stageId, names] of byStage) results.push(...(await commitStage(stageId, names, { replace: names, keepStage: true })));
    return { results };
  });

  server.handle(inboxCollect, async ({ items, mode, dryRun }) => ({ results: await collectAcross(items, mode, dryRun) }));
}
