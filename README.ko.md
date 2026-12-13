# Skill Bucket (`paseo-skillbucket`)

[English](README.md) | **한국어** | [日本語](README.ja.md) | [简体中文](README.zh-CN.md)

> **한 번 모아 두고, 어디든 배포하세요.**
> 모든 코딩 에이전트 스킬을 단일 버킷(`~/.skillbucket`)에 보관하고, 전역 또는 프로젝트별 스킬 폴더에 배포·관리하는 [Paseo](https://paseo.sh) 플러그인입니다.

![Paseo의 Skill Bucket 화면. 왼쪽에는 예시 스킬 10개, 오른쪽에는 폴더별 배포 상태와 적용 대기 중인 변경 2개가 보입니다.](assets/deployment.ko.png)

---

## 왜 Skill Bucket인가요?

코딩 에이전트 하네스마다 스킬을 읽는 폴더가 다르고, 기존 설치 도구들은 링크나 복사본을 흩뿌려 놓아 실제로 어디에 무엇이 배포돼 있는지 알기 어렵습니다. **Skill Bucket**은 다음 세 가지 원칙으로 이를 해결합니다.

1. **디스크 우선 검증** — 화면에 표시되는 모든 상태는 저장된 추측값이 아니라 실제 파일시스템을 다시 스캔해 계산합니다.
2. **미리보기 → 적용 → 재스캔** — 디스크 변경은 항상 미리보기 확인 후 진행률 표시가 가능한 백그라운드 작업(Job)으로 실행되고, 끝나면 디스크를 재스캔해 결과를 검증합니다.
3. **소유하지 않은 폴더는 건드리지 않음** — 다른 시스템이 관리하는 스킬(`claude.ai` 동기화 스킬, Paseo 자체 오케스트레이션 스킬 등)이나 사용자가 로컬에서 직접 수정한 복사본은 절대 자동으로 덮어쓰거나 삭제하지 않습니다.

---

## 주요 기능

- **버킷 & 배포 2단 워크스페이스**
  - 독립 화면(**Skill Bucket**, 전역 및 모든 Paseo 프로젝트 전환)과 현재 프로젝트/워크트리에 고정된 **Skills** 워크스페이스 패널을 모두 제공합니다.
  - 드래그 앤 드롭 또는 화살표 버튼으로 스킬·그룹을 배포하고, 각 경로 칩을 눌러 폴더별로 켜고 끌 수 있으며, 각 스킬을 어떤 하네스가 읽는지 한눈에 확인할 수 있습니다.
  - 사이드바 배지가 외부에서 새로 감지된 스킬 수와 적용 대기 작업 수를 알려줍니다.
- **링크 & 복사 배포 + 경로별 실시간 스위칭**
  - 기본은 **디렉터리 정션(Windows)** / **심볼릭 링크(macOS, Linux)**로 배포하며, 링크를 무시하거나 경로 보안 경계가 엄격한 하네스(예: Antigravity의 `~/.gemini/config/skills`)를 위해 **로컬 Ledger(`~/.skillbucket/.local/ledger.json`) 기반 실제 폴더 복사 배포**를 지원합니다.
  - UI 상단 배포 경로 바에서 스코프별로 원하는 경로의 배포 방식을 **링크 ↔ 복사**로 자유롭게 전환할 수 있으며, 적용 시 기존 배포본도 자동으로 마이그레이션됩니다.
  - **3-way 해시 검증**(디스크 vs Ledger vs 버킷)으로 버킷이 갱신된 복사본(`outdated`)은 안전하게 자동 업데이트하고, 로컬에서 직접 수정된 복사본(`drifted`)은 충돌로 보호합니다.
- **유연한 스킬 수집 및 업데이트**
  - **원격 설치**: GitHub `owner/repo`, 저장소/하위 폴더 URL, 태그·커밋 고정, 또는 `npx skills add ...` 명령어 붙여넣기를 지원합니다. 격리된 임시 폴더에서 `skills@1.9.0`(텔레메트리 비활성화)로 받아온 뒤 실행 가능한 스크립트 목록을 검토하고 원하는 스킬만 버킷에 담습니다.
  - **로컬 폴더 가져오기**: 단일 스킬 폴더 또는 여러 스킬이 담긴 상위 폴더를 바로 가져옵니다.
  - **수신함 (담기 / 인수 / 통합)**: 전역 및 모든 프로젝트에서 외부 도구가 설치한 스킬을 감지하고, 내용 해시가 같은 사본을 하나로 묶어 표시합니다. 기존 lock 파일에서 출처 메타데이터를 복구하며, 인수 전 원본 실제 폴더는 `.local/adopted-backup/`에 안전하게 백업합니다.
  - **출처 탐색 & 업데이트 확인**: 출처가 기록되지 않은 스킬의 원본 저장소를 자동 탐색하고, 기록된 출처로부터 최신 업데이트를 확인·적용합니다.
- **그룹 & 출처 트리**
  - 저장소 및 하위 폴더 구조(`unity`, `godot` 등)에 따른 자동 **출처 그룹**과 `/`로 중첩 가능한 **사용자 그룹**(예: `my-game/ui`) 단위의 일괄 배포를 지원합니다.
- **Worktree & 깔끔한 Git 관리**
  - `worktree.create.after` 훅으로 Paseo가 새 worktree를 만들 때 해당 프로젝트의 스킬 배포를 자동 적용합니다.
  - 프로젝트 내부에 배포된 링크와 복사본은 `.git/info/exclude` 관리 블록에 자동 등록되어 프로젝트 저장소의 `git status`를 더럽히지 않습니다.
- **Git 백업 및 복원**
  - 원격이 없는 버킷에서는 **백업 · 동기화 → GitHub에 새 저장소 만들기**를 선택합니다. Paseo 호스트에서 GitHub CLI(`gh auth login`)로 로그인한 개인 계정과 저장소 이름(기본값 `skillbucket-backup`)을 확인한 뒤 **비공개로 만들고 백업**을 누르세요. 이후에는 **지금 동기화**로 같은 저장소에 백업합니다.
  - 현재 브랜치의 커밋 기록도 전송됩니다. 백업 전에 민감한 정보가 없는지 확인하세요. `.local/`은 제외됩니다. 같은 이름의 저장소를 자동으로 연결하거나 기존 원격을 교체하지 않습니다.
  - `~/.skillbucket`(스킬 원본, 메타데이터, 그룹, 전역·프로젝트 배포 선언)을 사용자의 기존 Git 자격 증명으로 원격 private 저장소에 동기화하고, 새 PC에서 한 번에 복원할 수 있습니다.

---

## 지원 경로 및 하네스

Skill Bucket은 **폴더 단위**로 배포를 제어하며, 각 폴더를 읽는 하네스 목록을 함께 표시합니다.

### 전역 범위 (`~/`)

| 타깃 ID | 경로 | 기본 방식 | 구분 | 읽는 하네스 |
| --- | --- | --- | --- | --- |
| `g-claude` | `~/.claude/skills` | 링크 | 기본 | Claude Code, OpenCode |
| `g-agents` | `~/.agents/skills` | 링크 | 기본 | Codex, OpenCode, Copilot CLI, Oh My Pi, Pi, Gemini CLI |
| `g-gemini` | `~/.gemini/skills` | 링크 | 기본 | Gemini CLI |
| `g-antigravity` | `~/.gemini/config/skills` | **복사** | 기본 | Antigravity (`agy`) |
| `g-opencode` | `~/.config/opencode/skills` | 링크 | 고급 | OpenCode |
| `g-copilot` | `~/.copilot/skills` | 링크 | 고급 | Copilot CLI |
| `g-omp` | `~/.omp/agent/skills` | 링크 | 고급 | Oh My Pi |
| `g-pi` | `~/.pi/agent/skills` | 링크 | 고급 | Pi |
| `g-codex-legacy` | `~/.codex/skills` | — | 스캔 전용 | Codex (구 경로) |
| `g-junie` | `~/.junie/skills` | — | 스캔 전용 | Junie |

### 프로젝트 범위 (`<project-root>/`)

| 타깃 ID | 경로 | 기본 방식 | 구분 | 읽는 하네스 |
| --- | --- | --- | --- | --- |
| `p-claude` | `.claude/skills` | 링크 | 기본 | Claude Code, OpenCode, Copilot CLI, Oh My Pi |
| `p-agents` | `.agents/skills` | 링크 | 기본 | Codex, OpenCode, Copilot CLI, Oh My Pi, Pi, Antigravity, Gemini CLI |
| `p-gemini` | `.gemini/skills` | 링크 | 기본 | Gemini CLI |
| `p-opencode` | `.opencode/skills` | 링크 | 고급 | OpenCode |
| `p-github` | `.github/skills` | 링크 | 고급 | Copilot CLI, Oh My Pi |
| `p-omp` | `.omp/skills` | 링크 | 고급 | Oh My Pi |
| `p-pi` | `.pi/skills` | 링크 | 고급 | Pi |

> **왜 `~/.gemini/config/skills`만 기본이 복사 방식인가요?**
> Antigravity(`agy`)는 Windows의 NTFS 디렉터리 정션을 스킬 탐색에서 무시하며, 심볼릭 링크가 `~/.gemini` 외부(예: `~/.skillbucket`)를 가리키면 `read_file` 보안 경계에 차단됩니다. `~/.gemini/config/skills`에 복사 배포하면 다른 하네스와 중복 표시 없이 두 문제를 모두 해결할 수 있습니다. 다른 모든 경로도 화면 상단에서 필요에 따라 스코프별로 **링크 ↔ 복사**를 자유롭게 바꿀 수 있습니다.

> **수동 리로드 안내:** Claude Code, Codex, OpenCode는 변경을 자동 감지합니다. 수동 리로드가 필요한 하네스(Copilot CLI · Antigravity · Gemini CLI: `/skills reload`, Pi: `/reload`)가 포함된 경로에 적용하면 완료 토스트로 안내합니다.

---

## 요구 사항

- **Paseo** `>= 0.17.4` (플러그인 기능 활성화 필요)
- 데몬 `PATH`에 **npm**이 필요하며, 원격 다운로드에는 **Node.js** `>= 22.20`이 필요합니다. 다운로드 동의 후 플러그인 세션당 한 번 임시 폴더에 버전이 고정된 skills CLI와 의존성을 설치합니다.
- **Git** (버킷 백업/동기화 및 `.git/info/exclude` 관리용)

---

## 설치 방법

### GitHub에서 바로 설치

```bash
paseo plugin install github:chaaaron000/paseo-skillbucket
```

### 로컬 클론으로 설치 (개발용)

```bash
git clone https://github.com/chaaaron000/paseo-skillbucket.git
cd paseo-skillbucket
npm install
paseo plugin install /absolute/path/to/paseo-skillbucket
```

로컬에서 코드를 수정한 뒤 반영하려면:

```bash
npm run typecheck
npm test
paseo plugin reload paseo-skillbucket
```

### Paseo에서 열기

- **사이드바:** **Skill Bucket** 항목 클릭 (외부 감지 스킬·적용 대기 배지 표시)
- **워크스페이스 패널:** 워크스페이스 내 **Skills** 탭에서 현재 프로젝트 배포를 바로 관리
- **Command Center:** `스킬`, `버킷`, `배포`, `skill`, `bucket`, `deploy` 검색

---

## 버킷 저장 구조

기본 위치는 `~/.skillbucket`입니다(`SKILLBUCKET_DIR` 또는 `SKILLBUCKET_HOME` 환경 변수로 변경 가능).

```text
~/.skillbucket/
├── skills/                     # 스킬 원본 폴더 (각 폴더에 SKILL.md 포함)
├── bucket.toml                 # 스킬 메타데이터 (출처, 저장소, 커밋, 해시)
├── groups.toml                 # 사용자 정의 그룹
├── global.toml                 # 전역 기본 경로, 경로별 링크/복사 오버라이드, 배포 선언
├── projects/
│   └── <project-id>.toml       # 프로젝트별 배포 선언 & 모드 오버라이드 (Git origin URL 기준)
└── .local/                     # 이 PC 전용 상태 (.gitignore로 제외)
    ├── ledger.json             # 버킷이 복사한 폴더 목록과 복사 시점 해시 기록
    ├── paths.json              # Git 원격이 없는 프로젝트의 로컬 경로 매핑
    ├── adopted-backup/         # 인수 시 이동된 기존 실제 폴더 백업
    ├── removed/                # 버킷에서 제거된 스킬 보관 폴더
    └── sync.json               # 마지막 Git 동기화 상태
```

---

## 개발 및 테스트

```bash
npm install
npm run typecheck   # tsc --noEmit
npm test            # node --test test/*.test.ts
```

### 프로젝트 구조

```text
paseo-skillbucket/
├── paseo-plugin.json           # 플러그인 매니페스트
├── index.client.tsx            # 클라이언트 등록 (화면, 사이드바, 워크스페이스 패널, Command Center)
├── index.server.ts             # 서버 등록 (RPC 핸들러, worktree.create.after 훅)
├── client/                     # React Native / Paseo UI 컴포넌트
├── server/                     # Reconcile 엔진, ledger, 링크/복사, 임포터, Git 동기화, 백그라운드 Job
├── shared/                     # 타깃 카탈로그 및 Zod RPC 계약
├── test/                       # 단위·통합 테스트 (Node 기본 테스트 러너)
└── docs/                       # 설계 문서 및 하네스별 스킬 경로 조사 자료
```
