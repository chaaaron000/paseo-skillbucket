# Skill Bucket (`paseo-skillbucket`)

[English](README.md) | [한국어](README.ko.md) | **日本語** | [简体中文](README.zh-CN.md)

> **一度集めれば、どこへでもデプロイ。**
> コーディングエージェント用のスキルを一つのバケット（`~/.skillbucket`）に一元管理し、グローバルまたはプロジェクト単位のスキルフォルダへ安全にデプロイ・同期できる [Paseo](https://paseo.sh) プラグインです。

![Paseo の Skill Bucket。左にサンプルスキル10件、右にフォルダごとのデプロイ状況を表示（韓国語 UI）](assets/deployment.ko.png)

---

## Skill Bucket の特徴

コーディングエージェントごとにスキルを読み込むディレクトリは異なり、外部インストーラーを使うとコピーやリンクが散在して実態を把握しづらくなります。**Skill Bucket** は次の 3 原則でこれを解決します。

1. **ディスク実態ベースの状態表示** — 画面に表示される状態は常に実際のファイルシステムを再スキャンして算出します。
2. **プレビュー → 適用 → 再スキャン** — ディスク変更は必ずプレビュー確認を経て進捗付きのバックグラウンドジョブとして実行され、完了後に再スキャンして検証します。
3. **管理外フォルダを壊さない** — 他ツールが管理するスキル（`claude.ai` の同期スキルや Paseo 組み込みスキルなど）や、ローカルで手動編集されたコピーは自動的に上書き・削除しません。

---

## 主な機能

- **2ペインのバケット & デプロイ画面**
  - 専用画面 **Skill Bucket**（グローバル + 全 Paseo プロジェクト切替）と、対象プロジェクト／ワークツリーに固定された **Skills** ワークスペースパネルの両方を提供します。
  - ドラッグ＆ドロップやボタンでスキル／グループをデプロイし、フォルダ単位のチップで ON/OFF を切り替えられます。各スキルを読み込むハーネス一覧も一目で確認できます。
  - サイドバーのバッジで、外部から新規検出されたスキル数や適用待ちの件数を通知します。
- **リンク／コピー両対応とターゲット別モード切替**
  - デフォルトでは **ディレクトリジャンクション（Windows）**／**シンボリックリンク（macOS・Linux）** でデプロイし、リンクを辿らない・あるいはパス境界制限があるハーネス（例：Antigravity の `~/.gemini/config/skills`）向けには **ローカル Ledger（`~/.skillbucket/.local/ledger.json`）で追跡する実体コピー配布** に対応します。
  - UI 上部のデプロイ先バーから、スコープごとに任意のターゲットフォルダを **リンク ↔ コピー** へ切り替え可能。既存のデプロイも適用時に安全に自動移行されます。
  - **3-way ハッシュ検証**（ディスク vs Ledger vs バケット）により、バケット側が更新されたコピー（`outdated`）は自動で安全更新し、ローカル編集されたコピー（`drifted`）は競合として保護します。
- **柔軟なスキル取り込み・更新管理**
  - **リモート取得**: GitHub `owner/repo`、リポジトリ／サブフォルダ URL、タグ・コミット指定、`npx skills add ...` コマンドの貼り付けに対応。隔離された一時フォルダで `skills@1.9.0`（テレメトリ無効）を実行し、実行可能スクリプトを確認してから取り込めます。
  - **ローカルフォルダ取り込み**: 単一スキルフォルダ、または複数スキルを含むフォルダをそのまま取り込めます。
  - **受信箱（収集／管理移管／統合）**: グローバルや各プロジェクトに配置済みの外部スキルを検出し、同一内容のコピーをハッシュで統合表示します。既存ロックファイルから取得元メタデータを復元し、実体フォルダの移管時は事前に `.local/adopted-backup/` へ退避します。
  - **取得元探索 & アップデート確認**: 取得元不明のスキルをリポジトリから照合し、記録された取得元からの更新確認・適用を行えます。
- **グループ & ソースツリー**
  - リポジトリおよびサブフォルダ（例：`unity`、`godot`）ごとの自動 **ソースグループ** と、`/` で階層化できる **ユーザーグループ**（例：`my-game/ui`）単位での一括デプロイに対応します。
- **Worktree 自動デプロイ & クリーンな Git 管理**
  - `worktree.create.after` フックにより、Paseo で新しい worktree を作成した際にプロジェクトのスキルを自動配置します。
  - プロジェクト内に配置したリンク・コピーは `.git/info/exclude` に自動記録されるため、リポジトリの `git status` を汚しません。
- **Git バックアップ & 復元**
  - リモート未設定の場合は、GitHub.com に非公開リポジトリを作成してそのままバックアップできます。Paseo ホストで `gh auth login` を実行し、個人アカウントとリポジトリ名（既定は `skillbucket-backup`）を確認してください。現在のブランチの履歴も送信されるため、機密情報が含まれていないか事前に確認してください。
  - `~/.skillbucket`（スキル本体・メタデータ・グループ・グローバル／プロジェクトのデプロイ宣言）を既存の Git 認証情報でプライベートリポジトリへ同期し、別の PC へ簡単に復元できます。

---

## 対応ターゲットとハーネス

Skill Bucket は **フォルダ単位** でデプロイを制御し、各フォルダを読み込むハーネスを表示します。

### グローバル範囲 (`~/`)

| ターゲット ID | パス | 既定モード | 区分 | 読み込むハーネス |
| --- | --- | --- | --- | --- |
| `g-claude` | `~/.claude/skills` | リンク | 標準 | Claude Code, OpenCode |
| `g-agents` | `~/.agents/skills` | リンク | 標準 | Codex, OpenCode, Copilot CLI, Oh My Pi, Pi, Gemini CLI |
| `g-gemini` | `~/.gemini/skills` | リンク | 標準 | Gemini CLI |
| `g-antigravity` | `~/.gemini/config/skills` | **コピー** | 標準 | Antigravity (`agy`) |
| `g-opencode` | `~/.config/opencode/skills` | リンク | 詳細 | OpenCode |
| `g-copilot` | `~/.copilot/skills` | リンク | 詳細 | Copilot CLI |
| `g-omp` | `~/.omp/agent/skills` | リンク | 詳細 | Oh My Pi |
| `g-pi` | `~/.pi/agent/skills` | リンク | 詳細 | Pi |
| `g-codex-legacy` | `~/.codex/skills` | — | スキャン専用 | Codex（旧パス） |
| `g-junie` | `~/.junie/skills` | — | スキャン専用 | Junie |

### プロジェクト範囲 (`<project-root>/`)

| ターゲット ID | パス | 既定モード | 区分 | 読み込むハーネス |
| --- | --- | --- | --- | --- |
| `p-claude` | `.claude/skills` | リンク | 標準 | Claude Code, OpenCode, Copilot CLI, Oh My Pi |
| `p-agents` | `.agents/skills` | リンク | 標準 | Codex, OpenCode, Copilot CLI, Oh My Pi, Pi, Antigravity, Gemini CLI |
| `p-gemini` | `.gemini/skills` | リンク | 標準 | Gemini CLI |
| `p-opencode` | `.opencode/skills` | リンク | 詳細 | OpenCode |
| `p-github` | `.github/skills` | リンク | 詳細 | Copilot CLI, Oh My Pi |
| `p-omp` | `.omp/skills` | リンク | 詳細 | Oh My Pi |
| `p-pi` | `.pi/skills` | リンク | 詳細 | Pi |

> **なぜ `~/.gemini/config/skills` だけ既定がコピーなのですか？**
> Antigravity（`agy`）は Windows の NTFS ディレクトリジャンクションをスキャン時にスキップし、さらにリンク先が `~/.gemini` 外（`~/.skillbucket` 等）にあると `read_file` の保護境界でブロックされるためです。`~/.gemini/config/skills` に実体コピーを配置することで他ハーネスとの重複表示を避けつつ確実に認識させられます。その他のターゲットも必要に応じてスコープ別に UI から **リンク ↔ コピー** を切り替え可能です。

> **手動リロードの案内:** Claude Code、Codex、OpenCode は変更を自動検出します。手動リロードが必要なハーネス（Copilot CLI・Antigravity・Gemini CLI: `/skills reload`、Pi: `/reload`）に影響する変更を適用すると、完了時に案内トーストが表示されます。

---

## 動作要件

- **Paseo** `>= 0.17.4`（プラグイン有効化済み）
- デーモンの `PATH` に **npm** が必要です。リモート取得には **Node.js** `>= 22.20` を使用し、確認後に固定バージョンの skills CLI と依存関係をセッションごとに一度だけ一時フォルダへインストールします。
- **Git**（バケットの同期および `.git/info/exclude` 管理用）

---

## インストール

### GitHub からインストール

```bash
paseo plugin install github:chaaaron000/paseo-skillbucket
```

### ローカルクローンからインストール（開発向け）

```bash
git clone https://github.com/chaaaron000/paseo-skillbucket.git
cd paseo-skillbucket
npm install
paseo plugin install /absolute/path/to/paseo-skillbucket
```

ローカル編集後の反映：

```bash
npm run typecheck
npm test
paseo plugin reload paseo-skillbucket
```

### Paseo での開き方

- **サイドバー:** **Skill Bucket** をクリック（検出スキル・適用待ちのバッジを表示）
- **ワークスペースパネル:** ワークスペース内の **Skills** タブから現在のプロジェクトのデプロイを直接管理
- **Command Center:** `skill`、`bucket`、`deploy` で検索

---

## バケットのディレクトリ構成

デフォルトでは `~/.skillbucket` に保存されます（`SKILLBUCKET_DIR` または `SKILLBUCKET_HOME` で変更可能）。

```text
~/.skillbucket/
├── skills/                     # スキル本体フォルダ（各フォルダに SKILL.md を含む）
├── bucket.toml                 # スキルのメタデータ（取得元、リポジトリ、コミット、ハッシュ）
├── groups.toml                 # ユーザー定義グループ
├── global.toml                 # グローバル既定パス、パス別モード上書き、デプロイ宣言
├── projects/
│   └── <project-id>.toml       # プロジェクト別のデプロイ宣言とモード上書き（Git origin URL 基準）
└── .local/                     # この PC 専用の状態（.gitignore 対象）
    ├── ledger.json             # コピー配布フォルダとコピー時の内容ハッシュを記録
    ├── paths.json              # Git リモートを持たないプロジェクトのローカルパス紐付け
    ├── adopted-backup/         # 管理移管時に退避した元の実体フォルダ
    ├── removed/                # バケットから削除したスキルの退避先
    └── sync.json               # 最終 Git 同期結果
```

---

## 開発・テスト

```bash
npm install
npm run typecheck   # tsc --noEmit
npm test            # node --test test/*.test.ts
```

### プロジェクト構成

```text
paseo-skillbucket/
├── paseo-plugin.json           # プラグインマニフェスト
├── index.client.tsx            # クライアント登録（画面、サイドバー、パネル、Command Center）
├── index.server.ts             # サーバー登録（RPC ハンドラ、worktree.create.after フック）
├── client/                     # React Native / Paseo UI コンポーネント
├── server/                     # Reconcile エンジン、ledger、リンク／コピー、インポーター、Git 同期、ジョブ
├── shared/                     # ターゲットカタログ & Zod RPC 契約
├── test/                       # ユニット／統合テスト（Node テストランナー）
└── docs/                       # 設計メモおよびハーネス別スキルパス調査資料
```
