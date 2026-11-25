Skill Bucket keeps every agent skill you own in one folder, the bucket, and links them into the skill folders that coding agents read. You choose per skill which folders get it, globally or per project, and the screen shows what is really on disk.

## How it works

The bucket lives in `~/.skillbucket` and holds the original skill folders. Deploying a skill creates a directory junction (Windows) or symlink (macOS, Linux) in a target folder such as `~/.claude/skills` or a project's `.agents/skills`. Turning it off removes only that link. The plugin never deletes a folder it did not create.

Each target folder lists the harnesses that read it. Harnesses share folders, so a skill is turned on per folder, not per harness.

Every state on screen comes from reading the disk again: deployed, off, pending, broken link, or not managed by the bucket. Changes are shown as a preview first and the disk is scanned again after they run.

## Inbox

Skills installed by other tools, or written by hand, show up in the inbox. Collecting copies them into the bucket. Adopting also replaces the original with a link to the bucket; real folders are moved to `~/.skillbucket/.local/adopted-backup` first. Skills that another system manages, such as Paseo's own skills and claude.ai synced skills, are left alone.

## Projects and worktrees

Project deployments are stored in the bucket, keyed by the project's Git `origin` URL. New worktrees created by Paseo get the project's links automatically. Links inside a project are listed in the repository's `.git/info/exclude` so they are not committed.
