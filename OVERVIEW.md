Skill Bucket keeps every agent skill you own in one folder, the bucket, and links them into the skill folders that coding agents read. You choose per skill or per group which folders get it, globally or per project, and the screen shows what is really on disk. The bucket can be backed up to a Git remote and restored on another PC.

## How it works

The screen has an install bar on top, the bucket on the left and one scope's deployment on the right: global, or a project picked from the scope menu. Drag a skill or a group from the bucket onto the deployment side, or press its arrow, to deploy it to the scope's default folders. Each deployed item shows a chip per folder with what is on disk there; press a chip to turn that folder on or off.

The bucket lives in `~/.skillbucket` and holds the original skill folders. Deploying a skill creates a directory junction (Windows) or symlink (macOS, Linux) in a target folder such as `~/.claude/skills` or a project's `.agents/skills`. Turning it off removes only that link. The plugin never deletes a folder it did not create.

Each target folder lists the harnesses that read it. Harnesses share folders, so a skill is turned on per folder, not per harness. After a change, harnesses that need a manual reload are named with their reload command.

Every state on screen comes from reading the disk again: deployed, off, waiting to be applied, broken link, or not managed by the bucket. Changes are shown as a preview first and the disk is scanned again after they run.

## Adding skills

- From a remote source: a GitHub `owner/repo`, a repository or subfolder URL, or a pinned tag or commit. The plugin runs the vercel-labs `skills` CLI (`npx skills@1.9.0`, telemetry off) into a temporary folder, shows each skill with its files that can run code, and copies only the ones you pick into the bucket. Several skills from one source can become a group. Requires Node.js 22.20 or later and `npx` on the daemon's PATH.
- From a local folder.
- From the inbox: skills that other tools installed, or that you wrote by hand, in the global folders or in any Paseo project, are listed there with where they were found. Collecting copies them into the bucket. Adopting also replaces every place they show up with a link to the bucket; real folders are moved to `~/.skillbucket/.local/adopted-backup` first. Skills that another system manages, such as Paseo's own skills and claude.ai synced skills, are left alone.

Skills with a recorded source can be checked for updates. Updating replaces the bucket copy, so every deployed link sees the new version.

## Groups

A group is a set of skills deployed together. One skill can be in several groups, and it stays deployed while any of them wants it. Turning on a group also deploys its subgroups.

- Source groups are made automatically from where skills came from: one per repository, with a subgroup for each folder inside it, such as `godot` and `unity` in a repository that keeps `skills/godot/…` and `skills/unity/…`. They follow imports and updates on their own.
- For skills whose source is unknown, fetch their repository again with the install bar. Skills whose content matches are linked to it without copying anything, and join its source group.
- Your own groups can mix skills from any source; a `/` in the name makes a subgroup, such as `my-game/ui`.

## Backup and restore

Backup and sync commits the bucket, rebases onto the remote and pushes, with your own Git and credentials. A conflict stops the sync without changing anything; you can resolve it with Git or take the remote's version, which saves this PC's state on a backup branch first. On a new PC, restore the bucket from the remote, then apply what the deploy pane shows as waiting.

## Projects and worktrees

Project deployments are stored in the bucket, keyed by the project's Git `origin` URL, so one sync backs up all of them. A project without a remote can be linked to its folder by hand. New worktrees created by Paseo get the project's links automatically. Links inside a project are listed in the repository's `.git/info/exclude` so they are not committed. The workspace Skills panel shows the same two panes for the current project.
