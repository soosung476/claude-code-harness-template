// .claude/workflows/dev.js를 가짜 agent()로 끝까지 실행하는 시나리오 테스트.
// 실행: npm test  (Node 18+, 외부 의존성 없음)
//
// 가짜 agent()는 워크플로 런타임처럼 응답을 opts.schema로 검증한다. 그래서 시나리오의 응답이
// 스키마와 어긋나면 테스트가 실패하고, 오케스트레이터가 스키마에 기대는 가정도 함께 검증된다.
// 병렬 호출 순서에 기대지 않도록 각 단계는 에이전트 종류와 라벨로 응답을 고른다.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'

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
// steps: [{ type: 'developer'|'reviewer'|'fixer', label?: RegExp, respond }]
async function run(args, steps) {
  const calls = []
  const logs = []
  const events = []
  const used = new Set()
  const harnessErrors = [] // 시나리오·픽스처 오류: dev.js의 call()이 예외를 삼키므로 따로 모아 마지막에 드러낸다
  const agent = async (prompt, opts) => {
    calls.push({ prompt, opts })
    const idx = steps.findIndex((s, i) => !used.has(i) && s.type === opts.agentType && (!s.label || s.label.test(opts.label)))
    try {
      assert.ok(idx >= 0, `예상하지 못한 호출: ${opts.agentType} · ${opts.label}`)
      assertSchemaSane(opts.schema)
      assert.equal(opts.schema.type, 'object')
    } catch (e) {
      harnessErrors.push(e)
      throw e
    }
    used.add(idx)
    events.push(`start:${opts.label}`)
    await new Promise((r) => setImmediate(r)) // 실제 에이전트처럼 비동기로 끝난다
    events.push(`end:${opts.label}`)
    const step = steps[idx]
    const response = typeof step.respond === 'function' ? step.respond(prompt, opts) : step.respond
    if (response === null) return null
    if (response instanceof Error) throw response
    const errors = validate(opts.schema, response)
    if (errors.length) {
      const e = new Error(`${opts.label} 응답이 스키마와 다름: ${errors.join('; ')}`)
      harnessErrors.push(e)
      throw e
    }
    return response
  }
  const result = await runDev(args, agent, () => {}, (m) => logs.push(m))
  if (harnessErrors.length) throw harnessErrors[0]
  assert.equal(used.size, steps.length, `에이전트 호출 수 (호출됨: ${calls.map((c) => c.opts.label).join(' / ')})`)
  // 결과는 리드에게 JSON으로 전달되므로 직렬화 왕복을 거친다.
  return { result: JSON.parse(JSON.stringify(result)), calls, logs, events }
}

const callOf = (calls, re) => {
  const c = calls.find((x) => re.test(x.opts.label))
  assert.ok(c, `${re} 호출 없음`)
  return c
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

const devDone = (acIds = AC, over = {}) => ({
  status: 'DONE',
  summary: '만료 검증 구현',
  changed_files: ['src/coupon.ts', 'src/coupon.test.ts'],
  ...(acIds.length ? { ac_proofs: Object.fromEntries(acIds.map((id) => [id, { status: 'MET', proof: 'pnpm test' }])) } : {}),
  checks_run: PASSING_CHECKS,
  assumptions: [],
  handoff_notes: '',
  scope_requests: [],
  project_md_update_needed: '',
  blocked_reason: '',
  ...over,
})

const review = ({ checks = 'PASS', preexisting = [], ac = acMap(AC), findings = [], summary = '검수 요약' } = {}) => ({
  checks: { status: checks, summary: 'pnpm test 실행', preexisting_failures: preexisting },
  ac_results: ac,
  findings,
  summary,
})

const verify = (entries) => ({
  prior_findings: Object.fromEntries(Object.entries(entries).map(([id, status]) => [id, { status, evidence: `${id} ${status}` }])),
  summary: '재확인 요약',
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
  scope_requests: [],
  project_md_update_needed: '',
  ...over,
})

const resolutions = (entries) =>
  Object.fromEntries(Object.entries(entries).map(([id, action]) => [id, { action, detail: `${id} ${action} 근거` }]))

const BLIND = /^검수/
const VERIFY = /^재확인/

// build 한 번으로 NEEDS_FIX state를 얻는다.
const needsFixState = async (findings, over = {}) => {
  const { result } = await run({ ...ARGS, ...over }, [
    { type: 'developer', respond: devDone() },
    { type: 'reviewer', label: BLIND, respond: review({ findings }) },
  ])
  assert.equal(result.status, 'NEEDS_FIX')
  return result
}

// ---------------------------------------------------------------- 입력 검증
test('args가 객체가 아니거나 stage가 잘못되면 에이전트를 부르지 않고 ERROR', async () => {
  const a = await run('AC-1: 문자열 스펙은 받지 않는다', [])
  assert.equal(a.result.status, 'ERROR')
  assert.match(a.result.error, /객체/)
  const b = await run({ ...ARGS, stage: 'deploy' }, [])
  assert.equal(b.result.status, 'ERROR')
  assert.match(b.result.error, /stage/)
  const c = await run('[1, 2]', [])
  assert.match(c.result.error, /객체/, 'JSON이어도 객체가 아니면 ERROR')
})

test('스킬 경로처럼 args가 JSON 문자열로 와도 객체로 풀어 실행하고, 이어서 호출할 때도 같다', async () => {
  const { result } = await run(JSON.stringify({ ...ARGS, max_fix: 1 }), [
    { type: 'developer', respond: devDone() },
    { type: 'reviewer', label: BLIND, respond: review({ findings: [finding('major', '경계값')], ac: acMap(AC) }) },
  ])
  assert.equal(result.status, 'NEEDS_FIX')
  const next = await run(JSON.stringify({ stage: 'fix', state: result.state, assignments: [{ items: ['R1-1'], tier: 'light' }] }), [
    { type: 'fixer', respond: fix(resolutions({ 'R1-1': 'FIXED' })) },
    { type: 'reviewer', label: BLIND, respond: review() },
    { type: 'reviewer', label: VERIFY, respond: verify({ 'R1-1': 'RESOLVED' }) },
  ])
  assert.equal(next.result.status, 'PASSED')
})

test('AC가 없거나 ID가 중복되면 ERROR', async () => {
  const a = await run({ title: 'x', requirements: ['a'] }, [])
  assert.match(a.result.error, /AC/)
  const b = await run({ title: 'x', acceptance_criteria: ['AC-1: a', 'AC-1: b'] }, [])
  assert.match(b.result.error, /AC-1/)
})

test('ID가 없는 AC는 비어 있는 다음 번호를 받는다', async () => {
  const ids = ['AC-2', 'AC-1']
  const { calls } = await run({ title: 'x', acceptance_criteria: ['AC-2: 명시', '번호 없음'] }, [
    { type: 'developer', respond: devDone(ids) },
    { type: 'reviewer', respond: review({ ac: acMap(ids) }) },
  ])
  assert.deepEqual(callOf(calls, BLIND).opts.schema.properties.ac_results.required, ['AC-2', 'AC-1'])
  assert.match(calls[0].prompt, /- AC-1: 번호 없음/)
})

test('max_fix는 0~3으로 제한된다', async () => {
  for (const [maxFix, expected] of [[10, 4], [-1, 1], ['abc', 3]]) {
    const { result } = await run({ ...ARGS, max_fix: maxFix }, [
      { type: 'developer', respond: devDone() },
      { type: 'reviewer', respond: review() },
    ])
    assert.equal(result.max_review, expected, `max_fix=${maxFix}`)
  }
})

test('작업 계획 오류: 없는 등급·의존성·순환·AC 미배정·병렬 파일 겹침은 ERROR', async () => {
  const t = (over) => ({ id: 'T-1', title: 'a', tier: 'light', files: ['src/a.ts'], acceptance_criteria: AC, ...over })
  const cases = [
    [[t({ tier: 'opus' })], /tier/],
    [[t({ tier: undefined })], /tier/],
    [[t({ depends_on: ['T-9'] })], /T-9/],
    [[t({ depends_on: ['T-2'] }), t({ id: 'T-2', depends_on: ['T-1'], files: ['src/b.ts'] })], /순환/],
    [[t({ acceptance_criteria: ['AC-1'] }), t({ id: 'T-2', acceptance_criteria: [], files: ['src/b.ts'] })], /배정되지 않은 AC.*AC-2/],
    [[t({ acceptance_criteria: ['AC-7'] })], /AC-7/],
    [[t(), t({ id: 'T-2', files: ['src/a.ts'] })], /겹칩니다/],
    [[t({ files: ['src'] }), t({ id: 'T-2', files: ['src/b.ts'] })], /겹칩니다/],
    [[t({ files: ['src/**/*.ts'] }), t({ id: 'T-2', files: ['src/b.ts'] })], /겹칩니다/],
    [[t(), t({ id: 'T-2', files: [] })], /files가 필요/],
    [[t(), t()], /중복/],
  ]
  for (const [tasks, re] of cases) {
    const { result } = await run({ ...ARGS, tasks }, [])
    assert.equal(result.status, 'ERROR', JSON.stringify(tasks))
    assert.match(result.error, re)
  }
  // 순서가 정해진 작업은 같은 파일을 써도 된다.
  const ok = await run({ ...ARGS, tasks: [t(), t({ id: 'T-2', depends_on: ['T-1'] })] }, [
    { type: 'developer', label: /T-1/, respond: devDone() },
    { type: 'developer', label: /T-2/, respond: devDone() },
    { type: 'reviewer', respond: review() },
  ])
  assert.equal(ok.result.status, 'PASSED')
})

// ---------------------------------------------------------------- build
test('tasks를 생략하면 기본 등급 단일 워커, 검수자는 Opus xhigh로 블라인드 검수한다', async () => {
  const { result, calls } = await run({ ...ARGS, base_ref: 'main' }, [
    { type: 'developer', respond: devDone(AC, { summary: '워커만 아는 구현 요약' }) },
    { type: 'reviewer', label: BLIND, respond: review() },
  ])
  const dev = calls[0]
  assert.equal(dev.opts.model, 'opus')
  assert.equal(dev.opts.effort, 'medium')
  assert.deepEqual(dev.opts.schema.properties.ac_proofs.required, AC)

  const rv = callOf(calls, BLIND)
  assert.equal(rv.opts.model, 'opus')
  assert.equal(rv.opts.effort, 'xhigh')
  assert.deepEqual(rv.opts.schema.properties.ac_results.required, AC)
  assert.equal(rv.opts.schema.properties.ac_results.additionalProperties, false)
  assert.equal(rv.opts.schema.properties.verdict, undefined)
  assert.match(rv.prompt, /git merge-base main HEAD/)
  assert.doesNotMatch(rv.prompt, /워커만 아는 구현 요약/, '검수자는 작성자 보고를 받지 않는다')
  assert.doesNotMatch(rv.prompt, /라운드|최종/, '검수자는 라운드 압박을 받지 않는다')

  assert.equal(result.status, 'PASSED')
  assert.equal(result.round, 1)
  assert.equal(result.fixes_used, 0)
  assert.equal(result.state, undefined)
  assert.match(result.pr_summary, /\| AC-2 \| 같은 쿠폰을 두 번 쓸 수 없다 \| MET \|/)
  assert.match(result.pr_summary, /\| 구현 \| T-1 \| standard \(opus · medium\) \| DONE \|/)
})

test('리드가 고른 등급으로 병렬 실행하고, 의존 작업은 선행 작업이 끝난 뒤 인계 메모를 받는다', async () => {
  const tasks = [
    { id: 'API', title: '만료 검증 API', tier: 'heavy', files: ['src/coupon.ts'], acceptance_criteria: ['AC-1', 'AC-2'] },
    { id: 'DOC', title: '에러 메시지 정리', tier: 'light', files: ['src/messages.ts'] },
    { id: 'UI', title: '결제 화면 연동', tier: 'standard', files: ['src/checkout.ts'], depends_on: ['API'], acceptance_criteria: ['AC-1'] },
  ]
  const { result, calls, events } = await run({ ...ARGS, tasks }, [
    { type: 'developer', label: /API/, respond: devDone(AC, { handoff_notes: 'validateCoupon(code, now) 시그니처 추가' }) },
    { type: 'developer', label: /DOC/, respond: devDone([], { changed_files: ['src/messages.ts'] }) },
    { type: 'developer', label: /UI/, respond: devDone(['AC-1'], { changed_files: ['src/checkout.ts'] }) },
    { type: 'reviewer', label: BLIND, respond: review() },
  ])
  const api = callOf(calls, /구현 API/)
  const doc = callOf(calls, /구현 DOC/)
  const ui = callOf(calls, /구현 UI/)
  assert.deepEqual([api.opts.model, api.opts.effort], ['opus', 'high'])
  assert.deepEqual([doc.opts.model, doc.opts.effort], ['sonnet', 'high'])
  assert.deepEqual([ui.opts.model, ui.opts.effort], ['opus', 'medium'])
  assert.equal(doc.opts.schema.properties.ac_proofs, undefined, 'AC가 없는 작업은 AC 증명 칸이 없다')
  assert.deepEqual(ui.opts.schema.properties.ac_proofs.required, ['AC-1'])

  const at = (e) => events.findIndex((x) => x.startsWith(e))
  assert.ok(at('start:구현 DOC') < at('end:구현 API'), '독립 작업은 동시에 시작한다')
  assert.ok(at('start:구현 UI') > at('end:구현 API'), '의존 작업은 선행 작업이 끝난 뒤 시작한다')
  assert.match(ui.prompt, /선행 작업 결과[\s\S]*API: .*validateCoupon\(code, now\)/)
  assert.match(api.prompt, /건드리지 말 것[\s\S]*DOC .*src\/messages\.ts/)
  assert.doesNotMatch(api.prompt, /UI \(결제 화면 연동\)/, '의존 관계인 작업은 병렬 목록에 없다')

  assert.equal(result.status, 'PASSED')
  assert.deepEqual(result.changed_files, ['src/coupon.ts', 'src/coupon.test.ts', 'src/messages.ts', 'src/checkout.ts'])
  assert.equal(result.reports.length, 3)
  assert.match(result.pr_summary, /\| 구현 \| DOC \| light \(sonnet · high\) \| DONE \| 에러 메시지 정리 \|/)
})

test('워커가 BLOCKED면 의존 작업은 건너뛰고 검수 없이 BLOCKED', async () => {
  const tasks = [
    { id: 'T-1', title: '결제 연동', tier: 'heavy', files: ['src/pay.ts'], acceptance_criteria: AC },
    { id: 'T-2', title: '화면', tier: 'light', files: ['src/ui.ts'], depends_on: ['T-1'] },
    { id: 'T-3', title: '문서', tier: 'light', files: ['docs'] },
  ]
  const { result } = await run({ ...ARGS, tasks }, [
    { type: 'developer', label: /T-1/, respond: devDone(AC, { status: 'BLOCKED', blocked_reason: '결제 API 키가 없음' }) },
    { type: 'developer', label: /T-3/, respond: devDone([]) },
  ])
  assert.equal(result.status, 'BLOCKED')
  assert.match(result.reason, /T-1: 결제 API 키가 없음/)
  assert.deepEqual(result.reports.map((r) => r.status), ['BLOCKED', 'SKIPPED', 'DONE'])
  assert.equal(result.state.kind, 'tasks')
  assert.match(result.next, /stage: "build"/)
})

test('워커가 예외로 끝나면 ABORTED', async () => {
  const { result, logs } = await run(ARGS, [{ type: 'developer', respond: new Error('API overloaded') }])
  assert.equal(result.status, 'ABORTED')
  assert.match(result.reason, /API overloaded/)
  assert.ok(logs.some((l) => l.includes('API overloaded')))
  assert.equal(result.state.kind, 'tasks')
})

test('minor·nit은 통과를 막지 않고 권고로 남는다', async () => {
  const { result } = await run(ARGS, [
    { type: 'developer', respond: devDone() },
    { type: 'reviewer', respond: review({ findings: [finding('minor', '이름'), finding('nit', '공백')] }) },
  ])
  assert.equal(result.status, 'PASSED')
  assert.match(result.pr_summary, /참고 권고사항[\s\S]*\n- R1-1 \[minor\][\s\S]*\n- R1-2 \[nit\]/)
  assert.equal(result.advisories, undefined, '최종 결과의 권고는 pr_summary 한곳에만 둔다')
})

test('차단 지적이 있으면 리드에게 열린 항목과 state를 돌려준다', async () => {
  const { result } = await run(ARGS, [
    { type: 'developer', respond: devDone() },
    {
      type: 'reviewer',
      respond: review({ checks: 'FAIL', ac: { ...acMap(['AC-1']), ...acMap(['AC-2'], 'NOT_MET') }, findings: [finding('blocker', '경계값'), finding('minor', '이름')] }),
    },
  ])
  assert.equal(result.status, 'NEEDS_FIX')
  assert.deepEqual(result.open_items.map((o) => `${o.id}:${o.kind}`), ['R1-1:finding', 'AC-2:ac', 'CHECKS:checks'])
  assert.deepEqual(result.advisory_items.map((o) => o.id), ['R1-2'])
  assert.deepEqual(result.state.open, ['R1-1', 'AC-2', 'CHECKS'])
  assert.match(result.state.checksum, /^[0-9a-f]{8}$/)
  assert.match(result.next, /stage: "fix"/)
  assert.equal(result.pr_summary, undefined)
})

test('max_fix가 0이면 첫 검수 실패로 바로 FAILED (state 없음)', async () => {
  const { result } = await run({ ...ARGS, max_fix: 0 }, [
    { type: 'developer', respond: devDone() },
    { type: 'reviewer', respond: review({ checks: 'FAIL' }) },
  ])
  assert.equal(result.status, 'FAILED')
  assert.deepEqual(result.remaining, ['검증 실패: pnpm test 실행'])
  assert.equal(result.state, undefined)
})

// ---------------------------------------------------------------- fix
test('리드가 배정한 등급으로 병렬 수정 → 블라인드 검수 + 재확인 → PASSED', async () => {
  const prev = await needsFixState([finding('blocker', '경계값'), finding('major', '오류 경로'), finding('minor', '이름')])
  const { result, calls, events } = await run(
    {
      stage: 'fix',
      state: prev.state,
      assignments: [
        { items: ['R1-1', 'R1-3'], tier: 'heavy', files: ['src/coupon.ts'], instructions: '경계값은 서버 시간 기준' },
        { items: ['R1-2'], tier: 'light', files: ['src/errors.ts'] },
      ],
    },
    [
      { type: 'fixer', label: /F1-1/, respond: fix(resolutions({ 'R1-1': 'FIXED' }), { summary: '수정자만 아는 요약' }) },
      { type: 'fixer', label: /F1-2/, respond: fix(resolutions({ 'R1-2': 'DISPUTED' }), { changed_files: ['src/errors.ts'] }) },
      { type: 'reviewer', label: BLIND, respond: review() },
      { type: 'reviewer', label: VERIFY, respond: verify({ 'R1-1': 'RESOLVED', 'R1-2': 'RESOLVED' }) },
    ]
  )
  const f1 = callOf(calls, /F1-1/)
  const f2 = callOf(calls, /F1-2/)
  assert.deepEqual([f1.opts.model, f1.opts.effort], ['opus', 'high'])
  assert.deepEqual([f2.opts.model, f2.opts.effort], ['sonnet', 'high'])
  assert.deepEqual(f1.opts.schema.properties.resolutions.required, ['R1-1'], '권고(R1-3)는 조치 보고 대상이 아니다')
  assert.match(f1.prompt, /리드 지시: 경계값은 서버 시간 기준/)
  assert.match(f1.prompt, /선택 반영 권고[\s\S]*R1-3 \[minor\]/)
  assert.match(f1.prompt, /건드리지 말 것[\s\S]*F1-2: `src\/errors\.ts`/)

  const blind = callOf(calls, BLIND)
  assert.doesNotMatch(blind.prompt, /R1-1|경계값|수정자만 아는 요약/, '블라인드 검수자는 이전 지적도 수정 보고도 받지 않는다')
  const vf = callOf(calls, VERIFY)
  assert.deepEqual([vf.opts.model, vf.opts.effort], ['opus', 'xhigh'])
  assert.deepEqual(vf.opts.schema.properties.prior_findings.required, ['R1-1', 'R1-2'])
  assert.match(vf.prompt, /### R1-2 \[major\] 오류 경로[\s\S]*직전 검수에서 열려 있던 지적/)
  assert.doesNotMatch(vf.prompt, /DISPUTED 근거|FIXED 근거|수정자만 아는 요약/, '재확인 검수자는 수정자의 조치 설명을 받지 않는다')
  const at = (e) => events.findIndex((x) => x.startsWith(e))
  assert.ok(at('start:재확인') > at('end:검수'), '같은 작업 트리에서 두 검수자는 차례로 실행한다')
  assert.equal(result.reports.find((r) => r.id === 'F1-2').disputed['R1-2'], 'R1-2 DISPUTED 근거', '반박은 리드에게 간다')
  assert.equal(result.reports.find((r) => r.id === 'F1-1').disputed, undefined, 'FIXED 설명은 리드 결과에도 싣지 않는다')

  assert.equal(result.status, 'PASSED')
  assert.equal(result.round, 2)
  assert.equal(result.fixes_used, 1)
  assert.deepEqual(result.changed_files, ['src/coupon.ts', 'src/coupon.test.ts', 'src/errors.ts'])
  assert.match(result.pr_summary, /블라인드 검수 2회 · 수정 1회/)
  assert.match(result.pr_summary, /\| 수정 1 \| F1-1 \| heavy \(opus · high\) \| DONE \| R1-1, R1-3 \|/)
})

test('state를 바꾸거나 열린 항목을 빠뜨리면 에이전트를 부르지 않고 ERROR', async () => {
  const prev = await needsFixState([finding('blocker', '경계값'), finding('major', '오류 경로')])
  const base = { stage: 'fix', state: prev.state }
  const cases = [
    [{ ...base, state: { ...prev.state, open: ['R1-1'] } }, /state/],
    [{ ...base, state: { ...prev.state, spec: { ...prev.state.spec, maxFix: 3 } } }, /state/],
    [{ ...base, assignments: [{ items: ['R1-1'], tier: 'heavy' }] }, /배정도 면제도.*R1-2/],
    [{ ...base, assignments: [{ items: ['R1-1', 'R1-2', 'R9-9'], tier: 'heavy' }] }, /R9-9/],
    [{ ...base, assignments: [{ items: ['R1-1', 'R1-2'], tier: 'max' }] }, /tier/],
    [{ ...base, assignments: [{ items: ['R1-1'], tier: 'heavy' }, { items: ['R1-1', 'R1-2'], tier: 'light' }] }, /중복 배정/],
    [{ ...base, assignments: [{ items: ['R1-1'], tier: 'heavy', files: ['src'] }, { items: ['R1-2'], tier: 'light', files: ['src/a.ts'] }] }, /겹칩니다/],
    [{ ...base, assignments: [{ items: ['R1-1'], tier: 'heavy' }], waive: [{ id: 'R1-2' }] }, /사유/],
  ]
  for (const [args, re] of cases) {
    const { result } = await run(args, [])
    assert.equal(result.status, 'ERROR', JSON.stringify(args.assignments))
    assert.match(result.error, re)
  }
})

test('AC·CHECKS는 면제할 수 없다', async () => {
  const { result: prev } = await run(ARGS, [
    { type: 'developer', respond: devDone() },
    { type: 'reviewer', respond: review({ ac: { ...acMap(['AC-1']), ...acMap(['AC-2'], 'NOT_MET') } }) },
  ])
  const { result } = await run({ stage: 'fix', state: prev.state, waive: [{ id: 'AC-2', reason: '나중에' }] }, [])
  assert.equal(result.status, 'ERROR')
  assert.match(result.error, /면제는 열린 차단 지적/)
})

test('남은 차단 지적을 모두 사유와 함께 면제하면 재검수 없이 PASSED, PR 요약에 남는다', async () => {
  const prev = await needsFixState([finding('major', '오탐'), finding('nit', '공백')])
  const { result } = await run({ stage: 'fix', state: prev.state, waive: [{ id: 'R1-1', reason: '스펙상 의도된 동작 (사용자 확인)' }] }, [])
  assert.equal(result.status, 'PASSED')
  assert.equal(result.fixes_used, 0)
  assert.deepEqual(result.waived.map((w) => w.id), ['R1-1'])
  assert.match(result.pr_summary, /리드가 면제한 차단 지적[\s\S]*R1-1 오탐 — 사유: 스펙상 의도된 동작/)
  assert.match(result.pr_summary, /R1-2 \[nit\]/)
  assert.match(result.pr_summary, /\| AC-1 \| .* \| MET \|/)
})

test('면제한 지적은 이후 재확인 대상에서 빠진다', async () => {
  const prev = await needsFixState([finding('blocker', '경계값'), finding('major', '오탐')])
  const { result, calls } = await run(
    { stage: 'fix', state: prev.state, assignments: [{ items: ['R1-1'], tier: 'standard' }], waive: [{ id: 'R1-2', reason: '오탐' }] },
    [
      { type: 'fixer', respond: fix(resolutions({ 'R1-1': 'FIXED' })) },
      { type: 'reviewer', label: BLIND, respond: review() },
      { type: 'reviewer', label: VERIFY, respond: verify({ 'R1-1': 'RESOLVED' }) },
    ]
  )
  assert.deepEqual(callOf(calls, VERIFY).opts.schema.properties.prior_findings.required, ['R1-1'])
  assert.equal(result.status, 'PASSED')
  assert.match(result.pr_summary, /리드 면제 1건/)
})

test('해결된 지적이 회귀하면 다시 차단하고, 마지막 라운드에서 FAILED', async () => {
  const prev = await needsFixState([finding('blocker', '경계값')])
  const { result: mid, calls: midCalls } = await run(
    { stage: 'fix', state: prev.state, assignments: [{ items: ['R1-1'], tier: 'standard' }] },
    [
      { type: 'fixer', respond: fix(resolutions({ 'R1-1': 'FIXED' })) },
      { type: 'reviewer', label: BLIND, respond: review({ findings: [finding('major', '오류 경로')] }) },
      { type: 'reviewer', label: VERIFY, respond: verify({ 'R1-1': 'RESOLVED' }) },
    ]
  )
  assert.match(callOf(midCalls, /수정/).prompt, /수정 1\/2회차/)
  assert.equal(mid.status, 'NEEDS_FIX')
  assert.deepEqual(mid.state.open, ['R2-1'], '해결된 R1-1은 배정 대상이 아니다')

  const { result, calls } = await run(
    { stage: 'fix', state: mid.state, assignments: [{ items: ['R2-1'], tier: 'heavy' }] },
    [
      { type: 'fixer', respond: fix(resolutions({ 'R2-1': 'FIXED' })) },
      { type: 'reviewer', label: BLIND, respond: review() },
      { type: 'reviewer', label: VERIFY, respond: verify({ 'R1-1': 'UNRESOLVED', 'R2-1': 'RESOLVED' }) },
    ]
  )
  assert.match(callOf(calls, /수정/).prompt, /마지막 수정 기회/)
  const vf = callOf(calls, VERIFY)
  assert.deepEqual(vf.opts.schema.properties.prior_findings.required, ['R1-1', 'R2-1'], '해결된 지적도 회귀 여부를 판정한다')
  assert.match(vf.prompt, /R1-1[\s\S]*라운드 2 재확인 \[RESOLVED\][\s\S]*회귀 여부만 확인/)

  assert.equal(result.status, 'FAILED')
  assert.equal(result.round, 3)
  assert.equal(result.fixes_used, 2)
  assert.equal(result.remaining.length, 1)
  assert.match(result.remaining[0], /^R1-1 \[blocker\] 경계값 .*\[라운드 3 UNRESOLVED/)
  assert.equal(result.pr_summary.match(/^- \[(구현|수정) /gm).length, 3, '작업 경과는 pr_summary에 모인다')
  assert.equal(result.state.kind, 'final', '남은 것이 차단 지적뿐이면 면제 전용 state를 준다')

  // 마지막 라운드: 배정은 막고 오탐 면제만 허용한다.
  const assign = await run({ stage: 'fix', state: result.state, assignments: [{ items: ['R1-1'], tier: 'heavy' }] }, [])
  assert.equal(assign.result.status, 'ERROR')
  assert.match(assign.result.error, /면제\(waive\)만/)
  const waived = await run({ stage: 'fix', state: result.state, waive: [{ id: 'R1-1', reason: '재현 불가 확인' }] }, [])
  assert.equal(waived.result.status, 'PASSED')
  assert.equal(waived.result.fixes_used, 2)
  assert.match(waived.result.pr_summary, /R1-1 경계값 — 사유: 재현 불가 확인/)
})

test('수정 에이전트가 중단되면 ABORTED이고, 같은 state로 다시 호출할 수 있다', async () => {
  const prev = await needsFixState([finding('blocker', '경계값')])
  const args = { stage: 'fix', state: prev.state, assignments: [{ items: ['R1-1'], tier: 'standard' }] }
  const { result } = await run(args, [{ type: 'fixer', respond: null }])
  assert.equal(result.status, 'ABORTED')
  assert.equal(result.ac_results, undefined)
  const { checksum: _a, stale, ...rest } = result.state
  const { checksum: _b, ...before } = prev.state
  assert.deepEqual(rest, before, '열린 항목·수정 횟수·이력은 그대로다')
  assert.equal(stale, true, '중단된 수정 뒤의 state는 stale로 표시된다')
  assert.equal(result.open_items, undefined, 'lead 방식에서는 리드가 이미 열린 항목을 안다')
  assert.match(result.next, /같은 배정으로 fix를 다시/)

  const retry = await run({ ...args, state: result.state }, [
    { type: 'fixer', respond: fix(resolutions({ 'R1-1': 'FIXED' })) },
    { type: 'reviewer', label: BLIND, respond: review() },
    { type: 'reviewer', label: VERIFY, respond: verify({ 'R1-1': 'RESOLVED' }) },
  ])
  assert.equal(retry.result.status, 'PASSED')
})

test('검수 에이전트가 예외를 던지면 ABORTED', async () => {
  const { result } = await run(ARGS, [
    { type: 'developer', respond: devDone() },
    { type: 'reviewer', respond: new Error('API overloaded') },
  ])
  assert.equal(result.status, 'ABORTED')
  assert.match(result.reason, /API overloaded/)
})

// ---------------------------------------------------------------- 기존 레거시 실패
test('PREEXISTING_ONLY와 근거가 있으면 통과하고 PR 요약에 남는다', async () => {
  const { result } = await run(ARGS, [
    { type: 'developer', respond: devDone() },
    { type: 'reviewer', respond: review({ checks: 'PREEXISTING_ONLY', preexisting: ['src/legacy.ts:3 타입 오류 (이번 diff와 무관)'] }) },
  ])
  assert.equal(result.status, 'PASSED')
  assert.match(result.pr_summary, /- src\/legacy\.ts:3 타입 오류 \(이번 diff와 무관\)/)
  assert.match(result.pr_summary, /제외된 기존 레거시 검증 실패/)
})

test('PREEXISTING_ONLY인데 근거가 없으면 CHECKS로 열고 수정자에게만 알린다', async () => {
  const { result: prev, calls: firstCalls } = await run({ ...ARGS, max_fix: 1 }, [
    { type: 'developer', respond: devDone() },
    { type: 'reviewer', respond: review({ checks: 'PREEXISTING_ONLY' }) },
  ])
  assert.deepEqual(prev.state.open, ['CHECKS'])
  assert.match(prev.open_items[0].detail, /근거 누락/)
  const { result, calls } = await run({ stage: 'fix', state: prev.state, assignments: [{ items: ['CHECKS'], tier: 'light' }] }, [
    { type: 'fixer', respond: fix() },
    { type: 'reviewer', label: BLIND, respond: review() },
  ])
  assert.equal(callOf(calls, /수정/).opts.schema.properties.resolutions, undefined, '차단 지적이 없으면 resolutions 칸도 없다')
  assert.match(callOf(calls, /수정/).prompt, /실패한 검증[\s\S]*근거가 비어 있어/)
  assert.equal(callOf(calls, BLIND).prompt, callOf(firstCalls, BLIND).prompt, '블라인드 검수 프롬프트는 라운드와 관계없이 같다')
  assert.equal(result.status, 'PASSED')
})

test('단계를 거치며 PROJECT.md 갱신 권장과 변경 파일을 모은다', async () => {
  const { result: prev } = await run(ARGS, [
    { type: 'developer', respond: devDone(AC, { project_md_update_needed: '테스트 명령을 pnpm vitest run으로' }) },
    { type: 'reviewer', respond: review({ findings: [finding('major', '오류 경로')] }) },
  ])
  const { result } = await run({ stage: 'fix', state: prev.state, assignments: [{ items: ['R1-1'], tier: 'standard' }] }, [
    { type: 'fixer', respond: fix(resolutions({ 'R1-1': 'FIXED' }), { changed_files: ['src/errors.ts'], project_md_update_needed: '없음' }) },
    { type: 'reviewer', label: BLIND, respond: review() },
    { type: 'reviewer', label: VERIFY, respond: verify({ 'R1-1': 'RESOLVED' }) },
  ])
  assert.deepEqual(result.changed_files, ['src/coupon.ts', 'src/coupon.test.ts', 'src/errors.ts'])
  assert.match(result.pr_summary, /PROJECT\.md` 갱신 권장\n- 테스트 명령을 pnpm vitest run으로$/)
})

// ---------------------------------------------------------------- Fable 점검에서 찾은 시나리오
test('AC ID 형식이 어긋나면 번호를 바꾸지 않고 ERROR, 여러 줄 본문은 허용한다', async () => {
  const bad = await run({ ...ARGS, acceptance_criteria: ['AC-2 콜론 없음', 'AC-1: 정상'] }, [])
  assert.equal(bad.result.status, 'ERROR')
  assert.match(bad.result.error, /콜론/)
  const { calls } = await run({ ...ARGS, acceptance_criteria: ['AC-1: 첫 줄\n둘째 줄', 'AC-2: b'] }, [
    { type: 'developer', respond: devDone() },
    { type: 'reviewer', respond: review() },
  ])
  assert.match(calls[0].prompt, /- AC-1: 첫 줄\n둘째 줄/)
})

test('"."은 저장소 전체로 보고, 절대 경로·".."은 거부한다', async () => {
  const t = (id, files) => ({ id, title: id, tier: 'light', files, acceptance_criteria: id === 'A' ? AC : [] })
  for (const [files, re] of [[['.'], /겹칩니다/], [['./'], /겹칩니다/], [['src/./b.ts'], /겹칩니다/], [['src//b.ts'], /겹칩니다/], [['/etc/passwd'], /상대 경로/], [['src/../secret'], /상대 경로/]]) {
    const { result } = await run({ ...ARGS, tasks: [t('A', files), t('B', ['src/b.ts'])] }, [])
    assert.equal(result.status, 'ERROR', JSON.stringify(files))
    assert.match(result.error, re)
  }
})

test('의존 사슬에서는 전이 의존 작업을 "동시에 진행될 수 있는 작업"으로 적지 않는다', async () => {
  const tasks = [
    { id: 'A', title: 'a', tier: 'light', files: ['src/x.ts'], acceptance_criteria: AC },
    { id: 'B', title: 'b', tier: 'light', files: ['src/x.ts'], depends_on: ['A'] },
    { id: 'C', title: 'c', tier: 'light', files: ['src/x.ts'], depends_on: ['B'] },
    { id: 'D', title: 'd', tier: 'light', files: ['docs'] },
  ]
  const { calls } = await run({ ...ARGS, tasks }, [
    { type: 'developer', label: /구현 A/, respond: devDone() },
    { type: 'developer', label: /구현 B/, respond: devDone([]) },
    { type: 'developer', label: /구현 C/, respond: devDone([]) },
    { type: 'developer', label: /구현 D/, respond: devDone([]) },
    { type: 'reviewer', respond: review() },
  ])
  const c = callOf(calls, /구현 C/).prompt
  const a = callOf(calls, /구현 A/).prompt
  assert.doesNotMatch(c, /- A \(a\)/, 'C는 A에 전이 의존하므로 A의 파일을 금지당하지 않는다')
  assert.doesNotMatch(a, /- C \(c\)/)
  assert.match(c, /건드리지 말 것[\s\S]*- D \(d\): `docs`/)
})

test('워커가 중단되면 state로 남은 작업만 이어서 실행하고, 완료 작업의 의존·AC·이력을 이어받는다', async () => {
  const tasks = [
    { id: 'CORE', title: '검증', tier: 'heavy', files: ['src/coupon.ts'], acceptance_criteria: AC },
    { id: 'MSG', title: '메시지', tier: 'light', files: ['src/messages.ts'] },
    { id: 'API', title: '연동', tier: 'standard', files: ['src/api.ts'], depends_on: ['CORE'], acceptance_criteria: ['AC-1'] },
  ]
  const { result: first } = await run({ ...ARGS, tasks }, [
    { type: 'developer', label: /CORE/, respond: devDone(AC, { handoff_notes: 'validate(code, now)' }) },
    { type: 'developer', label: /MSG/, respond: devDone([], { changed_files: ['src/messages.ts'] }) },
    { type: 'developer', label: /API/, respond: new Error('API overloaded') },
  ])
  assert.equal(first.status, 'ABORTED')
  assert.deepEqual(Object.keys(first.state.done).sort(), ['CORE', 'MSG'])

  // 완료된 작업은 다시 정의할 수 없다.
  const redo = await run({ stage: 'build', state: first.state, tasks: [{ id: 'CORE', tier: 'light' }] }, [])
  assert.match(redo.result.error, /이미 완료된 작업/)

  const { result, calls } = await run(
    // 바꿀 필드만 넘기면 기존 정의에 덮어쓴다. 완료된 MSG와 파일이 겹쳐도 MSG는 다시 실행되지 않으므로 허용된다.
    { stage: 'build', state: first.state, tasks: [{ id: 'API', tier: 'heavy', files: ['src/api.ts', 'src/messages.ts'] }] },
    [
      { type: 'developer', label: /API/, respond: devDone(['AC-1'], { changed_files: ['src/api.ts'] }) },
      { type: 'reviewer', respond: review() },
    ]
  )
  const api = callOf(calls, /구현 API/)
  assert.deepEqual([api.opts.model, api.opts.effort], ['opus', 'high'], '고친 작업 정의가 적용된다')
  assert.match(api.prompt, /선행 작업 결과[\s\S]*CORE: .*인계: validate\(code, now\)/)
  assert.doesNotMatch(api.prompt, /건드리지 말 것/, '완료된 작업은 동시 작업이 아니다')
  assert.match(api.prompt, /담당 AC: AC-1\(/, '넘기지 않은 필드(AC·depends_on)는 유지된다')
  assert.deepEqual(api.opts.schema.properties.ac_proofs.required, ['AC-1'])
  assert.match(api.prompt, /이전 시도가 중단되거나 막혀 다시 실행된다/)
  assert.equal(result.status, 'PASSED')
  assert.deepEqual(result.changed_files, ['src/coupon.ts', 'src/coupon.test.ts', 'src/messages.ts', 'src/api.ts'])
  assert.deepEqual(
    [...result.pr_summary.matchAll(/^\| 구현 \| (\w+) \| [^|]+ \| (\w+) \|/gm)].map((m) => `${m[1]}:${m[2]}`),
    ['CORE:DONE', 'MSG:DONE', 'API:ABORTED', 'API:DONE']
  )
})

test('검수 에이전트가 중단되면 state로 검수만 다시 실행한다 (build·fix 모두)', async () => {
  const { result: a } = await run(ARGS, [
    { type: 'developer', respond: devDone() },
    { type: 'reviewer', respond: null },
  ])
  assert.equal(a.status, 'ABORTED')
  assert.equal(a.state.kind, 'review')
  const ra = await run({ stage: 'review', state: a.state }, [{ type: 'reviewer', label: /검수 1\/3/, respond: review() }])
  assert.equal(ra.result.status, 'PASSED')
  assert.match(ra.result.pr_summary, /\| 구현 \| T-1 \|/, '구현 이력이 이어진다')

  const prev = await needsFixState([finding('blocker', '경계값')])
  const { result: b } = await run({ stage: 'fix', state: prev.state, assignments: [{ items: ['R1-1'], tier: 'standard' }] }, [
    { type: 'fixer', respond: fix(resolutions({ 'R1-1': 'FIXED' })) },
    { type: 'reviewer', label: BLIND, respond: review() },
    { type: 'reviewer', label: VERIFY, respond: new Error('overloaded') },
  ])
  assert.equal(b.status, 'ABORTED')
  assert.match(b.reason, /재확인 2/)
  assert.equal(b.state.kind, 'review')
  assert.equal(b.state.fixes_used, 1)

  const wrongStage = await run({ stage: 'fix', state: b.state, assignments: [] }, [])
  assert.match(wrongStage.result.error, /stage "review"/)
  const rb = await run({ stage: 'review', state: b.state }, [
    { type: 'reviewer', label: /검수 2\/3/, respond: review() },
    { type: 'reviewer', label: /재확인 2\/3/, respond: verify({ 'R1-1': 'RESOLVED' }) },
  ])
  assert.equal(rb.result.status, 'PASSED')
  assert.equal(rb.result.fixes_used, 1)
})

test('수정자 일부만 실패해도 성공한 배정의 보고는 리드에게 전달된다', async () => {
  const prev = await needsFixState([finding('blocker', '경계값'), finding('major', '오류 경로')])
  const { result } = await run(
    {
      stage: 'fix',
      state: prev.state,
      assignments: [
        { items: ['R1-1'], tier: 'standard', files: ['src/coupon.ts'] },
        { items: ['R1-2'], tier: 'light', files: ['src/errors.ts'] },
      ],
    },
    [
      { type: 'fixer', label: /F1-1/, respond: fix(resolutions({ 'R1-1': 'FIXED' }), { scope_requests: ['src/db.ts 인덱스 필요'] }) },
      { type: 'fixer', label: /F1-2/, respond: null },
    ]
  )
  assert.equal(result.status, 'ABORTED')
  assert.match(result.reason, /F1-2/)
  assert.deepEqual(result.reports.map((r) => `${r.id}:${r.status}`), ['F1-1:DONE', 'F1-2:ABORTED'])
  assert.deepEqual(result.reports[0].scope_requests, ['src/db.ts 인덱스 필요'])
})

test('state만 넘기고 stage를 빠뜨리면 원인을 알려 준다', async () => {
  const prev = await needsFixState([finding('blocker', '경계값')])
  const { result } = await run({ state: prev.state, assignments: [{ items: ['R1-1'], tier: 'light' }] }, [])
  assert.equal(result.status, 'ERROR')
  assert.match(result.error, /stage/)
})

test('dev.js가 쓰는 에이전트 정의가 모두 있고, 설치기가 모든 에이전트를 복사한다', () => {
  const agents = readdirSync(new URL('../.claude/agents/', import.meta.url)).filter((f) => f.endsWith('.md'))
  for (const type of new Set([...SOURCE.matchAll(/agentType: '([^']+)'/g)].map((m) => m[1]))) {
    assert.ok(agents.includes(`${type}.md`), `${type}.md 없음`)
  }
  const installer = readFileSync(new URL('../bin/install.mjs', import.meta.url), 'utf8')
  for (const f of agents) assert.ok(installer.includes(`'.claude/agents/${f}'`), `설치기에 ${f} 없음`)
})

// ---------------------------------------------------------------- 2차 점검에서 찾은 시나리오
test('BLOCKED 뒤 이어서 실행: 막혔던 작업만 이전 시도 안내를 받고, 건너뛴 작업은 받지 않는다', async () => {
  const tasks = [
    { id: 'T-1', title: '결제 연동', tier: 'heavy', files: ['src/pay.ts'], acceptance_criteria: AC },
    { id: 'T-2', title: '화면', tier: 'light', files: ['src/ui.ts'], depends_on: ['T-1'] },
  ]
  const { result: first } = await run({ ...ARGS, tasks }, [
    { type: 'developer', label: /T-1/, respond: devDone(AC, { status: 'BLOCKED', blocked_reason: '키 없음' }) },
  ])
  const { result, calls } = await run({ stage: 'build', state: first.state, tasks: [{ id: 'T-1', instructions: '샌드박스 키 사용' }] }, [
    { type: 'developer', label: /T-1/, respond: devDone() },
    { type: 'developer', label: /T-2/, respond: devDone([]) },
    { type: 'reviewer', respond: review() },
  ])
  assert.match(callOf(calls, /T-1/).prompt, /이전 시도가 중단되거나 막혀[\s\S]*리드 지시: 샌드박스 키 사용/)
  assert.doesNotMatch(callOf(calls, /T-2/).prompt, /이전 시도/)
  assert.equal(result.status, 'PASSED')
})

test('"."은 state를 거쳐도 저장소 전체로 유지된다', async () => {
  const tasks = [
    { id: 'ALL', title: '전체', tier: 'heavy', files: ['.'], acceptance_criteria: AC },
    { id: 'DOC', title: '문서', tier: 'light', files: ['docs'], depends_on: ['ALL'] },
  ]
  const { result: first } = await run({ ...ARGS, tasks }, [{ type: 'developer', label: /ALL/, respond: new Error('x') }])
  const { calls } = await run({ stage: 'build', state: first.state }, [
    { type: 'developer', label: /ALL/, respond: devDone() },
    { type: 'developer', label: /DOC/, respond: devDone([]) },
    { type: 'reviewer', respond: review() },
  ])
  assert.match(callOf(calls, /ALL/).prompt, /담당 파일·디렉터리: `\.`/)
})

test('수정자 중단 뒤 재시도 state에는 이번 면제와 성공한 배정의 변경 파일이 반영된다', async () => {
  const prev = await needsFixState([finding('blocker', '경계값'), finding('major', '오류 경로'), finding('major', '오탐')])
  const assignments = [
    { items: ['R1-1'], tier: 'standard', files: ['src/coupon.ts'] },
    { items: ['R1-2'], tier: 'light', files: ['src/errors.ts'] },
  ]
  const { result: aborted } = await run({ stage: 'fix', state: prev.state, assignments, waive: [{ id: 'R1-3', reason: '오탐' }] }, [
    { type: 'fixer', label: /F1-1/, respond: fix(resolutions({ 'R1-1': 'FIXED' }), { changed_files: ['src/coupon.ts', 'src/boundary.test.ts'] }) },
    { type: 'fixer', label: /F1-2/, respond: null },
  ])
  assert.equal(aborted.status, 'ABORTED')
  assert.deepEqual(aborted.state.open, ['R1-1', 'R1-2'])
  assert.equal(aborted.state.fixes_used, 0, '중단된 수정 라운드는 횟수를 쓰지 않는다')
  assert.ok(aborted.state.history.changed_files.includes('src/boundary.test.ts'))

  const { result } = await run({ stage: 'fix', state: aborted.state, assignments }, [
    { type: 'fixer', label: /F1-1/, respond: fix(resolutions({ 'R1-1': 'FIXED' }), { changed_files: [] }) },
    { type: 'fixer', label: /F1-2/, respond: fix(resolutions({ 'R1-2': 'FIXED' }), { changed_files: ['src/errors.ts'] }) },
    { type: 'reviewer', label: BLIND, respond: review() },
    { type: 'reviewer', label: VERIFY, respond: verify({ 'R1-1': 'RESOLVED', 'R1-2': 'RESOLVED' }) },
  ])
  assert.equal(result.status, 'PASSED')
  assert.ok(result.changed_files.includes('src/boundary.test.ts'), '재시도에서 빈 목록이 와도 이전 변경 파일이 남는다')
  assert.deepEqual(result.waived.map((w) => w.id), ['R1-3'])
})

test('검수를 다시 실행한 결과가 NEEDS_FIX면 수정으로 이어진다', async () => {
  const { result: a } = await run(ARGS, [
    { type: 'developer', respond: devDone() },
    { type: 'reviewer', respond: new Error('x') },
  ])
  const { result } = await run({ stage: 'review', state: a.state }, [{ type: 'reviewer', respond: review({ findings: [finding('major', '오류 경로')] }) }])
  assert.equal(result.status, 'NEEDS_FIX')
  assert.equal(result.round, 1)
  assert.deepEqual(result.state.open, ['R1-1'])
})

test('state 종류와 stage가 맞지 않거나 state가 없으면 원인을 알려 준다', async () => {
  const prev = await needsFixState([finding('blocker', '경계값')])
  const { result: failed } = await run({ ...ARGS, max_fix: 0 }, [
    { type: 'developer', respond: devDone() },
    { type: 'reviewer', respond: review({ findings: [finding('major', '오탐'), finding('major', '진짜')] }) },
  ])
  assert.equal(failed.state.kind, 'final')
  const cases = [
    [{ stage: 'build', state: prev.state }, /stage "fix"/],
    [{ stage: 'review', state: prev.state }, /stage "fix"/],
    [{ stage: 'review', state: failed.state }, /stage "fix"/],
    [{ stage: 'review' }, /state가 필요/],
    [{ stage: 'fix', state: failed.state, waive: [{ id: 'R1-1', reason: '오탐' }] }, /모두 면제해야 통과.*R1-2/],
  ]
  for (const [args, re] of cases) {
    const { result } = await run(args, [])
    assert.equal(result.status, 'ERROR', JSON.stringify({ stage: args.stage, kind: args.state?.kind }))
    assert.match(result.error, re)
  }
})

// ---------------------------------------------------------------- 리드 컨텍스트 절약
test('중간 결과에는 누적 기록을 싣지 않고, 보고는 리드 판단에 필요한 필드만 담는다', async () => {
  const { result } = await run(ARGS, [
    {
      type: 'developer',
      respond: devDone(AC, {
        ac_proofs: { 'AC-1': { status: 'MET', proof: 'ok' }, 'AC-2': { status: 'NOT_MET', proof: '동시성 테스트 미작성' } },
        checks_run: [...PASSING_CHECKS, { command: 'pnpm lint', result: 'FAIL', summary: '2 errors' }],
        handoff_notes: '내부 인계',
        assumptions: ['UTC 기준'],
      }),
    },
    { type: 'reviewer', respond: review({ findings: [finding('major', '오류 경로'), finding('minor', '이름')] }) },
  ])
  assert.equal(result.status, 'NEEDS_FIX')
  for (const key of ['plan', 'work_summaries', 'changed_files', 'ac_results', 'advisories', 'project_md_updates', 'waived']) {
    assert.equal(result[key], undefined, `중간 결과에 ${key}가 없다`)
  }
  assert.deepEqual(Object.keys(result.reports[0]).sort(), ['ac_not_met', 'assumptions', 'changed_files', 'failed_checks', 'id', 'status', 'summary', 'tier', 'title'])
  assert.deepEqual(result.reports[0].ac_not_met, ['AC-2: 동시성 테스트 미작성'])
  assert.deepEqual(result.reports[0].failed_checks, ['pnpm lint: 2 errors'])
  assert.equal(result.state.advisories[0].evidence, undefined, 'state의 권고에는 근거 원문을 담지 않는다')
  assert.deepEqual(result.state.history.changed_files, ['src/coupon.ts', 'src/coupon.test.ts'], '누적 기록은 state에 있다')
})

test('수정 뒤에도 열린 항목에는 직전 배정 등급(prev_tier)이 붙는다', async () => {
  const prev = await needsFixState([finding('major', '오류 경로')])
  const { result } = await run({ stage: 'fix', state: prev.state, assignments: [{ items: ['R1-1'], tier: 'light' }] }, [
    { type: 'fixer', respond: fix(resolutions({ 'R1-1': 'FIXED' })) },
    { type: 'reviewer', label: BLIND, respond: review() },
    { type: 'reviewer', label: VERIFY, respond: verify({ 'R1-1': 'UNRESOLVED' }) },
  ])
  assert.equal(result.status, 'NEEDS_FIX')
  assert.equal(result.open_items[0].prev_tier, 'light')
  assert.deepEqual(result.state.item_tiers, { 'R1-1': 'light' })
})

test('다른 버전의 state는 원인을 알려 주고 거부한다', async () => {
  const prev = await needsFixState([finding('major', '오류 경로')])
  const { result } = await run({ stage: 'fix', state: { ...prev.state, v: 1 }, assignments: [{ items: ['R1-1'], tier: 'light' }] }, [])
  assert.equal(result.status, 'ERROR')
  assert.match(result.error, /다른 버전/)
})

// ---------------------------------------------------------------- 자동 배정 (fix_policy "auto")
const at = (f, location) => ({ ...f, location })
const AUTO_TASKS = [
  { id: 'CORE', title: '검증 로직', tier: 'light', files: ['src/core'], acceptance_criteria: ['AC-1'] },
  { id: 'UI', title: '화면', tier: 'light', files: ['src/ui'], acceptance_criteria: ['AC-2'] },
]
const autoBuild = (reviewResponse) => [
  { type: 'developer', label: /CORE/, respond: devDone(['AC-1'], { changed_files: ['src/core/a.ts'] }) },
  { type: 'developer', label: /UI/, respond: devDone(['AC-2'], { changed_files: ['src/ui/b.ts'] }) },
  { type: 'reviewer', label: /^검수 1/, respond: reviewResponse },
]

test('fix_policy는 lead·auto만 받는다', async () => {
  const { result } = await run({ ...ARGS, fix_policy: 'robot' }, [])
  assert.equal(result.status, 'ERROR')
  assert.match(result.error, /fix_policy/)
})

test('auto: 담당 작업별로 병렬 배정하고, 다시 열린 항목은 한 단계 올려 끝까지 이어 간다', async () => {
  const { result, calls, events } = await run({ ...ARGS, tasks: AUTO_TASKS, fix_policy: 'auto' }, [
    ...autoBuild(
      review({
        findings: [at(finding('blocker', '경계값'), 'src/core/a.ts:10'), at(finding('major', '문구'), 'src/ui/b.ts:3')],
        ac: { ...acMap(['AC-1']), 'AC-2': { status: 'NOT_MET', evidence: '빈 화면' } },
      })
    ),
    { type: 'fixer', label: /F1-1/, respond: fix(resolutions({ 'R1-1': 'DISPUTED' }), { changed_files: [] }) },
    { type: 'fixer', label: /F1-2/, respond: fix(resolutions({ 'R1-2': 'FIXED' }), { changed_files: ['src/ui/b.ts'] }) },
    { type: 'reviewer', label: /^검수 2/, respond: review() },
    { type: 'reviewer', label: /^재확인 2/, respond: verify({ 'R1-1': 'UNRESOLVED', 'R1-2': 'RESOLVED' }) },
    { type: 'fixer', label: /F2-1/, respond: fix(resolutions({ 'R1-1': 'FIXED' }), { changed_files: ['src/core/a.ts'] }) },
    { type: 'reviewer', label: /^검수 3/, respond: review() },
    { type: 'reviewer', label: /^재확인 3/, respond: verify({ 'R1-1': 'RESOLVED', 'R1-2': 'RESOLVED' }) },
  ])
  // 1차: CORE 영역의 blocker는 light 작업이라도 standard 이상, UI 영역의 major와 UI가 맡은 AC-2는 light로 함께 묶인다.
  const f11 = callOf(calls, /F1-1/)
  const f12 = callOf(calls, /F1-2/)
  assert.deepEqual([f11.opts.model, f11.opts.effort], ['opus', 'medium'])
  assert.deepEqual([f12.opts.model, f12.opts.effort], ['sonnet', 'high'])
  assert.match(f11.prompt, /담당 파일·디렉터리: `src\/core`/)
  assert.match(f12.prompt, /담당 파일·디렉터리: `src\/ui`[\s\S]*R1-2[\s\S]*AC-2: 같은 쿠폰을/)
  const s11 = events.indexOf('start:수정 1/2 · F1-1 (standard)')
  const s12 = events.indexOf('start:수정 1/2 · F1-2 (light)')
  assert.ok(s11 >= 0 && s12 >= 0 && s12 < events.indexOf('end:수정 1/2 · F1-1 (standard)'), '서로 다른 영역의 배정은 동시에 실행된다')
  // 2차: 다시 열린 R1-1은 한 단계 올려(standard → heavy) 이전 조치와 함께 배정된다.
  const f21 = callOf(calls, /F2-1/)
  assert.deepEqual([f21.opts.model, f21.opts.effort], ['opus', 'high'])
  assert.match(f21.prompt, /이전 수정 시도 \(F1-1 · DISPUTED\): R1-1 DISPUTED 근거/)
  assert.match(f21.prompt, /담당 파일·디렉터리: \(지정 없음 — 스펙 전체\)/, '다시 열린 항목은 담당 범위를 넓힌다')
  const blinds = calls.filter((c) => /^검수/.test(c.opts.label)).map((c) => c.prompt)
  assert.equal(blinds.length, 3)
  assert.ok(blinds.every((b) => b === blinds[0]), 'auto에서도 블라인드 검수 프롬프트는 라운드와 관계없이 같다')
  assert.doesNotMatch(callOf(calls, /^재확인 2/).prompt, /DISPUTED 근거/, '자동 배정에서도 재확인 검수자는 수정자 설명을 받지 않는다')

  assert.equal(result.status, 'PASSED')
  assert.equal(result.fix_policy, 'auto')
  assert.equal(result.state, undefined)
  assert.equal(result.fixes_used, 2)
  assert.deepEqual(result.trail.filter((t) => t.stage === 'auto-assign').map((t) => t.assignments), [
    ['F1-1 standard: R1-1', 'F1-2 light: R1-2, AC-2'],
    ['F2-1 heavy: R1-1'],
  ])
  assert.deepEqual(result.reports.filter((r) => r.auto).map((r) => r.id), ['F1-1', 'F1-2', 'F2-1'])
  assert.equal(result.reports.find((r) => r.id === 'F1-1').disputed['R1-1'], 'R1-1 DISPUTED 근거')
  assert.match(result.pr_summary, /\| 수정 2 \| F2-1 \| heavy \(opus · high\) \| DONE \| R1-1 \(자동 배정\) \|/)
})

test('auto: 담당 작업을 정할 수 없는 항목이 있으면 수정자 하나에 모두 맡긴다', async () => {
  const { calls } = await run({ ...ARGS, tasks: AUTO_TASKS, fix_policy: 'auto', max_fix: 1 }, [
    ...autoBuild(
      review({
        checks: 'FAIL',
        findings: [at(finding('major', '문구'), 'src/ui/b.ts:3'), at(finding('major', '설정'), 'config/app.yml:1')],
      })
    ),
    { type: 'fixer', label: /F1-1/, respond: fix(resolutions({ 'R1-1': 'FIXED', 'R1-2': 'FIXED' })) },
    { type: 'reviewer', label: /^검수 2/, respond: review() },
    { type: 'reviewer', label: /^재확인 2/, respond: verify({ 'R1-1': 'RESOLVED', 'R1-2': 'RESOLVED' }) },
  ])
  const f = callOf(calls, /F1-1/)
  assert.match(f.opts.label, /\(standard\)/, '담당을 정할 수 없는 항목은 defaultTier')
  assert.match(f.prompt, /담당 파일·디렉터리: \(지정 없음 — 스펙 전체\)/)
  assert.match(f.prompt, /R1-1[\s\S]*R1-2[\s\S]*실패한 검증/)
})

test('auto: 수정자가 중단되면 state만 넘겨 다시 자동 배정하고, 면제를 함께 넘길 수 있다', async () => {
  const steps = autoBuild(
    review({ findings: [at(finding('major', '경계값'), 'src/core/a.ts:10'), at(finding('major', '문구'), 'src/ui/b.ts:3')] })
  )
  const { result: aborted } = await run({ ...ARGS, tasks: AUTO_TASKS, fix_policy: 'auto' }, [
    ...steps,
    { type: 'fixer', label: /F1-1/, respond: null },
    { type: 'fixer', label: /F1-2/, respond: fix(resolutions({ 'R1-2': 'FIXED' })) },
  ])
  assert.equal(aborted.status, 'ABORTED')
  assert.match(aborted.next, /stage: "fix", state: <이 결과의 state 그대로> \}/)
  assert.deepEqual(aborted.state.item_tiers, {}, '중단된 배정은 등급 이력에 남기지 않는다')

  const { result, calls } = await run({ stage: 'fix', state: aborted.state, waive: [{ id: 'R1-2', reason: '오탐 확인' }] }, [
    { type: 'fixer', label: /F1-1/, respond: fix(resolutions({ 'R1-1': 'FIXED' })) },
    { type: 'reviewer', label: BLIND, respond: review() },
    { type: 'reviewer', label: VERIFY, respond: verify({ 'R1-1': 'RESOLVED' }) },
  ])
  assert.match(callOf(calls, /F1-1/).opts.label, /\(light\)/, '중단 뒤 재배정은 등급을 올리지 않는다')
  assert.equal(calls.filter((c) => c.opts.agentType === 'fixer').length, 1)
  assert.equal(result.status, 'PASSED')
  assert.deepEqual(result.waived.map((w) => w.id), ['R1-2'])
})

test('auto: 수정 횟수를 다 쓰면 FAILED이고, 남은 오탐은 리드가 면제할 수 있다', async () => {
  const { result } = await run({ ...ARGS, tasks: AUTO_TASKS, fix_policy: 'auto', max_fix: 1 }, [
    ...autoBuild(review({ findings: [at(finding('major', '경계값'), 'src/core/a.ts:10')] })),
    { type: 'fixer', label: /F1-1/, respond: fix(resolutions({ 'R1-1': 'DISPUTED' })) },
    { type: 'reviewer', label: BLIND, respond: review() },
    { type: 'reviewer', label: VERIFY, respond: verify({ 'R1-1': 'UNRESOLVED' }) },
  ])
  assert.equal(result.status, 'FAILED')
  assert.equal(result.state.kind, 'final')
  const assign = await run({ stage: 'fix', state: result.state }, [])
  assert.equal(assign.result.status, 'ERROR', 'final state에서는 자동 배정도 하지 않는다')
  const waived = await run({ stage: 'fix', state: result.state, waive: [{ id: 'R1-1', reason: '재현 불가' }] }, [])
  assert.equal(waived.result.status, 'PASSED')
})

test('auto: 여러 작업이 같은 영역을 맡았으면 그중 가장 높은 등급으로, 수정자 하나에 맡긴다', async () => {
  const tasks = [
    { id: 'BASE', title: '기반', tier: 'light', files: ['src/shared'], acceptance_criteria: ['AC-1'] },
    { id: 'TX', title: '트랜잭션', tier: 'heavy', files: ['src/shared'], depends_on: ['BASE'], acceptance_criteria: ['AC-2'] },
  ]
  const { calls } = await run({ ...ARGS, tasks, fix_policy: 'auto', max_fix: 1 }, [
    { type: 'developer', label: /BASE/, respond: devDone(['AC-1']) },
    { type: 'developer', label: /TX/, respond: devDone(['AC-2']) },
    { type: 'reviewer', label: BLIND, respond: review({ findings: [at(finding('major', '잠금 순서'), 'src/shared/lock.ts:5')] }) },
    { type: 'fixer', label: /F1-1/, respond: fix(resolutions({ 'R1-1': 'FIXED' })) },
    { type: 'reviewer', label: /^검수 2/, respond: review() },
    { type: 'reviewer', label: VERIFY, respond: verify({ 'R1-1': 'RESOLVED' }) },
  ])
  const f = callOf(calls, /F1-1/)
  assert.match(f.opts.label, /\(heavy\)/)
  assert.match(f.prompt, /담당 파일·디렉터리: \(지정 없음 — 스펙 전체\)/)
})

test('auto: 검수자가 위치를 백틱·따옴표·#L 형식으로 적어도 담당 작업을 찾는다', async () => {
  const { calls } = await run({ ...ARGS, tasks: AUTO_TASKS, fix_policy: 'auto', max_fix: 1 }, [
    ...autoBuild(
      review({
        findings: [at(finding('major', '경계값'), '`src/core/a.ts:10`'), at(finding('major', '문구'), '"src/ui/b.ts" (L3)')],
        ac: acMap(AC),
      })
    ),
    { type: 'fixer', label: /F1-1/, respond: fix(resolutions({ 'R1-1': 'FIXED' })) },
    { type: 'fixer', label: /F1-2/, respond: fix(resolutions({ 'R1-2': 'FIXED' })) },
    { type: 'reviewer', label: BLIND, respond: review() },
    { type: 'reviewer', label: VERIFY, respond: verify({ 'R1-1': 'RESOLVED', 'R1-2': 'RESOLVED' }) },
  ])
  assert.match(callOf(calls, /F1-1/).prompt, /담당 파일·디렉터리: `src\/core`/)
  assert.match(callOf(calls, /F1-2/).prompt, /담당 파일·디렉터리: `src\/ui`/)
  const { result } = await run({ ...ARGS, tasks: AUTO_TASKS, fix_policy: 'auto', max_fix: 1 }, [
    ...autoBuild(review({ findings: [at(finding('major', '경계값'), 'src/core/a.ts#L10')], ac: acMap(AC) })),
    { type: 'fixer', label: /F1-1/, respond: fix(resolutions({ 'R1-1': 'FIXED' })) },
    { type: 'reviewer', label: BLIND, respond: review() },
    { type: 'reviewer', label: VERIFY, respond: verify({ 'R1-1': 'RESOLVED' }) },
  ])
  assert.deepEqual(result.trail.find((x) => x.stage === 'auto-assign').assignments, ['F1-1 light: R1-1'])
})

// ---------------------------------------------------------------- 3차 점검(Fable)·실제 실행에서 찾은 시나리오
const reviewOnce = (findings, over = {}) => review({ findings, ac: acMap(AC), ...over })

test('auto: 위치가 두 작업에 걸친 지적과 다시 열린 항목은 저장소 전체 범위로, 이전 수정자의 범위 밖 요청과 함께 맡긴다', async () => {
  const { calls } = await run({ ...ARGS, tasks: AUTO_TASKS, fix_policy: 'auto' }, [
    ...autoBuild(reviewOnce([at(finding('major', '호출부 불일치'), 'src/core/a.ts:10, src/ui/b.ts:3')])),
    { type: 'fixer', label: /F1-1/, respond: fix(resolutions({ 'R1-1': 'FIXED' }), { scope_requests: ['src/db.ts 스키마도 바꿔야 함'] }) },
    { type: 'reviewer', label: /^검수 2/, respond: review() },
    { type: 'reviewer', label: /^재확인 2/, respond: verify({ 'R1-1': 'UNRESOLVED' }) },
    { type: 'fixer', label: /F2-1/, respond: fix(resolutions({ 'R1-1': 'FIXED' })) },
    { type: 'reviewer', label: /^검수 3/, respond: review() },
    { type: 'reviewer', label: /^재확인 3/, respond: verify({ 'R1-1': 'RESOLVED' }) },
  ])
  assert.match(callOf(calls, /F1-1/).prompt, /담당 파일·디렉터리: \(지정 없음 — 스펙 전체\)/)
  const f21 = callOf(calls, /F2-1/)
  assert.match(f21.prompt, /담당 파일·디렉터리: \(지정 없음 — 스펙 전체\)/)
  assert.match(f21.prompt, /담당 밖 요청: src\/db\.ts 스키마도 바꿔야 함/)
})

test('auto: 담당을 정할 수 없는 항목은 작업 중 최고 등급 이상으로, 위치 표기가 달라도 경로를 찾는다', async () => {
  // tasks 생략 + heavy 단일 작업에서 검증 실패만 → heavy
  const single = await run({ ...ARGS, tier: 'heavy', fix_policy: 'auto', max_fix: 1 }, [
    { type: 'developer', respond: devDone() },
    { type: 'reviewer', label: BLIND, respond: review({ checks: 'FAIL' }) },
    { type: 'fixer', respond: fix(null) },
    { type: 'reviewer', label: /^검수 2/, respond: review() },
  ])
  assert.match(callOf(single.calls, /F1-1/).opts.label, /\(heavy\)/)

  // 담당 파일이 없는 작업은 다른 작업이 있으면 담당으로 보지 않는다. 위치 앞의 마크다운 기호는 무시한다.
  const tasks = [
    { id: 'CORE', title: '핵심', tier: 'heavy', files: ['src/core'], acceptance_criteria: AC },
    { id: 'DOC', title: '문서', tier: 'light', files: [], depends_on: ['CORE'] },
  ]
  const steps = (findings) => [
    { type: 'developer', label: /CORE/, respond: devDone() },
    { type: 'developer', label: /DOC/, respond: devDone([]) },
    { type: 'reviewer', label: BLIND, respond: reviewOnce(findings) },
    { type: 'fixer', respond: fix(resolutions({ 'R1-1': 'FIXED' })) },
    { type: 'reviewer', label: /^검수 2/, respond: review() },
    { type: 'reviewer', label: VERIFY, respond: verify({ 'R1-1': 'RESOLVED' }) },
  ]
  const outside = await run({ ...ARGS, tasks, fix_policy: 'auto', max_fix: 1 }, steps([at(finding('major', '테스트'), 'test/core.test.ts:1')]))
  assert.match(callOf(outside.calls, /F1-1/).opts.label, /\(heavy\)/, '담당 불명은 작업 중 최고 등급')
  const md = await run({ ...ARGS, tasks, fix_policy: 'auto', max_fix: 1 }, steps([at(finding('major', '경계'), '- **src/core/a.ts:10**')]))
  assert.match(callOf(md.calls, /F1-1/).prompt, /담당 파일·디렉터리: `src\/core`/)
  const prose = await run({ ...ARGS, tasks, fix_policy: 'auto', max_fix: 1 }, steps([at(finding('major', '전반'), '검증 명령 전체')]))
  assert.match(callOf(prose.calls, /F1-1/).prompt, /\(지정 없음 — 스펙 전체\)/, '경로가 아닌 위치는 담당 불명')
})

test('워커가 절대 경로로 보고해도 결과와 PR 요약에는 저장소 기준 상대 경로가 남고, 자동 배정도 그 경로를 쓴다', async () => {
  const ROOT = '/Users/someone/work/repo'
  const { result, calls } = await run({ ...ARGS, tasks: AUTO_TASKS, fix_policy: 'auto', max_fix: 1 }, [
    { type: 'developer', label: /CORE/, respond: devDone(['AC-1'], { changed_files: [`${ROOT}/src/core/a.ts`] }) },
    { type: 'developer', label: /UI/, respond: devDone(['AC-2'], { changed_files: ['src/ui/b.ts'] }) },
    { type: 'reviewer', label: BLIND, respond: reviewOnce([at(finding('major', '경계'), `${ROOT}/src/ui/b.ts:3`)]) },
    { type: 'fixer', label: /F1-1/, respond: fix(resolutions({ 'R1-1': 'FIXED' }), { changed_files: [`${ROOT}/README.md`, `${ROOT}/src/ui/b.ts`] }) },
    { type: 'reviewer', label: /^검수 2/, respond: review() },
    { type: 'reviewer', label: VERIFY, respond: verify({ 'R1-1': 'RESOLVED' }) },
  ])
  assert.deepEqual(result.changed_files, ['src/core/a.ts', 'src/ui/b.ts', 'README.md'])
  assert.doesNotMatch(result.pr_summary, /Users\/someone/)
  assert.deepEqual(result.reports.find((r) => r.id === 'CORE').changed_files, ['src/core/a.ts'], '워커 보고도 상대 경로')
  assert.deepEqual(result.reports.find((r) => r.id === 'F1-1').changed_files, ['README.md', 'src/ui/b.ts'])
  assert.match(callOf(calls, /F1-1/).prompt, /담당 파일·디렉터리: `src\/ui`/, '절대 경로 위치도 담당 작업을 찾는다')
})

test('수정자가 일부 중단된 뒤 남은 지적을 모두 면제하면, 바뀐 작업 트리를 다시 검수한다', async () => {
  const prev = await needsFixState([finding('major', '경계값'), finding('major', '문구')])
  const assignments = [
    { items: ['R1-1'], tier: 'standard', files: ['src/coupon.ts'] },
    { items: ['R1-2'], tier: 'light', files: ['src/messages.ts'] },
  ]
  const { result: aborted } = await run({ stage: 'fix', state: prev.state, assignments }, [
    { type: 'fixer', label: /F1-1/, respond: null },
    { type: 'fixer', label: /F1-2/, respond: fix(resolutions({ 'R1-2': 'FIXED' }), { changed_files: ['src/messages.ts'] }) },
  ])
  const waive = [{ id: 'R1-1', reason: '오탐' }, { id: 'R1-2', reason: '오탐' }]
  const { result, calls } = await run({ stage: 'fix', state: aborted.state, waive }, [{ type: 'reviewer', label: BLIND, respond: review() }])
  assert.equal(calls.length, 1, '면제만으로 통과시키지 않고 블라인드 검수를 다시 돈다')
  assert.equal(result.status, 'PASSED')
  assert.equal(result.round, 2)
  assert.match(result.pr_summary, /R1-1 경계값 — 사유: 오탐/)
})

test('다시 열린 항목에는 마지막 배정 등급과 그 조치가 붙고(lead), auto 수정자 중단 결과에는 열린 항목이 실린다', async () => {
  const prev = await needsFixState([finding('major', '오류 경로')])
  const { result } = await run({ stage: 'fix', state: prev.state, assignments: [{ items: ['R1-1'], tier: 'light' }] }, [
    { type: 'fixer', respond: fix(resolutions({ 'R1-1': 'FIXED' })) },
    { type: 'reviewer', label: BLIND, respond: review() },
    { type: 'reviewer', label: VERIFY, respond: verify({ 'R1-1': 'UNRESOLVED' }) },
  ])
  assert.deepEqual(result.open_items[0].prev_attempt, { assignment: 'F1-1', action: 'FIXED', detail: 'R1-1 FIXED 근거' })

  const { result: aborted } = await run({ ...ARGS, tasks: AUTO_TASKS, fix_policy: 'auto' }, [
    ...autoBuild(reviewOnce([at(finding('major', '경계'), 'src/core/a.ts:1')])),
    { type: 'fixer', label: /F1-1/, respond: null },
  ])
  assert.deepEqual(aborted.open_items.map((o) => `${o.id}:${o.title}`), ['R1-1:경계'])
})

test('auto: 이전 수정 시도는 중단 뒤 이어서 호출해도 다음 수정자에게 전달된다', async () => {
  const { result: aborted } = await run({ ...ARGS, tasks: AUTO_TASKS, fix_policy: 'auto' }, [
    ...autoBuild(reviewOnce([at(finding('major', '경계'), 'src/core/a.ts:1')])),
    { type: 'fixer', label: /F1-1/, respond: fix(resolutions({ 'R1-1': 'DISPUTED' })) },
    { type: 'reviewer', label: /^검수 2/, respond: new Error('overloaded') },
  ])
  assert.equal(aborted.state.kind, 'review')
  const { calls } = await run({ stage: 'review', state: aborted.state }, [
    { type: 'reviewer', label: BLIND, respond: review() },
    { type: 'reviewer', label: VERIFY, respond: verify({ 'R1-1': 'UNRESOLVED' }) },
    { type: 'fixer', label: /F2-1/, respond: fix(resolutions({ 'R1-1': 'FIXED' })) },
    { type: 'reviewer', label: /^검수 3/, respond: review() },
    { type: 'reviewer', label: /^재확인 3/, respond: verify({ 'R1-1': 'RESOLVED' }) },
  ])
  assert.match(callOf(calls, /F2-1/).prompt, /이전 수정 시도 \(F1-1 · DISPUTED\)/)
  assert.doesNotMatch(callOf(calls, VERIFY).prompt, /DISPUTED 근거/)
})

test('state가 비었거나, 이어서 호출할 때 fix_policy를 바꾸면 원인을 알려 준다', async () => {
  const empty = await run({ stage: 'fix', state: {} }, [])
  assert.match(empty.result.error, /state가 직전 결과와 다릅니다/)
  const prev = await needsFixState([finding('major', '오류 경로')])
  const switched = await run({ stage: 'fix', state: prev.state, fix_policy: 'auto' }, [])
  assert.equal(switched.result.status, 'ERROR')
  assert.match(switched.result.error, /처음 build에서만/)
})

test('auto: 같은 AC를 두 작업이 맡으면 담당 불명, heavy는 다시 열려도 heavy, 리드가 배정을 넘기면 그 라운드만 리드 배정', async () => {
  const tasks = [
    { id: 'A', title: 'A', tier: 'heavy', files: ['src/a'], acceptance_criteria: ['AC-1', 'AC-2'] },
    { id: 'B', title: 'B', tier: 'light', files: ['src/b'], acceptance_criteria: ['AC-2'] },
  ]
  const build = [
    { type: 'developer', label: /구현 A/, respond: devDone(AC) },
    { type: 'developer', label: /구현 B/, respond: devDone(['AC-2']) },
  ]
  const shared = await run({ ...ARGS, tasks, fix_policy: 'auto', max_fix: 1 }, [
    ...build,
    { type: 'reviewer', label: BLIND, respond: review({ ac: { ...acMap(['AC-1']), 'AC-2': { status: 'NOT_MET', evidence: '없음' } } }) },
    { type: 'fixer', respond: fix(null) },
    { type: 'reviewer', label: /^검수 2/, respond: review() },
  ])
  assert.match(callOf(shared.calls, /F1-1/).prompt, /\(지정 없음 — 스펙 전체\)/)
  assert.match(callOf(shared.calls, /F1-1/).opts.label, /\(heavy\)/)

  const steps = [
    ...build,
    { type: 'reviewer', label: BLIND, respond: reviewOnce([at(finding('major', '정합성'), 'src/a/x.ts:1')]) },
  ]
  const { result: needs, calls } = await run({ ...ARGS, tasks, fix_policy: 'auto', max_fix: 2 }, [
    ...steps,
    { type: 'fixer', label: /F1-1/, respond: fix(resolutions({ 'R1-1': 'FIXED' })) },
    { type: 'reviewer', label: /^검수 2/, respond: review() },
    { type: 'reviewer', label: /^재확인 2/, respond: verify({ 'R1-1': 'UNRESOLVED' }) },
    { type: 'fixer', label: /F2-1/, respond: fix(resolutions({ 'R1-1': 'FIXED' })) },
    { type: 'reviewer', label: /^검수 3/, respond: review() },
    { type: 'reviewer', label: /^재확인 3/, respond: verify({ 'R1-1': 'RESOLVED' }) },
  ])
  assert.match(callOf(calls, /F1-1/).opts.label, /\(heavy\)/)
  assert.match(callOf(calls, /F2-1/).opts.label, /\(heavy\)/, 'heavy가 최대')
  assert.equal(needs.status, 'PASSED')

  // 수정자 중단 뒤 리드가 배정을 직접 넘기면 그 배정을 따르고, 다시 중단되면 같은 배정 재시도를 안내한다.
  const { result: aborted } = await run({ ...ARGS, tasks, fix_policy: 'auto' }, [...steps, { type: 'fixer', respond: null }])
  const manual = { stage: 'fix', state: aborted.state, assignments: [{ items: ['R1-1'], tier: 'light', files: ['src/a'] }] }
  const again = await run(manual, [{ type: 'fixer', label: /\(light\)/, respond: null }])
  assert.equal(again.result.status, 'ABORTED')
  assert.match(again.result.next, /같은 배정으로 fix를 다시/)
})
