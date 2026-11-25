import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  bucketCreate,
  bucketInfo,
  deployApply,
  deployPlan,
  deployToggle,
  deployToggleGroup,
  groupDelete,
  groupSave,
  groupsList,
  inboxCollect,
  matrixLoad,
  scopesList,
} from "../shared/rpc.ts";
import { bucketExists, createBucket, listBucketSkills, readDescription, readGroups } from "./bucket.ts";
import { deleteGroup, saveGroup, toggleGroupDeploy } from "./groups.ts";
import { bucketRoot } from "./paths.ts";
import { projectIdFor } from "./project-id.ts";
import { applyScope, collect, loadMatrix, planScope, toggleDeploy } from "./service.ts";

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

  server.handle(bucketCreate, async () => {
    await createBucket();
    return info();
  });

  server.handle(scopesList, async (_input, { paseo }) => {
    const { projects } = await paseo.projects.list();
    const out = [];
    for (const project of projects) {
      out.push({
        root: project.projectRootPath,
        name: project.projectCustomName || project.projectDisplayName,
        projectId: await projectIdFor(project.projectRootPath).catch(() => ""),
      });
    }
    return { projects: out.sort((a, b) => a.name.localeCompare(b.name)) };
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

  server.handle(inboxCollect, async ({ scope, items, adopt }) => ({ results: await collect(scope, items, adopt) }));
}
