# 프로젝트 컨텍스트 (PROJECT)

<!-- 메인 세션과 하위 에이전트(explorer · developer · reviewer · fixer)가 작업 전에 함께 읽습니다.
     팀원 간 머지 충돌을 막기 위해 하위 에이전트는 이 파일을 직접 수정하지 않습니다.
     스택·명령·규약이 바뀌면 담당자가 PR에서 함께 갱신해 주세요. -->

## 개요
- 이름: (프로젝트 이름을 적어 주세요)
- 목적: (서비스/모듈의 핵심 역할을 1~2줄로 적어 주세요)

## 기술 스택
- 언어 / 런타임: (예: TypeScript 5 / Node 22, Python 3.12 등)
- 프레임워크 / 주요 라이브러리: (예: Next.js, FastAPI 등)
- 패키지 매니저: (예: pnpm, uv 등)

## 디렉터리 구조
- `src/`: (주요 소스 위치 설명)
- `tests/`: (테스트 위치 설명)
- `.claude/`, `CLAUDE.md`: Claude 오케스트레이션 설정 (제품 코드 아님)

## 검증 명령
<!-- developer·fixer·reviewer가 이 명령을 그대로 실행하고, explorer가 지도에 인용합니다. CI와 동일하게 맞추세요.
     워치 모드가 기본인 도구는 비대화형 명령(예: `pnpm vitest run`, `npx jest --ci`, `pytest -q`)으로 적고,
     커스텀 스크립트는 `npm run *` 같은 와일드카드 대신 스크립트 이름을 정확히 명시해
     `.claude/settings.json`의 permissions.allow에도 추가하세요 (예: `Bash(pnpm run test:unit)`). -->
| 목적 | 명령 | 비고 |
|---|---|---|
| 의존성 설치 | (예: `pnpm install`) | |
| 테스트 | (예: `pnpm test` / `pytest`) | 필수 |
| 린트 | (예: `pnpm lint` / `ruff check .`) | |
| 타입 검사 | (예: `pnpm typecheck` / `mypy .`) | |
| 빌드 | (예: `pnpm build`) | |

## 코딩 규약 & 주의사항
- (예: 네이밍, 에러 처리, 로깅, 마이그레이션, 절대 건드리면 안 되는 레거시 영역 등)

## 팀 교훈 (반복 주의사항)
<!-- 반복해서 발생하는 실수나 프로젝트 특유의 함정을 짧게 추가합니다. -->
- (아직 없음)
