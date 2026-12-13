# Skill Bucket (`paseo-skillbucket`)

**English** | [한국어](README.ko.md) | [日本語](README.ja.md) | [简体中文](README.zh-CN.md)

> **Collect once. Deploy anywhere.**
> A [Paseo](https://paseo.sh) plugin that stores all your coding-agent skills in one central bucket (`~/.skillbucket`) and deploys them to global or project skill folders with live disk verification.

![Skill Bucket in Paseo with ten sample skills on the left and per-folder deployment status on the right (Korean UI)](assets/deployment.ko.png)

---

## Why Skill Bucket?

Every coding-agent harness reads skills from a different set of folders, and many skill installers scatter copies or links without showing what is actually on disk. **Skill Bucket** solves this with three core principles:

1. **Disk-first truth** — Every status shown in the UI is computed by scanning the actual filesystem, never assumed from stale state.
2. **Preview → Apply → Rescan** — Disk changes always show a preview first, run safely as a background job with progress reporting, and rescan the disk afterward.
3. **Never touch what it doesn't own** — Skills managed by other tools (such as `claude.ai` synced skills or Paseo's built-in orchestration skills) and locally edited copies are protected from automatic overwrite or deletion.

---

## Features

- **Dual-pane Bucket & Deploy Workspace**
  - Available both as a dedicated **Skill Bucket** screen (Global + any Paseo project) and as a **Skills** workspace panel scoped to the current project/worktree.
  - Drag and drop skills or groups to deploy, toggle individual target folders per skill or group, and see at a glance which harnesses read each skill.
  - Sidebar attention badge surfaces newly detected external skills and pending changes.
- **Link & Copy Deployment with Per-Target Switching**
  - Deploys via **directory junctions** (Windows) or **symlinks** (macOS/Linux) by default, and supports **ledger-tracked real folder copies** (`~/.skillbucket/.local/ledger.json`) for harnesses that do not follow links or enforce strict path boundaries (for example, Antigravity's `~/.gemini/config/skills`).
  - Switch any target folder between **Link** and **Copy** per scope directly from the UI; existing deployments migrate cleanly (`link ↔ copy`) on apply.
  - **3-way hash protection** (disk vs. ledger vs. bucket) automatically flags bucket updates as `outdated` for safe refresh while protecting locally modified copies (`drifted`) from overwrite or removal.
- **Flexible Skill Intake & Updates**
  - **Remote install**: Fetch from GitHub `owner/repo`, repository/subfolder URLs, pinned tags/commits, or pasted `npx skills add ...` commands using `skills@1.9.0` (locked dependencies, telemetry disabled) in an isolated staging folder, reviewing executable scripts before importing.
  - **Local folder import**: Import a single skill folder or a directory containing multiple skills.
  - **Inbox (Collect / Adopt / Consolidate)**: Automatically detects skills installed by other tools across global and project folders, groups identical copies by content hash, recovers upstream metadata from existing lock files, and backs up real folders to `.local/adopted-backup/` before adoption.
  - **Source discovery & updates**: Match unattributed skills against upstream repositories and check/apply updates from recorded sources.
- **Groups & Source Trees**
  - Automatic **source groups** grouped by repository and subfolder (e.g., `unity`, `godot`), plus custom nested **user groups** using `/` (e.g., `my-game/ui`).
- **Worktree & Git Integration**
  - Automatically deploys project skills into newly created Paseo worktrees via the `worktree.create.after` hook.
  - Keeps deployed links and copies out of Git status using `.git/info/exclude` (never pollutes tracked files).
- **Git Backup & Restore**
  - With no remote configured, create a private GitHub.com repository and back up in one step. Sign in with `gh auth login` on the Paseo host, then confirm the personal account and repository name (default `skillbucket-backup`). Check the bucket and current branch history for secrets first. Future syncs reuse the same remote.
  - Sync `~/.skillbucket` (skills, metadata, groups, global & project deployment declarations) to a private Git remote using your existing Git credentials, and restore onto a new machine.

---

## Supported Targets & Harnesses

Skill Bucket deploys by **folder** and shows which harnesses read each folder.

### Global Scope (`~/`)

| Target ID | Path | Default Mode | Tier | Harnesses |
| --- | --- | --- | --- | --- |
| `g-claude` | `~/.claude/skills` | Link | Default | Claude Code, OpenCode |
| `g-agents` | `~/.agents/skills` | Link | Default | Codex, OpenCode, Copilot CLI, Oh My Pi, Pi, Gemini CLI |
| `g-gemini` | `~/.gemini/skills` | Link | Default | Gemini CLI |
| `g-antigravity` | `~/.gemini/config/skills` | **Copy** | Default | Antigravity (`agy`) |
| `g-opencode` | `~/.config/opencode/skills` | Link | Advanced | OpenCode |
| `g-copilot` | `~/.copilot/skills` | Link | Advanced | Copilot CLI |
| `g-omp` | `~/.omp/agent/skills` | Link | Advanced | Oh My Pi |
| `g-pi` | `~/.pi/agent/skills` | Link | Advanced | Pi |
| `g-codex-legacy` | `~/.codex/skills` | — | Scan-only | Codex (deprecated path) |
| `g-junie` | `~/.junie/skills` | — | Scan-only | Junie |

### Project Scope (`<project-root>/`)

| Target ID | Path | Default Mode | Tier | Harnesses |
| --- | --- | --- | --- | --- |
| `p-claude` | `.claude/skills` | Link | Default | Claude Code, OpenCode, Copilot CLI, Oh My Pi |
| `p-agents` | `.agents/skills` | Link | Default | Codex, OpenCode, Copilot CLI, Oh My Pi, Pi, Antigravity, Gemini CLI |
| `p-gemini` | `.gemini/skills` | Link | Default | Gemini CLI |
| `p-opencode` | `.opencode/skills` | Link | Advanced | OpenCode |
| `p-github` | `.github/skills` | Link | Advanced | Copilot CLI, Oh My Pi |
| `p-omp` | `.omp/skills` | Link | Advanced | Oh My Pi |
| `p-pi` | `.pi/skills` | Link | Advanced | Pi |

> **Why does `~/.gemini/config/skills` default to Copy?**
> Antigravity (`agy`) skips Windows NTFS directory junctions during skill discovery and blocks `read_file` when a link resolves outside `~/.gemini` (such as `~/.skillbucket`). Copying into `~/.gemini/config/skills` resolves both issues without duplicating skills for other harnesses. Any other target can also be switched between **Link** and **Copy** per scope from the deployment header bar.

> **Manual reload hints:** Claude Code, Codex, and OpenCode pick up changes automatically. After applying changes, Skill Bucket reminds you when a harness needs a manual reload: Copilot CLI / Antigravity / Gemini CLI (`/skills reload`), Pi (`/reload`).

---

## Requirements

- **Paseo** `>= 0.17.4` with plugins enabled
- **npm** on the daemon's `PATH` for installation and **Node.js** `>= 22.20` for remote downloads. After confirmation, the plugin prepares the locked skills CLI in a temporary folder once per session.
- **Git** (for bucket backup/sync and `.git/info/exclude` management)

---

## Installation

### From GitHub

```bash
paseo plugin install github:chaaaron000/paseo-skillbucket
```

### From a Local Checkout (Development)

```bash
git clone https://github.com/chaaaron000/paseo-skillbucket.git
cd paseo-skillbucket
npm install
paseo plugin install /absolute/path/to/paseo-skillbucket
```

After making local edits:

```bash
npm run typecheck
npm test
paseo plugin reload paseo-skillbucket
```

### Opening in Paseo

- **Sidebar:** Click **Skill Bucket** (displays a badge when external skills or pending actions exist).
- **Workspace Panel:** Open the **Skills** tab inside any workspace to manage that project's deployments directly.
- **Command Center:** Search for `skill`, `bucket`, or `deploy`.

---

## Bucket Structure

By default, Skill Bucket stores its data in `~/.skillbucket` (override with `SKILLBUCKET_DIR` or `SKILLBUCKET_HOME`):

```text
~/.skillbucket/
├── skills/                     # Canonical skill folders (each containing SKILL.md)
├── bucket.toml                 # Skill metadata (source, repo, commit, hash)
├── groups.toml                 # User-defined groups
├── global.toml                 # Global defaults, per-target mode overrides, and deployments
├── projects/
│   └── <project-id>.toml       # Per-project deployments & mode overrides (keyed by Git origin URL)
└── .local/                     # Machine-local only (excluded via .gitignore)
    ├── ledger.json             # Tracks owned copied folders and their copy-time content hash
    ├── paths.json              # Local folder mappings for projects without a Git remote
    ├── adopted-backup/         # Backups of real folders moved during adoption
    ├── removed/                # Soft-deleted bucket skills
    └── sync.json               # Last Git sync status
```

---

## Development

```bash
npm install
npm run typecheck   # tsc --noEmit
npm test            # node --test test/*.test.ts
```

### Project Layout

```text
paseo-skillbucket/
├── paseo-plugin.json           # Plugin manifest
├── index.client.tsx            # Client contributions (screen, sidebar, workspace panel, Command Center)
├── index.server.ts             # Server contributions (RPC handlers, worktree.create.after hook)
├── client/                     # React Native / Paseo UI components
├── server/                     # Reconcile engine, ledger, links/copies, importer, Git sync, jobs
├── shared/                     # Target catalog & Zod RPC contracts
├── test/                       # Unit & integration tests (Node test runner)
└── docs/                       # Architecture notes and harness path research
```
