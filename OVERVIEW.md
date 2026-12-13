Skill Bucket keeps coding-agent skills in one folder and deploys them to global or project skill folders. You can group skills, compare deployments with the files on disk and back up the bucket to a Git remote.

## How it works

Open Skill Bucket to create a bucket in `~/.skillbucket` or restore one from Git. On the [deployment screen (Korean UI)](https://github.com/chaaaron000/paseo-skillbucket/blob/main/assets/deployment.ko.png), choose a skill or group on the left and a deployment scope on the right. Each folder shows which agents read it and whether its contents match the bucket. The Skills panel in a workspace uses that project's scope.

The plugin can deploy a junction on Windows, a symlink on macOS or Linux, or a copy for tools that need real folders. Changes to the bucket appear immediately through links. Copies are compared with their last deployed hashes so you can spot local edits before refreshing them. New worktrees created in Paseo receive the project's saved deployments automatically.

## Setup

Use Paseo 0.17.4 or later with npm available on the daemon host. Installation uses the committed lockfile to install the TOML parser with lifecycle scripts disabled. Remote downloads require Node.js 22.20 or later and npm. Git handles backups, restores and project identification. Creating a private GitHub repository also requires GitHub CLI signed in on the host. The initial setup screen supports English and Korean. Most other controls are in Korean.

## Files and network access

- The sidebar scans global skill folders. The inbox also scans registered projects and can import skills from other tools. Adopting a skill moves original folders to `~/.skillbucket/.local/adopted-backup` and replaces them with links. Removing a deployment or a bucket skill can change multiple folders. Review the affected paths before applying.
- The bucket stores skills, source metadata, groups and deployment settings. Project identifiers can include Git remote information. The plugin writes a managed block to the project's `.git/info/exclude` for deployed paths.
- Remote imports, source discovery and update checks ask for confirmation before downloading. On first use in a plugin session, the plugin uses npm to install the vercel-labs `skills` CLI version 1.9.0 and its locked dependencies in a temporary directory with lifecycle scripts disabled. The plugin runs the CLI with telemetry disabled to fetch skills into staging. It requests cleanup of the CLI directory when the plugin stops.
- Automatic source discovery sends skill names to skills.sh and looks up candidate repositories on GitHub, using GitHub CLI credentials when available. You can also supply repositories directly. Imported skills may contain executable files. Review their contents before giving agents access.
- Backup sends bucket files and the current branch's history to your chosen Git remote. Check for secrets first. The plugin excludes machine state under `.local/` from staging. New GitHub backups use a private repository on your confirmed account and a Git credential helper scoped to that URL in the bucket. The plugin does not store your GitHub token.
- Sync stops on a rebase conflict. Taking the remote version saves local work on a backup branch first. On another computer, restore into an empty bucket, check the deployment preview and apply the desired changes.
