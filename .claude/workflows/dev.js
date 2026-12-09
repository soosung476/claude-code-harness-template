export const meta = {
  name: 'dev',
  description: '애자일 2-트랙 경량 개발 파이프라인: 개발 → 적대적 검수 → 수정(기본 최대 2회, 최대 3회까지 조정 가능). 매 단계 새 1회용 세션으로 실행하며, blocker·major만 차단하고 minor·nit은 권고로 남긴다.',
  whenToUse: '검증 가능한 수락 기준(AC)이 정리된 기능 구현·핵심 로직 변경·복잡한 버그 수정 시 리드가 호출한다. args는 { title, goal, requirements, acceptance_criteria, out_of_scope, base_ref?, verify_commands?, max_fix?, notes? } 객체로 넘긴다. 탐색·간단 수정(Track 1)에는 호출하지 않는다.',
  phases: [
    { title: '개발', detail: 'developer · 구현 및 테스트·린트 실행' },
    { title: '검수', detail: 'reviewer · 편집 도구 차단 · 적대적 검수' },
    { title: '수정', detail: 'fixer · blocker/major 해결 및 회귀 테스트' },
  ],
}

// ---------------------------------------------------------------- 팀 설정 (필요 시 이 블록만 수정)
const MAX_FIX_LIMIT = 3
const CONFIG = {
  maxFix: 2,          // 수정 최대 횟수 (0~3, args.max_fix로 작업별 조정 가능)
  devModel: null,     // null = 실행자 기본 모델 상속
  devEffort: null,    // null = 기본값 상속 (예: 'high')
  reviewModel: null,  // 검수자만 상위 모델 지정 가능
  reviewEffort: null, // 예: 'high' 또는 'xhigh'
}

// 설계 원칙
// - 단계 간 데이터는 실행마다 만드는 스키마로 강제한다. AC ID와 이전 차단 지적 ID를 필수 키로 두므로
//   판정 누락·중복·미등록 ID가 스키마 단계에서 막히고, 이를 사후에 검사하거나 재검수할 필요가 없다.
// - PASS/FAIL은 검수자가 따로 선언하지 않는다. 오케스트레이터가 구조화 필드에서 계산한다.
// - 지적 ID는 오케스트레이터가 붙인다(R<라운드>-<번호>).

// ---------------------------------------------------------------- 입력
const USAGE =
  'Workflow({name: "dev", args: { title: "...", goal: "...", requirements: ["..."], acceptance_criteria: ["AC-1: ..."], out_of_scope: ["..."] }})'

const clampMaxFix = (val, fallback) => {
  const n = Number(val)
  return Number.isInteger(n) ? Math.min(MAX_FIX_LIMIT, Math.max(0, n)) : fallback
}

const toList = (val) =>
  (Array.isArray(val) ? val : val == null ? [] : [val]).map((s) => String(s).trim()).filter(Boolean)

// "AC-3: 내용"처럼 ID가 적힌 항목은 그 ID를 쓰고, ID가 없는 항목에는 비어 있는 다음 번호를 붙인다.
const numberItems = (items, prefix) => {
  const re = new RegExp(`^${prefix}-(\\d+)\\s*:\\s*(.+)$`, 'i')
  const parsed = items.map((text) => {
    const m = text.match(re)
    return m ? { num: Number(m[1]), body: m[2].trim() } : { num: null, body: text }
  })
  const used = new Set()
  const duplicates = []
  for (const { num } of parsed) {
    if (num === null) continue
    if (used.has(num)) duplicates.push(`${prefix}-${num}`)
    used.add(num)
  }
  let next = 1
  const numbered = parsed.map(({ num, body }) => {
    if (num === null) {
      while (used.has(next)) next++
      num = next
      used.add(num)
    }
    return { id: `${prefix}-${num}`, body }
  })
  return { items: numbered, duplicates }
}

const parseInput = (input) => {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { error: `args는 객체로 넘겨야 합니다. 예: ${USAGE}` }
  }
  const reqs = numberItems(toList(input.requirements), 'R')
  const acs = numberItems(toList(input.acceptance_criteria), 'AC')
  const duplicates = [...new Set([...reqs.duplicates, ...acs.duplicates])]
  if (duplicates.length) {
    return { error: `스펙에 중복된 항목 ID가 있습니다: ${duplicates.join(', ')} — 정리한 뒤 다시 호출하세요.` }
  }
  if (!acs.items.length) {
    return { error: `acceptance_criteria에 검증 가능한 수락 기준(AC)이 1개 이상 필요합니다. 예: ${USAGE}` }
  }
  return {
    title: String(input.title || '').trim() || '개발 작업',
    goal: String(input.goal || '').trim(),
    requirements: reqs.items,
    acs: acs.items,
    outOfScope: toList(input.out_of_scope),
    baseRef: String(input.base_ref || '').trim(),
    verifyCommands: toList(input.verify_commands),
    notes: String(input.notes || '').trim(),
    maxFix: clampMaxFix(input.max_fix ?? CONFIG.maxFix, clampMaxFix(CONFIG.maxFix, 2)),
  }
}

const SPEC = parseInput(args)
if (SPEC.error) return { status: 'ERROR', error: SPEC.error }

const AC_IDS = SPEC.acs.map((a) => a.id)
const MAX_FIX = SPEC.maxFix
const MAX_REVIEW = MAX_FIX + 1
const BLOCKING_SEVERITIES = new Set(['blocker', 'major'])

const SPEC_TEXT = [
  `# ${SPEC.title}`,
  ...(SPEC.goal ? ['', '## 목적', SPEC.goal] : []),
  ...(SPEC.requirements.length ? ['', '## 요구사항', ...SPEC.requirements.map((r) => `- ${r.id}: ${r.body}`)] : []),
  '',
  '## 수락 기준 (AC)',
  ...SPEC.acs.map((a) => `- ${a.id}: ${a.body}`),
  ...(SPEC.outOfScope.length ? ['', '## 범위 밖', ...SPEC.outOfScope.map((o) => `- ${o}`)] : []),
  ...(SPEC.verifyCommands.length ? ['', '## 추가 검증 명령', ...SPEC.verifyCommands.map((c) => `- \`${c}\``)] : []),
  ...(SPEC.notes ? ['', '## 참고', SPEC.notes] : []),
].join('\n')

// ---------------------------------------------------------------- 구조화 출력 스키마 (실행마다 생성)
const str = (description) => ({ type: 'string', ...(description ? { description } : {}) })
const strList = (description) => ({ type: 'array', items: { type: 'string' }, ...(description ? { description } : {}) })
const oneOf = (values, description) => ({ type: 'string', enum: values, ...(description ? { description } : {}) })
const obj = (properties, description) => ({
  type: 'object',
  ...(description ? { description } : {}),
  properties,
  required: Object.keys(properties),
})

// ids를 빠짐없이 필수 키로 갖고, 그 밖의 키는 허용하지 않는 객체
const keyedBy = (ids, valueSchema, description) => ({
  type: 'object',
  description,
  properties: Object.fromEntries(ids.map((id) => [id, valueSchema])),
  required: [...ids],
  additionalProperties: false,
})

const CHECKS_RUN = {
  type: 'array',
  description: '직접 실행한 테스트·린트·타입체크·빌드 명령과 결과',
  items: obj({ command: str(), result: oneOf(['PASS', 'FAIL']), summary: str() }),
}

const DEV_SCHEMA = obj({
  status: oneOf(['DONE', 'BLOCKED']),
  summary: str('무엇을 어떻게 구현했는지 3줄 이내'),
  changed_files: strList('추가·수정·삭제한 파일 경로'),
  ac_proofs: keyedBy(
    AC_IDS,
    obj({ status: oneOf(['MET', 'NOT_MET']), proof: str('테스트 이름·실행 명령과 결과') }),
    '스펙의 AC별 충족 여부와 증명'
  ),
  checks_run: CHECKS_RUN,
  assumptions: strList('모호한 부분에 대해 택한 가정'),
  notes_for_reviewer: str('검수자가 알아야 할 사항(기존 레거시 오류, 스냅샷 갱신 사유 등)'),
  project_md_update_needed: str('.claude/PROJECT.md 갱신 권장 사항 (없으면 빈 문자열)'),
  blocked_reason: str('BLOCKED일 때 진행 불가 사유와 사용자에게 물어볼 질문 (DONE이면 빈 문자열)'),
})

const FINDING = obj({
  severity: oneOf(['blocker', 'major', 'minor', 'nit']),
  title: str(),
  location: str('path:line'),
  problem: str(),
  evidence: str('직접 실행·열람한 근거'),
  expected: str('기대 동작 또는 수정 방향'),
})

const buildReviewSchema = (priorIds) =>
  obj({
    checks: obj({
      status: oneOf(
        ['PASS', 'FAIL', 'PREEXISTING_ONLY'],
        'PASS: 공식 검증이 모두 통과 / FAIL: 실패가 있음 / PREEXISTING_ONLY: 이번 변경 범위는 모두 통과했고 남은 실패가 이번 변경과 무관한 기존 오류뿐임을 직접 확인함 (조금이라도 불확실하면 FAIL)'
      ),
      summary: str('직접 실행한 검증 명령과 결과'),
      preexisting_failures: strList('PREEXISTING_ONLY일 때 기존 실패별 위치·내용·무관 근거 (그 밖에는 빈 배열)'),
    }),
    ac_results: keyedBy(
      AC_IDS,
      obj({ status: oneOf(['MET', 'NOT_MET']), evidence: str('직접 실행·관찰한 근거') }),
      '스펙의 모든 AC에 대한 직접 검증 판정'
    ),
    findings: {
      type: 'array',
      description: '이번 라운드에 새로 발견한 지적 전부 (minor·nit 포함). 이전 차단 지적은 prior_findings에서만 판정한다.',
      items: FINDING,
    },
    ...(priorIds.length
      ? {
          prior_findings: keyedBy(
            priorIds,
            obj({ status: oneOf(['RESOLVED', 'UNRESOLVED']), evidence: str() }),
            '이전 라운드 차단 지적이 현재 코드에서 해결되어 있는지 (회귀했으면 UNRESOLVED)'
          ),
        }
      : {}),
    summary: str('판정 근거 3줄 이내'),
  })

const buildFixSchema = (openIds) =>
  obj({
    summary: str('무엇을 어떻게 고쳤는지 3줄 이내'),
    changed_files: strList('추가·수정·삭제한 파일 경로'),
    ...(openIds.length
      ? {
          resolutions: keyedBy(
            openIds,
            obj({
              action: oneOf(['FIXED', 'DISPUTED']),
              detail: str('FIXED: 수정 위치·추가한 회귀 테스트·실행 결과 / DISPUTED: 재현 가능한 반박 근거'),
            }),
            '차단 지적별 조치'
          ),
        }
      : {}),
    checks_run: CHECKS_RUN,
    project_md_update_needed: str('.claude/PROJECT.md 갱신 권장 사항 (없으면 빈 문자열)'),
  })

// ---------------------------------------------------------------- 판정
const evaluateReview = (review, round, priorIds) => {
  const preexisting = (review.checks.preexisting_failures || []).map((s) => String(s).trim()).filter(Boolean)
  const claimsPreexisting = review.checks.status === 'PREEXISTING_ONLY'
  const checksOk = review.checks.status === 'PASS' || (claimsPreexisting && preexisting.length > 0)
  const findings = (review.findings || []).map((f, i) => ({ ...f, id: `R${round}-${i + 1}` }))
  const blocking = findings.filter((f) => BLOCKING_SEVERITIES.has(f.severity))
  const advisory = findings.filter((f) => !BLOCKING_SEVERITIES.has(f.severity))
  const notMet = AC_IDS.filter((id) => review.ac_results?.[id]?.status !== 'MET')
  const unresolvedPrior = priorIds.filter((id) => review.prior_findings?.[id]?.status !== 'RESOLVED')
  return {
    checksOk,
    missingPreexistingEvidence: claimsPreexisting && preexisting.length === 0,
    preexisting: claimsPreexisting && checksOk ? preexisting : [],
    blocking,
    advisory,
    notMet,
    unresolvedPrior,
    pass: checksOk && notMet.length === 0 && blocking.length === 0 && unresolvedPrior.length === 0,
  }
}

// ---------------------------------------------------------------- 프롬프트
const modelOpts = (model, effort) => ({ ...(model ? { model } : {}), ...(effort ? { effort } : {}) })
const DEV_OPTS = modelOpts(CONFIG.devModel, CONFIG.devEffort)
const REVIEW_OPTS = modelOpts(CONFIG.reviewModel, CONFIG.reviewEffort)

const hasFailedCheck = (checks) => (checks || []).some((c) => c.result !== 'PASS')

const formatChecks = (checks) =>
  (checks || []).length
    ? checks.map((c) => `- [${c.result}] \`${c.command}\` — ${c.summary}`).join('\n')
    : '- (기록 없음)'

const findingLine = (f) =>
  `${f.id} [${f.severity}] ${f.title} (${f.location}) — ${f.problem}` +
  (f.lastVerdict && f.lastVerdict.status !== 'RESOLVED'
    ? ` [라운드 ${f.lastVerdict.round} ${f.lastVerdict.status}: ${f.lastVerdict.evidence}]`
    : '')

const findingBlock = (f) =>
  [
    `### ${f.id} [${f.severity}] ${f.title}`,
    `- 위치: ${f.location}`,
    `- 문제: ${f.problem}`,
    `- 근거: ${f.evidence}`,
    `- 기대: ${f.expected}`,
    ...(f.lastVerdict ? [`- 라운드 ${f.lastVerdict.round} 판정 [${f.lastVerdict.status}]: ${f.lastVerdict.evidence}`] : []),
  ].join('\n')

const DIFF_HINT = SPEC.baseRef
  ? `- 기준 대비 diff 확인: 먼저 \`git merge-base ${SPEC.baseRef} HEAD\`로 분기 기준 커밋(<BASE>)을 구한 뒤, \`git diff <BASE>\`와 \`git status\`로 미커밋 변경 포함 전체 변경을 열람하라 (단순 \`git diff ${SPEC.baseRef}\`는 무관한 최신 커밋이 섞이므로 금지).`
  : '- 변경 확인: `git status`와 `git diff`(필요 시 `git diff HEAD`)로 미추적 신규 파일 포함 전체 변경을 열람하라.'

const devPrompt = () =>
  [
    '아래 스펙을 구현하라.',
    '',
    SPEC_TEXT,
    '',
    '에이전트 정의(.claude/agents/developer.md)와 .claude/PROJECT.md의 규약을 따르고, 끝나면 구조화 출력으로 반환하라.',
  ].join('\n')

const devReport = (dev) =>
  [
    `- 요약: ${dev.summary}`,
    `- 변경 파일: ${(dev.changed_files || []).join(', ') || '(없음)'}`,
    '- AC 자체 증명:',
    ...AC_IDS.map((id) => {
      const p = dev.ac_proofs?.[id]
      return `  - ${id} (${p?.status || '미기재'}): ${p?.proof || '-'}`
    }),
    '- 실행한 검증:',
    formatChecks(dev.checks_run),
    ...((dev.assumptions || []).length ? ['- 가정:', ...dev.assumptions.map((x) => `  - ${x}`)] : []),
    ...(dev.notes_for_reviewer ? [`- 검수자 메모: ${dev.notes_for_reviewer}`] : []),
  ].join('\n')

const fixReport = (fx, openFindings) =>
  [
    `- 요약: ${fx.summary}`,
    `- 변경 파일: ${(fx.changed_files || []).join(', ') || '(없음)'}`,
    ...(openFindings.length
      ? [
          '- 지적별 조치 (DISPUTED는 반박 근거를 직접 검증할 것):',
          ...openFindings.map((f) => {
            const r = fx.resolutions?.[f.id]
            return `  - ${f.id} [${r?.action || '미기재'}]: ${r?.detail || '-'}`
          }),
        ]
      : []),
    '- 실행한 검증:',
    formatChecks(fx.checks_run),
  ].join('\n')

const reviewPrompt = (round, writerLabel, writerReport, priorFindings, note) =>
  [
    `검수 라운드 ${round}/${MAX_REVIEW}.` +
      (round === MAX_REVIEW ? ' 최종 라운드다 — 통과하지 못하면 워크플로는 FAILED로 끝난다.' : ''),
    DIFF_HINT,
    '',
    '## 원문 스펙',
    SPEC_TEXT,
    '',
    `## 직전 단계(${writerLabel}) 보고 — 그대로 믿지 말고 직접 재검증할 것`,
    writerReport,
    ...(priorFindings.length
      ? [
          '',
          '## 이전 라운드 차단 지적 — 모두 prior_findings에서 판정할 것 (해결되어 있으면 RESOLVED, 남아 있거나 회귀했으면 UNRESOLVED). 같은 결함을 findings에 다시 적지 말 것.',
          ...priorFindings.map(findingBlock),
        ]
      : []),
    ...(note ? ['', '## 오케스트레이터 메모', note] : []),
    '',
    '에이전트 정의(.claude/agents/reviewer.md)의 규칙대로 적대적으로 검수하고 구조화 출력으로 반환하라. 파일은 수정하지 않는다.',
  ].join('\n')

const fixPrompt = (k, review, ev, openFindings, note) => {
  const checksLabel = !ev.checksOk
    ? 'FAIL'
    : review.checks.status === 'PASS'
      ? 'PASS'
      : '기존 레거시 실패만 존재(변경 범위 통과)'
  return [
    `수정 ${k}/${MAX_FIX}회차. 직전 검수(라운드 ${k})의 모든 차단 원인을 근본적으로 해결하라.` +
      (k === MAX_FIX ? ' 마지막 수정 기회다 — 다음 검수를 통과하지 못하면 워크플로는 FAILED로 끝난다.' : ''),
    '',
    '## 원문 스펙',
    SPEC_TEXT,
    '',
    `## 검수 ${k} 요약`,
    `- 검증 결과(${checksLabel}): ${review.checks.summary}`,
    `- 총평: ${review.summary}`,
    ...(ev.notMet.length
      ? [
          '',
          '## 미충족 수락 기준 (NOT_MET)',
          ...ev.notMet.map((id) => `- ${id}: ${review.ac_results?.[id]?.evidence || '판정 없음'}`),
        ]
      : []),
    ...(openFindings.length
      ? [
          '',
          '## 반드시 해결할 차단 지적 (blocker · major) — 모두 resolutions에 FIXED 또는 DISPUTED로 보고할 것',
          ...openFindings.map(findingBlock),
        ]
      : []),
    ...(ev.advisory.length
      ? ['', '## 비차단 참고 권고 (minor · nit — 비용이 작을 때만 선택 반영)', ...ev.advisory.map(findingBlock)]
      : []),
    ...(note ? ['', '## 오케스트레이터 메모', note] : []),
    '',
    '에이전트 정의(.claude/agents/fixer.md)의 절차를 따르고, 수정 후 모든 검증 명령을 재실행한 뒤 구조화 출력으로 반환하라.',
  ].join('\n')
}

// ---------------------------------------------------------------- 결과 · PR 요약
const escapeCell = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ')

const prSummary = (r, checksSummary) => {
  const lines = [
    `## ${r.title}`,
    '',
    `- **워크플로 결과**: \`${r.status}\` (검수 ${r.reviews}회 · 수정 ${r.fixes_used}회)`,
    ...(r.summary ? [`- **최종 요약**: ${r.summary}`] : []),
    ...(checksSummary ? [`- **검증**: ${checksSummary}`] : []),
    ...(r.reason ? [`- **사유**: ${r.reason}`] : []),
  ]
  const spec = [
    ...(SPEC.goal ? [`- **목적**: ${SPEC.goal}`] : []),
    ...(SPEC.requirements.length ? ['- **요구사항**:', ...SPEC.requirements.map((q) => `  - ${q.id}: ${q.body}`)] : []),
    ...(SPEC.outOfScope.length ? ['- **범위 밖**:', ...SPEC.outOfScope.map((o) => `  - ${o}`)] : []),
  ]
  if (spec.length) lines.push('', '### 스펙 요약', ...spec)
  if (r.work_summaries.length) lines.push('', '### 작업 경과', ...r.work_summaries.map((w) => `- ${w}`))
  if (r.changed_files.length) lines.push('', '### 변경 파일', ...r.changed_files.map((f) => `- \`${f}\``))

  const results = new Map(r.ac_results.map((a) => [a.id, a]))
  lines.push('', '### 수락 기준(AC) 검증', '| AC | 기준 | 결과 | 근거 |', '|---|---|---|---|')
  for (const ac of SPEC.acs) {
    const res = results.get(ac.id)
    lines.push(`| ${ac.id} | ${escapeCell(ac.body)} | ${res ? res.status : '미검증'} | ${escapeCell(res ? res.evidence : '-')} |`)
  }

  if (r.preexisting_failures) {
    lines.push('', '### 제외된 기존 레거시 검증 실패 (이번 변경과 무관 확인됨)', ...r.preexisting_failures.map((f) => `- ${f}`))
  }
  if (r.remaining) lines.push('', '### 남은 차단 지적', ...r.remaining.map((x) => `- ${x}`))
  if (r.advisories.length) lines.push('', '### 참고 권고사항 (minor / nit — 비차단)', ...r.advisories.map((a) => `- ${a}`))
  if (r.project_md_updates) {
    lines.push('', '### `.claude/PROJECT.md` 갱신 권장', ...r.project_md_updates.map((u) => `- ${u}`))
  }
  return lines.join('\n')
}

// ---------------------------------------------------------------- 실행
const trail = []
const workSummaries = []
const changedFiles = new Set()
const projectMdUpdates = []
const blockingFindings = new Map() // 이번 실행의 모든 blocker·major 지적 (id -> 지적 + 최신 판정)
let reviews = 0
let fixes = 0

const record = (report) => {
  for (const f of report.changed_files || []) {
    if (typeof f === 'string' && f.trim()) changedFiles.add(f.trim())
  }
  const update = String(report.project_md_update_needed || '').trim()
  if (update && update !== '없음' && !projectMdUpdates.includes(update)) projectMdUpdates.push(update)
}

const call = async (prompt, opts) => {
  try {
    const data = await agent(prompt, opts)
    if (data) return { data }
    log(`${opts.label}: 에이전트가 결과 없이 종료됨`)
    return { error: '결과 없이 종료됨' }
  } catch (e) {
    const error = e && e.message ? e.message : String(e)
    log(`${opts.label}: 에이전트 오류 — ${error}`)
    return { error }
  }
}

// review는 현재 작업 트리를 검수한 결과일 때만 넘긴다(수정 단계가 중단되면 직전 검수는 이미 낡았다).
const finish = (status, { review = null, ev = null, summary = '', reason = '', remaining = [] } = {}) => {
  const result = {
    title: SPEC.title,
    status,
    reviews,
    fixes_used: fixes,
    summary: summary || review?.summary || '',
    work_summaries: workSummaries,
    changed_files: [...changedFiles],
    ac_results: review
      ? AC_IDS.map((id) => ({
          id,
          status: review.ac_results?.[id]?.status || 'NOT_MET',
          evidence: review.ac_results?.[id]?.evidence || '판정 없음',
        }))
      : [],
    advisories: ev ? ev.advisory.map(findingLine) : [],
    ...(ev && ev.preexisting.length ? { preexisting_failures: ev.preexisting } : {}),
    ...(remaining.length ? { remaining } : {}),
    ...(projectMdUpdates.length ? { project_md_updates: projectMdUpdates } : {}),
    ...(reason ? { reason } : {}),
    trail,
  }
  result.pr_summary = prSummary(result, review ? review.checks.summary : '')
  return result
}

phase('개발')
log(`${SPEC.title}: 개발 시작 (AC ${AC_IDS.length}개, 최대 수정 ${MAX_FIX}회)`)
const devCall = await call(devPrompt(), {
  agentType: 'developer',
  ...DEV_OPTS,
  label: `개발 · ${SPEC.title}`,
  phase: '개발',
  schema: DEV_SCHEMA,
})
if (devCall.error) return finish('ABORTED', { reason: `개발 에이전트 실행 실패: ${devCall.error}` })
const dev = devCall.data

record(dev)
workSummaries.push(`[개발] ${dev.summary}`)
trail.push({
  stage: 'dev',
  status: dev.status,
  changed_files: (dev.changed_files || []).length,
  checks: (dev.checks_run || []).map((c) => `${c.command}:${c.result}`),
  summary: dev.summary,
})
if (dev.status === 'BLOCKED') {
  return finish('BLOCKED', { reason: dev.blocked_reason || dev.summary, summary: dev.summary })
}

let writerLabel = '개발'
let writerReport = devReport(dev)
let note = hasFailedCheck(dev.checks_run)
  ? '개발 단계의 자체 검증에서 실패가 보고되었다. 직접 실행해 원인을 확인하라.'
  : ''

for (let round = 1; round <= MAX_REVIEW; round++) {
  phase('검수')
  const priorFindings = [...blockingFindings.values()]
  const priorIds = priorFindings.map((f) => f.id)
  const rvCall = await call(reviewPrompt(round, writerLabel, writerReport, priorFindings, note), {
    agentType: 'reviewer',
    ...REVIEW_OPTS,
    label: `검수 ${round}/${MAX_REVIEW} · ${SPEC.title}`,
    phase: '검수',
    schema: buildReviewSchema(priorIds),
  })
  if (rvCall.error) return finish('ABORTED', { reason: `검수 ${round} 에이전트 실행 실패: ${rvCall.error}` })
  const review = rvCall.data
  const ev = evaluateReview(review, round, priorIds)
  reviews++

  const acMet = AC_IDS.length - ev.notMet.length
  trail.push({
    stage: 'review',
    round,
    verdict: ev.pass ? 'PASS' : 'FAIL',
    checks: review.checks.status,
    ac: `${acMet}/${AC_IDS.length}`,
    blocking: ev.blocking.length,
    unresolved_prior: ev.unresolvedPrior.length,
    advisories: ev.advisory.length,
    summary: review.summary,
  })
  log(
    `${SPEC.title}: 검수 ${round} ${ev.pass ? 'PASS' : 'FAIL'} ` +
      `(검증 ${review.checks.status}, AC ${acMet}/${AC_IDS.length}, 새 차단 지적 ${ev.blocking.length}, ` +
      `미해결 이전 지적 ${ev.unresolvedPrior.length}, 권고 ${ev.advisory.length})`
  )

  if (ev.pass) {
    const lastWork = workSummaries[workSummaries.length - 1]
    return finish('PASSED', { review, ev, summary: `${lastWork} · 검수 ${round} PASS (${review.summary})` })
  }

  // 이전 차단 지적에 이번 판정을 기록하고, 새 차단 지적을 추적 대상에 넣는다.
  for (const id of priorIds) {
    const verdict = review.prior_findings?.[id]
    blockingFindings.set(id, {
      ...blockingFindings.get(id),
      lastVerdict: { round, status: verdict?.status || 'UNRESOLVED', evidence: verdict?.evidence || '판정 없음' },
    })
  }
  for (const f of ev.blocking) blockingFindings.set(f.id, f)
  const openFindings = [...ev.unresolvedPrior.map((id) => blockingFindings.get(id)), ...ev.blocking]

  if (round === MAX_REVIEW) {
    const remaining = [
      ...openFindings.map(findingLine),
      ...ev.notMet.map((id) => `${id} [NOT_MET] ${review.ac_results?.[id]?.evidence || '판정 없음'}`),
      ...(ev.checksOk ? [] : [`검증 실패: ${review.checks.summary}`]),
    ]
    return finish('FAILED', { review, ev, remaining })
  }

  const preexistingMemo = ev.missingPreexistingEvidence
    ? '직전 검수가 PREEXISTING_ONLY를 보고했으나 preexisting_failures 근거가 비어 있어 검증 실패로 처리했다.'
    : ''

  phase('수정')
  const fxCall = await call(fixPrompt(round, review, ev, openFindings, preexistingMemo), {
    agentType: 'fixer',
    ...DEV_OPTS,
    label: `수정 ${round}/${MAX_FIX} · ${SPEC.title}`,
    phase: '수정',
    schema: buildFixSchema(openFindings.map((f) => f.id)),
  })
  if (fxCall.error) {
    return finish('ABORTED', {
      reason: `수정 ${round} 에이전트 실행 실패: ${fxCall.error} (수정 이후 재검수 결과 없음)`,
    })
  }
  const fx = fxCall.data
  fixes++

  record(fx)
  workSummaries.push(`[수정 ${round}] ${fx.summary}`)
  trail.push({
    stage: 'fix',
    round,
    changed_files: (fx.changed_files || []).length,
    disputed: openFindings.filter((f) => fx.resolutions?.[f.id]?.action === 'DISPUTED').map((f) => f.id),
    checks: (fx.checks_run || []).map((c) => `${c.command}:${c.result}`),
    summary: fx.summary,
  })

  writerLabel = `수정 ${round}`
  writerReport = fixReport(fx, openFindings)
  note = [
    preexistingMemo && `${preexistingMemo} 기존 실패라면 위치·내용·무관 근거를 preexisting_failures에 기록하라.`,
    hasFailedCheck(fx.checks_run) && `수정 ${round}의 자체 검증에서 실패가 보고되었다. 직접 실행해 확인하라.`,
  ]
    .filter(Boolean)
    .join('\n')
}

return finish('ABORTED', { reason: '오케스트레이터 루프가 예기치 않게 종료됨' })
