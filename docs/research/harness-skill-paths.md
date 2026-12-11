# 하네스별 스킬 탐색 경로 조사 (2026-11-25)

공식 문서, 공식 저장소 소스/체인지로그, 로컬 설치본으로 확인. `UNVERIFIED`는 공식 출처로 확인하지 못한 항목.

조사 시점 버전: Claude Code 2.1.332 · Codex CLI 0.172.0 (source `ebd0765`) · OpenCode 2.4.1 · Copilot CLI 1.0.115 · omp 19.1.1 · Pi 1.6.0 (main) · Antigravity agy 1.5.16 · Gemini CLI 0.71.1 (main)

## 1. 경로 × 하네스 매트릭스

✅ 기본으로 읽음 · ⚙️ 옵트인(설정 필요) · ❌ 안 읽음 · ⚠️ deprecated지만 읽음

### 글로벌

| 경로 | Claude | Codex | OpenCode | Copilot CLI | omp | Pi | Antigravity | Gemini CLI |
|---|---|---|---|---|---|---|---|---|
| `~/.claude/skills` | ✅ | ❌ | ✅ | ❌ (v1.0.36에서 제거) | ⚙️ | ❌ | ❌ | ❌ |
| `~/.agents/skills` | ❌ (UNVERIFIED) | ✅ 공식 | ✅ | ✅ (`COPILOT_HOME` 설정 시 ❌) | ✅ | ✅ | ✅ (1.5.16+, 일반 폴더만) | ✅ |
| `~/.codex/skills` | | ⚠️ | | | ⚙️ | | | |
| `~/.config/opencode/skills` | | | ✅ | | ⚙️ | | | |
| `~/.copilot/skills` | | | | ✅ | | | | |
| `~/.omp/agent/skills` | | | | | ✅ | | | |
| `~/.pi/agent/skills` | | | | | ❌ | ✅ | | |
| `~/.gemini/skills` | | | | | ❌ | | ❌ (agy 1.5.29 미인식) | ✅ |
| `~/.gemini/config/skills` | | | | | | | ✅ (전 surface, 일반 폴더만) | |

### 프로젝트

| 경로 | Claude | Codex | OpenCode | Copilot CLI | omp | Pi | Antigravity | Gemini CLI |
|---|---|---|---|---|---|---|---|---|
| `.claude/skills` | ✅ | ❌ | ✅ | ✅ | ✅ | ❌ | ❌ | ❌ |
| `.agents/skills` | ❌ (UNVERIFIED) | ✅ | ✅ | ✅ | ✅ | ✅ (trusted) | ✅ (일반 폴더만) | ✅ (trusted, cwd만) |
| `.agent/skills` | | | | | | | ✅ (공식 호환 경로) | |
| `.opencode/skills` | | | ✅ | | | | | |
| `.github/skills` | | | | ✅ | ✅ (cwd만) | | | |
| `.omp/skills` | | | | | ✅ | | | |
| `.pi/skills` | | | | | | ✅ (trusted) | | |
| `.gemini/skills` | | | | | | | | ✅ (trusted) |
| `.codex/skills` | | ✅ (문서 없음, 소스만) | | | ✅ (cwd만) | | | |

VS Code Copilot Local harness(2027-02 제거 예정)는 `.github/.claude/.agents` 프로젝트 경로와 `~/.copilot`, `~/.claude`, `~/.agents` 유저 경로를 읽음.

## 2. 하네스별 세부

| 하네스 | 부모 디렉터리 탐색 | 하위 깊이 | 같은 이름 중복 처리 | 링크/Junction | 세션 중 반영 |
|---|---|---|---|---|---|
| Claude Code | cwd→repo root. linked worktree에서 `.claude/skills`가 없으면 main checkout 것을 사용 (v2.1.277+) | 하위 폴더 `.claude/skills`는 lazy 로드 | enterprise > personal > project. 같은 링크 대상은 1회 | 따라감. junction 실사용 확인 | 자동 감시, 필요 시 `/reload-skills` |
| Codex | cwd→repo root(`.git` 마커) | 최대 6단계 | 병합 안 함, canonical SKILL.md 경로로만 중복 제거 → 실제 복사본 2개면 2번 표시 | 폴더 링크만 따라감(SKILL.md 파일 링크는 무시) | 자동, 안 되면 재시작 |
| OpenCode | cwd→worktree root, 모든 레벨 | 최대 6단계 | 디렉터리명 ID 기준, 나중 소스가 이김 | 따라감, realpath 감시 | 자동(파일 워처) |
| Copilot CLI | cwd→git root | — | 먼저 찾은 것이 이김(project > personal) | 따라감 (최근 버그 수정 다수), junction UNVERIFIED | `/skills reload` |
| omp | cwd→repo root | 유저 경로 1단계 | 소스 우선순위로 결정, 동일 내용이면 조용히 제거 | 따라감, realpath 중복 제거. junction 로컬 확인 | 미지의 스킬 요청 시 재스캔, `/reload-plugins` |
| Pi | `.agents`는 cwd→git root | 재귀 | 먼저 찾은 것 + 경고 | 따라감, realpath 중복 제거 | `/reload` |
| Antigravity | `.agents`/`.agent`는 cwd→repo root | `skills.json` 선언 폴더는 1단계 | workspace > 선언 > 유저 > 내장 | **❌ Windows Junction 무시 + 외부 realpath `read_file` 차단 (agy 1.5.29 실측)** | `/skills reload` |
| Gemini CLI | 없음(cwd만) | **1단계만** | 나중 소스가 이김 + 경고 | 아마 따라감 (UNVERIFIED) | `/skills reload` |

## 3. 설계 시사점

1. **`.agents/skills` + `.claude/skills` 두 경로면 거의 전부 커버.** 프로젝트 범위는 이 둘로 8개 하네스 모두. 글로벌은 Antigravity만 `~/.gemini/config/skills`가 추가로 필요.
2. **두 경로를 다 켜면 OpenCode·Copilot·omp는 같은 스킬을 두 곳에서 봄.** 둘 다 같은 버킷 원본을 가리키는 junction이면 대부분 realpath로 중복 제거됨. 실제 복사본이면 Codex·VS Code에서 두 번 표시됨 → **복사 fallback은 중복 위험이 있으므로 junction 우선, 복사는 예외적으로만.**
3. **배포는 평평하게(flat).** Gemini CLI·omp 유저 경로·Antigravity 선언 폴더는 1단계만 스캔. `skills/unity/<name>/SKILL.md` 같은 중첩 배포 금지. 그룹은 논리적 개념으로만 유지.
4. **배포 디렉터리명 = 스킬 ID.** OpenCode는 frontmatter `name`이 아니라 디렉터리명으로 식별. 버킷이 대상 경로 안에서 이름 유일성을 보장해야 함.
5. **Worktree:** Claude Code만 main checkout으로 fallback. 나머지는 worktree root에서 탐색이 멈추므로 workspace 생성 시 재배포 훅 필요.
6. **Trust 게이트:** Pi·Gemini CLI는 trusted 프로젝트에서만 프로젝트 스킬을 읽음 → UI에 주석 표시.
7. **재로드 안내:** Claude·Codex·OpenCode는 자동. Copilot·Pi·Antigravity·Gemini는 수동 reload 필요 → 배포 후 하네스별 안내.
8. **`~/.codex/skills`는 deprecated.** 새 배포 대상에서 제외하고, 스캔 대상으로만 유지.

## 4. 출처

- Claude Code: https://code.claude.com/docs/en/skills · https://code.claude.com/docs/en/claude-directory · https://code.claude.com/docs/en/managed-settings · https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md
- Codex: https://learn.chatgpt.com/docs/build-skills · https://github.com/openai/codex (`codex-rs/ext/skills/src/host_roots.rs`, `loader/host.rs`, `loader/host_merge.rs`)
- OpenCode: https://opencode.ai/docs/skills/ · https://github.com/anomalyco/opencode/blob/dev/CHANGELOG.md
- Copilot: https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-command-reference#skill-locations · https://github.com/github/copilot-cli/blob/main/changelog.md · https://code.visualstudio.com/docs/copilot/customization/agent-skills
- omp: https://github.com/can1357/oh-my-pi/blob/main/docs/skills.md (`packages/coding-agent/src/discovery/*`)
- Pi: https://github.com/badlogic/pi-mono/blob/main/packages/coding-agent/docs/skills.md
- Antigravity: https://antigravity.google/docs/skills.md
- Gemini CLI: https://github.com/google-gemini/gemini-cli/blob/main/docs/cli/skills.md
