# Skill Bucket (`paseo-skillbucket`)

[English](README.md) | [한국어](README.ko.md) | [日本語](README.ja.md) | **简体中文**

> **一次收集，随处部署。**
> 一款 [Paseo](https://paseo.sh) 插件，将你所有的编程代理技能集中保存在统一仓库（`~/.skillbucket`）中，并以实时磁盘扫描校验的方式安全部署到全局或项目技能目录。

![Paseo 中的 Skill Bucket，左侧为 10 个示例技能，右侧为各目录的部署状态（韩语界面）](assets/deployment.ko.png)

---

## 为什么选择 Skill Bucket？

不同的编程代理工具各自读取不同的技能目录，而外部安装工具往往会四处散落副本或链接，难以确认磁盘上的真实状态。**Skill Bucket** 通过以下三项核心原则解决这一问题：

1. **以磁盘真实状态为准** — 界面中的所有状态均通过重新扫描文件系统实时计算，不依赖可能过期的内部记录。
2. **预览 → 应用 → 重新扫描** — 所有磁盘变更都会先展示预览，再通过带实时进度的后台任务（Job）执行，完成后重新扫描磁盘确认结果。
3. **绝不误删非托管内容** — 由其他系统管理的技能（如 `claude.ai` 同步技能或 Paseo 内置编排技能）以及用户在本地手动修改过的副本，绝不会被自动覆盖或删除。

---

## 核心功能

- **双栏 Bucket & 部署工作区**
  - 同时提供独立的 **Skill Bucket** 页面（支持全局与任意 Paseo 项目切换）以及绑定当前项目／worktree 的 **Skills** 工作区面板。
  - 支持拖拽或点击按钮部署技能和分组，按目录芯片单独开关每个目标路径，并直观展示哪些代理工具会读取该技能。
  - 侧边栏提醒徽章会提示新检测到的外部技能以及待应用的变更数量。
- **链接与复制双模式 + 按路径自由切换**
  - 默认使用 **目录联接（Windows Junction）**／**符号链接（macOS、Linux）** 部署；针对不识别链接或有严格路径边界限制的代理工具（例如 Antigravity 的 `~/.gemini/config/skills`），支持基于**本地账本（`~/.skillbucket/.local/ledger.json`）的实体目录复制部署**。
  - 可在界面顶部直接按作用域为任意目标路径切换 **链接 ↔ 复制** 模式，应用时会自动完成现有部署的平滑迁移。
  - **三方哈希校验**（磁盘 vs 账本 vs Bucket）：当 Bucket 源更新时自动将未改动的副本标记为 `outdated` 以便安全刷新；若本地副本被手动编辑（`drifted`），则标记为冲突加以保护，绝不自动覆盖或删除。
- **灵活的技能获取与更新**
  - **远程安装**：支持 GitHub `owner/repo`、仓库／子目录 URL、指定 tag/commit，或直接粘贴 `npx skills add ...` 命令。在隔离的临时目录中通过 `skills@1.9.0`（关闭遥测）拉取，先审查其中的可执行脚本再导入 Bucket。
  - **本地目录导入**：支持导入单个技能目录或包含多个技能的上级目录。
  - **收件箱（收集／纳管／整合）**：自动扫描全局与所有项目中的外部技能，按内容哈希合并相同副本，自动从现有 lock 文件恢复来源元数据，纳管实体目录前会自动备份至 `.local/adopted-backup/`。
  - **来源识别与更新检查**：自动为未知来源的技能匹配上游仓库，并检查、应用已记录来源的更新。
- **分组与来源树**
  - 自动按仓库与子目录（如 `unity`、`godot`）生成**来源分组**，同时支持使用 `/` 创建嵌套的**自定义分组**（如 `my-game/ui`），按组一键部署。
- **Worktree 自动部署与干净的 Git 状态**
  - 通过 `worktree.create.after` 钩子，在 Paseo 创建新 worktree 时自动部署该项目所需的技能。
  - 部署到项目内的链接与副本会自动写入 `.git/info/exclude`，不会污染项目仓库的 `git status`。
- **Git 备份与恢复**
  - 尚未配置远程仓库时，可在 GitHub.com 创建私有仓库并立即备份。在 Paseo 主机上运行 `gh auth login` 后，确认个人账号和仓库名称（默认为 `skillbucket-backup`）。备份会上传当前分支的提交历史，请先检查是否含有敏感信息。
  - 使用本机已有的 Git 凭据将 `~/.skillbucket`（技能源文件、元数据、分组、全局与项目部署声明）同步到私有 Git 远程仓库，并在新设备上快速恢复。

---

## 支持的目标路径与代理工具

Skill Bucket 按**目录**控制部署，并标注每个目录对应的代理工具（Harness）。

### 全局作用域 (`~/`)

| 目标 ID | 路径 | 默认模式 | 分类 | 读取的代理工具 |
| --- | --- | --- | --- | --- |
| `g-claude` | `~/.claude/skills` | 链接 | 默认 | Claude Code, OpenCode |
| `g-agents` | `~/.agents/skills` | 链接 | 默认 | Codex, OpenCode, Copilot CLI, Oh My Pi, Pi, Gemini CLI |
| `g-gemini` | `~/.gemini/skills` | 链接 | 默认 | Gemini CLI |
| `g-antigravity` | `~/.gemini/config/skills` | **复制** | 默认 | Antigravity (`agy`) |
| `g-opencode` | `~/.config/opencode/skills` | 链接 | 高级 | OpenCode |
| `g-copilot` | `~/.copilot/skills` | 链接 | 高级 | Copilot CLI |
| `g-omp` | `~/.omp/agent/skills` | 链接 | 高级 | Oh My Pi |
| `g-pi` | `~/.pi/agent/skills` | 链接 | 高级 | Pi |
| `g-codex-legacy` | `~/.codex/skills` | — | 仅扫描 | Codex（旧路径） |
| `g-junie` | `~/.junie/skills` | — | 仅扫描 | Junie |

### 项目作用域 (`<project-root>/`)

| 目标 ID | 路径 | 默认模式 | 分类 | 读取的代理工具 |
| --- | --- | --- | --- | --- |
| `p-claude` | `.claude/skills` | 链接 | 默认 | Claude Code, OpenCode, Copilot CLI, Oh My Pi |
| `p-agents` | `.agents/skills` | 链接 | 默认 | Codex, OpenCode, Copilot CLI, Oh My Pi, Pi, Antigravity, Gemini CLI |
| `p-gemini` | `.gemini/skills` | 链接 | 默认 | Gemini CLI |
| `p-opencode` | `.opencode/skills` | 链接 | 高级 | OpenCode |
| `p-github` | `.github/skills` | 链接 | 高级 | Copilot CLI, Oh My Pi |
| `p-omp` | `.omp/skills` | 链接 | 高级 | Oh My Pi |
| `p-pi` | `.pi/skills` | 链接 | 高级 | Pi |

> **为什么 `~/.gemini/config/skills` 默认使用复制模式？**
> Antigravity（`agy`）在扫描技能时会跳过 Windows NTFS 目录联接（Junction），且当链接指向 `~/.gemini` 目录之外（如 `~/.skillbucket`）时会被 `read_file` 保护边界拦截。在 `~/.gemini/config/skills` 中使用实体复制可同时解决这两个问题，且不会影响其他代理工具。其他任意目标路径也可根据需要在界面顶部按作用域切换 **链接 ↔ 复制**。

> **手动重载提示：** Claude Code、Codex 与 OpenCode 会自动感知变更；若本次变更涉及需要手动重载的工具（Copilot CLI／Antigravity／Gemini CLI：`/skills reload`，Pi：`/reload`），应用完成后会自动弹出提示。

---

## 环境要求

- **Paseo** `>= 0.17.4`（已启用插件功能）
- 守护进程的 `PATH` 中需要 **npm**，远程下载还需要 **Node.js** `>= 22.20`。确认后，每个插件会话首次下载时会在临时目录中安装版本锁定的 skills CLI 及其依赖。
- **Git**（用于 Bucket 备份同步及 `.git/info/exclude` 管理）

---

## 安装方式

### 从 GitHub 直接安装

```bash
paseo plugin install github:chaaaron000/paseo-skillbucket
```

### 从本地仓库安装（开发模式）

```bash
git clone https://github.com/chaaaron000/paseo-skillbucket.git
cd paseo-skillbucket
npm install
paseo plugin install /absolute/path/to/paseo-skillbucket
```

修改本地代码后重新加载：

```bash
npm run typecheck
npm test
paseo plugin reload paseo-skillbucket
```

### 在 Paseo 中打开

- **侧边栏：** 点击 **Skill Bucket**（有新检测技能或待应用操作时显示徽章）。
- **工作区面板：** 在任意工作区内打开 **Skills** 面板，直接管理当前项目的技能部署。
- **Command Center：** 搜索 `skill`、`bucket` 或 `deploy`。

---

## Bucket 目录结构

默认存储在 `~/.skillbucket`（可通过环境变量 `SKILLBUCKET_DIR` 或 `SKILLBUCKET_HOME` 覆盖）：

```text
~/.skillbucket/
├── skills/                     # 技能源目录（每个子目录包含 SKILL.md）
├── bucket.toml                 # 技能元数据（来源、仓库、commit、内容哈希）
├── groups.toml                 # 用户自定义分组
├── global.toml                 # 全局默认路径、按路径模式覆盖与部署声明
├── projects/
│   └── <project-id>.toml       # 项目级部署声明与模式覆盖（按 Git origin URL 标识）
└── .local/                     # 仅限本机的状态（已加入 .gitignore）
    ├── ledger.json             # 记录由插件复制的目录及其复制时的内容哈希
    ├── paths.json              # 无 Git 远程仓库项目的本地路径映射
    ├── adopted-backup/         # 纳管时移出的原始实体目录备份
    ├── removed/                # 从 Bucket 移除的技能暂存目录
    └── sync.json               # 最近一次 Git 同步状态
```

---

## 开发与测试

```bash
npm install
npm run typecheck   # tsc --noEmit
npm test            # node --test test/*.test.ts
```

### 项目结构

```text
paseo-skillbucket/
├── paseo-plugin.json           # 插件清单
├── index.client.tsx            # 客户端注册（页面、侧边栏、工作区面板、Command Center）
├── index.server.ts             # 服务端注册（RPC 处理程序、worktree.create.after 钩子）
├── client/                     # React Native / Paseo UI 组件
├── server/                     # Reconcile 引擎、账本、链接／复制、导入器、Git 同步、后台任务
├── shared/                     # 目标路径目录与 Zod RPC 契约
├── test/                       # 单元与集成测试（Node 原生测试运行器）
└── docs/                       # 设计文档与各代理工具技能路径调研记录
```
