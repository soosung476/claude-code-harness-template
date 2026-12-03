# Harness Prototype — 애자일 팀용 2-트랙 Claude 오케스트레이션

팀이 같은 Git 저장소에서 충돌 없이 함께 사용할 수 있도록 설계한 **경량 2-트랙 Claude Code 하네스**입니다.  
무거운 훅 가드·로컬 Git 스냅샷·순차 태스크 채번 없이, 핵심 가치인 **「역할 분리 + 1회용 세션 + 적대적 검수 루프」**만 추출했습니다.

---

## 핵심 개념: 2-트랙 운영

| 구분 | Track 1 — 일상 대화형 (기본) | Track 2 — `dev` 워크플로 (Opt-in) |
|---|---|---|
| **언제 쓰나** | 탐색, Spike, 프로토타이핑, UI 조정, 간단한 버그/오타 수정, PR 리뷰 피드백 반영 | AC(완료 기준)가 정리된 기능 구현, 핵심 비즈니스 로직, 복잡한 버그 수정, 리팩터링 |
| **방식** | 일반 Claude Code처럼 리드(메인 세션)가 직접 빠르게 수정·대화 | 리드가 스펙/AC 정리 → `developer` → `reviewer` → `fixer` (매 단계 새 1회용 세션) |
| **가드 차단** | `.claude/` 엔진 파일 편집·파괴적 `git` 명령 차단, `git stash`·`git restore`는 확인 후 실행 (세션 공통 규칙, 일반 코드는 빠른 이터레이션 우선) | `reviewer`의 편집 도구(`Write`·`Edit`·`NotebookEdit`) 제거, `.claude/` 엔진·로컬 설정 파일 편집(`Edit`/`Write`) 차단, 스냅샷·골든 파일 갱신과 검증 우회는 검수자가 diff로 점검 |
| **결과물** | 즉시 수정된 코드 | 검증된 코드 + AC 검증표 + PR 본문용 요약(`pr_summary`) |

---

## 파일 구성 (외부 런타임 의존성 없음)

```text
.
├── CLAUDE.md                     # 메인 세션(리드)용 2-트랙 운영 가이드
├── README.md                     # 팀 온보딩·적용 가이드 (이 문서)
├── package.json                  # npx github:... 원라인 설치기 메타데이터 · `npm test`
├── bin/
│   └── install.mjs               # .git 없이 하네스 파일만 복사·업데이트하는 설치 스크립트
├── test/
│   └── dev.test.mjs              # dev.js를 가짜 에이전트로 끝까지 돌리는 시나리오 테스트 (설치 대상 아님)
├── .gitattributes                # macOS/Linux/Windows 줄바꿈(LF) 통일 (템플릿 저장소용)
├── .gitignore                    # 개인 설정(.claude/settings.local.json) 무시
└── .claude/
    ├── PROJECT.md                # 팀이 관리하는 프로젝트 스택·검증 명령·코딩 규약
    ├── settings.json             # 읽기 git + 구체적 검증 스크립트 허용, git stash·restore ask, .claude/ 편집·배포·파괴적 git 명령 deny
    ├── workflows/
    │   └── dev.js                # 개발 → 검수 → 수정 오케스트레이터 (실행마다 생성하는 스키마로 JSON 핸드오프)
    └── agents/
        ├── developer.md          # 구현 + 테스트·린트 실행 (1회용)
        ├── reviewer.md           # 편집 도구 차단 + 적대적 검수 (1회용)
        └── fixer.md              # blocker/major 지적 해결 + 회귀 테스트 (1회용)
```

---

## 팀 협업 충돌 방지 설계

1. **태스크 기록 파일을 Git에 남기지 않음**: 단계 간 핸드오프는 `dev.js`가 구조화 출력(JSON)으로 직접 전달하고, 최종 결과는 `pr_summary` 마크다운으로 반환해 **PR 본문**에 붙입니다. 태스크 ID 충돌, `INDEX.md` 충돌, 대용량 로그 유출이 없습니다.
2. **로컬 전용 Git 스냅샷 미사용**: `base_ref` 지정 시 `git merge-base <base_ref> HEAD`로 분기 기준을 구한 뒤 `git diff <기준커밋>`으로 비교하므로, 작업 중 `main`이 앞서 나가도 무관한 커밋이 섞이지 않고 브랜치·`git worktree`·팀원 간 공유에서도 깨지지 않습니다.
3. **`.claude/PROJECT.md` 자동 수정 금지**: 하위 에이전트가 프로젝트 기억 파일을 매번 수정하지 않고 변경 권장만 보고하므로 동시 PR 머지 충돌을 막습니다.
4. **OS·플랜 중립**: Python/Bash 전용 가드 스크립트가 없어 macOS/Linux/Windows 모두 동일하게 동작하며, 모델도 하드코딩하지 않아 팀원별 플랜/엔터프라이즈(Bedrock·Vertex·API) 환경을 자동 상속합니다.
5. **애자일 판정 기준**: `blocker`·`major`만 통과를 차단하고, `minor`·`nit`은 참고 권고사항(`advisories`)으로만 남겨 사소한 지적으로 인한 핑퐁을 줄입니다.

---

## `dev` 워크플로의 판정 방식

- **스키마로 빠짐없이 받기**: `dev.js`는 실행마다 구조화 출력 스키마를 만듭니다. 검수자의 `ac_results`는 스펙의 AC ID(`AC-1`, `AC-2`…)를, `prior_findings`는 이전 라운드 차단 지적 ID를 필수 키로 갖고 다른 키는 허용하지 않습니다. 판정 누락·중복·엉뚱한 ID는 런타임의 스키마 검증에서 걸러지므로 오케스트레이터가 사후에 검사하거나 재검수하지 않습니다. 수정자의 `resolutions`도 열린 차단 지적 ID를 필수 키로 갖습니다.
- **판정은 코드가 계산**: 검수자는 PASS/FAIL을 선언하지 않습니다. `checks.status`가 `PASS`(또는 근거가 적힌 `PREEXISTING_ONLY`) ∧ 모든 AC `MET` ∧ 새 `blocker`·`major` 0건 ∧ 이전 차단 지적 전부 `RESOLVED`일 때만 통과입니다.
- **지적 ID는 오케스트레이터가 부여**: `R<라운드>-<번호>`. 이전에 해결된 차단 지적도 다음 라운드마다 다시 판정해 회귀를 잡습니다.
- **입력은 객체 한 형식**: `args`는 `{ title, goal, requirements, acceptance_criteria, out_of_scope, base_ref?, verify_commands?, max_fix?, notes? }` 객체로만 받고, 그 밖의 형식은 `ERROR`로 돌려보냅니다.

---

## 시작하기 (템플릿 사용 또는 기존 프로젝트 적용)

### 새 프로젝트로 바로 시작 (GitHub Template)
1. 이 저장소 상단의 **`Use this template` → `Create a new repository`** 버튼으로 새 저장소를 생성합니다.
2. 클론 후 `.claude/PROJECT.md`에 프로젝트 스택·검증 명령·코딩 규약을 채우고 커밋합니다.

### 기존 팀 프로젝트에 적용하기 (권장: `npx` 원라인 설치)

> 팀 프로젝트당 **담당자 1명만** 설치해 PR로 머지하면, 나머지 팀원들은 이 템플릿 저장소를 따로 받을 필요 없이 기존 프로젝트 `git pull`만으로 바로 사용할 수 있습니다.

1. **하네스 파일만 설치 (`.git` 복사 없음)**: 적용할 프로젝트 루트에서 실행합니다. (Node.js 18+ 필요)

```bash
# 최초 도입 (기존 파일은 덮어쓰지 않음, .gitignore에 .claude/settings.local.json 자동 추가)
npx github:soosung476/claude-code-harness-template

# 특정 버전(Git 태그)으로 고정 도입
npx github:soosung476/claude-code-harness-template#v1.0.0

# 변경 예정 내역만 미리보기
npx github:soosung476/claude-code-harness-template --dry-run
```

   - `.claude/`와 `CLAUDE.md`만 복사되며, `.git`·`README.md`·설치기(`package.json`, `bin/`)·`.gitattributes`는 대상 프로젝트에 복사되지 않습니다.
   - **수동 복사 대안**: Node.js가 없는 환경이라면 GitHub에서 압축파일을 받아 `.claude/`와 `CLAUDE.md`만 복사하고 `.gitignore`에 `.claude/settings.local.json` 한 줄을 추가하세요. (이미 CRLF 파일이 섞인 기존 프로젝트에는 `.gitattributes`를 바로 복사하지 마세요.)
2. **하네스 추후 업데이트**: 템플릿의 에이전트(`agents/*.md`)·워크플로(`workflows/dev.js`)가 개선되었을 때 아래 명령으로 **팀 설정 파일(`PROJECT.md`, `settings.json`, `CLAUDE.md`)은 보존한 채 엔진 파일만 안전하게 갱신**할 수 있습니다.

```bash
npx github:soosung476/claude-code-harness-template --update
```

3. **`.claude/PROJECT.md` 및 `.claude/settings.json` 맞추기**:
   - `.claude/PROJECT.md`에 기술 스택, 비대화형 검증 명령(예: `pnpm vitest run`, `pytest -q`), 코딩 규약을 적고 커밋합니다.
   - 프로젝트 전용 스크립트(예: `pnpm run test:unit`)가 필요하다면 `.claude/PROJECT.md`에 적은 **구체적 스크립트 이름만** `.claude/settings.json`의 `permissions.allow`에 추가하세요. `npm run *`, `pnpm run *`, `bun run *` 같은 광범위한 허용은 `deploy`·`release`·`db:reset`이나 임의 파일 실행까지 열어주므로 피합니다.
   - 사내 인프라·서버 배포 명령(예: `kubectl apply`, `terraform apply`, `serverless deploy`)은 팀 정책에 맞게 `permissions.deny`에 추가하세요.
4. **(선택) `dev.js` 상단 `CONFIG` 조정**: 팀 정책에 따라 최대 수정 횟수(`maxFix`, 0~3)나 단계별 모델/effort를 필요할 때만 지정합니다.
5. **팀 도입 필수 체크리스트 (원격 CI + `CODEOWNERS`)**:
   - **원격 CI 필수 연동**: 이 경량 하네스는 로컬 테스트 통과를 기계적으로 검증하는 게이트를 두지 않고, Track 1은 검수 단계 자체가 없습니다. 반드시 GitHub Actions 등 원격 CI에서 **① 테스트·린트·타입체크·빌드 실행**과 **② 테스트 삭제, `.skip`/`.only`, 억제 주석, 비밀키 노출 등 위생 검사**를 머지 필수 체크로 설정하세요.
   - **`CODEOWNERS` 설정**: 에이전트 정의와 워크플로가 PR로 무단 변경되지 않도록 `.github/CODEOWNERS`로 승인자를 지정하세요.

```text
# .github/CODEOWNERS 예시
/.claude/agents/       @harness-maintainers
/.claude/workflows/    @harness-maintainers
/.claude/settings.json @harness-maintainers
/CLAUDE.md             @harness-maintainers
```

## 안전장치의 범위와 한계

- 이 프로토타입은 **도입 마찰을 줄이기 위해 `PreToolUse` 훅 가드를 뺀 경량 구성**입니다.
- `settings.json`의 `deny` 규칙으로 프로젝트 루트 기준 `/.claude/agents/**`, `/.claude/workflows/**`, `/.claude/settings.json`, `/.claude/settings.local.json`에 대한 `Edit`/`Write` 도구를 차단해 개발 에이전트가 검수자 정의나 로컬 권한 설정을 변조하는 것을 방지합니다.
  - 전역 `deny` 규칙이므로 Track 1 메인 세션에서도 Claude가 위 `.claude/` 엔진 파일을 직접 수정할 수 없습니다. 하네스 자체를 유지보수할 때는 에디터로 직접 편집하거나 일시적으로 조정한 뒤 PR로 리뷰받으세요.
- `reviewer`는 `disallowedTools`로 `Write`·`Edit`·`NotebookEdit`이 도구 목록에서 빠져 있습니다.
- **에이전트 정의의 `permissionMode`는 메인 세션이 `default`·`dontAsk` 모드일 때만 적용됩니다.** 메인 세션이 `acceptEdits`·`auto`·`bypassPermissions`이면 모든 하위 에이전트가 그 모드로 실행되고 `permissionMode` 설정(`reviewer: default`, `developer`·`fixer: acceptEdits`)은 무시됩니다. 메인 세션이 `plan`이면 하위 에이전트도 `plan`으로 실행됩니다([공식 문서](https://code.claude.com/docs/en/sub-agents)).
  - 테스트 실행을 위해 `Bash`는 열려 있으므로 **`Bash`를 통한 파일 수정·쓰기 `git` 금지는 프롬프트 규약에 의존**합니다. `settings.json`의 `ask`·`deny` 규칙은 모든 모드에서 유지되지만, 목록에 없는 `Bash` 명령은 `acceptEdits`에서는 일반 파일 시스템 명령이, `auto`에서는 분류기가 허용한 명령이, `bypassPermissions`에서는 대부분이 확인 없이 실행될 수 있습니다.
  - `reviewer`를 `default` 모드로 묶어 두는 효과가 필요하면 Track 2를 실행할 때 메인 세션을 `default` 모드로 두고, `bypassPermissions` 모드에서는 Track 2를 실행하지 마세요.
- **스냅샷·골든 파일 갱신과 자동 수정은 명령어가 아니라 결과(diff)로 점검합니다.** 스냅샷 갱신 플래그는 도구마다 다르고(`-u`, `--update`, `--snapshot-update`, Go `-update` 등) 계속 늘어나므로 권한 패턴으로 막지 않습니다. 대신 `reviewer`가 diff에서 스냅샷·골든 파일·기대값 픽스처 변경을 찾아 스펙으로 설명되지 않으면 `blocker`로 지적하고, `developer`·`fixer`는 갱신 사유를 보고해야 합니다. 린트 자동 수정과 포매터 쓰기 명령(`npx eslint --fix`, `npx prettier --write`, `ruff format`, `gofmt -w`, `cargo fmt` 등)도 `allow`에 있어 확인 없이 실행되며, 결과는 같은 diff 검수와 CI로 다시 검증됩니다. Track 1에는 검수 단계가 없으므로 원격 CI 위생 검사에 스냅샷 변경 점검을 포함하세요.
- `settings.json`의 `Bash` `deny` 규칙은 패키지 레지스트리 배포와 `git push --force`/`reset --hard`/`clean -f`/`checkout -- .`/`switch -f`처럼 커밋되지 않은 작업이나 원격 이력을 되돌릴 수 없게 지우는 명령에 대한 **실수 방지용 패턴**이며, 완전한 보안 샌드박스가 아닙니다. 강제 차단이 꼭 필요한 조직에서는 별도 `PreToolUse` 가드 훅과 원격 CI 보호 규칙을 병행하세요.
- `git stash`(쓰기 하위 명령)와 `git restore`는 `deny`가 아니라 `ask`입니다. Track 1 메인 세션에서도 사용자 확인 후 실행할 수 있고, `git stash list`·`git stash show` 조회는 확인 없이 허용됩니다. Track 2 하위 에이전트는 프롬프트 규약상 이 명령을 쓰지 않습니다.
- 이 `deny`·`ask` 규칙은 세션 전체에 적용되므로 **Track 1 메인 세션에도 똑같이 적용**됩니다.

---

## 사용 예시

- **Track 1 (그냥 말하기)**:
  > "로그인 버튼 여백 좀 줄여주고, PR 리뷰에 달린 변수명 오타 고쳐줘."
- **Track 2 (워크플로 요청)**:
  > "쿠폰 만료 검증 로직을 `dev` 워크플로로 구현해줘. 만료 시각 경계값과 중복 사용 차단까지 검증해야 해."

---

## 권장 Git 작업 흐름 (Track 2)

1. 작업 트리가 깨끗한 상태(`git status`에 무관한 미커밋 변경 없음)에서 새 피처 브랜치를 생성합니다. (`git checkout -b feat/coupon-expiry`)
2. 메인 세션과 요구사항·AC를 합의한 뒤 `dev` 워크플로를 실행합니다. (실행 중에는 `pull`/`rebase`를 피합니다.)
3. `PASSED` 결과를 확인하고, 반환된 `pr_summary`를 참고해 커밋·PR을 올립니다. (최종 품질 검증은 팀의 원격 CI와 함께 맞춥니다.)

---

## 하네스 유지보수

- `npm test`(Node 18+, 외부 의존성 없음)는 `dev.js`를 가짜 에이전트로 끝까지 실행합니다. 가짜 에이전트는 워크플로 런타임처럼 응답을 스키마로 검증하므로, 판정·회귀 추적·중단 처리와 스키마 정의가 함께 검증됩니다.
- 새 예외 처리를 넣기 전에 **실제 `dev` 실행에서 그 실패가 났는지** 먼저 확인하고, 재현 시나리오를 `test/dev.test.mjs`에 추가한 뒤 고치세요. 리뷰에서 떠올린 가상의 예외 상황마다 분기를 늘리면 오케스트레이터가 다시 비대해집니다.
