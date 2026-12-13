# Claude Code Harness Template 사용 가이드

[프로젝트 소개로 돌아가기](../README.md)

![Node.js](https://img.shields.io/badge/node-%E2%89%A518-339933?logo=node.js&logoColor=white)
![Dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)
![OS](https://img.shields.io/badge/OS-macOS%20%7C%20Linux%20%7C%20Windows-lightgrey)

[빠른 시작](#빠른-시작) · [어떤 트랙을 쓸까?](#어떤-트랙을-쓸까) · [dev 워크플로](#dev-워크플로-track-2) · [설치와 업데이트](#설치와-업데이트) · [팀 도입 체크리스트](#팀-도입-체크리스트) · [안전장치](#안전장치의-범위와-한계)

---

간단한 작업은 Claude Code의 메인 세션에서 바로 처리합니다. 구현과 검수를 분리하고 싶을 때는 `dev` 워크플로를 요청하세요. 아래에서는 작업을 나누고 결과를 취합하는 메인 세션을 **리드**라고 부릅니다.

| 리드 주도 | 역할별 모델 | 블라인드 검수 | 1회용 세션 |
|---|---|---|---|
| 리드(메인 세션)가 작업을 나누고, 작업·지적마다 누구에게 어떤 모델로 맡길지 정합니다. | 탐색은 Sonnet, 구현·수정은 리드가 등급을 고르고, 검수는 Opus xhigh가 맡습니다. | 검수자는 작성자의 보고를 받지 않고 **스펙과 코드만** 봅니다. 편집 도구도 없습니다. | 단계마다 새 세션으로 실행하고, 단계 사이에는 JSON으로만 결과를 넘깁니다. |

```mermaid
flowchart LR
    L(["리드"]) --> E["explorer<br/>Sonnet · low<br/>작업 지도"]
    E --> L2(["리드<br/>작업 분할 · 등급 선택"])
    L2 --> D["developer ×N<br/>병렬 · 리드가 등급 선택"]
    D --> R["reviewer<br/>Opus · xhigh<br/>블라인드 검수"]
    R -->|"통과"| P(["PASSED"])
    R -->|"차단 지적"| L3(["리드<br/>지적 배정 · 등급 선택"])
    L3 --> F["fixer ×N<br/>병렬 · 리드가 등급 선택"]
    F --> R
```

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
    Q -->|"아니오 (기본)"| T1["Track 1<br/>리드가 직접 수정<br/>(필요하면 explorer)"]
    Q -->|"예 (Opt-in)"| T2[["Track 2 · dev 워크플로<br/>explorer → developer ×N<br/>→ reviewer ⇄ fixer ×N"]]
    T1 --> PR["커밋 · PR"]
    T2 -->|"PASSED<br/>+ pr_summary"| PR
    PR --> CI{"원격 CI<br/>+ CODEOWNERS"}
    CI -->|"통과"| M(["main에 머지"])
```

| | **Track 1 · 일상 대화형** (기본) | **Track 2 · `dev` 워크플로** (Opt-in) |
|---|---|---|
| **언제** | 탐색, Spike, 프로토타이핑<br>UI·문구·설정 조정, 오타·간단한 버그<br>PR 리뷰 코멘트 반영, 코드 설명·디버깅 | AC(완료 기준)가 정리된 기능 구현<br>핵심 비즈니스 로직, 보안·데이터 정합성 작업<br>여러 파일 리팩터링, 원인이 복잡한 버그 |
| **방식** | 메인 세션(리드)이 직접 빠르게 수정. 조사가 넓으면 `explorer`로 지도부터 | 리드가 스펙·AC 정리 → `explorer` 지도 → 작업 분할 → `developer` 병렬 → `reviewer` → 리드가 `fixer` 배정 |
| **검수** | 없음 (원격 CI가 담당) | 블라인드 검수 + 이전 지적 재확인 + 코드가 계산하는 판정 |
| **결과물** | 바로 수정된 코드 | 검증된 코드 + 작업 분담표 + AC 검증표 + PR 본문용 `pr_summary` |
| **요청 예시** | "로그인 버튼 여백 좀 줄여주고, PR 리뷰에 달린 변수명 오타 고쳐줘." | "쿠폰 만료 검증 로직을 `dev` 워크플로로 구현해줘. 만료 시각 경계값과 중복 사용 차단까지 검증해야 해." |

> [!NOTE]
> Track 2는 일상적인 표현만으로는 실행되지 않습니다. *"dev 워크플로로"*, *"Track 2로"* 처럼 명시적으로 요청하거나, 리드의 제안에 동의했을 때만 실행됩니다.

---

## `dev` 워크플로 (Track 2)

### 역할과 모델

| 역할 | 실행 방식 | 모델 · effort | 하는 일 |
|---|---|---|---|
| **리드** | 메인 세션 | 세션 모델 | 스펙·AC 합의, 작업 분할과 등급 선택, 지적 배정·면제, 결과 보고 |
| `explorer` | 리드가 `Agent` 도구로 호출 | Sonnet · low (에이전트 정의에 고정) | 관련 코드·자료를 훑어 **작업 지도** 작성. 읽기 전용 |
| `developer` | `dev` build · 병렬 | **리드가 작업마다 등급 선택** | 담당 파일·AC 구현 + 테스트 |
| `reviewer` (블라인드) | `dev`가 자동 실행 | Opus · xhigh | 스펙과 작업 트리만 보고 검수 |
| `reviewer` (재확인) | `dev`가 자동 실행 (추적 중인 차단 지적이 있을 때) | Opus · xhigh | 이전 차단 지적이 지금 코드에서 재현되는지만 판정 |
| `fixer` | `dev` fix · 병렬 | **리드가 배정마다 등급 선택** (`fix_policy: "auto"`면 규칙으로 자동 배정) | 배정된 지적 해결 + 회귀 테스트 |

리드가 고르는 등급은 세 가지입니다. 이름은 `.claude/workflows/dev.js`의 `CONFIG.tiers`에 정의되어 있어 팀이 바꿀 수 있습니다.

| 등급 | 모델 · effort | 이런 작업에 |
|---|---|---|
| `light` | Sonnet · high | 기계적 리팩터·이름 변경, 이미 있는 패턴을 따르는 구현, 설정·문구, 테스트 보강 |
| `standard` | Opus · medium | 일반 기능 구현, 여러 모듈을 잇는 로직, 원인이 분명한 버그 |
| `heavy` | Opus · high | 금액·권한·동시성·트랜잭션 등 정합성·보안 핵심, 원인 불명 버그, 설계 판단이 필요한 변경 |

### 흐름

Workflow는 실행 도중 리드에게 물어볼 수 없습니다. 그래서 **리드가 판단할 지점마다 워크플로가 끝나고 리드에게 돌아옵니다.** 리드는 결과를 보고 다음 단계를 호출합니다.

```mermaid
flowchart TB
    S["리드<br/>스펙·AC 합의"] --> X["explorer (선택)<br/>작업 지도"]
    X --> P["리드<br/>tasks 작성<br/>(담당 files · tier · depends_on)"]
    P --> B
    subgraph B ["Workflow dev · build"]
        direction LR
        D1["developer T-1"] & D2["developer T-2"] --> R1["블라인드 검수"]
        D1 --> D3["developer T-3<br/>(T-1에 의존)"] --> R1
    end
    B -->|"PASSED"| OK(["pr_summary"])
    B -.->|"BLOCKED · ABORTED<br/>+ state"| P
    B -->|"NEEDS_FIX<br/>open_items + state"| A["리드<br/>assignments 작성<br/>(items · tier · files)<br/>오탐은 waive"]
    A --> FX
    subgraph FX ["Workflow dev · fix"]
        direction LR
        F1["fixer F1-1"] & F2["fixer F1-2"] --> R2["블라인드 검수"] --> V2["재확인"]
    end
    FX -->|"PASSED"| OK
    FX -->|"NEEDS_FIX"| A
    FX -.->|"수정 횟수 소진"| NG(["FAILED"])
```

- **병렬 실행**: 의존성이 없는 작업은 동시에 시작하고, `depends_on`이 있는 작업은 선행 작업이 끝나는 즉시 시작합니다. 선행 작업의 요약·인계 메모(`handoff_notes`)가 후속 워커에게 전달됩니다.
- **같은 작업 트리 공유**: 워커들은 같은 작업 트리에서 일합니다. 그래서 동시에 실행될 수 있는 작업끼리는 담당 `files`가 겹치면 안 되고, 오케스트레이터가 실행 전에 이를 검사합니다.
- **이어서 호출**: 리드에게 돌아오는 결과에 `state`가 있으면 `next` 안내에 적힌 stage(`build`·`review`·`fix`)로 `state`를 그대로 넘겨 이어 갑니다. 워커·검수자가 중단돼도 이미 끝난 일은 다시 하지 않습니다.
- **자동 배정**: build에 `fix_policy: "auto"`를 주면 `NEEDS_FIX`에서 리드에게 돌아오지 않고, 워크플로가 규칙대로 수정자를 배정해 `PASSED`·`FAILED`까지 이어 갑니다(위 그림의 리드 배정 단계를 건너뜀). 아래 [수정 배정 방식](#수정-배정-방식-fix_policy)을 참고하세요.
- 수정은 **기본 최대 2라운드**까지 하고, 0~3 사이로 조정할 수 있습니다(`max_fix`). 검수는 최초 1회와 각 수정 후 1회씩 진행합니다. 기본 설정에서는 최대 3회입니다.
- 요청이 크면 독립적으로 검증할 수 있는 작은 스토리로 나눠 차례로 실행하세요.

### 블라인드 검수

작성자의 설명이 검수에 영향을 주지 않도록, 새 결함을 찾는 검수와 이전 지적을 재확인하는 검수를 별도 세션에서 진행합니다.

| | 블라인드 검수 (매 라운드) | 재확인 (추적 중인 차단 지적이 있을 때) |
|---|---|---|
| **받는 것** | 스펙 + 작업 트리 | 스펙 + 작업 트리 + 이전 차단 지적 |
| **받지 않는 것** | 작성자 보고, 작업 계획, 탐색 지도, 이전 검수 결과, 라운드 정보 | 작성자 보고, 수정자의 조치 설명(`FIXED`·`DISPUTED`) |
| **하는 일** | 검증 명령 실행, AC 판정, 결함 탐색 | 지적된 문제가 지금 코드에서 재현되는지, 회귀하지 않았는지 판정 |
| **모델** | Opus · xhigh | Opus · xhigh |

- 둘 다 **새 1회용 세션**에서 `CLAUDE.md` 없이(`omitClaudeMd`) 실행되므로, 리드와 나눈 대화도 이전 단계의 맥락도 볼 수 없습니다. 검수 쪽에는 **작성자의 말이 하나도 들어가지 않습니다.**
- 수정자의 반박(`DISPUTED`)은 리드만 읽습니다. 지적이 오탐이었다면 재확인 때 재현되지 않으므로 해결로 판정되고, 그래도 남으면 리드가 반박과 재확인 근거를 함께 보고 재배정하거나 면제합니다.
- 두 검수자는 같은 작업 트리에서 검증 명령(빌드 산출물·테스트 DB·포트 등)이 서로 간섭하지 않도록 **차례로** 실행합니다.
- 블라인드 검수자는 이전 지적을 모르므로 같은 결함을 새 ID로 다시 보고할 수 있습니다. 리드가 같은 배정으로 묶으면 됩니다.

> [!NOTE]
> **왜 헤드리스(`claude -p`)가 아닌가요?** `claude -p --bare`로 띄우면 더 완전히 격리할 수 있지만, `--bare`는 `ANTHROPIC_API_KEY` 인증만 지원해 구독 플랜 팀원은 쓸 수 없습니다. 또 Workflow 스크립트는 셸을 실행할 수 없어서 스키마 강제와 코드 판정을 잃게 됩니다. 이 하네스는 "작성자 보고를 아예 주지 않는 새 세션"으로 같은 효과를 냅니다.

### 단계 사이에는 JSON만 오갑니다

각 에이전트는 앞 단계의 대화를 볼 수 없습니다. 볼 수 있는 것은 **작업 트리의 코드**와 **오케스트레이터(`dev.js`)가 넘겨주는 구조화 출력(JSON)** 뿐입니다. build와 fix 사이의 상태는 결과의 `state`를 리드가 그대로 되돌려 주는 방식으로 넘기므로 태스크 기록 파일이 Git에 남지 않습니다.

```mermaid
sequenceDiagram
    autonumber
    actor Lead as 리드 (메인 세션)
    participant Ex as explorer
    participant O as dev.js
    participant D as developer ×N
    participant R as reviewer
    participant F as fixer ×N

    Lead->>+Ex: 목표 · 요구 · 조사 범위
    Ex-->>-Lead: 작업 지도 (관련 영역 · 흐름 · 위험 · 분할 제안)
    Lead->>O: build · 스펙 + tasks (files · tier · depends_on)
    Note over O: 입력 검증 · 병렬 파일 겹침 검사<br/>작업별 출력 스키마 생성
    O->>+D: 작업별 지시 (작업마다 다른 모델)
    D-->>-O: JSON · 변경 파일, 담당 AC 증명, 인계 메모
    O->>+R: 스펙만 (블라인드)
    R-->>-O: JSON · checks, ac_results, findings
    Note over O: 판정 계산 → FAIL · 지적 ID 부여 (R1-1, R1-2)
    O-->>Lead: NEEDS_FIX · open_items + reports + state
    Lead->>O: fix · state + assignments (items · tier)
    O->>+F: 배정별 지적 (배정마다 다른 모델)
    F-->>-O: JSON · resolutions (FIXED / DISPUTED)
    O->>R: 블라인드 검수 · 스펙만
    R-->>O: checks, ac_results, findings (새 차단 지적 0건)
    O->>R: 재확인 · 이전 지적만 (수정 조치 설명 없음)
    R-->>O: prior_findings 전부 RESOLVED
    Note over O: 판정 계산 → PASS
    O-->>Lead: PASSED · 작업 분담표 · AC 검증표 · pr_summary
```

### 입력: build

리드는 사용자와 합의한 내용으로 `args` 객체를 작성합니다. JSON 문자열로 전달된 경우에도 객체로 해석할 수 있으면 실행합니다.

| 키 | 필수 | 설명 |
|---|:---:|---|
| `acceptance_criteria` | ✅ | 명령·테스트·관찰로 검증할 수 있는 수락 기준을 1개 이상 적습니다. ID는 중복될 수 없습니다. `"AC-1: ..."`처럼 ID를 붙이거나, 생략하면 순서대로 번호가 붙습니다. |
| `tasks` | | 리드가 나눈 작업 목록. 생략하면 `standard` 등급 단일 워커가 전체를 맡습니다(`tier`로 등급만 바꿀 수 있음). |
| `title` | | 작업 제목 |
| `goal` | | 이 작업이 필요한 이유 (1~2줄) |
| `requirements` | | 요구사항 (`R-1`, `R-2`…) |
| `out_of_scope` | | 이번 작업에서 건드리지 않을 범위 |
| `base_ref` | | 이전 커밋까지 합쳐서 검수할 때의 기준점 (예: `main`) |
| `verify_commands` | | `PROJECT.md`에 없지만 이번 작업에서 꼭 돌려야 할 검증 명령 |
| `max_fix` | | 수정 최대 라운드 (기본 2, 0~3) |
| `fix_policy` | | 수정 배정 방식. `"lead"`(기본, 리드가 배정) 또는 `"auto"`(워크플로가 규칙대로 배정). 아래 [수정 배정 방식](#수정-배정-방식-fix_policy) 참고 |
| `notes` | | 스펙 참고 사항. **검수자에게도 전달되므로** 구현 힌트는 `tasks[].context`에 넣으세요. |

`tasks`의 각 항목입니다.

| 키 | 필수 | 설명 |
|---|:---:|---|
| `tier` | ✅ | `light` · `standard` · `heavy` |
| `id` | | 작업 ID (생략 시 `T-1`, `T-2`…) |
| `title`, `instructions` | | 작업 이름과 리드 지시 |
| `files` | 병렬이면 ✅ | 담당 파일·디렉터리. 동시에 실행될 수 있는 작업끼리 겹치면 `ERROR` (glob은 앞쪽 디렉터리로 보수적으로 비교) |
| `acceptance_criteria` | 작업이 둘 이상이면 ✅ | 이 작업이 맡는 AC ID. 모든 AC가 어느 작업엔가 배정되어야 합니다. |
| `depends_on` | | 먼저 끝나야 하는 작업 ID. 순환이면 `ERROR` |
| `context` | | 탐색 지도 발췌 등 워커만 보는 참고 자료 |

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
  tasks: [
    { id: "CORE", title: "만료·중복 검증", tier: "heavy",
      files: ["src/coupon/validate.ts", "src/coupon/validate.test.ts"],
      acceptance_criteria: ["AC-1", "AC-2"],
      context: "explorer: 만료 비교는 validate.ts:42, 사용 이력은 repo.ts의 findUsage()" },
    { id: "MSG", title: "오류 메시지 상수 정리", tier: "light",
      files: ["src/coupon/messages.ts"] },
    { id: "API", title: "결제 API에 검증 연결", tier: "standard",
      files: ["src/checkout/apply-coupon.ts"], depends_on: ["CORE"],
      acceptance_criteria: ["AC-1"] },
  ],
}})
```

### 입력: fix

`NEEDS_FIX` 결과(`fix_policy: "lead"`)를 받으면 리드가 열린 항목을 배정해 이어서 호출합니다. 한 번 수정했는데도 다시 열린 항목에는 마지막 배정 등급(`prev_tier`)과 그 수정자의 조치(`prev_attempt`)가 붙어 있습니다. 한 단계 올려 배정하고, 조치를 참고해 지시와 범위를 정하세요.

```js
Workflow({ name: "dev", args: {
  stage: "fix",
  state: /* 직전 결과의 state를 한 글자도 바꾸지 않고 그대로 */,
  assignments: [
    { items: ["R1-1", "AC-2"], tier: "heavy", files: ["src/coupon/validate.ts"],
      instructions: "경계값은 서버 시간 기준. R1-1과 AC-2는 같은 원인" },
    { items: ["R1-2", "R1-4"], tier: "light", files: ["src/coupon/messages.ts"] },
  ],
  waive: [{ id: "R1-3", reason: "스펙상 의도된 동작 — 사용자 확인" }],
}})
```

| 키 | 설명 |
|---|---|
| `state` | **가장 최근** 결과의 `state` 그대로. 체크섬이 맞지 않으면 `ERROR` (변조·누락 방지). 예전 state를 다시 쓰면 수정 횟수 제한을 우회하므로 쓰지 마세요. |
| `assignments[].items` | 배정할 항목 ID. `open_items`(차단 지적 `R…`, 미충족 `AC-n`, 검증 실패 `CHECKS`)를 **모두** 배정해야 합니다. `advisory_items`(`minor`·`nit`)는 선택입니다. |
| `assignments[].tier` | 이 배정을 맡을 수정자의 등급 (필수) |
| `assignments[].files` | 담당 파일. 배정이 둘 이상이면 필수이고 겹치면 안 됩니다. |
| `assignments[].instructions` | 리드 지시 (예: `DISPUTED` 반박을 참고한 방향) |
| `waive` | 리드가 오탐이라고 확인한 차단 지적만 `{ id, reason }`으로 면제합니다. `AC-n`·`CHECKS`는 면제할 수 없습니다. 면제 내역은 `pr_summary`에 남습니다. |

### 수정 배정 방식 (`fix_policy`)

| | `lead` (기본) | `auto` |
|---|---|---|
| 차단 항목이 나오면 | `NEEDS_FIX`로 리드에게 돌아옴 | 워크플로가 배정하고 바로 수정 → 재검수 |
| 수정자 등급 | 리드가 배정마다 선택 | 규칙: 항목을 담당한 작업의 등급 |
| 리드가 받는 결과 | build 1회 + 수정 라운드마다 1회, 그때마다 `state`를 다시 적음 | 대개 최종 결과 1회 |
| 리드 개입 | 매 라운드 배정·면제 | `FAILED`(오탐 면제), `BLOCKED`·`ABORTED`일 때만 |
| 이런 작업에 | 보안·정합성 핵심이라 지적마다 판단이 필요할 때 | 지적이 많을 것 같은 큰 작업, 세션이 이미 길 때, 작업별 등급만으로 충분할 때 |

`auto`의 배정 규칙(`dev.js`의 `CONFIG.autoFix`에서 조정):

1. **담당 작업 찾기**:
   - 지적은 위치에 적힌 경로(`src/a.ts:12`, `` `src/a.ts:12` ``, `src/a.ts#L12`, 쉼표로 나열한 여러 경로 등)가 **모두 같은 한 작업**의 영역일 때 그 작업에 속합니다. 가장 구체적으로 맞는 작업을 씁니다.
   - `AC-n`은 그 AC를 맡은 작업이 하나일 때 그 작업에 속합니다.
   - 담당 파일이 없는 작업(저장소 전체)은 작업이 하나뿐일 때만 담당으로 봅니다.
2. **등급**:
   - 담당 작업이 있으면 그 등급을 씁니다. 없으면 작업 중 최고 등급과 `defaultTier` 중 높은 쪽을 씁니다.
   - `blocker`는 `blockerFloor`(기본 `standard`) 이상으로 배정합니다.
   - 수정 뒤에도 다시 열린 항목은 마지막 배정보다 한 단계 올립니다(`heavy`가 최대).
3. **묶음**:
   - 담당 작업별로 묶어 병렬로 실행합니다.
   - 다음 경우에는 수정자 하나에 저장소 전체 범위로 모두 맡깁니다: 담당 작업을 하나로 정할 수 없는 항목(`CHECKS`, 작업 영역 밖이나 여러 작업에 걸친 지적, 같은 영역을 여러 작업이 맡은 경우)이 있을 때, 다시 열린 항목이 있을 때(이전 범위로는 해결되지 않았으므로), 묶음끼리 파일이 겹칠 때.
4. 다시 배정된 수정자는 이전 수정 시도의 조치(`FIXED`·`DISPUTED` 설명과 범위 밖 요청)를 함께 받습니다. `auto`에서는 이 기록이 state에 이어지므로 중단 뒤 재개해도 유지됩니다(`lead`에서는 리드가 `prev_attempt`로 받아 지시로 넘깁니다). 검수자 쪽에는 여전히 작성자의 말이 가지 않습니다.
5. 권고(`minor`·`nit`)는 배정하지 않고, 면제는 `auto`에서도 리드만 할 수 있습니다.

### 이어서 호출하기

결과에 `state`가 있으면 `next`에 적힌 대로 이어 갑니다.

| 결과 | `state` 종류 | 이어서 호출 | 동작 |
|---|---|---|---|
| `NEEDS_FIX` (`lead`) | `fix` | `{ stage: "fix", state, assignments, waive? }` | 배정된 수정 → 재검수 |
| `BLOCKED`, `ABORTED`(워커) | `tasks` | `{ stage: "build", state, tasks? }` | 끝나지 않은 작업만 실행 → 검수. `tasks`에 같은 `id`로 넘긴 필드는 기존 정의에 덮어쓰고, 새 `id`는 전체 정의로 추가합니다. 완료된 작업은 다시 정의할 수 없습니다. 다시 실행되는 워커에게는 이전 시도가 중단됐다고 알려 줍니다. |
| `ABORTED`(검수·재확인) | `review` | `{ stage: "review", state }` | 검수만 다시 실행 |
| `ABORTED`(수정자 · `lead`) | `fix` | 이 결과의 `state`와 같은 배정으로 `fix` | 배정 전체를 다시 실행 (성공한 배정은 이미 고친 코드를 확인). 이번 면제와 성공한 배정의 변경 파일은 state에 반영되어 있습니다. |
| `ABORTED`(수정자 · `auto`) | `fix` | `{ stage: "fix", state, waive? }` | 열린 항목(`open_items`가 함께 옴)을 다시 자동 배정 (중단은 등급을 올리지 않음) |
| `FAILED`(남은 것이 차단 지적뿐) | `final` | `{ stage: "fix", state, waive }` | 배정 불가, 오탐 면제만 → 모두 면제되면 `PASSED` |

수정자가 중단된 뒤의 state에서 남은 항목을 **모두 면제**하면, 중단된 수정이 작업 트리를 바꿨을 수 있으므로 바로 `PASSED`로 끝내지 않고 다시 검수합니다. `fix_policy`는 처음 build에서만 정할 수 있고, 이어서 호출할 때 바꾸면 `ERROR`입니다.

### 결과 상태

| 상태 | 의미 | 다음 행동 |
|---|---|---|
| `PASSED` | 판정 조건을 모두 충족 | `pr_summary`로 커밋하고 PR을 올립니다. 권고사항·면제 내역·`scope_requests`·`PROJECT.md` 갱신 권장도 확인하세요. |
| `NEEDS_FIX` | 차단 항목이 남았고 수정 기회가 있음 (`lead`에서만) | `open_items`를 배정해 `stage: "fix"`로 이어서 호출합니다. |
| `FAILED` | 수정 횟수를 다 쓰고도 차단 항목이 남음 | 남은 것이 오탐 지적뿐이면 면제할 수 있습니다. 아니면 직접 보완하거나 스펙을 조정해 다시 실행합니다. |
| `BLOCKED` | 워커가 진행할 수 없다고 보고함 (의존 작업은 `SKIPPED`) | 사유에 답한 뒤 `state`로 build를 이어서 호출합니다. |
| `ABORTED` | 에이전트 실행이 실패해 중단됨 | `next` 안내대로 `state`로 이어서 호출합니다. |
| `ERROR` | 입력 오류 (AC 누락·형식 오류, 중복 ID, 없는 등급, 파일 겹침, state 변조, 배정 누락, stage 불일치 등) | 오류 메시지대로 고쳐 다시 호출합니다. |

결과에는 리드가 지금 판단하는 데 필요한 것만 담습니다.

- **`reports`**: **이번 호출에서** 실행된 워커·수정자의 보고입니다.
  - 들어 있는 것: 요약, 변경 파일, 가정, `scope_requests`, 막힌 사유, 자가 검증 실패(`failed_checks`), 스스로 미충족이라고 본 AC(`ac_not_met`), 수정자의 반박(`disputed`).
  - 빼는 것: AC 증명과 검증 로그 원문, `FIXED` 설명. 검수자가 코드로 직접 다시 확인하기 때문입니다. 빈 값도 생략합니다.
  - 이 보고는 **리드만** 보고, 검수자에게는 전달되지 않습니다.
- **중간 결과**(`NEEDS_FIX`·`BLOCKED`·`ABORTED`): 누적 기록(작업 분담·경과·변경 파일)은 싣지 않고 `state` 안에만 둡니다.
- **최종 결과**(`PASSED`·`FAILED`): 작업 분담, 작업 경과, AC 검증, 권고, 면제, `PROJECT.md` 갱신 권장을 `pr_summary` 한곳에 모읍니다. 최상위에는 요약과 함께 `reports`·`trail`, 그리고 `changed_files`·`waived`·`remaining`을 둡니다. 면제할 수 있는 `FAILED`에는 `open_items`·`state`·`next`도 옵니다.
- **경로**: 변경 파일은 저장소 루트 기준 상대 경로로 정리합니다. 에이전트가 절대 경로로 보고하면, 작업의 담당 범위를 실마리로 루트를 추정해 바꿉니다. 그래서 PR 요약에 로컬 경로가 들어가지 않습니다.

### 리드 컨텍스트 관리

리드는 판단할 때마다 결과를 받고, `lead` 방식에서는 `state`를 다시 적어 보내므로 리드의 컨텍스트에 기록이 쌓입니다. 같은 모의 시나리오에서 작업 3개를 실행하고, 1차 검수에서 차단 지적 5건과 권고 3건을 받은 뒤 수정 2회 만에 통과하도록 설정했습니다. 아래 수치는 리드가 받은 결과와 다시 전송한 `state`의 글자 수이며, 전체 토큰 사용량이나 비용은 측정하지 않았습니다.

| | 리드가 받는 결과 | 리드가 다시 적는 `state` | 합계 |
|---|---|---|---|
| v2.0.0 | 32,563자 | 12,263자 | 44,826자 |
| v2.1.0 · `lead` | 22,952자 | 12,359자 | 35,311자 (−21%) |
| v2.1.0 · `auto` | 6,451자 | 0자 | 6,451자 (−86%) |

- **`state`가 컨텍스트 압축으로 사라지면 이어서 호출할 수 없습니다.** 작업 트리의 변경은 남지만, 추적 중이던 지적과 수정 횟수는 사라집니다. 그래서 Track 2는 깨끗한 세션에서 시작하고, 진행 중에는 다른 탐색이나 대화를 섞지 마세요.
- **스토리 하나에 세션 하나**: 스토리가 끝나 커밋했으면 다음 스토리는 새 세션에서 시작합니다.
- **탐색 지도는 발췌해서 넘깁니다**: 지도 전체를 `context`에 넣으면 리드가 그만큼 다시 출력합니다. 작업마다 필요한 부분만 넣으세요. `explorer`의 지도는 80줄 이내로 제한되어 있습니다.

### 판정 규칙

검수자는 PASS/FAIL을 직접 선언하지 않습니다. **오케스트레이터 코드가** 아래 네 조건이 모두 맞을 때만 통과로 판정합니다.

```mermaid
flowchart LR
    C1["검증 명령<br/>checks.status = PASS<br/>또는 근거가 적힌 PREEXISTING_ONLY"] --> AND{{"네 조건을<br/>모두 충족?"}}
    C2["모든 AC가<br/>MET"] --> AND
    C3["블라인드 검수의<br/>새 blocker · major 0건"] --> AND
    C4["재확인한 이전 차단 지적<br/>전부 RESOLVED<br/>(리드 면제분 제외)"] --> AND
    AND -->|"예"| P(["PASS"])
    AND -->|"아니오"| X(["NEEDS_FIX → 리드가 배정"])
```

- **`blocker`·`major`만 통과를 막습니다.** `minor`·`nit`은 참고용 권고사항으로만 남겨서 사소한 지적 때문에 핑퐁이 길어지지 않게 합니다.
- 지적 ID(`R<라운드>-<번호>`)는 오케스트레이터가 붙입니다. 이미 해결된 차단 지적도 라운드마다 재확인해서 회귀를 잡아냅니다.

지적이 라운드를 거치며 추적되는 예시입니다.

| 지적 | 검수 1 | 리드 배정 | 수정 1 | 검수 2 (블라인드 + 재확인) | 리드 배정 | 수정 2 | 검수 3 |
|---|---|---|---|---|---|---|---|
| `R1-1` blocker | 발견 | F1-1 · heavy | FIXED | RESOLVED | — | — | RESOLVED (회귀 감시) |
| `R1-2` major | 발견 | F1-2 · light | DISPUTED | UNRESOLVED (재현됨) → 리드가 반박 검토 | F2-1 · **standard** (한 단계 올림) | FIXED | RESOLVED |
| `R1-3` major | 발견 | **면제** (오탐 확인) | — | — | — | — | — |
| `R1-4` minor | 발견 → 권고 | F1-2에 선택 포함 | 반영 | — | — | — | — |
| `R2-1` major | | | | 블라인드 검수가 새로 발견 | F2-2 · standard | FIXED | RESOLVED |
| **판정** | NEEDS_FIX | | | NEEDS_FIX | | | **PASS → `PASSED`** |

<details>
<summary><b>자세히: 실행마다 만드는 스키마와 state</b></summary>

<br>

`dev.js`는 실행할 때마다 구조화 출력 스키마를 새로 만듭니다.

- 워커의 `ac_proofs`는 **그 작업에 배정된** AC ID를 필수 키로 가집니다.
- 블라인드 검수자의 `ac_results`는 스펙의 모든 AC ID를, 재확인 검수자의 `prior_findings`는 추적 중인 차단 지적 ID를 **필수 키**로 가지며, 그 밖의 키는 허용하지 않습니다.
- 수정자의 `resolutions`는 **그 배정에 들어 있는** 차단 지적 ID를 필수 키로 가집니다.
- 그래서 판정 누락, 중복, 엉뚱한 ID는 런타임의 스키마 검증 단계에서 걸러집니다.

```text
스펙의 AC: AC-1, AC-2 · 작업 CORE=[AC-1, AC-2], API=[AC-1]
  → developer CORE  ac_proofs      = { AC-1, AC-2 }
  → developer API   ac_proofs      = { AC-1 }
  → reviewer(블라인드) ac_results   = { AC-1, AC-2 }   모두 필수 · 다른 키 금지

추적 중인 차단 지적: R1-1, R1-2 · 배정 F1-1=[R1-1, AC-2], F1-2=[R1-2, R1-4(minor)]
  → fixer F1-1      resolutions    = { R1-1 }
  → fixer F1-2      resolutions    = { R1-2 }          권고(R1-4)는 조치 보고 대상 아님
  → reviewer(재확인) prior_findings = { R1-1, R1-2 }
```

`state`에는 종류(`tasks`·`review`·`fix`·`final`), 스펙, 라운드, 추적 중인 지적과 마지막 판정, 열린 항목, 누적된 작업 경과·변경 파일이 들어 있고, 정렬된 JSON의 FNV-1a 체크섬이 붙습니다. 리드가 항목을 빼거나 스펙을 바꾸면 이어서 하는 호출이 `ERROR`로 거부되고, 종류와 다른 stage로 넘겨도 거부됩니다. 저장소 밖에 기록을 남기지 않는 대신, 리드가 예전 state를 다시 쓰는 것까지는 막지 못합니다.

</details>

### 권장 Git 작업 흐름

1. 작업 트리가 깨끗한 상태(`git status`에 무관한 미커밋 변경이 없음)에서 피처 브랜치를 만듭니다. `git checkout -b feat/coupon-expiry`
2. 메인 세션과 요구사항·AC를 합의하고, 리드가 탐색·작업 분할을 거쳐 `dev` 워크플로를 실행합니다.
3. `PASSED`를 확인하고, 반환된 `pr_summary`를 참고해 커밋하고 PR을 올립니다. 최종 품질 검증은 팀의 원격 CI가 맡습니다.

> [!WARNING]
> build부터 마지막 fix까지는 `pull`·`rebase`·`merge`를 하지 마세요. 무관한 변경이 섞이면 검수자가 "범위 밖 변경"으로 보고 실패 처리할 수 있습니다. 단계 사이에 리드가 코드를 직접 고치는 것도 피하세요(추적·재확인 대상에서 빠집니다).

하위 에이전트는 읽기 전용 `git` 명령만 씁니다. 커밋, 브랜치 전환, PR 생성은 메인 세션이나 사용자가 직접 합니다.

---

## 설치와 업데이트

### 설치기 명령

```bash
# 처음 도입 (기존 파일은 덮어쓰지 않음)
npx github:soosung476/claude-code-harness-template

# 특정 버전(Git 태그)으로 고정해 도입 (v1.x는 단일 호출 루프인 이전 계약)
npx github:soosung476/claude-code-harness-template#v2.1.0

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
| **엔진**: `.claude/agents/*.md`(`explorer`·`developer`·`reviewer`·`fixer`), `.claude/workflows/dev.js` | 없으면 생성, 있으면 보존 | **덮어씀** | **덮어씀** |
| **팀**: `.claude/PROJECT.md`, `.claude/settings.json`, `CLAUDE.md` | 없으면 생성, 있으면 보존 | 보존 | **덮어씀** |
| `.gitignore` | `.claude/settings.local.json` 한 줄이 없으면 추가 | 같음 | 같음 |

`.git`, `README.md`, `docs/`, 설치기(`package.json`, `bin/`), `test/`, `.gitattributes`는 대상 프로젝트로 복사되지 않습니다.

> [!IMPORTANT]
> **이전 버전에서 `--update`할 때**: 이번 버전은 `CLAUDE.md`(팀 파일)의 Track 2 절차가 바뀌었습니다. `--update`는 팀 파일을 보존하므로, 새 `CLAUDE.md`의 Track 2 절을 팀 `CLAUDE.md`에 직접 옮겨 주세요. 옛 절차대로 `tasks` 없이 build를 호출해도 동작하지만(단일 `standard` 워커), `NEEDS_FIX` 이후 fix 배정 절차는 새 `CLAUDE.md`에만 있습니다.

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
| `.claude/workflows/dev.js` → `CONFIG` *(선택)* | 등급별 모델·effort(`tiers`), 검수·재확인 모델(`review`·`verify`), 최대 수정 횟수(`maxFix`, 0~3)를 바꿉니다. |
| `.claude/agents/explorer.md` → `model`·`effort` *(선택)* | 탐색자 모델을 바꿉니다 (기본 `sonnet` · `low`). |

> [!CAUTION]
> `npm run *`, `pnpm run *`, `bun run *` 같은 와일드카드는 허용하지 마세요. `deploy`·`release`·`db:reset`은 물론 임의 파일 실행까지 열어 줍니다.

> [!NOTE]
> - `dev.js`와 에이전트 정의는 엔진 파일이라 `--update`를 실행하면 덮어써집니다. 작업마다 수정 횟수만 바꾸려면 `max_fix` 인자를 쓰세요.
> - 모델은 별칭(`sonnet`·`opus`)으로만 지정하므로 Anthropic API·Bedrock·Vertex 등 각 팀원의 제공자 설정을 그대로 따릅니다.
> - 팀원 환경에 `CLAUDE_CODE_EFFORT_LEVEL`이 설정되어 있으면 등급별 effort보다 그 값이 우선합니다. `CLAUDE_CODE_SUBAGENT_MODEL_FORCE=1`이면 에이전트별 모델 지정이 무시될 수 있습니다.

---

## 팀 도입 체크리스트

> [!IMPORTANT]
> 이 경량 하네스에는 로컬 테스트 통과를 기계적으로 확인하는 게이트가 없고, Track 1에는 검수 단계도 없습니다. **원격 CI와 `CODEOWNERS`가 최종 방어선입니다.**

- [ ] 담당자 1명이 설치하고 PR로 머지
- [ ] `.claude/PROJECT.md` 작성 (검증 명령을 CI와 일치시키기)
- [ ] **원격 CI 머지 필수 체크 ①**: 테스트, 린트, 타입체크, 빌드
- [ ] **원격 CI 머지 필수 체크 ②**: 위생 검사 (테스트 삭제, `.skip`/`.only`, 억제 주석, 비밀키 노출, 스냅샷 변경)
- [ ] **`CODEOWNERS`** 로 에이전트, 워크플로, 설정 변경의 승인자 지정
- [ ] 팀의 작업 성격에 맞춰 수정 배정 기본값(`CONFIG.fixPolicy`: `lead`·`auto`)과 자동 배정 규칙(`CONFIG.autoFix`) 확인
- [ ] 팀의 플랜·예산에 맞춰 `CONFIG.tiers`와 검수 모델 확인 (검수 라운드마다 블라인드 Opus xhigh가 1회, 추적 중인 차단 지적이 있으면 재확인 Opus xhigh가 1회 더 실행됩니다. 비용을 줄이려면 `CONFIG.verify`를 `high`로)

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
    S2["<b>② 에이전트 정의</b><br/>Track 1·2<br/><br/>explorer · reviewer:<br/>Write · Edit ·<br/>NotebookEdit 제거<br/>공통: Agent · Workflow<br/>등 위임 도구 제거"]
    S3["<b>③ 오케스트레이터<br/>+ 블라인드 검수</b><br/>Track 2<br/><br/>병렬 파일 겹침 · state 변조<br/>· 배정 누락 거부<br/>reviewer가 diff에서<br/>스냅샷 · 억제 주석 ·<br/>테스트 삭제 적발"]
    S4["<b>④ 원격 게이트</b><br/>필수 · 최종 강제<br/><br/>CI: 테스트 · 린트 ·<br/>타입 · 빌드<br/>+ 위생 검사<br/>CODEOWNERS:<br/>하네스 변경 승인"]
    S1 --> S2 --> S3 --> S4
    classDef gate stroke-width:3px
    class S4 gate
```

### 무엇이 막히나

| 대상 | 규칙 | 적용 범위 |
|---|---|---|
| `.claude/agents/**`, `.claude/workflows/**`, `.claude/settings.json`, `.claude/settings.local.json` 편집 | `deny` (`Edit` 규칙 — `Write` 등 모든 파일 편집 도구에 적용) | 세션 전체 (Track 1 포함) |
| 파괴적 `git`: `push --force`, `reset --hard`, `clean -f`, `checkout -- .`, `switch -f` 등 | `deny` | 세션 전체 |
| 패키지 레지스트리 배포·로그인: `npm publish`, `cargo publish`, `twine` 등 | `deny` | 세션 전체 |
| `git stash`(쓰기 하위 명령), `git restore` | `ask` (사용자 확인 후 실행) | 세션 전체 |
| 읽기 `git`, `git stash list`/`show`, 검증 스크립트, 린트·포매터 | `allow` | 세션 전체 |
| `explorer`·`reviewer`의 `Write`·`Edit`·`NotebookEdit` | `disallowedTools` | 권한 모드와 무관 |
| 병렬 작업·배정의 담당 파일 겹침, `state` 변조, 열린 항목 배정 누락, AC·CHECKS 면제 | `dev.js` 입력 검증 (`ERROR`) | Track 2 |

> [!WARNING]
> **에이전트 정의의 `permissionMode`는 메인 세션이 `default`·`dontAsk`일 때만 적용됩니다.**
> Track 2는 메인 세션을 **`default` 모드**로 두고 실행하세요. **`bypassPermissions` 모드에서는 실행하지 마세요.**

| 메인 세션 모드 | 하위 에이전트가 실행되는 모드 |
|---|---|
| `default` · `dontAsk` | 에이전트 정의를 따름 (`explorer`·`reviewer`: `default`, `developer`·`fixer`: `acceptEdits`) |
| `acceptEdits` · `auto` · `bypassPermissions` | 메인 세션과 같은 모드 (`permissionMode` 설정 무시) |
| `plan` | `plan` |

`explorer`·`reviewer`의 편집 도구는 `disallowedTools`로 빠져 있으므로 모드와 관계없이 쓸 수 없습니다. ([공식 문서](https://code.claude.com/docs/en/sub-agents))

<details>
<summary><b>자세히: 병렬 작업, Bash 경로, 스냅샷, 자동 수정 점검</b></summary>

<br>

- **병렬 워커는 같은 작업 트리를 씁니다.** `git worktree` 격리는 쓰지 않습니다(워크플로 스크립트는 git을 실행할 수 없어 결과를 합칠 수 없음). 대신 담당 `files`를 나누고, 오케스트레이터가 겹침을 실행 전에 거부합니다. 워커는 담당 밖 파일을 고치지 않고 `scope_requests`로 리드에게 넘기며, 포매터도 자기 파일에만 씁니다. 다른 워커의 진행 중 변경 때문에 전체 테스트가 잠시 실패할 수 있으므로, 최종 판정은 모든 워커가 끝난 뒤 블라인드 검수자가 직접 돌린 검증으로 합니다.
- **`Bash`로 하는 파일 수정은 프롬프트 규약에 의존합니다.** 테스트를 돌리려면 `Bash`를 열어 둬야 하므로, `Bash`를 통한 파일 쓰기와 쓰기 `git` 명령 금지는 프롬프트 규약으로만 지켜집니다. `ask`·`deny` 규칙은 모든 모드에서 유지됩니다. 하지만 목록에 없는 `Bash` 명령은 모드에 따라 확인 없이 실행될 수 있습니다.
- **스냅샷·골든 파일 갱신은 명령어가 아니라 결과(diff)로 점검합니다.** 블라인드 검수자는 작성자의 갱신 사유를 받지 않으므로, **스펙으로 설명되지 않는** 스냅샷·골든 파일·기대값 픽스처 변경을 `blocker`로 지적합니다. 워커는 정당한 갱신이면 그 이유를 `assumptions`에 적고, 리드가 확인합니다.
- **린트 자동 수정과 포매터 쓰기 명령도 허용되어 있습니다.** 결과는 같은 diff 검수와 CI에서 다시 검증됩니다.
- **Track 1에는 검수 단계가 없습니다.** 원격 CI 위생 검사에 스냅샷 변경 점검을 꼭 포함하세요.
- **반드시 막아야 하는 조직이라면** 별도의 `PreToolUse` 가드 훅과 원격 CI 보호 규칙을 함께 쓰세요.

</details>

---

## 팀 협업 충돌 방지 설계

| 설계 | 효과 |
|---|---|
| **태스크 기록 파일을 Git에 남기지 않음.** 단계 간 핸드오프는 구조화 출력(JSON)과 리드가 되돌려 주는 `state`로 하고, 최종 결과는 `pr_summary`로 PR 본문에 붙입니다. | 태스크 ID·`INDEX.md` 충돌이 없고, 대용량 로그가 저장소에 남지 않습니다. |
| **로컬 Git 스냅샷을 쓰지 않음.** `base_ref`를 지정하면 `git merge-base <base_ref> HEAD`로 분기 기준을 구해 `git diff <기준커밋>`으로 비교합니다. | 작업 중 `main`이 앞서 나가도 무관한 커밋이 섞이지 않습니다. |
| **`PROJECT.md`를 자동으로 고치지 않음.** 하위 에이전트는 변경 권장만 보고하고, 실제 수정은 팀이 PR로 합니다. | 동시에 올라온 PR끼리 머지 충돌이 나지 않습니다. |
| **OS와 제공자에 중립.** Python/Bash 전용 가드 스크립트가 없고, 모델은 별칭(`sonnet`·`opus`)으로만 지정합니다. | macOS·Linux·Windows에서 똑같이 동작하고, 팀원별 제공자(Anthropic API·Bedrock·Vertex) 설정을 그대로 이어받습니다. |
| **애자일 판정.** `blocker`·`major`만 차단하고, 오탐은 리드가 사유와 함께 면제할 수 있습니다. | 사소한 지적이나 오탐 때문에 생기는 핑퐁이 줄어듭니다. |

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
├── CLAUDE.md                     # 메인 세션(리드)용 2-트랙 운영 가이드 · 작업 분할·등급·배정 규칙
├── README.md                     # 프로젝트 소개와 예시
├── docs/
│   └── guide.md                  # 설치·운영·유지보수 가이드 (이 문서)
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
    │   └── dev.js                # build(병렬 구현 → 블라인드 검수) · fix(배정 수정 → 블라인드 검수 + 재확인) 오케스트레이터
    └── agents/
        ├── explorer.md           # 코드·자료 조사 → 작업 지도 (Sonnet · low, 읽기 전용)
        ├── developer.md          # 담당 작업 구현 + 테스트 (병렬 워커, 등급은 리드가 선택)
        ├── reviewer.md           # 편집 도구 없이 [블라인드 검수] · [지적 재확인]
        └── fixer.md              # 배정된 지적 해결 + 회귀 테스트 (병렬, 등급은 리드가 선택)
```

</details>

---

## 하네스 유지보수

- **테스트**: `npm test`(Node 18+, 외부 의존성 없음)는 `dev.js`를 가짜 에이전트로 끝까지 실행합니다. 가짜 에이전트도 워크플로 런타임처럼 응답을 스키마로 검증하고, 병렬 호출 순서에 기대지 않도록 에이전트 종류와 라벨로 응답을 고릅니다. 판정, 병렬·의존성 실행(전이 의존 포함), 블라인드 검수 프롬프트(라운드 무관·작성자 말 배제), `state` 왕복·변조 거부, 배정·면제 검증, 회귀 추적, 중단 뒤 이어서 호출하기(워커·검수·수정자, 중단 뒤 면제 시 재검수), 자동 배정(위치 표기 해석·담당 작업 찾기·등급 규칙·한 단계 올림·범위 넓히기·단일 수정자로 합치기·중단 뒤 재배정·이전 조치 전달), 리드에게 가는 결과의 크기(중간 결과에 누적 기록 없음·보고 필드 제한), 절대 경로 정리, 에이전트 파일·설치기 목록 일치가 함께 검증됩니다.
- **예외 처리 원칙**: 새 예외 처리를 넣기 전에 **실제 `dev` 실행에서 그 실패가 났는지** 먼저 확인하세요. 재현 시나리오를 `test/dev.test.mjs`에 추가한 다음 고칩니다. 리뷰에서 떠올린 가상의 예외마다 분기를 늘리면 오케스트레이터가 다시 비대해집니다.
- **엔진 파일 편집**: `deny` 규칙 때문에 Claude는 `.claude/` 엔진 파일을 직접 고칠 수 없습니다. 에디터로 직접 편집하거나, 규칙을 잠시 조정한 뒤 PR로 리뷰를 받으세요.
