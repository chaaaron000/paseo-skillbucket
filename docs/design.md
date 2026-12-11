# Skill Bucket 설계 초안

> Collect once. Deploy anywhere.

작성일 2026-11-25 · 상태: 초안 · 근거 자료: [하네스별 스킬 경로 조사](research/harness-skill-paths.md)

## 구현 현황 (2026-11-25)

| 항목 | 상태 | 코드 |
|---|---|---|
| 타깃 카탈로그 (경로 ↔ 하네스) | 완료 | `shared/targets.ts` |
| Reconcile 엔진: 스캔 → 계획 → 미리보기 → 적용 → 재스캔 | 완료 | `server/plan.ts`, `server/service.ts` |
| 상태 6종 매트릭스, 칸별 실제 경로 표시 | 완료 | `client/deploy-view.tsx` |
| 수신함: 원본 기준 묶음, 담기 / 담고 인수 | 완료 | `server/service.ts` `collect` |
| 외부 lock 파일에서 출처 복구 | 완료 | `readSkillLocks` |
| 그룹 편집, 그룹 행, 그룹 단위 배포 | 완료 | `server/groups.ts`, `client/groups-view.tsx` |
| 출처 그룹(저장소별 자동) + 폴더 기반 하위 그룹, 내 그룹의 `/` 하위 그룹 | 완료 | `server/sources.ts` |
| 출처 연결: 저장소를 다시 받아 해시가 같은 스킬에 출처 기록 | 완료 | `commitStage` (`linked`) |
| Git Sync, 충돌 시 중단, 원격 버전 받기, 복원 | 완료 | `server/sync.ts`, `client/sync-view.tsx` |
| 프로젝트 배포를 버킷에 저장, 적용 대기 표시, 폴더 연결 | 완료 | `server/project-id.ts` |
| Worktree 훅, `.git/info/exclude` 관리 | 완료 | `index.server.ts` |
| `skills` CLI로 담기 + 검토 + 자동 그룹, 로컬 폴더 | 완료 | `server/importer.ts`, `client/add-view.tsx` |
| 업데이트 확인·적용 | 완료 | `checkUpdates` |
| 워크스페이스 Skills 패널, 사이드바 배지 | 완료 | `client/workspace-panel.tsx`, `index.client.tsx` |
| 복사 배포 (ledger) 및 경로별 링크↔복사 전환 | 완료 | `server/ledger.ts`, `server/links.ts`, `server/plan.ts`, `client/deploy-pane.tsx` |
| 고급 타깃 카탈로그 사용자 오버라이드 | 미구현 | |
| 다국어 (현재 한국어 UI) | 미구현 | |
| UI 실사용 검증 | 미확인 | 화면은 사용자 확인 필요 |

아래 본문은 초안 당시의 설계다. 구현하면서 바뀐 점:
- 6.2 A: CLI의 `--list` 출력을 파싱하지 않고, 전부 임시 폴더에 받은 뒤 파일시스템을 읽어 검토 화면을 만든다.
- 6.6: 충돌 해결 수단으로 "원격 버전 받기"(로컬 상태는 `skillbucket-backup/<시각>` 브랜치에 보존)를 추가했다.
- 수신함 주기 확인은 `agent.turn.after` 대신 사이드바 배지의 1분 주기 전역 스캔으로 대신한다.

## 0. 목적

스킬을 한곳(Bucket)에 모아 두고, 원하는 범위(글로벌/프로젝트)와 경로에 배포하며, Git으로 백업·복원하는 Paseo 플러그인.

**이 플러그인이 해결하려는 핵심 문제는 "지금 어디에 무엇이 배포돼 있는지 믿을 수 없다"는 것이다.** 기존 도구(skills-manager-cli)는 중앙 저장소 + junction 배포라는 구조는 같았지만, 화면이 실제 디스크 상태를 보여주지 않아 배포 여부를 확인할 수 없었다. 따라서 모든 설계 판단은 다음 원칙을 따른다.

1. 화면의 상태는 항상 디스크를 다시 읽어서 계산한다. 플러그인 자신의 기록을 그대로 보여주지 않는다.
2. 디스크를 바꾸는 작업은 미리보기 → 실행 → 재스캔 결과 보고의 3단계로 한다.
3. 플러그인이 만들지 않은 것은 절대 지우지 않는다.

### 비목표 (MVP 기준)

- 진짜 하네스별 on/off. 하네스들이 경로를 공유하므로 불가능하다. 경로 단위로 켜고 끄고, 그 경로를 읽는 하네스를 보여준다.
- 온라인 스킬 마켓 검색, 스킬 편집기, 에이전트 프로필별 스킬 할당(Roster 연동).
- 버킷 여러 개. 분류는 그룹으로 충분하다.

## 1. 용어

| 용어 | 정의 |
|---|---|
| **Bucket** | 모든 스킬 원본을 보관하는 단일 디렉터리. Git 저장소. |
| **Skill** | `SKILL.md`를 포함한 폴더 하나. 버킷 안에서 폴더명이 곧 ID. |
| **Group** | 스킬들의 논리적 묶음. 스킬은 여러 그룹에 속할 수 있다. 디스크 구조에는 반영하지 않는다. |
| **Scope** | `global` 또는 `project:<프로젝트>`. |
| **Target** | 스코프 안의 배포 경로. 예: global의 `~/.claude/skills`, project의 `.agents/skills`. |
| **Deployment** | "이 스킬(또는 그룹)을 이 스코프의 이 타깃들에 둔다"는 선언. 원하는 상태(desired state). |
| **Entry** | 타깃 디렉터리 안에 실제로 존재하는 항목 하나. 실제 상태(actual state). |

## 2. 저장 구조

### 2.1 Bucket (Git으로 백업되는 부분)

기본 위치 `~/.skillbucket/` (설정에서 변경 가능). Paseo 데몬 홈 안에 두지 않는다. 플러그인을 제거해도 버킷이 남아야 하기 때문.

```text
~/.skillbucket/
├── skills/
│   ├── unity-cli/
│   │   └── SKILL.md
│   └── blender-modeling/
├── bucket.toml        # 스킬 메타데이터: 출처, 커밋, 가져온 시점 해시, 로컬 수정 여부
├── groups.toml        # 그룹 정의
├── global.toml        # 글로벌 스코프 배포 선언
└── projects/
    ├── github.com__owner__my-game.toml     # 프로젝트별 배포 선언
    └── local__sandbox-3f2a.toml
```

`skills/`는 평평하게(flat) 유지한다. 그룹을 폴더 중첩으로 표현하면 Gemini CLI, omp 등 한 단계만 스캔하는 하네스에서 깨진다.

스킬 해시는 vercel `skills` CLI의 `computedHash`(skills-lock.json v2) 알고리즘을 그대로 쓴다. 외부 lock 파일과 해시를 바로 비교할 수 있다.

### 2.2 프로젝트 배포 선언 (버킷에 저장)

프로젝트 배포 선언은 프로젝트가 아니라 **버킷의 `projects/`에 저장한다**. 버킷 Sync 한 번으로 모든 프로젝트 설정이 백업되고, 프로젝트 저장소에는 플러그인 파일이 하나도 남지 않는다.

```toml
[project]
id = "github.com/owner/my-game"       # 프로젝트 식별자
display = "My Game"

[[deploy]]
group = "unity-dev"
targets = [".claude/skills", ".agents/skills"]

[[deploy]]
skill = "blender-modeling"
targets = [".claude/skills"]
```

**프로젝트 식별자**는 PC가 바뀌어도 같은 프로젝트를 찾을 수 있어야 한다.

1. Git 원격이 있으면 main checkout의 `origin` URL을 정규화해 사용한다(`git@github.com:a/b.git`, `https://github.com/a/b` → `github.com/a/b`). worktree는 `sourceCheckout`을 거쳐 같은 식별자로 모인다.
2. 원격이 없으면 `local:<폴더명>-<짧은 해시>`를 발급하고, "이 PC에서 어느 경로인지"는 `.local/paths.json`에 기록한다. 다른 PC에서는 "연결할 프로젝트를 선택" 흐름으로 경로를 다시 연결한다.

경로는 모두 프로젝트 루트 기준 상대 경로이고 스킬은 ID로만 참조한다.

### 2.3 로컬 전용 상태 (백업하지 않음)

`~/.skillbucket/.local/` (버킷의 `.gitignore`에 포함):

- `ledger.json`: 플러그인이 **복사 방식으로** 만든 Entry 목록과 그때의 해시. junction은 대상이 버킷 안을 가리키는지로 소유 여부를 판단할 수 있지만, 복사본은 이 기록이 없으면 플러그인이 만든 것인지 알 수 없다.
- `paths.json`: 프로젝트 식별자 → 이 PC의 절대 경로.
- 마지막 스캔 결과 캐시. 표시용이 아니라 변경 감지 비교용.

## 3. 타깃 카탈로그

경로 ↔ 하네스 매핑은 코드가 아니라 데이터(`shared/targets.ts`의 기본값 + 사용자 오버라이드)로 관리한다. 하네스들이 경로 지원을 자주 바꾸기 때문(예: Copilot CLI는 v1.0.36에서 `~/.claude/skills` 지원 제거).

### 기본 타깃

| 스코프 | 경로 | 읽는 하네스 |
|---|---|---|
| global | `~/.claude/skills` | Claude Code, OpenCode, (omp 옵트인) |
| global | `~/.agents/skills` | Codex, OpenCode, Copilot CLI, omp, Pi, Gemini CLI |
| global | `~/.gemini/config/skills` | Antigravity (복사 배포 + ledger) |
| project | `.claude/skills` | Claude Code, OpenCode, Copilot CLI, omp |
| project | `.agents/skills` | Codex, OpenCode, Copilot CLI, omp, Pi, Antigravity, Gemini CLI |

### 고급 타깃 (기본 숨김)

하네스 전용 경로들: `~/.config/opencode/skills`, `~/.copilot/skills`, `~/.omp/agent/skills`, `~/.pi/agent/skills`, `~/.gemini/skills`, 프로젝트 `.opencode/skills`, `.github/skills`, `.omp/skills`, `.pi/skills`, `.gemini/skills`.

### 스캔 전용 경로 (배포 대상으로 제안하지 않음)

`~/.codex/skills`: Codex에서 deprecated지만 여전히 읽음. 기존 스킬을 발견하기 위해서만 스캔한다.

### 하네스 표시

- 배지 순서와 강조는 `paseo.providers` 목록에서 활성화된 provider를 우선한다.
- 매핑 데이터에 각 하네스의 주석을 담는다: trusted 프로젝트 필요(Pi, Gemini CLI), cwd만 탐색(Gemini CLI), 수동 reload 필요(Copilot, Pi, Antigravity, Gemini CLI).

## 4. 상태 모델

### 4.1 Entry 분류 (스캔 결과)

타깃 디렉터리의 각 항목을 다음 중 하나로 분류한다.

| 종류 | 판별 |
|---|---|
| `link:bucket` | junction/symlink이고 realpath가 `<bucket>/skills/<id>` |
| `link:foreign` | junction/symlink이고 대상이 버킷 밖 (예: `~/.skills-manager/skills/...`) |
| `link:broken` | junction/symlink인데 대상이 없음 |
| `copy:owned` | 실제 폴더이고 ledger에 기록됨 |
| `dir:foreign` | 실제 폴더이고 ledger에 없음 |

### 4.2 셀 상태 (화면에 보이는 것)

Deployment(원하는 상태)와 Entry(실제 상태)를 (스킬, 타깃) 단위로 비교한다.

| 상태 | 조건 |
|---|---|
| ✅ 배포됨 | 원함 + `link:bucket`, 또는 원함 + `copy:owned`이고 해시가 버킷과 같음 |
| ⬜ 꺼짐 | 원하지 않음 + Entry 없음 |
| ⚠️ 어긋남 | `copy:owned`인데 해시가 버킷과 다름 (어느 쪽이 수정됐는지 표시) |
| ❌ 깨짐 | 원함 + Entry 없음, 또는 `link:broken`, 또는 원하지 않음 + `link:bucket`·`copy:owned`가 남아 있음 |
| 👻 외부 | `link:foreign` 또는 `dir:foreign`. 버킷이 관리하지 않음 |

각 셀은 실제 경로, 종류(junction/copy), 대상 경로를 펼쳐 볼 수 있고 탐색기로 열 수 있다.

### 4.3 스킬 단위 요약

스킬 행마다 "이 스킬을 보는 하네스"를 계산해 표시한다. ✅인 타깃들을 읽는 하네스의 합집합이다. 같은 하네스가 두 타깃에서 이 스킬을 읽게 되면 중복 경고를 띄운다. 둘 다 같은 버킷 원본을 가리키는 junction이면 대부분의 하네스가 realpath로 합치므로 정보 표시로만 처리하고, 복사본이 섞이면 경고로 올린다.

## 5. 핵심 엔진: Reconcile

모든 디스크 변경은 하나의 흐름을 거친다.

```text
scan(scopes)            → Snapshot     (디스크에서 Entry 수집)
plan(desired, Snapshot) → Action[]     (create-link / create-copy / remove-owned / repair)
preview(Action[])       → 사용자 확인
apply(Action[])         → Result[]
scan(scopes)            → 결과 화면    (재스캔 결과만 보여줌)
```

- `plan`은 순수 함수다. 테스트는 여기에 집중한다.
- 그룹 배포는 `plan` 단계에서 스킬 단위로 펼친다. (스킬, 타깃)에 대해 원하는 상태는 "어떤 Deployment라도 이 스킬을 이 타깃에 포함하는가"로 계산하므로, 여러 그룹이 공유하는 스킬은 마지막 참조가 사라질 때만 제거된다.
- `remove-owned`는 `link:bucket`과 해시가 일치하는 `copy:owned`에만 생성된다. `👻 외부`에는 어떤 제거 Action도 만들지 않는다.

### 링크 생성 규칙

1. Windows는 디렉터리 junction(`fs.symlink(target, path, "junction")`), macOS/Linux는 symlink.
2. 실패 시(네트워크 드라이브 등) 복사로 대체하고, ledger에 기록하고, 결과 화면에 "복사 방식으로 배포됨, 중복 표시 위험"을 표시한다.
3. 대상 폴더명이 이미 다른 Entry로 점유돼 있으면 덮어쓰지 않고 충돌로 보고한다.

### 제거 안전 규칙

junction 제거는 **링크 자체만** 지워야 한다. 재귀 삭제가 링크를 따라가면 버킷 원본이 지워진다. 제거 함수는 `lstat`로 링크임을 확인한 뒤 `fs.unlink`/`fs.rmdir`(비재귀)만 사용하고, 재귀 삭제는 `copy:owned`에만 허용한다. 이 함수는 단위 테스트로 반드시 보장한다.

## 6. 주요 흐름

### 6.1 첫 스캔 (온보딩)

플러그인을 처음 켜면 실행되고, 이후 언제든 "다시 스캔"으로 실행할 수 있다.

1. **수집**: 글로벌 타깃·고급 타깃·스캔 전용 경로 전부와, `paseo.projects.list()`가 돌려주는 모든 프로젝트의 프로젝트 타깃을 스캔한다.
2. **제외**: 다른 도구가 관리하는 것은 기본 제외하고 따로 표시한다.
   - `~/.claude/skills/synced` (claude.ai 동기화)
   - `~/.codex/skills/.system` (Codex 내장)
   - 하네스 플러그인이 제공하는 스킬
   - Paseo가 설치한 오케스트레이션 스킬 (현재 `~/.agents/skills/paseo*`, Paseo가 업데이트함)
3. **정리**: realpath로 묶고 → 내용 해시로 묶고 → 이름으로 묶는다. 결과 분류:
   - 새 스킬: 버킷에 없음
   - 동일: 이미 버킷에 같은 내용이 있음
   - 이름 충돌: 같은 이름, 다른 내용. 사용자가 하나를 고르거나 다른 ID로 가져온다.
4. **검토 화면**: 발견한 스킬 목록, 각 스킬이 발견된 위치들, 분류. 사용자가 가져올 것을 고른다.
5. **가져오기**: 선택한 스킬을 버킷 `skills/`로 복사한다. 이 단계에서는 원래 위치를 건드리지 않는다.
6. **배포 선언 생성**: 발견된 위치를 그대로 Deployment로 기록한다. 이 시점에는 해당 셀들이 `👻 외부`로 보인다.
7. **인수(Adopt), 선택 사항, 별도 확인**: 외부 Entry를 버킷을 가리키는 junction으로 교체한다. 교체 전 원래 실제 폴더는 `~/.skillbucket/.local/adopted-backup/<날짜>/`로 옮긴다. 완료 후 셀이 ✅로 바뀐다.

7번까지 하면 skills-manager-cli를 지워도 아무것도 깨지지 않는다. 단, skills-manager-cli가 계속 실행되며 junction을 다시 만들면 상태가 섞이므로, 인수 화면에서 그 도구를 정리하라고 안내한다.

### 6.2 새 스킬 설치 경로

스킬이 들어오는 길은 크게 세 가지다. 버킷이 모든 설치 도구를 대신하려 하지 않고, **직접 받아오는 길 하나 + 다른 도구가 설치한 것을 알아채는 길 하나**로 처리한다.

| 유입 경로 | 예 | 버킷의 처리 |
|---|---|---|
| A. 버킷에서 직접 담기 | 버킷 화면, `/bucket-add owner/repo` | 버킷이 받아와서 버킷에만 넣음. 배포는 하지 않음 |
| B. 외부 도구가 타깃에 직접 설치 | `npx skills add`, Codex skill-installer, 수동 복사, 에이전트가 만든 스킬(skill-creator, Trail 등) | 스캔이 👻 외부 항목으로 감지 → **수신함**에 표시 → 담기 + 인수 |
| C. 다른 시스템이 소유 | Claude Code·Codex 플러그인 스킬, claude.ai `synced`, Codex `.system`, Paseo 오케스트레이션 스킬 | 건드리지 않음. 읽기 전용 "외부 관리"로만 표시 |

#### A. 직접 담기: `skills` CLI를 받아오기 도구로 사용

소스 해석(GitHub 단축형, 태그/커밋 고정, `tree/` 경로, GitLab, Azure Repos, 임의 Git URL, private 저장소 인증, `SKILL.md`·아카이브 직접 다운로드, Notion)은 vercel `skills` CLI가 이미 구현해 두었다. 버킷은 이를 **설치기가 아니라 받아오기 도구(fetcher)로만** 쓴다.

```text
1. 목록 확인   npx skills add <source> --list
               → 저장소 안의 스킬 목록을 보여주고 사용자가 선택
2. 격리 설치   빈 임시 폴더를 cwd로, 프로젝트 범위로
               npx skills add <source> --skill <선택> -a codex --copy -y
               → <tmp>/.agents/skills/<name>/ 와 <tmp>/skills-lock.json 생성
3. 검사        스크립트·실행 파일 목록 표시, 이름 충돌 확인 (필요하면 --rename)
4. 버킷 반입   <tmp>/.agents/skills/* → <bucket>/skills/
               skills-lock.json의 source·ref·commit·computedHash → bucket.toml
5. 그룹        여러 스킬을 받았으면 저장소 이름으로 그룹 자동 생성 (예: Unity 공식 스킬 묶음)
6. 정리        임시 폴더 삭제
```

임시 폴더에서 실행하므로 실제 하네스 경로에는 아무것도 설치되지 않는다. 로컬 폴더 가져오기는 CLI 없이 버킷이 직접 복사한다.

전제와 대비:
- Node.js 22.20 이상과 네트워크가 필요하다. CLI가 없거나 실패하면 오류 내용을 그대로 보여주고, 버킷 자체의 최소 구현(`git clone` + `SKILL.md` 탐색)으로 대체할 수 있게 한다.
- CLI 버전을 고정해서 실행한다(`npx skills@<version>`). 출력 경로나 lock 형식이 바뀌어도 버킷이 깨지지 않도록 하기 위함.
- 텔레메트리 비활성화 방법은 구현 전에 확인한다.

#### B. 수신함: 외부에서 설치된 스킬 감지

다른 도구로 설치한 스킬은 다음 스캔에서 👻 외부 항목으로 잡힌다. 이를 사이드바 배지(예: "새 스킬 2")와 수신함 목록으로 보여주고, 한 번에 **담기 + 인수**(원본을 버킷으로 옮기고 그 자리를 junction으로 교체)를 할 수 있게 한다.

외부 lock 파일이 있으면 출처 정보를 복구한다.
- 프로젝트: `skills-lock.json`
- 글로벌: `~/.agents/.skill-lock.json`

해시가 일치하면 source·commit을 `bucket.toml`로 가져와서, 수동으로 담은 스킬과 똑같이 업데이트 확인 대상이 된다.

스캔 시점: 버킷 화면이나 패널을 열 때, Command Center의 "다시 스캔", 그리고 `agent.turn.after` 시점에 열려 있는 워크스페이스의 프로젝트 타깃을 가볍게 확인한다. 에이전트가 작업 중에 스킬을 만들어도 바로 수신함에 뜨게 하려는 것이다. 파일 감시(watch)는 MVP 이후에 검토한다.

#### 공통

- 담기 전에 스킬 안의 스크립트·실행 파일 목록을 보여준다(악성 스킬 대비).
- 담기만 하고 배포는 하지 않는다.

### 6.3 배포 / 해제

배포 화면에서 스코프를 고르고, 스킬·그룹 × 타깃 매트릭스의 셀을 토글한다. 토글은 Deployment만 바꾸고, "적용"을 누르면 Reconcile 흐름(미리보기 → 실행 → 재스캔)이 돈다. 적용 후 결과 화면에 하네스별 반영 안내를 띄운다.

- 자동 반영: Claude Code, Codex, OpenCode
- 수동 reload 필요: Copilot(`/skills reload`), Pi(`/reload`), Antigravity·Gemini CLI(`/skills reload`)
- 이미 열린 Paseo 에이전트 중 영향받는 것 목록

### 6.4 Worktree

`worktree.create.after` 훅(Paseo가 기다려 주는 훅, 30초 제한)에서 새 worktree 경로에 프로젝트 Deployment를 적용한다. 훅이 주는 `sourceCheckout`으로 프로젝트 식별자를 계산해 버킷의 `projects/`에서 선언을 찾는다. 훅 안에서는 링크 생성만 하고, 실패해도 throw하지 않는다(throw하면 worktree 생성이 취소됨). 실패는 로그와 다음 스캔에서 ❌로 드러난다.

Claude Code는 worktree에 `.claude/skills`가 없으면 main checkout 것을 대신 읽지만, 나머지 하네스는 그렇지 않으므로 이 훅이 필요하다.

### 6.5 Git 무시 처리

프로젝트 타깃에 만든 junction이 프로젝트 Git에 커밋되면 안 된다. 배포한 Entry 경로를 `.git/info/exclude`의 관리 블록에 추가한다. 이 파일은 커밋되지 않고 worktree 간에 공유된다. 사용자가 원하면 `.gitignore`에 쓰는 옵션을 둔다.

### 6.6 동기화 (Sync)

- 설정에서 원격 Git URL 지정. 인증은 사용자의 Git 자격 증명을 그대로 사용한다(플러그인이 토큰을 보관하지 않음).
- Sync = 변경사항 커밋 → `pull --rebase` → push. 충돌이 나면 자동 해결하지 않고 중단한 뒤 충돌 파일을 보여준다.
- 백업 대상: `skills/`, `bucket.toml`, `groups.toml`, `global.toml`, `projects/`. `.local/`은 제외한다.
- 원격은 private 권장. 외부 스킬의 라이선스 문제를 안내한다.

### 6.7 복원 (새 PC)

1. 원격 URL로 버킷 clone
2. 글로벌 Deployment 미리보기 → 적용
3. `paseo.projects.list()`의 각 프로젝트에 대해 식별자를 계산하고, 버킷의 `projects/`와 일치하는 것을 찾아 "이 프로젝트의 스킬 배포를 적용할까요?"를 띄운다. 원격 없는 프로젝트(`local:`)는 사용자가 경로를 연결한다
4. 이후 새로 등록되는 프로젝트는 `projects.subscribe`로 감지해 같은 확인을 띄운다

### 6.8 출처 업데이트

출처 URL이 있는 스킬은 원격 최신 커밋과 비교해 업데이트 가능 여부를 표시한다. 업데이트는 diff를 보여주고 확인 후 반영한다. 로컬에서 수정한 스킬이면 덮어쓰기 전에 경고한다. 그룹 단위 일괄 확인을 지원한다.

## 7. UI 구성

| 위치 | 내용 |
|---|---|
| 사이드바 항목 → **Skill Bucket 화면** | 탭 3개: Bucket(스킬·그룹 목록, 담기), Deploy(스코프 선택 + 매트릭스), Sync(원격 상태, 마지막 동기화, 충돌) |
| **워크스페이스 패널** | 현재 프로젝트 스코프의 Deploy 매트릭스. 매번 스코프를 고르지 않아도 됨 |
| **Command Center** | 다시 스캔, Sync, 현재 프로젝트에 그룹 배포 |
| **설정 화면** | 버킷 경로, 원격 URL, 고급 타깃 표시, 타깃 카탈로그 오버라이드 |

Deploy 매트릭스:

```text
Scope: [Global ▾]                                     [다시 스캔] [적용(3)]

                     ~/.claude/skills    ~/.agents/skills    ~/.gemini/config/skills
                     Claude·OpenCode     Codex·OpenCode·     Antigravity
                                         Copilot·omp·Pi·Gemini
▾ unity-dev (5)          ✅                 ✅                  ⬜
    unity-cli            ✅                 ✅                  ⬜     → 7개 하네스
    ...
  blender-modeling       ✅                 ⬜                  ⬜     → Claude, OpenCode
  old-helper             👻                 ⬜                  ⬜     [가져오기]
```

텍스트 색상은 `theme.colors`, 레이아웃은 `layout.compact`를 따른다(모바일 대응). 상태는 색만으로 구분하지 않고 아이콘과 텍스트를 함께 쓴다.

## 8. 플러그인 구조

Roster와 같은 레이아웃을 따른다.

```text
paseo-skillbucket/
├── paseo-plugin.json       # requirements.paseo: worktree.create.after, projects.list 지원 버전 이상
├── index.server.ts         # RPC 핸들러, worktree 훅 등록
├── index.client.tsx        # 화면, 사이드바, 패널, Command Center
├── server/
│   ├── scan.ts             # Entry 수집·분류
│   ├── plan.ts             # 순수 함수: desired + snapshot → actions
│   ├── apply.ts            # 링크·복사·안전한 제거
│   ├── bucket.ts           # 버킷 읽기/쓰기, toml
│   ├── importer.ts         # 로컬/Git에서 담기
│   ├── sync.ts             # git 명령 실행
│   └── links.ts            # 플랫폼별 junction/symlink
├── shared/
│   ├── rpc.ts              # Zod 계약
│   └── targets.ts          # 타깃 카탈로그 기본 데이터
├── client/
│   └── locales/            # ko, en ...
└── test/
```

## 9. MVP 범위

| 단계 | 범위 |
|---|---|
| **MVP** | 첫 스캔 + 가져오기 + 인수(Adopt) · 그룹 · 글로벌/프로젝트 배포(기본 타깃) · 상태 5종 매트릭스 · 미리보기/재스캔 · worktree 훅 · Git Sync/복원 |
| 다음 | Git URL에서 담기 + 자동 그룹 · 출처 업데이트/diff · 고급 타깃 · 타깃 카탈로그 오버라이드 UI |
| 나중 | 스킬 편집기 · 마켓 검색 · Roster 프로필 연동 · 컨텍스트 비용 분석 |

## 10. 열린 질문

1. **버킷 기본 위치**: `~/.skillbucket`이 괜찮은가? 아니면 Git으로 관리하는 기존 폴더(예: dotfiles 저장소 하위)를 지정하는 흐름이 우선인가?
2. ~~프로젝트 배포 선언 위치~~ → **결정(2026-11-25): 버킷 `projects/`에 저장.** 2.2절 참고.
3. **원격이 여러 개이거나 fork인 프로젝트**: `origin` 우선으로 충분한지, 사용자가 식별자를 바꿀 수 있어야 하는지.
4. **`skills` CLI 의존**: 받아오기를 CLI에 위임하는 방식(6.2 A)으로 갈지, 처음부터 자체 `git clone` 구현만 할지. 위임하면 지원 소스가 넓지만 Node 22.20+와 외부 CLI 버전에 의존한다.
5. **글로벌과 프로젝트 중복**: 같은 스킬이 글로벌과 프로젝트에 모두 배포되면 하네스별로 처리 방식이 다르다(Claude Code는 personal 우선, Copilot은 project 우선, Codex는 둘 다 표시). 경고만 할지, 막을지.
6. **Antigravity 글로벌 타깃을 기본에 포함할지**: 지금 활성화된 provider라서 포함했지만, 필요 없으면 고급 타깃으로 내린다.
7. ~~복사 fallback 허용 여부~~ → **결정(2026-12-11): 글로벌 Antigravity 타깃(`~/.gemini/config/skills`)에 복사 배포 + `ledger.json` 도입.** agy 1.5.29 실측 결과 Windows NTFS Junction을 스캔에서 무시하고, `~/.skillbucket` 외부 경로는 `read_file` 시스템 보호 경계에 차단됨을 확인.
