import type { PluginServerContext } from "@getpaseo/plugin/server";
import { bucketExists } from "./server/bucket.ts";
import { disposeDownloader } from "./server/importer.ts";
import { registerRpcs } from "./server/rpc.ts";
import { applyScope } from "./server/service.ts";

export default function contribute(server: PluginServerContext) {
  registerRpcs(server);

  // A new worktree has none of the project's deployed links. Paseo waits for this hook, and a
  // throw would cancel the worktree, so failures are only logged; the next scan shows them.
  const removeHook = server.addHook("worktree.create.after", async ({ worktree }) => {
    if (!bucketExists()) return;
    try {
      const results = await applyScope({ kind: "project", root: worktree.path }, worktree.sourceCheckout);
      const failed = results.filter((result) => !result.ok);
      if (failed.length) console.error("[skillbucket] worktree deployment had failures:", failed);
    } catch (error) {
      console.error("[skillbucket] could not deploy skills into the new worktree:", error);
    }
  });

  return async () => {
    removeHook();
    await disposeDownloader();
  };
}
