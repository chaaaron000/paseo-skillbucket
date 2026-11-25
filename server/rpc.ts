import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  bucketAttention,
  bucketCreate,
  bucketInfo,
  deployApply,
  deployPlan,
  deployToggle,
  deployToggleGroup,
  groupDelete,
  groupSave,
  groupsList,
  bucketRestore,
  importCommit,
  importDiscard,
  importStage,
  updatesApply,
  updatesCheck,
  inboxCollect,
  matrixLoad,
  projectLink,
  scopesList,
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
} from "./bucket.ts";
import { deleteGroup, saveGroup, toggleGroupDeploy } from "./groups.ts";
import { checkUpdates, commitStage, discardStage, stageLocal, stageRemote } from "./importer.ts";
import { bucketRoot } from "./paths.ts";
import { linkProject, projectIdFor } from "./project-id.ts";
import { resetToRemote, restore, setRemote, sync, syncStatus } from "./sync.ts";
import { applyScope, attention, collect, loadMatrix, planScope, toggleDeploy } from "./service.ts";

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

  server.handle(syncSetRemote, async ({ url }) => {
    await setRemote(url);
    return syncStatus();
  });

  server.handle(syncRun, () => sync());

  server.handle(syncResetRemote, () => resetToRemote());

  server.handle(bucketRestore, async ({ url }) => {
    await restore(url);
    return { ok: true as const };
  });

  server.handle(matrixLoad, ({ scope, advanced }) => loadMatrix(scope, advanced));

  server.handle(deployToggle, async ({ scope, skill, targetId, on }) => {
    await toggleDeploy(scope, skill, targetId, on);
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

  server.handle(groupsList, async () => {
    const groups = await readGroups();
    const skills = [];
    for (const name of await listBucketSkills()) skills.push({ name, description: await readDescription(name) });
    return { groups: Object.entries(groups).map(([name, members]) => ({ name, skills: members })), skills };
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

  server.handle(importStage, ({ kind, source }) => (kind === "remote" ? stageRemote(source) : stageLocal(source)));

  server.handle(importCommit, async ({ stageId, names, group }) => ({
    results: await commitStage(stageId, names, group?.trim() || undefined),
  }));

  server.handle(importDiscard, async ({ stageId }) => {
    await discardStage(stageId);
    return { ok: true as const };
  });

  server.handle(updatesCheck, () => checkUpdates());

  server.handle(updatesApply, async ({ items }) => {
    const byStage = new Map<string, string[]>();
    for (const { stageId, name } of items) byStage.set(stageId, [...(byStage.get(stageId) ?? []), name]);
    const results = [];
    for (const [stageId, names] of byStage) results.push(...(await commitStage(stageId, names, undefined, true)));
    return { results };
  });

  server.handle(inboxCollect, async ({ scope, items, adopt }) => ({ results: await collect(scope, items, adopt) }));
}
