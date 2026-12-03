// .claude/workflows/dev.js를 가짜 agent()로 끝까지 실행하는 시나리오 테스트.
// 실행: npm test  (Node 18+, 외부 의존성 없음)
//
// 가짜 agent()는 워크플로 런타임처럼 응답을 opts.schema로 검증한다. 그래서 시나리오의 응답이
// 스키마와 어긋나면 테스트가 실패하고, 오케스트레이터가 스키마에 기대는 가정도 함께 검증된다.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const SOURCE = readFileSync(new URL('../.claude/workflows/dev.js', import.meta.url), 'utf8')
const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor
const runDev = new AsyncFunction('args', 'agent', 'phase', 'log', SOURCE.replace(/^export const meta/m, 'const meta'))

// ---------------------------------------------------------------- 최소 JSON Schema 검증기 (dev.js가 쓰는 부분만)
function validate(schema, value, path = '$') {
  if (schema.enum && !schema.enum.includes(value)) return [`${path}: ${JSON.stringify(value)}은(는) 허용 값이 아님`]
  switch (schema.type) {
    case 'object': {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return [`${path}: object가 아님`]
      const props = schema.properties || {}
      const errors = []
      for (const key of schema.required || []) if (!(key in value)) errors.push(`${path}.${key}: 필수 키 누락`)
      if (schema.additionalProperties === false) {
        for (const key of Object.keys(value)) if (!(key in props)) errors.push(`${path}.${key}: 허용되지 않은 키`)
      }
      for (const [key, sub] of Object.entries(props)) if (key in value) errors.push(...validate(sub, value[key], `${path}.${key}`))
      return errors
    }
    case 'array':
      if (!Array.isArray(value)) return [`${path}: array가 아님`]
      return value.flatMap((v, i) => validate(schema.items, v, `${path}[${i}]`))
    case 'string':
      return typeof value === 'string' ? [] : [`${path}: string이 아님`]
    default:
      return [`${path}: 지원하지 않는 스키마 타입 ${schema.type}`]
  }
}

// 런타임 규칙: 루트는 object + properties, required ⊆ properties (어긋나면 agent()가 throw)
function assertSchemaSane(schema, path = '$') {
  if (schema.type === 'object') {
    assert.ok(schema.properties, `${path}: properties 없음`)
    for (const key of schema.required || []) assert.ok(key in schema.properties, `${path}: required '${key}'가 properties에 없음`)
    for (const [key, sub] of Object.entries(schema.properties)) assertSchemaSane(sub, `${path}.${key}`)
  } else if (schema.type === 'array') {
    assertSchemaSane(schema.items, `${path}[]`)
  }
}

// ---------------------------------------------------------------- 시나리오 실행기
async function run(args, steps) {
  const calls = []
  const logs = []
  const harnessErrors = [] // 시나리오·픽스처 오류: dev.js의 call()이 예외를 삼키므로 따로 모아 마지막에 드러낸다
  const agent = async (prompt, opts) => {
    const step = steps[calls.length]
    calls.push({ prompt, opts })
    try {
      assert.ok(step, `예상하지 못한 ${opts.agentType} 호출 (${calls.length}번째)`)
      assert.equal(opts.agentType, step.type, `${calls.length}번째 호출의 에이전트 종류`)
      assertSchemaSane(opts.schema)
      assert.equal(opts.schema.type, 'object')
    } catch (e) {
      harnessErrors.push(e)
      throw e
    }
    const response = typeof step.respond === 'function' ? step.respond(prompt, opts) : step.respond
    if (response === null) return null
    if (response instanceof Error) throw response
    const errors = validate(opts.schema, response)
    if (errors.length) {
      const e = new Error(`${calls.length}번째 ${opts.agentType} 응답이 스키마와 다름: ${errors.join('; ')}`)
      harnessErrors.push(e)
      throw e
    }
    return response
  }
  const result = await runDev(args, agent, () => {}, (m) => logs.push(m))
  if (harnessErrors.length) throw harnessErrors[0]
  assert.equal(calls.length, steps.length, '에이전트 호출 수')
  return { result, calls, logs }
}

// ---------------------------------------------------------------- 응답 픽스처
const ARGS = {
  title: '쿠폰 만료 검증',
  goal: '만료된 쿠폰 사용을 막는다',
  requirements: ['만료 시각 검증'],
  acceptance_criteria: ['AC-1: 만료 시각이 지나면 쿠폰 사용이 거부된다', 'AC-2: 같은 쿠폰을 두 번 쓸 수 없다'],
  out_of_scope: ['관리자 UI'],
}
const AC = ['AC-1', 'AC-2']
const PASSING_CHECKS = [{ command: 'pnpm test', result: 'PASS', summary: '42 passed' }]

const acMap = (ids, status = 'MET') => Object.fromEntries(ids.map((id) => [id, { status, evidence: `${id} 테스트 통과` }]))

const devDone = (over = {}) => ({
  status: 'DONE',
  summary: '만료 검증 구현',
  changed_files: ['src/coupon.ts', 'src/coupon.test.ts'],
  ac_proofs: Object.fromEntries(AC.map((id) => [id, { status: 'MET', proof: 'pnpm test' }])),
  checks_run: PASSING_CHECKS,
  assumptions: [],
  notes_for_reviewer: '',
  project_md_update_needed: '',
  blocked_reason: '',
  ...over,
})

const review = ({ checks = 'PASS', preexisting = [], ac = acMap(AC), findings = [], prior, summary = '검수 요약' } = {}) => ({
  checks: { status: checks, summary: 'pnpm test 실행', preexisting_failures: preexisting },
  ac_results: ac,
  findings,
  ...(prior ? { prior_findings: prior } : {}),
  summary,
})

const finding = (severity, title) => ({
  severity,
  title,
  location: 'src/coupon.ts:10',
  problem: `${title} 문제`,
  evidence: '재현 명령 결과',
  expected: '기대 동작',
})

const fix = (resolutions, over = {}) => ({
  summary: '지적 수정',
  changed_files: ['src/coupon.ts'],
  ...(resolutions ? { resolutions } : {}),
  checks_run: PASSING_CHECKS,
  project_md_update_needed: '',
  ...over,
})

const verdicts = (entries) =>
  Object.fromEntries(Object.entries(entries).map(([id, status]) => [id, { status, evidence: `${id} ${status}` }]))

const resolutions = (entries) =>
  Object.fromEntries(Object.entries(entries).map(([id, action]) => [id, { action, detail: `${id} ${action}` }]))

// ---------------------------------------------------------------- 입력 검증
test('args가 객체가 아니면 에이전트를 부르지 않고 ERROR', async () => {
  const { result } = await run('AC-1: 문자열 스펙은 받지 않는다', [])
  assert.equal(result.status, 'ERROR')
  assert.match(result.error, /객체/)
})

test('AC가 없으면 ERROR', async () => {
  const { result } = await run({ title: 'x', requirements: ['a'] }, [])
  assert.equal(result.status, 'ERROR')
  assert.match(result.error, /AC/)
})

test('AC ID가 중복되면 ERROR', async () => {
  const { result } = await run({ title: 'x', acceptance_criteria: ['AC-1: a', 'AC-1: b'] }, [])
  assert.equal(result.status, 'ERROR')
  assert.match(result.error, /AC-1/)
})

test('ID가 없는 AC는 비어 있는 다음 번호를 받는다', async () => {
  const ids = ['AC-2', 'AC-1']
  const { calls } = await run({ title: 'x', acceptance_criteria: ['AC-2: 명시', '번호 없음'] }, [
    { type: 'developer', respond: devDone({ ac_proofs: Object.fromEntries(ids.map((id) => [id, { status: 'MET', proof: 'ok' }])) }) },
    { type: 'reviewer', respond: review({ ac: acMap(ids) }) },
  ])
  assert.deepEqual(calls[1].opts.schema.properties.ac_results.required, ['AC-2', 'AC-1'])
  assert.match(calls[0].prompt, /- AC-1: 번호 없음/)
})

test('max_fix는 0~3으로 제한된다', async () => {
  for (const [maxFix, label] of [[10, '1/4'], [-1, '1/1'], ['abc', '1/3']]) {
    const { calls } = await run({ ...ARGS, max_fix: maxFix }, [
      { type: 'developer', respond: devDone() },
      { type: 'reviewer', respond: review() },
    ])
    assert.match(calls[1].prompt, new RegExp(`검수 라운드 ${label}`), `max_fix=${maxFix}`)
  }
})

// ---------------------------------------------------------------- 스키마 강제
test('첫 검수 통과: 스키마가 AC ID를 필수 키로 강제하고 verdict 필드는 없다', async () => {
  const { result, calls } = await run({ ...ARGS, base_ref: 'main' }, [
    { type: 'developer', respond: devDone() },
    { type: 'reviewer', respond: review() },
  ])
  const reviewSchema = calls[1].opts.schema
  assert.deepEqual(reviewSchema.properties.ac_results.required, AC)
  assert.equal(reviewSchema.properties.ac_results.additionalProperties, false)
  assert.equal(reviewSchema.properties.verdict, undefined)
  assert.equal(reviewSchema.properties.prior_findings, undefined, '1라운드에는 이전 지적 판정 칸이 없다')
  assert.match(calls[1].prompt, /git merge-base main HEAD/)

  assert.equal(result.status, 'PASSED')
  assert.equal(result.reviews, 1)
  assert.equal(result.fixes_used, 0)
  assert.deepEqual(result.ac_results.map((a) => a.status), ['MET', 'MET'])
  assert.match(result.pr_summary, /\| AC-2 \| 같은 쿠폰을 두 번 쓸 수 없다 \| MET \|/)
})

test('스키마를 벗어난 응답(AC 누락·미등록 AC)은 런타임에서 거부된다', () => {
  const schemaOf = async () => {
    let captured
    await run(ARGS, [
      { type: 'developer', respond: devDone() },
      { type: 'reviewer', respond: (_, opts) => ((captured = opts.schema), review()) },
    ])
    return captured
  }
  return schemaOf().then((schema) => {
    assert.notDeepEqual(validate(schema, review({ ac: acMap(['AC-1']) })), [])
    assert.notDeepEqual(validate(schema, review({ ac: acMap(['AC-1', 'AC-2', 'AC-9']) })), [])
  })
})

// ---------------------------------------------------------------- 판정 흐름
test('minor·nit은 통과를 막지 않고 권고로 남는다', async () => {
  const { result } = await run(ARGS, [
    { type: 'developer', respond: devDone() },
    { type: 'reviewer', respond: review({ findings: [finding('minor', '이름'), finding('nit', '공백')] }) },
  ])
  assert.equal(result.status, 'PASSED')
  assert.equal(result.advisories.length, 2)
  assert.match(result.advisories[0], /^R1-1 \[minor\]/)
  assert.match(result.advisories[1], /^R1-2 \[nit\]/)
})

test('차단 지적 → 수정 → 재검수 통과, 지적 ID는 오케스트레이터가 붙인다', async () => {
  const { result, calls } = await run(ARGS, [
    { type: 'developer', respond: devDone() },
    { type: 'reviewer', respond: review({ findings: [finding('blocker', '경계값'), finding('minor', '이름')] }) },
    { type: 'fixer', respond: fix(resolutions({ 'R1-1': 'FIXED' })) },
    { type: 'reviewer', respond: review({ prior: verdicts({ 'R1-1': 'RESOLVED' }) }) },
  ])
  assert.deepEqual(calls[2].opts.schema.properties.resolutions.required, ['R1-1'], '수정자는 차단 지적마다 조치를 보고해야 한다')
  assert.match(calls[2].prompt, /### R1-1 \[blocker\] 경계값/)
  assert.match(calls[2].prompt, /비차단 참고 권고[\s\S]*R1-2 \[minor\]/)
  assert.deepEqual(calls[3].opts.schema.properties.prior_findings.required, ['R1-1'])
  assert.match(calls[3].prompt, /R1-1 \[FIXED\]/)

  assert.equal(result.status, 'PASSED')
  assert.equal(result.reviews, 2)
  assert.equal(result.fixes_used, 1)
})

test('NOT_MET AC는 지적이 없어도 차단하고 수정자에게 전달된다', async () => {
  const { result, calls } = await run(ARGS, [
    { type: 'developer', respond: devDone() },
    { type: 'reviewer', respond: review({ ac: { ...acMap(['AC-1']), ...acMap(['AC-2'], 'NOT_MET') } }) },
    { type: 'fixer', respond: fix() },
    { type: 'reviewer', respond: review() },
  ])
  assert.equal(calls[2].opts.schema.properties.resolutions, undefined, '열린 차단 지적이 없으면 resolutions 칸도 없다')
  assert.match(calls[2].prompt, /미충족 수락 기준[\s\S]*- AC-2:/)
  assert.equal(result.status, 'PASSED')
})

test('해결된 지적이 회귀하면 다시 차단하고, 마지막 라운드에서 FAILED', async () => {
  const { result, calls } = await run(ARGS, [
    { type: 'developer', respond: devDone() },
    { type: 'reviewer', respond: review({ findings: [finding('blocker', '경계값')] }) },
    { type: 'fixer', respond: fix(resolutions({ 'R1-1': 'FIXED' })) },
    { type: 'reviewer', respond: review({ prior: verdicts({ 'R1-1': 'RESOLVED' }), findings: [finding('major', '오류 경로')] }) },
    { type: 'fixer', respond: fix(resolutions({ 'R2-1': 'FIXED' })) },
    { type: 'reviewer', respond: review({ prior: verdicts({ 'R1-1': 'UNRESOLVED', 'R2-1': 'RESOLVED' }) }) },
  ])
  assert.deepEqual(calls[4].opts.schema.properties.resolutions.required, ['R2-1'], '해결된 R1-1은 수정 대상이 아니다')
  assert.deepEqual(calls[5].opts.schema.properties.prior_findings.required, ['R1-1', 'R2-1'], '해결된 지적도 회귀 여부를 판정한다')
  assert.match(calls[5].prompt, /라운드 2 판정 \[RESOLVED\]/)
  assert.match(calls[5].prompt, /최종 라운드/)

  assert.equal(result.status, 'FAILED')
  assert.equal(result.reviews, 3)
  assert.equal(result.fixes_used, 2)
  assert.equal(result.remaining.length, 1)
  assert.match(result.remaining[0], /^R1-1 \[blocker\] 경계값 .*\[라운드 3 UNRESOLVED/)
})

test('max_fix가 0이면 첫 검수 실패로 바로 FAILED', async () => {
  const { result } = await run({ ...ARGS, max_fix: 0 }, [
    { type: 'developer', respond: devDone() },
    { type: 'reviewer', respond: review({ checks: 'FAIL' }) },
  ])
  assert.equal(result.status, 'FAILED')
  assert.deepEqual(result.remaining, ['검증 실패: pnpm test 실행'])
})

// ---------------------------------------------------------------- 기존 레거시 실패
test('PREEXISTING_ONLY와 근거가 있으면 통과하고 PR 요약에 남는다', async () => {
  const { result } = await run(ARGS, [
    { type: 'developer', respond: devDone() },
    { type: 'reviewer', respond: review({ checks: 'PREEXISTING_ONLY', preexisting: ['src/legacy.ts:3 타입 오류 (이번 diff와 무관)'] }) },
  ])
  assert.equal(result.status, 'PASSED')
  assert.deepEqual(result.preexisting_failures, ['src/legacy.ts:3 타입 오류 (이번 diff와 무관)'])
  assert.match(result.pr_summary, /제외된 기존 레거시 검증 실패/)
})

test('PREEXISTING_ONLY인데 근거가 없으면 검증 실패로 보고 다음 검수에 근거를 요구한다', async () => {
  const { result, calls } = await run({ ...ARGS, max_fix: 1 }, [
    { type: 'developer', respond: devDone() },
    { type: 'reviewer', respond: review({ checks: 'PREEXISTING_ONLY' }) },
    { type: 'fixer', respond: fix() },
    { type: 'reviewer', respond: review() },
  ])
  assert.match(calls[2].prompt, /검증 결과\(FAIL\)/)
  assert.match(calls[3].prompt, /preexisting_failures에 기록하라/)
  assert.equal(result.status, 'PASSED')
})

// ---------------------------------------------------------------- 중단 · 막힘
test('developer가 BLOCKED면 검수 없이 BLOCKED', async () => {
  const { result } = await run(ARGS, [
    { type: 'developer', respond: devDone({ status: 'BLOCKED', blocked_reason: '결제 API 키가 없음', ac_proofs: Object.fromEntries(AC.map((id) => [id, { status: 'NOT_MET', proof: '미구현' }])) }) },
  ])
  assert.equal(result.status, 'BLOCKED')
  assert.equal(result.reason, '결제 API 키가 없음')
})

test('수정 에이전트가 중단되면 ABORTED이고 낡은 검수 결과를 싣지 않는다', async () => {
  const { result } = await run(ARGS, [
    { type: 'developer', respond: devDone() },
    { type: 'reviewer', respond: review({ findings: [finding('blocker', '경계값')] }) },
    { type: 'fixer', respond: null },
  ])
  assert.equal(result.status, 'ABORTED')
  assert.match(result.reason, /수정 1/)
  assert.deepEqual(result.ac_results, [])
  assert.doesNotMatch(result.pr_summary, /\*\*검증\*\*/)
  assert.match(result.pr_summary, /\| AC-1 \| .* \| 미검증 \|/)
})

test('검수 에이전트가 예외를 던지면 ABORTED', async () => {
  const { result, logs } = await run(ARGS, [
    { type: 'developer', respond: devDone() },
    { type: 'reviewer', respond: new Error('API overloaded') },
  ])
  assert.equal(result.status, 'ABORTED')
  assert.match(result.reason, /API overloaded/)
  assert.ok(logs.some((l) => l.includes('API overloaded')))
})

test('개발·수정 보고의 PROJECT.md 갱신 권장과 변경 파일을 모은다', async () => {
  const { result } = await run(ARGS, [
    { type: 'developer', respond: devDone({ project_md_update_needed: '테스트 명령을 pnpm vitest run으로' }) },
    { type: 'reviewer', respond: review({ findings: [finding('major', '오류 경로')] }) },
    { type: 'fixer', respond: fix(resolutions({ 'R1-1': 'FIXED' }), { changed_files: ['src/errors.ts'], project_md_update_needed: '없음' }) },
    { type: 'reviewer', respond: review({ prior: verdicts({ 'R1-1': 'RESOLVED' }) }) },
  ])
  assert.deepEqual(result.changed_files, ['src/coupon.ts', 'src/coupon.test.ts', 'src/errors.ts'])
  assert.deepEqual(result.project_md_updates, ['테스트 명령을 pnpm vitest run으로'])
})
