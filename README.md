<div align="center">

# Harness Prototype

**애자일 팀을 위한 경량 2-트랙 Claude Code 하네스**

같은 Git 저장소에서 팀원 모두가 충돌 없이 쓰는 Claude Code 오케스트레이션 템플릿

![Node.js](https://img.shields.io/badge/node-%E2%89%A518-339933?logo=node.js&logoColor=white)
![Dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)
![OS](https://img.shields.io/badge/OS-macOS%20%7C%20Linux%20%7C%20Windows-lightgrey)

[빠른 시작](#빠른-시작) · [어떤 트랙을 쓸까?](#어떤-트랙을-쓸까) · [dev 워크플로](#dev-워크플로-track-2) · [설치와 업데이트](#설치와-업데이트) · [팀 도입 체크리스트](#팀-도입-체크리스트) · [안전장치](#안전장치의-범위와-한계)

</div>

---

무거운 훅 가드, 로컬 Git 스냅샷, 순차 태스크 채번을 모두 빼고 핵심 세 가지만 남겼습니다.

| 역할 분리 | 1회용 세션 | 적대적 검수 루프 |
|---|---|---|
| 개발(`developer`), 검수(`reviewer`), 수정(`fixer`)을 나눕니다. 검수자에게는 편집 도구가 없습니다. | 단계마다 새 세션으로 실행하고, 단계 사이에는 JSON으로만 결과를 넘깁니다. | `blocker`·`major` 지적이 남지 않을 때까지 검수와 수정을 반복합니다. |

---

## 빠른 시작

> [!TIP]
> 팀 프로젝트마다 **담당자 1명만** 설치해서 PR로 머지하면 됩니다. 나머지 팀원은 `git pull`만 하면 바로 쓸 수 있습니다.

```mermaid
flowchart LR
    A["담당자 1명<br/>npx로 설치"] --> B["PROJECT.md 작성<br/>settings.json 조정"]
    B --> C["원격 CI ·<br/>CODEOWNERS 설정"]
    C --> D["PR 머지"]
    D --> E["팀원은<br/>git pull만"]
    E --> F(["바로 사용"])
```

**1. 설치하기**: 적용할 프로젝트 루트에서 실행합니다. (Node.js 18+ 필요)

```bash
npx github:soosung476/claude-code-harness-template
```

**2. 프로젝트 정보 채우기**: `.claude/PROJECT.md`에 기술 스택, 검증 명령, 코딩 규약을 적습니다. ([맞춤 설정](#프로젝트-맞춤-설정))

**3. PR로 머지하기**: 원격 CI와 `CODEOWNERS`도 함께 설정합니다. ([팀 도입 체크리스트](#팀-도입-체크리스트))

설치가 끝나면 Claude Code에 평소처럼 말하면 됩니다. 품질 파이프라인이 필요할 때만 *"dev 워크플로로 구현해줘"* 라고 요청하세요.

> [!NOTE]
> 새 프로젝트라면 이 저장소 상단의 **`Use this template` → `Create a new repository`** 로 저장소를 만든 다음 2단계부터 진행하세요.

---

## 어떤 트랙을 쓸까?

평소에는 대화하며 바로 고치고(Track 1), 검증이 중요한 작업만 `dev` 워크플로에 맡깁니다(Track 2). 두 트랙 모두 마지막 관문은 원격 CI입니다.

```mermaid
flowchart LR
    U(["요청"]) --> Q{"AC가 정리된<br/>중요 작업이고<br/>dev를 요청했나?"}
    Q -->|"아니오 (기본)"| T1["Track 1<br/>리드가 직접 수정<br/>+ 테스트·린트"]
    Q -->|"예 (Opt-in)"| T2[["Track 2 · dev 워크플로<br/>developer → reviewer<br/>⇄ fixer 반복"]]
    T1 --> PR["커밋 · PR"]
    T2 -->|"PASSED<br/>+ pr_summary"| PR
    PR --> CI{"원격 CI<br/>+ CODEOWNERS"}
    CI -->|"통과"| M(["main에 머지"])
```

| | **Track 1 · 일상 대화형** (기본) | **Track 2 · `dev` 워크플로** (Opt-in) |
|---|---|---|
| **언제** | 탐색, Spike, 프로토타이핑<br>UI·문구·설정 조정, 오타·간단한 버그<br>PR 리뷰 코멘트 반영, 코드 설명·디버깅 | AC(완료 기준)가 정리된 기능 구현<br>핵심 비즈니스 로직, 보안·데이터 정합성 작업<br>여러 파일 리팩터링, 원인이 복잡한 버그 |
| **방식** | 메인 세션(리드)이 직접 빠르게 수정 | 리드가 스펙·AC 정리 → `developer` → `reviewer` → `fixer` |
| **검수** | 없음 (원격 CI가 담당) | 적대적 검수 + 코드가 계산하는 판정 |
| **결과물** | 바로 수정된 코드 | 검증된 코드 + AC 검증표 + PR 본문용 `pr_summary` |
| **요청 예시** | "로그인 버튼 여백 좀 줄여주고, PR 리뷰에 달린 변수명 오타 고쳐줘." | "쿠폰 만료 검증 로직을 `dev` 워크플로로 구현해줘. 만료 시각 경계값과 중복 사용 차단까지 검증해야 해." |

> [!NOTE]
> Track 2는 일상적인 표현만으로는 실행되지 않습니다. *"dev 워크플로로"*, *"Track 2로"* 처럼 명시적으로 요청하거나, 리드의 제안에 동의했을 때만 실행됩니다.

---

## `dev` 워크플로 (Track 2)

### 흐름

```mermaid
flowchart LR
    S["리드<br/>스펙·AC 합의"] --> V{"입력<br/>검증"}
    V -.->|"AC 누락·중복 ID"| E(["ERROR"])
    V --> D["developer<br/>구현 + 테스트·린트"]
    D -.->|"진행 불가"| B(["BLOCKED"])
    D --> R["reviewer<br/>적대적 검수<br/>(편집 도구 없음)"]
    R -->|"통과"| P(["PASSED<br/>+ pr_summary"])
    R -->|"blocker·major 남음"| F["fixer<br/>지적 해결<br/>+ 회귀 테스트"]
    F -->|"재검수"| R
    R -.->|"수정 횟수 소진"| X(["FAILED"])
```

- 단계마다 **새 1회용 세션**에서 실행합니다. 실행 중인 파이프라인에는 개입하지 않습니다.
- 수정은 **기본 최대 2회**까지 하고, 0~3회 사이로 조정할 수 있습니다(`max_fix`). 검수는 수정 횟수보다 1회 많은 최대 3회입니다.
- 어느 단계든 에이전트가 오류로 끝나면 `ABORTED`로 중단됩니다.
- 요청이 크면 독립적으로 검증할 수 있는 작은 스토리로 나눠 차례로 실행하세요.

### 단계 사이에는 JSON만 오갑니다

각 에이전트는 앞 단계의 대화를 볼 수 없습니다. 볼 수 있는 것은 **작업 트리의 코드**와 **오케스트레이터(`dev.js`)가 넘겨주는 구조화 출력(JSON)** 뿐입니다. 그래서 태스크 기록 파일이 Git에 남지 않습니다.

```mermaid
sequenceDiagram
    autonumber
    actor Lead as 리드 (메인 세션)
    participant O as dev.js (오케스트레이터)
    participant D as developer
    participant R as reviewer
    participant F as fixer

    Lead->>O: args = 스펙 객체 (title, goal, requirements, AC ...)
    Note over O: 입력 검증 · R-n / AC-n 번호 부여<br/>이번 실행용 출력 스키마 생성
    O->>+D: 스펙 (새 1회용 세션)
    D-->>-O: JSON · 변경 파일, AC별 증명, 실행한 검증
    O->>+R: 스펙 + 개발 보고 (믿지 말고 직접 재검증)
    R-->>-O: JSON · checks, ac_results, findings
    Note over O: 판정 계산 → FAIL<br/>지적 ID 부여 (R1-1, R1-2)
    O->>+F: 스펙 + 차단 지적 R1-1, R1-2 + 미충족 AC
    F-->>-O: JSON · resolutions (FIXED / DISPUTED)
    O->>+R: 스펙 + 수정 보고 + 이전 차단 지적
    R-->>-O: JSON · prior_findings 전부 RESOLVED, 새 차단 지적 0건
    Note over O: 판정 계산 → PASS
    O-->>Lead: PASSED · AC 검증표 · 권고사항 · pr_summary
```

### 입력 (`args`)

`args`는 리드가 사용자와 합의한 내용으로 작성합니다. **객체로만** 받으며, 문자열 같은 다른 형식으로 넘기면 `ERROR`가 반환됩니다. 목록 항목은 배열로 넘깁니다.

| 키 | 필수 | 설명 |
|---|:---:|---|
| `acceptance_criteria` | ✅ | 명령·테스트·관찰로 검증할 수 있는 수락 기준을 1개 이상 적습니다. ID는 중복될 수 없습니다. `"AC-1: ..."`처럼 ID를 붙이거나, 생략하면 순서대로 번호가 붙습니다. |
| `title` | | 작업 제목 |
| `goal` | | 이 작업이 필요한 이유 (1~2줄) |
| `requirements` | | 요구사항 (`R-1`, `R-2`…) |
| `out_of_scope` | | 이번 작업에서 건드리지 않을 범위 |
| `base_ref` | | 이전 커밋까지 합쳐서 검수할 때의 기준점 (예: `main`) |
| `verify_commands` | | `PROJECT.md`에 없지만 이번 작업에서 꼭 돌려야 할 검증 명령 |
| `max_fix` | | 수정 최대 횟수 (기본 2, 0~3) |
| `notes` | | 참고 사항 |

```js
Workflow({ name: "dev", args: {
  title: "쿠폰 만료 검증",
  goal: "만료된 쿠폰이 결제에 적용되는 버그를 막는다",
  requirements: ["R-1: 결제 시 쿠폰 만료 시각을 서버 시간 기준으로 검사"],
  acceptance_criteria: [
    "AC-1: 만료 시각과 같은 시각에 사용하면 거부된다 (경계값 테스트)",
    "AC-2: 이미 사용한 쿠폰은 다시 적용되지 않는다",
  ],
  out_of_scope: ["쿠폰 발급 로직"],
}})
```

### 결과 상태

| 상태 | 의미 | 다음 행동 |
|---|---|---|
| `PASSED` | 판정 조건을 모두 충족 | `pr_summary`로 커밋하고 PR을 올립니다. 권고사항(`minor`·`nit`)과 `PROJECT.md` 갱신 권장도 확인하세요. |
| `FAILED` | 수정 횟수를 다 쓰고도 차단 지적이 남음 | 남은 지적을 확인한 뒤 직접 보완하거나, 스펙을 조정해 다시 실행합니다. |
| `BLOCKED` | `developer`가 진행할 수 없다고 보고함 | 보고된 사유와 질문에 답하고 스펙을 보완합니다. |
| `ABORTED` | 에이전트 실행이 실패해 중단됨 | 원인을 확인한 뒤 다시 실행합니다. |
| `ERROR` | 입력 스펙에 오류가 있음 (AC 누락, 중복 ID, 객체가 아님) | 오류 메시지대로 스펙을 고쳐 다시 호출합니다. |

### 판정 규칙

검수자는 PASS/FAIL을 직접 선언하지 않습니다. **오케스트레이터 코드가** 아래 네 조건이 모두 맞을 때만 통과로 판정합니다.

```mermaid
flowchart LR
    C1["검증 명령<br/>checks.status = PASS<br/>또는 근거가 적힌 PREEXISTING_ONLY"] --> AND{{"네 조건을<br/>모두 충족?"}}
    C2["모든 AC가<br/>MET"] --> AND
    C3["새 blocker · major<br/>0건"] --> AND
    C4["이전 차단 지적<br/>전부 RESOLVED"] --> AND
    AND -->|"예"| P(["PASS"])
    AND -->|"아니오"| X(["FAIL → 수정 단계로"])
```

- **`blocker`·`major`만 통과를 막습니다.** `minor`·`nit`은 참고용 권고사항(`advisories`)으로만 남겨서 사소한 지적 때문에 핑퐁이 길어지지 않게 합니다. 반대로 위 네 조건 중 하나로 기록되지 않은 막연한 우려로는 통과를 막을 수 없습니다.
- 지적 ID(`R<라운드>-<번호>`)는 오케스트레이터가 붙입니다. 이미 해결된 차단 지적도 라운드마다 다시 판정해서 회귀를 잡아냅니다.

지적이 라운드를 거치며 추적되는 예시입니다.

| 지적 | 검수 1 | 수정 1 | 검수 2 | 수정 2 | 검수 3 |
|---|---|---|---|---|---|
| `R1-1` blocker | 발견 | FIXED | RESOLVED | — | RESOLVED (회귀 감시) |
| `R1-2` major | 발견 | DISPUTED | UNRESOLVED (반박 기각) | FIXED | RESOLVED |
| `R1-3` minor | 발견 → 권고 | 비용이 작으면 선택 반영 | — | — | — |
| `R2-1` major | | | 새로 발견 | FIXED | RESOLVED |
| **판정** | FAIL | | FAIL | | **PASS → `PASSED`** |

<details>
<summary><b>자세히: 실행마다 만드는 스키마</b></summary>

<br>

`dev.js`는 실행할 때마다 구조화 출력 스키마를 새로 만듭니다.

- 검수자의 `ac_results`는 스펙의 AC ID(`AC-1`, `AC-2`…)를, `prior_findings`는 이전 라운드 차단 지적 ID를 **필수 키**로 가지며, 그 밖의 키는 허용하지 않습니다.
- 수정자의 `resolutions`도 아직 열린 차단 지적 ID를 필수 키로 가집니다.
- 그래서 판정 누락, 중복, 엉뚱한 ID는 런타임의 스키마 검증 단계에서 걸러집니다. 오케스트레이터가 나중에 따로 검사하거나 재검수하지 않습니다.

```text
스펙의 AC: AC-1, AC-2, AC-3
  → reviewer 스키마  ac_results     = { AC-1, AC-2, AC-3 }   세 키 모두 필수 · 다른 키 금지

이전 라운드 차단 지적: R1-1, R1-2
  → reviewer 스키마  prior_findings = { R1-1, R1-2 }         모두 필수 · 다른 키 금지
  → fixer 스키마     resolutions    = { R1-1, R1-2 }         열린 차단 지적마다 FIXED / DISPUTED
```

</details>

### 권장 Git 작업 흐름

1. 작업 트리가 깨끗한 상태(`git status`에 무관한 미커밋 변경이 없음)에서 피처 브랜치를 만듭니다. `git checkout -b feat/coupon-expiry`
2. 메인 세션과 요구사항·AC를 합의한 뒤 `dev` 워크플로를 실행합니다.
3. `PASSED`를 확인하고, 반환된 `pr_summary`를 참고해 커밋하고 PR을 올립니다. 최종 품질 검증은 팀의 원격 CI가 맡습니다.

> [!WARNING]
> 워크플로 실행 중에는 `pull`·`rebase`·`merge`를 하지 마세요. 무관한 변경이 섞이면 검수자가 "범위 밖 변경"으로 보고 실패 처리할 수 있습니다.

하위 에이전트는 읽기 전용 `git` 명령만 씁니다. 커밋, 브랜치 전환, PR 생성은 메인 세션이나 사용자가 직접 합니다.

---

## 설치와 업데이트

### 설치기 명령

```bash
# 처음 도입 (기존 파일은 덮어쓰지 않음)
npx github:soosung476/claude-code-harness-template

# 특정 버전(Git 태그)으로 고정해 도입
npx github:soosung476/claude-code-harness-template#v1.0.0

# 변경될 내역만 미리 보기
npx github:soosung476/claude-code-harness-template --dry-run

# 이후 업데이트: 팀 설정은 그대로 두고 엔진 파일만 갱신
npx github:soosung476/claude-code-harness-template --update
```

| 옵션 | 설명 |
|---|---|
| `-u`, `--update` | 엔진 파일만 최신 버전으로 덮어씁니다 (팀 파일은 보존) |
| `-f`, `--force` | 하네스 파일을 **모두** 덮어씁니다. 팀 설정도 덮어쓰니 주의하세요 |
| `-d`, `--dir <경로>` | 설치할 디렉터리를 지정합니다 (기본값: 현재 디렉터리) |
| `--dry-run` | 파일을 쓰지 않고 변경될 내역만 출력합니다 |
| `--no-gitignore` | `.gitignore`에 `.claude/settings.local.json`을 자동으로 추가하지 않습니다 |
| `-h`, `--help` | 도움말을 출력합니다 |

### 파일별 동작

| 파일 | 기본 | `--update` | `--force` |
|---|---|---|---|
| **엔진**: `.claude/agents/*.md`, `.claude/workflows/dev.js` | 없으면 생성, 있으면 보존 | **덮어씀** | **덮어씀** |
| **팀**: `.claude/PROJECT.md`, `.claude/settings.json`, `CLAUDE.md` | 없으면 생성, 있으면 보존 | 보존 | **덮어씀** |
| `.gitignore` | `.claude/settings.local.json` 한 줄이 없으면 추가 | 같음 | 같음 |

`.git`, `README.md`, 설치기(`package.json`, `bin/`), `test/`, `.gitattributes`는 대상 프로젝트로 복사되지 않습니다.

<details>
<summary><b>Node.js 없이 수동으로 설치하기</b></summary>

<br>

1. GitHub에서 압축 파일을 받습니다.
2. `.claude/` 폴더와 `CLAUDE.md`만 프로젝트 루트에 복사합니다.
3. `.gitignore`에 `.claude/settings.local.json` 한 줄을 추가합니다.

> ⚠️ CRLF 줄바꿈 파일이 이미 섞여 있는 프로젝트에는 `.gitattributes`를 그대로 복사하지 마세요.

</details>

---

## 프로젝트 맞춤 설정

| 파일 | 할 일 |
|---|---|
| `.claude/PROJECT.md` | 기술 스택, **비대화형** 검증 명령(예: `pnpm vitest run`, `pytest -q`), 코딩 규약을 적고 커밋합니다. 검증 명령은 CI와 같게 맞추세요. |
| `.claude/settings.json` → `permissions.allow` | 프로젝트 전용 스크립트는 **정확한 이름만** 추가합니다. (예: `Bash(pnpm run test:unit)`) |
| `.claude/settings.json` → `permissions.deny` | 사내 인프라·배포 명령을 추가합니다. (예: `kubectl apply`, `terraform apply`, `serverless deploy`) |
| `.claude/workflows/dev.js` → `CONFIG` *(선택)* | 최대 수정 횟수(`maxFix`, 0~3)나 단계별 모델·effort를 필요할 때만 지정합니다. |

> [!CAUTION]
> `npm run *`, `pnpm run *`, `bun run *` 같은 와일드카드는 허용하지 마세요. `deploy`·`release`·`db:reset`은 물론 임의 파일 실행까지 열어 줍니다.

> [!NOTE]
> `dev.js`는 엔진 파일이라 `--update`를 실행하면 덮어써집니다. 작업마다 수정 횟수만 바꾸려면 `CONFIG`를 고치는 대신 `max_fix` 인자를 쓰세요.

---

## 팀 도입 체크리스트

> [!IMPORTANT]
> 이 경량 하네스에는 로컬 테스트 통과를 기계적으로 확인하는 게이트가 없고, Track 1에는 검수 단계도 없습니다. **원격 CI와 `CODEOWNERS`가 최종 방어선입니다.**

- [ ] 담당자 1명이 설치하고 PR로 머지
- [ ] `.claude/PROJECT.md` 작성 (검증 명령을 CI와 일치시키기)
- [ ] **원격 CI 머지 필수 체크 ①**: 테스트, 린트, 타입체크, 빌드
- [ ] **원격 CI 머지 필수 체크 ②**: 위생 검사 (테스트 삭제, `.skip`/`.only`, 억제 주석, 비밀키 노출, 스냅샷 변경)
- [ ] **`CODEOWNERS`** 로 에이전트, 워크플로, 설정 변경의 승인자 지정

```text
# .github/CODEOWNERS 예시
/.claude/agents/       @harness-maintainers
/.claude/workflows/    @harness-maintainers
/.claude/settings.json @harness-maintainers
/CLAUDE.md             @harness-maintainers
```

---

## 안전장치의 범위와 한계

이 하네스는 도입 부담을 줄이려고 `PreToolUse` 훅 가드를 뺀 **경량 구성**입니다. 대신 네 겹의 방어선을 둡니다. **①~③은 실수를 막기 위한 장치일 뿐 완전한 보안 샌드박스가 아니며, 실제로 강제하는 최종 게이트는 ④ 원격 CI입니다.**

```mermaid
flowchart LR
    S1["<b>① settings.json</b><br/>세션 전체 · Track 1·2<br/><br/>allow: 읽기 git,<br/>검증 명령<br/>ask: git stash,<br/>git restore<br/>deny: 엔진 파일 편집,<br/>파괴적 git, 배포"]
    S2["<b>② 에이전트 정의</b><br/>Track 2<br/><br/>reviewer:<br/>Write · Edit ·<br/>NotebookEdit 제거<br/>공통: Agent · Workflow<br/>등 위임 도구 제거"]
    S3["<b>③ 프롬프트 규약<br/>+ diff 검수</b><br/>Track 2<br/><br/>git 쓰기 · 검증 꼼수 금지<br/>reviewer가 diff에서<br/>스냅샷 · 억제 주석 ·<br/>테스트 삭제 적발"]
    S4["<b>④ 원격 게이트</b><br/>필수 · 최종 강제<br/><br/>CI: 테스트 · 린트 ·<br/>타입 · 빌드<br/>+ 위생 검사<br/>CODEOWNERS:<br/>하네스 변경 승인"]
    S1 --> S2 --> S3 --> S4
    classDef gate stroke-width:3px
    class S4 gate
```

### 무엇이 막히나

| 대상 | 규칙 | 적용 범위 |
|---|---|---|
| `.claude/agents/**`, `.claude/workflows/**`, `.claude/settings.json`, `.claude/settings.local.json` 편집 | `deny` (`Edit`/`Write`) | 세션 전체 (Track 1 포함) |
| 파괴적 `git`: `push --force`, `reset --hard`, `clean -f`, `checkout -- .`, `switch -f` 등 | `deny` | 세션 전체 |
| 패키지 레지스트리 배포·로그인: `npm publish`, `cargo publish`, `twine` 등 | `deny` | 세션 전체 |
| `git stash`(쓰기 하위 명령), `git restore` | `ask` (사용자 확인 후 실행) | 세션 전체 |
| 읽기 `git`, `git stash list`/`show`, 검증 스크립트, 린트·포매터 | `allow` | 세션 전체 |
| `reviewer`의 `Write`·`Edit`·`NotebookEdit` | `disallowedTools` | Track 2 검수자 (권한 모드와 무관) |

> [!WARNING]
> **에이전트 정의의 `permissionMode`는 메인 세션이 `default`·`dontAsk`일 때만 적용됩니다.**
> Track 2는 메인 세션을 **`default` 모드**로 두고 실행하세요. **`bypassPermissions` 모드에서는 실행하지 마세요.**

| 메인 세션 모드 | 하위 에이전트가 실행되는 모드 |
|---|---|
| `default` · `dontAsk` | 에이전트 정의를 따름 (`reviewer`: `default`, `developer`·`fixer`: `acceptEdits`) |
| `acceptEdits` · `auto` · `bypassPermissions` | 메인 세션과 같은 모드 (`permissionMode` 설정 무시) |
| `plan` | `plan` |

`reviewer`의 편집 도구는 `disallowedTools`로 빠져 있으므로 모드와 관계없이 쓸 수 없습니다. ([공식 문서](https://code.claude.com/docs/en/sub-agents))

<details>
<summary><b>자세히: Bash 경로, 스냅샷, 자동 수정 점검</b></summary>

<br>

- **`Bash`로 하는 파일 수정은 프롬프트 규약에 의존합니다.** 테스트를 돌리려면 `Bash`를 열어 둬야 하므로, `Bash`를 통한 파일 쓰기와 쓰기 `git` 명령 금지는 프롬프트 규약으로만 지켜집니다. `ask`·`deny` 규칙은 모든 모드에서 유지됩니다. 하지만 목록에 없는 `Bash` 명령은 모드에 따라 확인 없이 실행될 수 있습니다. `acceptEdits`에서는 일반 파일 시스템 명령이, `auto`에서는 분류기가 허용한 명령이, `bypassPermissions`에서는 대부분의 명령이 그렇습니다.
- **스냅샷·골든 파일 갱신은 명령어가 아니라 결과(diff)로 점검합니다.** 갱신 플래그는 도구마다 다르고(`-u`, `--update`, `--snapshot-update`, Go `-update` 등) 계속 늘어나기 때문에 권한 패턴으로 막지 않습니다. 대신 `reviewer`가 diff에서 스냅샷, 골든 파일, 기대값 픽스처 변경을 찾고, 스펙으로 설명되지 않으면 `blocker`로 지적합니다. `developer`·`fixer`는 갱신 사유를 보고해야 합니다.
- **린트 자동 수정과 포매터 쓰기 명령도 허용되어 있습니다.** `npx eslint --fix`, `npx prettier --write`, `ruff format`, `gofmt -w`, `cargo fmt` 등은 확인 없이 실행됩니다. 결과는 같은 diff 검수와 CI에서 다시 검증됩니다.
- **Track 1에는 검수 단계가 없습니다.** 원격 CI 위생 검사에 스냅샷 변경 점검을 꼭 포함하세요.
- **반드시 막아야 하는 조직이라면** 별도의 `PreToolUse` 가드 훅과 원격 CI 보호 규칙을 함께 쓰세요.

</details>

---

## 팀 협업 충돌 방지 설계

| 설계 | 효과 |
|---|---|
| **태스크 기록 파일을 Git에 남기지 않음.** 단계 간 핸드오프는 구조화 출력(JSON)으로 하고, 최종 결과는 `pr_summary`로 PR 본문에 붙입니다. | 태스크 ID·`INDEX.md` 충돌이 없고, 대용량 로그가 저장소에 남지 않습니다. |
| **로컬 Git 스냅샷을 쓰지 않음.** `base_ref`를 지정하면 `git merge-base <base_ref> HEAD`로 분기 기준을 구해 `git diff <기준커밋>`으로 비교합니다. | 작업 중 `main`이 앞서 나가도 무관한 커밋이 섞이지 않습니다. 브랜치, `git worktree`, 팀원 간 공유에서도 깨지지 않습니다. |
| **`PROJECT.md`를 자동으로 고치지 않음.** 하위 에이전트는 변경 권장만 보고하고, 실제 수정은 팀이 PR로 합니다. | 동시에 올라온 PR끼리 머지 충돌이 나지 않습니다. |
| **OS와 플랜에 중립.** Python/Bash 전용 가드 스크립트가 없고 모델도 하드코딩하지 않습니다. | macOS·Linux·Windows에서 똑같이 동작하고, 팀원별 플랜·엔터프라이즈(Bedrock·Vertex·API) 환경을 그대로 이어받습니다. |
| **애자일 판정.** `blocker`·`major`만 차단합니다. | 사소한 지적 때문에 생기는 핑퐁이 줄어듭니다. |

**`base_ref`를 지정했을 때의 비교 기준**

```mermaid
gitGraph
    commit id: "A"
    commit id: "B (merge-base)"
    branch feature
    checkout feature
    commit id: "내 작업"
    checkout main
    commit id: "C (팀원 머지)"
    commit id: "D (팀원 머지)"
```

작업 중에 `main`이 C, D로 앞서 나가도 `git diff main`으로 비교하지 않습니다. `git merge-base main HEAD`로 분기점 **B**를 구한 뒤 `git diff B`로 비교하므로, 검수 대상에는 **내 작업만** 들어갑니다.

---

## 파일 구성

외부 런타임 의존성은 없습니다.

<details>
<summary><b>디렉터리 트리 보기</b></summary>

<br>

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
    ├── settings.json             # 읽기 git + 검증 스크립트 허용, stash·restore 확인, 엔진 편집·배포·파괴적 git 차단
    ├── workflows/
    │   └── dev.js                # 개발 → 검수 → 수정 오케스트레이터 (실행마다 만드는 스키마로 JSON 핸드오프)
    └── agents/
        ├── developer.md          # 구현 + 테스트·린트 실행 (1회용)
        ├── reviewer.md           # 편집 도구 없이 적대적 검수 (1회용)
        └── fixer.md              # blocker·major 지적 해결 + 회귀 테스트 (1회용)
```

</details>

---

## 하네스 유지보수

- **테스트**: `npm test`(Node 18+, 외부 의존성 없음)는 `dev.js`를 가짜 에이전트로 끝까지 실행합니다. 가짜 에이전트도 워크플로 런타임처럼 응답을 스키마로 검증하므로 판정, 회귀 추적, 중단 처리, 스키마 정의가 함께 검증됩니다.
- **예외 처리 원칙**: 새 예외 처리를 넣기 전에 **실제 `dev` 실행에서 그 실패가 났는지** 먼저 확인하세요. 재현 시나리오를 `test/dev.test.mjs`에 추가한 다음 고칩니다. 리뷰에서 떠올린 가상의 예외마다 분기를 늘리면 오케스트레이터가 다시 비대해집니다.
- **엔진 파일 편집**: `deny` 규칙 때문에 Claude는 `.claude/` 엔진 파일을 직접 고칠 수 없습니다. 에디터로 직접 편집하거나, 규칙을 잠시 조정한 뒤 PR로 리뷰를 받으세요.
