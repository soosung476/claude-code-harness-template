export const meta = {
  name: 'dev',
  description: '리드 주도 개발 파이프라인. build: 리드가 나눈 작업을 developer 워커가 병렬 구현 → 블라인드 reviewer 검수. fix: 리드가 열린 지적을 fixer에게 배정 → 재검수. 워커·수정자 모델 등급은 리드가 고르고, 검수자는 작성자 보고 없이 스펙과 코드만 본다. 결과에 state가 있으면 next 안내대로 이어서 호출한다.',
  whenToUse: '검증 가능한 수락 기준(AC)이 정리된 기능 구현·핵심 로직 변경·복잡한 버그 수정 시 리드가 호출한다. 처음: { title, goal, requirements, acceptance_criteria, out_of_scope, tasks: [{ id, title, instructions, files, tier, depends_on, acceptance_criteria, context }], base_ref?, verify_commands?, max_fix?, notes? }. 이어서: 결과의 next 안내대로 { stage: "build" | "review" | "fix", state(그대로), tasks? | assignments? | waive? }. 탐색·간단 수정(Track 1)에는 호출하지 않는다.',
  phases: [
    { title: '구현', detail: 'developer 워커 · 리드가 나눈 작업을 병렬 실행 · 작업별 모델 등급' },
    { title: '수정', detail: 'fixer · 리드가 배정한 지적 해결 · 배정별 모델 등급' },
    { title: '검수', detail: 'reviewer · 블라인드 검수 → 이전 차단 지적 재확인' },
  ],
}

// ---------------------------------------------------------------- 팀 설정 (필요 시 이 블록만 수정)
const MAX_FIX_LIMIT = 3
const CONFIG = {
  maxFix: 2, // 수정 라운드 최대 횟수 (0~3, args.max_fix로 작업별 조정 가능)
  // 워커(developer)·수정자(fixer) 모델 등급. 리드가 작업·배정마다 tier 이름으로 고른다.
  // 모델은 별칭(sonnet·opus)으로 적어 제공자(Anthropic API·Bedrock·Vertex 등) 설정을 그대로 따른다.
  tiers: {
    light: { model: 'sonnet', effort: 'high' }, // 단순 리팩터·기계적 변경·패턴이 정해진 구현
    standard: { model: 'opus', effort: 'medium' }, // 일반 기능·여러 모듈에 걸친 로직
    heavy: { model: 'opus', effort: 'high' }, // 정합성·보안·동시성 등 까다로운 로직, 원인 불명 버그
  },
  defaultTier: 'standard', // tasks를 생략한 단일 워커의 등급 (args.tier로 바꿀 수 있음)
  review: { model: 'opus', effort: 'xhigh' }, // 블라인드 검수자
  verify: { model: 'opus', effort: 'xhigh' }, // 이전 차단 지적 재확인 (비용을 줄이려면 'high')
}

// 설계 원칙
// - 리드가 판단하는 지점(작업 분할·등급 선택, 지적 배정·면제)과 중단 지점에서 워크플로가 끝나고 리드에게 돌아간다.
//   이어서 할 일이 있으면 결과에 state와 next 안내를 담는다. 리드는 state를 그대로 되돌려 주며(체크섬으로
//   변조·누락을 막는다), 저장소에는 기록 파일을 남기지 않는다.
// - 검수 쪽에는 작성자의 말이 들어가지 않는다. 블라인드 검수자는 스펙과 작업 트리만, 재확인 검수자는 여기에
//   이전 차단 지적만 더 받는다. 수정자의 반박은 리드가 읽고 판단한다.
// - 단계 간 데이터는 실행마다 만드는 스키마로 강제한다(AC ID·지적 ID를 필수 키로).
// - PASS/FAIL은 검수자가 선언하지 않는다. 오케스트레이터가 구조화 필드에서 계산한다.
// - 지적 ID는 오케스트레이터가 붙인다(R<라운드>-<번호>).

// ---------------------------------------------------------------- 입력 공통
const STATE_VERSION = 1
const TIER_NAMES = Object.keys(CONFIG.tiers).join(' | ')
const USAGE_BUILD =
  'Workflow({name: "dev", args: { title, goal, requirements: ["..."], acceptance_criteria: ["AC-1: ..."], out_of_scope: ["..."], tasks: [{ id: "T-1", title, instructions, files: ["src/a.ts"], tier: "light|standard|heavy", depends_on: [], acceptance_criteria: ["AC-1"] }] }})'
const USAGE_FIX =
  'Workflow({name: "dev", args: { stage: "fix", state: <직전 결과의 state 그대로>, assignments: [{ items: ["R1-1", "AC-2", "CHECKS"], tier: "standard", files: ["src/a.ts"], instructions: "..." }], waive: [{ id: "R1-3", reason: "..." }] }})'
const NEXT = {
  tasks:
    '원인을 해결한 뒤 Workflow({name: "dev", args: { stage: "build", state: <이 결과의 state 그대로>, tasks: [바꿀 작업만 (선택)] }})로 이어서 호출하세요. tasks의 항목은 같은 id의 기존 정의에 바꿀 필드만 덮어쓰고(새 id는 전체 정의로 추가), 완료된 작업은 다시 실행하지 않습니다.',
  review: 'Workflow({name: "dev", args: { stage: "review", state: <이 결과의 state 그대로> }})로 검수만 다시 실행하세요.',
  fix: `열린 항목(open_items)을 모두 배정해(차단 지적만 사유와 함께 면제 가능) 이어서 호출하세요. ${USAGE_FIX}`,
  final:
    '수정 횟수를 모두 썼습니다. 남은 차단 지적이 오탐이라고 직접 확인했다면 Workflow({name: "dev", args: { stage: "fix", state: <그대로>, waive: [{ id, reason }] }})로 면제만 할 수 있습니다(배정 불가).',
  retryFix:
    '이 결과의 state와 같은 배정으로 fix를 다시 호출하세요(이번 호출의 면제는 state에 이미 반영되어 다시 넘기지 않습니다). 성공한 배정의 변경은 작업 트리에 남아 있으며, 다시 실행되면 이미 고친 코드를 확인합니다.',
}
const STAGE_OF_KIND = { tasks: 'build', review: 'review', fix: 'fix', final: 'fix' }

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v)
const text = (v) => (v == null ? '' : String(v).trim())
const toList = (val) =>
  (Array.isArray(val) ? val : val == null ? [] : [val]).map((s) => String(s).trim()).filter(Boolean)

const clampMaxFix = (val, fallback) => {
  const n = Number(val)
  return Number.isInteger(n) ? Math.min(MAX_FIX_LIMIT, Math.max(0, n)) : fallback
}

const modelOpts = (m) => ({ ...(m && m.model ? { model: m.model } : {}), ...(m && m.effort ? { effort: m.effort } : {}) })
const tierOpts = (tier) => modelOpts(CONFIG.tiers[tier])
const tierLabel = (tier) => {
  const t = CONFIG.tiers[tier]
  return t ? `${tier} (${t.model} · ${t.effort})` : tier
}

// "AC-3: 내용"처럼 ID가 적힌 항목은 그 ID를 쓰고, ID가 없는 항목에는 비어 있는 다음 번호를 붙인다.
// "AC-3 내용"처럼 ID로 시작하는데 형식이 어긋난 항목은 조용히 번호를 바꾸지 않고 오류로 돌려준다.
const numberItems = (items, prefix) => {
  const strict = new RegExp(`^${prefix}-(\\d+)\\s*:\\s*(.+)$`, 'is')
  const loose = new RegExp(`^${prefix}-\\d+\\b`, 'i')
  const malformed = []
  const parsed = items.map((body) => {
    const m = body.match(strict)
    if (!m && loose.test(body)) malformed.push(body)
    return m ? { num: Number(m[1]), body: m[2].trim() } : { num: null, body }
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
  return { items: numbered, duplicates, malformed }
}

// 담당 파일 겹침 검사: glob은 glob 문자 앞의 디렉터리로, "."은 저장소 전체로 보수적으로 취급한다.
const BAD_PATH = /^\/|^[A-Za-z]:|(^|\/)\.\.(\/|$)/
const normPath = (p) => {
  const s = p.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/\/(\.\/)+/g, '/').replace(/^(\.\/)+/, '').replace(/\/+$/, '')
  return s === '.' ? '' : s
}
const parseFiles = (raw, owner) => {
  const files = toList(raw).map((f) => f.replace(/\\/g, '/'))
  const bad = files.find((f) => BAD_PATH.test(f))
  if (bad) return { error: `${owner}: files에는 저장소 기준 상대 경로만 적으세요 (절대 경로·".." 불가): ${bad}` }
  return { files: files.map(normPath) }
}
const globBase = (p) => {
  const i = p.search(/[*?[{]/)
  if (i < 0) return p
  const head = p.slice(0, i)
  const slash = head.lastIndexOf('/')
  return slash < 0 ? '' : head.slice(0, slash)
}
const isUnder = (p, dir) => dir === '' || p === dir || p.startsWith(`${dir}/`)
const overlap = (filesA, filesB) => {
  for (const a of filesA) {
    for (const b of filesB) {
      const x = globBase(a)
      const y = globBase(b)
      if (isUnder(x, y) || isUnder(y, x)) return [a || '.', b || '.']
    }
  }
  return null
}

// 동시에 실행될 수 있는 단위끼리는 담당 files가 있어야 하고 겹치면 안 된다.
const concurrencyError = (units, ordered) => {
  for (let i = 0; i < units.length; i++) {
    for (let j = i + 1; j < units.length; j++) {
      const a = units[i]
      const b = units[j]
      if (ordered(a.id, b.id)) continue
      if (!a.files.length || !b.files.length) {
        return `${a.id}·${b.id}는 동시에 실행되므로 각각 담당 files가 필요합니다. 순서가 필요하면 depends_on을 지정하세요.`
      }
      const hit = overlap(a.files, b.files)
      if (hit) {
        return `${a.id}·${b.id}는 동시에 실행되는데 담당 files가 겹칩니다 (${hit[0]} ↔ ${hit[1]}). 하나로 합치거나 depends_on으로 순서를 정하세요.`
      }
    }
  }
  return null
}

// ---------------------------------------------------------------- 단계 간 state (리드가 그대로 되돌려 줌)
const canon = (v) => {
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`
  if (isObj(v)) {
    const keys = Object.keys(v).filter((k) => v[k] !== undefined).sort()
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(',')}}`
  }
  return JSON.stringify(v === undefined ? null : v)
}
const fnv1a = (s) => {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(16).padStart(8, '0')
}
const seal = (body) => ({ ...body, checksum: fnv1a(canon(body)) })
const unseal = (state) => {
  if (state == null) return { error: '이어서 호출하려면 가장 최근 dev 결과의 state가 필요합니다. 처음 실행이면 stage 없이(또는 stage: "build") 스펙으로 호출하세요.' }
  const broken = { error: 'state가 직전 결과와 다릅니다. 가장 최근 dev 결과의 state 객체를 한 글자도 바꾸지 말고 그대로 넘기세요.' }
  if (!isObj(state)) return broken
  const { checksum, ...body } = state
  if (body.v !== STATE_VERSION || checksum !== fnv1a(canon(body))) return broken
  return { body }
}

// ---------------------------------------------------------------- 입력 파싱: 스펙 · 작업
const parseSpec = (input) => {
  const reqs = numberItems(toList(input.requirements), 'R')
  const acs = numberItems(toList(input.acceptance_criteria), 'AC')
  const malformed = [...reqs.malformed, ...acs.malformed]
  if (malformed.length) {
    return { error: `ID 형식이 잘못된 항목이 있습니다: ${malformed.map((m) => `"${m.slice(0, 40)}"`).join(', ')} — "AC-1: 내용"처럼 ID 뒤에 콜론을 붙이세요.` }
  }
  const duplicates = [...new Set([...reqs.duplicates, ...acs.duplicates])]
  if (duplicates.length) {
    return { error: `스펙에 중복된 항목 ID가 있습니다: ${duplicates.join(', ')} — 정리한 뒤 다시 호출하세요.` }
  }
  if (!acs.items.length) {
    return { error: `acceptance_criteria에 검증 가능한 수락 기준(AC)이 1개 이상 필요합니다. 예: ${USAGE_BUILD}` }
  }
  return {
    title: text(input.title) || '개발 작업',
    goal: text(input.goal),
    requirements: reqs.items,
    acs: acs.items,
    outOfScope: toList(input.out_of_scope),
    baseRef: text(input.base_ref),
    verifyCommands: toList(input.verify_commands),
    notes: text(input.notes),
    maxFix: clampMaxFix(input.max_fix ?? CONFIG.maxFix, clampMaxFix(CONFIG.maxFix, 2)),
  }
}

// done: 이전 호출에서 이미 끝난 작업 ID → 결과. 이 작업들은 의존성·AC 배정을 채우지만 다시 실행되지 않는다.
const parseTasks = (raw, spec, fallbackTier, done = {}) => {
  const acIds = spec.acs.map((a) => a.id)
  if (!raw.length) {
    if (!CONFIG.tiers[fallbackTier]) return { error: `tier는 ${TIER_NAMES} 중 하나여야 합니다 (받은 값: "${fallbackTier}").` }
    const only = { id: 'T-1', title: spec.title, instructions: '', files: [], tier: fallbackTier, dependsOn: [], acs: acIds, context: '' }
    return { tasks: [only], ancestors: new Map([['T-1', new Set()]]) }
  }

  const tasks = []
  for (const [i, t] of raw.entries()) {
    if (!isObj(t)) return { error: `tasks[${i}]는 객체여야 합니다. 예: ${USAGE_BUILD}` }
    const id = text(t.id) || `T-${i + 1}`
    if (tasks.some((x) => x.id === id)) return { error: `작업 ID가 중복됩니다: ${id}` }
    const tier = text(t.tier)
    if (!CONFIG.tiers[tier]) return { error: `${id}: tier를 ${TIER_NAMES} 중에서 골라야 합니다 (받은 값: "${tier}").` }
    const acs = []
    for (const ref of toList(t.acceptance_criteria)) {
      const m = ref.match(/^(AC-\d+)\b/i)
      const acId = m ? m[1].toUpperCase() : ''
      if (!acIds.includes(acId)) return { error: `${id}: 스펙에 없는 AC를 참조합니다: ${ref}` }
      if (!acs.includes(acId)) acs.push(acId)
    }
    const files = parseFiles(t.files, id)
    if (files.error) return files
    tasks.push({
      id,
      title: text(t.title) || id,
      instructions: text(t.instructions),
      files: files.files,
      tier,
      dependsOn: [...new Set(toList(t.depends_on))],
      acs,
      context: text(t.context),
    })
  }

  const ids = tasks.map((t) => t.id)
  for (const t of tasks) {
    for (const d of t.dependsOn) {
      if (d === t.id) return { error: `${t.id}가 자기 자신에 의존합니다.` }
      if (!ids.includes(d)) return { error: `${t.id}의 depends_on에 없는 작업이 있습니다: ${d}` }
    }
  }

  // 선행 작업(전이 포함) 집합. 순환이면 오류.
  const ancestors = new Map()
  const visit = (id, stack) => {
    if (ancestors.has(id)) return ancestors.get(id)
    if (stack.includes(id)) throw new Error([...stack.slice(stack.indexOf(id)), id].join(' → '))
    const set = new Set()
    for (const d of tasks.find((t) => t.id === id).dependsOn) {
      set.add(d)
      for (const x of visit(d, [...stack, id])) set.add(x)
    }
    ancestors.set(id, set)
    return set
  }
  try {
    for (const id of ids) visit(id, [])
  } catch (e) {
    return { error: `작업 의존성에 순환이 있습니다: ${e.message}` }
  }

  if (tasks.length === 1 && !tasks[0].acs.length) tasks[0].acs = [...acIds]
  const uncovered = acIds.filter((id) => !tasks.some((t) => t.acs.includes(id)))
  if (uncovered.length) {
    return { error: `어느 작업에도 배정되지 않은 AC가 있습니다: ${uncovered.join(', ')} — 각 작업의 acceptance_criteria에 배정하세요.` }
  }

  const ordered = (a, b) => !!done[a] || !!done[b] || ancestors.get(a).has(b) || ancestors.get(b).has(a)
  const conflict = concurrencyError(tasks, ordered)
  if (conflict) return { error: conflict }
  return { tasks, ancestors }
}

const toRawTask = (t) => ({
  id: t.id,
  title: t.title,
  instructions: t.instructions,
  files: t.files.map((f) => f || '.'),
  tier: t.tier,
  depends_on: t.dependsOn,
  acceptance_criteria: t.acs,
  context: t.context,
})

// ---------------------------------------------------------------- 입력 파싱: fix
const parseFix = (input, st) => {
  const open = st.open
  const findingIds = new Set(st.tracked.map((f) => f.id))
  const advisoryIds = new Set(st.advisories.map((f) => f.id))
  if (input.assignments != null && !Array.isArray(input.assignments)) {
    return { error: `assignments는 배열로 넘겨야 합니다. 예: ${USAGE_FIX}` }
  }
  if (input.waive != null && !Array.isArray(input.waive)) return { error: `waive는 배열로 넘겨야 합니다. 예: ${USAGE_FIX}` }
  if (st.kind === 'final' && (input.assignments || []).length) {
    return { error: '수정 횟수를 모두 쓴 state입니다. 배정은 할 수 없고, 오탐으로 확인한 차단 지적의 면제(waive)만 할 수 있습니다.' }
  }

  const assigned = new Map()
  const assignments = []
  for (const [i, a] of (input.assignments || []).entries()) {
    const id = `F${st.round}-${i + 1}`
    if (!isObj(a)) return { error: `assignments[${i}]는 객체여야 합니다. 예: ${USAGE_FIX}` }
    const tier = text(a.tier)
    if (!CONFIG.tiers[tier]) return { error: `${id}: tier를 ${TIER_NAMES} 중에서 골라야 합니다 (받은 값: "${tier}").` }
    const items = toList(a.items).map((s) => s.toUpperCase())
    if (!items.length) return { error: `${id}: items가 비어 있습니다.` }
    for (const item of items) {
      if (!open.includes(item) && !advisoryIds.has(item)) {
        return { error: `${id}: 배정할 수 없는 항목입니다: ${item} (열린 항목: ${open.join(', ')}${advisoryIds.size ? ` · 선택 권고: ${[...advisoryIds].join(', ')}` : ''})` }
      }
      if (assigned.has(item)) return { error: `${item}가 ${assigned.get(item)}와 ${id}에 중복 배정되었습니다.` }
      assigned.set(item, id)
    }
    const files = parseFiles(a.files, id)
    if (files.error) return files
    assignments.push({ id, tier, items, files: files.files, instructions: text(a.instructions) })
  }

  const waived = []
  for (const [i, w] of (input.waive || []).entries()) {
    const id = isObj(w) ? text(w.id).toUpperCase() : ''
    const reason = isObj(w) ? text(w.reason) : ''
    if (!findingIds.has(id) || !open.includes(id)) {
      return { error: `waive[${i}]: 면제는 열린 차단 지적(R…)에만 쓸 수 있습니다 (받은 값: "${id}"). AC·CHECKS를 면제하려면 스펙을 고쳐 새로 실행하세요.` }
    }
    if (!reason) return { error: `${id}: 면제 사유(reason)가 필요합니다.` }
    if (assigned.has(id)) return { error: `${id}는 배정과 면제에 동시에 들어 있습니다.` }
    if (waived.some((x) => x.id === id)) return { error: `${id}가 면제에 중복되었습니다.` }
    waived.push({ id, reason, round: st.round })
  }

  const missing = open.filter((id) => !assigned.has(id) && !waived.some((w) => w.id === id))
  if (missing.length) {
    return {
      error:
        st.kind === 'final'
          ? `수정 횟수를 모두 쓴 state라 남은 차단 지적을 모두 면제해야 통과합니다: ${missing.join(', ')} — 오탐이 아니면 직접 보완하거나 스펙을 조정해 다시 실행하세요.`
          : `배정도 면제도 되지 않은 열린 항목이 있습니다: ${missing.join(', ')} — 모두 assignments에 배정하세요(차단 지적만 사유와 함께 면제 가능).`,
    }
  }

  const conflict = concurrencyError(assignments, () => false)
  if (conflict) return { error: conflict }
  return { assignments, waived }
}

// ---------------------------------------------------------------- 입력 해석
if (!isObj(args)) return { status: 'ERROR', error: `args는 객체로 넘겨야 합니다. 예: ${USAGE_BUILD}` }
const stageArg = text(args.stage)
if (!stageArg && args.state != null) {
  return { status: 'ERROR', error: 'state를 넘길 때는 stage("build"·"review"·"fix")를 함께 지정하세요. 직전 결과의 next 안내를 따르세요.' }
}
const STAGE = stageArg || 'build'
if (!['build', 'review', 'fix'].includes(STAGE)) {
  return { status: 'ERROR', error: `stage는 "build"·"review"·"fix" 중 하나여야 합니다 (받은 값: "${STAGE}").` }
}
const inputError = (error) => ({ status: 'ERROR', stage: STAGE, error })

let SPEC
let PREV = null // 이어서 호출할 때 넘겨받은 state
let TASKS = []
let ANCESTORS = new Map()
let DONE = {} // 끝난 작업 ID → { summary, changed_files, handoff_notes }
let FIX = null

if (args.state != null || STAGE !== 'build') {
  const st = unseal(args.state)
  if (st.error) return inputError(st.error)
  if (STAGE_OF_KIND[st.body.kind] !== STAGE) {
    return inputError(`이 state는 stage "${STAGE_OF_KIND[st.body.kind]}"로 이어서 호출해야 합니다. 직전 결과의 next 안내를 따르세요.`)
  }
  PREV = st.body
  SPEC = PREV.spec
}

if (STAGE === 'build') {
  if (args.tasks != null && !Array.isArray(args.tasks)) return inputError(`tasks는 배열로 넘겨야 합니다. 예: ${USAGE_BUILD}`)
  let plan
  if (PREV) {
    // 이어서 실행: 이전 계획에 리드가 넘긴 작업 정의(고친 작업·새 작업)를 덮어쓴다.
    DONE = PREV.done
    const merged = PREV.tasks.map(toRawTask)
    for (const [i, t] of (args.tasks || []).entries()) {
      const id = isObj(t) ? text(t.id) : ''
      if (!id) return inputError(`tasks[${i}]: 이어서 호출할 때는 작업마다 id가 필요합니다.`)
      if (DONE[id]) return inputError(`${id}는 이미 완료된 작업이라 다시 정의할 수 없습니다.`)
      const at = merged.findIndex((x) => x.id === id)
      if (at >= 0) merged[at] = { ...merged[at], ...t }
      else merged.push(t)
    }
    plan = parseTasks(merged, SPEC, CONFIG.defaultTier, DONE)
  } else {
    const spec = parseSpec(args)
    if (spec.error) return inputError(spec.error)
    SPEC = spec
    plan = parseTasks(args.tasks || [], SPEC, text(args.tier) || CONFIG.defaultTier)
  }
  if (plan.error) return inputError(plan.error)
  TASKS = plan.tasks
  ANCESTORS = plan.ancestors
} else if (STAGE === 'fix') {
  const fx = parseFix(args, PREV)
  if (fx.error) return inputError(fx.error)
  FIX = fx
}

const AC_IDS = SPEC.acs.map((a) => a.id)
const AC_BODY = Object.fromEntries(SPEC.acs.map((a) => [a.id, a.body]))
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
const SCOPE_REQUESTS = strList('담당 범위 밖이라 손대지 않았지만 필요한 변경 (없으면 빈 배열)')
const PROJECT_MD = str('.claude/PROJECT.md 갱신 권장 사항 (없으면 빈 문자열)')

const buildDevSchema = (acIds) =>
  obj({
    status: oneOf(['DONE', 'BLOCKED']),
    summary: str('무엇을 어떻게 구현했는지 3줄 이내'),
    changed_files: strList('추가·수정·삭제한 파일 경로'),
    ...(acIds.length
      ? {
          ac_proofs: keyedBy(
            acIds,
            obj({ status: oneOf(['MET', 'NOT_MET']), proof: str('테스트 이름·실행 명령과 결과') }),
            '이 작업에 배정된 AC별 충족 여부와 증명'
          ),
        }
      : {}),
    checks_run: CHECKS_RUN,
    assumptions: strList('모호한 부분에 대해 택한 가정'),
    handoff_notes: str('후속·병렬 작업이 알아야 할 인터페이스·결정 사항 (없으면 빈 문자열)'),
    scope_requests: SCOPE_REQUESTS,
    project_md_update_needed: PROJECT_MD,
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

const REVIEW_SCHEMA = obj({
  checks: obj({
    status: oneOf(
      ['PASS', 'FAIL', 'PREEXISTING_ONLY'],
      'PASS: 공식 검증이 모두 통과 / FAIL: 실패가 있음 / PREEXISTING_ONLY: 이번 변경 범위는 모두 통과했고 남은 실패가 이번 변경과 무관한 기존 오류뿐임을 직접 확인함 (조금이라도 불확실하면 FAIL, 이때 preexisting_failures에 근거 필수)'
    ),
    summary: str('직접 실행한 검증 명령과 결과'),
    preexisting_failures: strList('PREEXISTING_ONLY일 때 기존 실패별 위치·내용·무관 근거 (그 밖에는 빈 배열)'),
  }),
  ac_results: keyedBy(
    AC_IDS,
    obj({ status: oneOf(['MET', 'NOT_MET']), evidence: str('직접 실행·관찰한 근거') }),
    '스펙의 모든 AC에 대한 직접 검증 판정'
  ),
  findings: { type: 'array', description: '발견한 지적 전부 (minor·nit 포함)', items: FINDING },
  summary: str('판정 근거 3줄 이내'),
})

const buildVerifySchema = (priorIds) =>
  obj({
    prior_findings: keyedBy(
      priorIds,
      obj({ status: oneOf(['RESOLVED', 'UNRESOLVED']), evidence: str('직접 실행·열람한 근거') }),
      '이전 차단 지적의 문제가 현재 코드에서 재현되는지 (재현되지 않으면 RESOLVED, 재현되거나 회귀했으면 UNRESOLVED)'
    ),
    summary: str('재확인 요약 3줄 이내'),
  })

const buildFixSchema = (findingIds) =>
  obj({
    summary: str('무엇을 어떻게 고쳤는지 3줄 이내'),
    changed_files: strList('추가·수정·삭제한 파일 경로'),
    ...(findingIds.length
      ? {
          resolutions: keyedBy(
            findingIds,
            obj({
              action: oneOf(['FIXED', 'DISPUTED']),
              detail: str('FIXED: 수정 위치·추가한 회귀 테스트·실행 결과 / DISPUTED: 재현 가능한 반박 근거 (리드가 읽는다)'),
            }),
            '배정된 차단 지적별 조치'
          ),
        }
      : {}),
    checks_run: CHECKS_RUN,
    scope_requests: SCOPE_REQUESTS,
    project_md_update_needed: PROJECT_MD,
  })

// ---------------------------------------------------------------- 판정
const evaluateReview = (review, verify, round, priorIds) => {
  const preexisting = (review.checks.preexisting_failures || []).map((s) => String(s).trim()).filter(Boolean)
  const claimsPreexisting = review.checks.status === 'PREEXISTING_ONLY'
  const checksOk = review.checks.status === 'PASS' || (claimsPreexisting && preexisting.length > 0)
  const findings = (review.findings || []).map((f, i) => ({ ...f, id: `R${round}-${i + 1}` }))
  const blocking = findings.filter((f) => BLOCKING_SEVERITIES.has(f.severity))
  const advisory = findings.filter((f) => !BLOCKING_SEVERITIES.has(f.severity))
  const notMet = AC_IDS.filter((id) => review.ac_results?.[id]?.status !== 'MET')
  const unresolvedPrior = priorIds.filter((id) => verify?.prior_findings?.[id]?.status !== 'RESOLVED')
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
const hasFailedCheck = (checks) => (checks || []).some((c) => c.result !== 'PASS')

const findingLine = (f) =>
  `${f.id} [${f.severity}] ${f.title} (${f.location}) — ${f.problem}` +
  (f.last && f.last.status !== 'RESOLVED' ? ` [라운드 ${f.last.round} ${f.last.status}: ${f.last.evidence}]` : '')

const findingBlock = (f, extra = []) =>
  [
    `### ${f.id} [${f.severity}] ${f.title}`,
    `- 위치: ${f.location}`,
    `- 문제: ${f.problem}`,
    `- 근거: ${f.evidence}`,
    `- 기대: ${f.expected}`,
    ...(f.last ? [`- 라운드 ${f.last.round} 재확인 [${f.last.status}]: ${f.last.evidence}`] : []),
    ...extra,
  ].join('\n')

const DIFF_HINT = SPEC.baseRef
  ? `- 기준 대비 diff 확인: 먼저 \`git merge-base ${SPEC.baseRef} HEAD\`로 분기 기준 커밋(<BASE>)을 구한 뒤, \`git diff <BASE>\`와 \`git status\`로 미커밋 변경 포함 전체 변경을 열람하라 (단순 \`git diff ${SPEC.baseRef}\`는 무관한 최신 커밋이 섞이므로 금지).`
  : '- 변경 확인: `git status`와 `git diff`(필요 시 `git diff HEAD`)로 미추적 신규 파일 포함 전체 변경을 열람하라.'

const filesLabel = (files) =>
  files.length ? files.map((f) => `\`${f || '.'}\``).join(', ') : '(지정 없음 — 스펙 전체)'

// 동시에 실행될 수 있는 다른 작업: 전이 의존 관계가 없고 아직 끝나지 않은 작업
const concurrentWith = (t) =>
  TASKS.filter((o) => o.id !== t.id && !DONE[o.id] && !ANCESTORS.get(t.id).has(o.id) && !ANCESTORS.get(o.id).has(t.id))

const workerPrompt = (t, depResults) => {
  const others = concurrentWith(t)
  const retried = run.plan.some((p) => p.stage === '구현' && p.id === t.id && p.status !== 'SKIPPED')
  return [
    `작업 ${t.id}: ${t.title}`,
    ...(retried
      ? ['', '이 작업은 이전 시도가 중단되거나 막혀 다시 실행된다. 담당 파일에 이전 시도의 부분 변경이 남아 있을 수 있으니 현재 상태를 먼저 확인하고 이어서 완성하라.']
      : []),
    '',
    '## 전체 스펙 (참고용 — 너의 담당은 아래 "내 작업"이다)',
    SPEC_TEXT,
    '',
    '## 내 작업',
    `- 담당 파일·디렉터리: ${filesLabel(t.files)}`,
    `- 담당 AC: ${t.acs.length ? t.acs.map((id) => `${id}(${AC_BODY[id]})`).join(', ') : '(없음 — 다른 작업의 기반 작업)'}`,
    ...(t.instructions ? [`- 리드 지시: ${t.instructions}`] : []),
    ...(t.context ? ['', '## 리드가 준 참고 맥락 (탐색 지도 발췌 등)', t.context] : []),
    ...(depResults.length
      ? [
          '',
          '## 선행 작업 결과 (이미 작업 트리에 반영됨)',
          ...depResults.map(
            (d) =>
              `- ${d.id}: ${d.summary} · 변경 파일: ${(d.changed_files || []).join(', ') || '(없음)'}` +
              (d.handoff_notes ? ` · 인계: ${d.handoff_notes}` : '')
          ),
        ]
      : []),
    ...(others.length
      ? [
          '',
          '## 동시에 진행될 수 있는 다른 작업 — 이 파일들은 건드리지 말 것',
          ...others.map((o) => `- ${o.id} (${o.title}): ${filesLabel(o.files)}`),
        ]
      : []),
    '',
    '에이전트 정의(.claude/agents/developer.md)와 .claude/PROJECT.md의 규약을 따르고, 끝나면 구조화 출력으로 반환하라.',
  ].join('\n')
}

// 블라인드 검수: 스펙과 작업 트리만 준다. 라운드와 관계없이 프롬프트가 같다.
const BLIND_PROMPT = [
  '블라인드 검수. 작성자(개발자·수정자)의 보고, 작업 계획, 탐색 지도, 이전 검수 결과는 의도적으로 주지 않는다. 아래 스펙과 작업 트리의 실제 변경만으로 판단하라.',
  DIFF_HINT,
  '',
  '## 스펙',
  SPEC_TEXT,
  '',
  '에이전트 정의(.claude/agents/reviewer.md)의 [블라인드 검수] 절차대로 검수하고 구조화 출력으로 반환하라. 파일은 수정하지 않는다.',
].join('\n')

// 재확인: 이전 차단 지적만 더 준다. 수정자의 조치 설명(FIXED·DISPUTED)은 주지 않는다.
const verifyPrompt = (prior) =>
  [
    '이전 검수의 차단 지적(blocker·major) 재확인. 새 결함 탐색은 하지 않는다(블라인드 검수자가 따로 한다). 수정자의 조치 설명은 의도적으로 주지 않는다 — 지적된 문제가 지금 코드에서 재현되는지 직접 확인하라.',
    DIFF_HINT,
    '',
    '## 스펙',
    SPEC_TEXT,
    '',
    '## 판정할 이전 차단 지적 — 모두 prior_findings에서 RESOLVED/UNRESOLVED로 판정할 것',
    ...prior.map((f) =>
      findingBlock(f, [
        f.last && f.last.status === 'RESOLVED'
          ? '- 이전에 해결됨 — 회귀 여부만 확인'
          : '- 직전 검수에서 열려 있던 지적 — 해결 여부 확인',
      ])
    ),
    '',
    '에이전트 정의(.claude/agents/reviewer.md)의 [지적 재확인] 절차대로 판정하고 구조화 출력으로 반환하라. 파일은 수정하지 않는다.',
  ].join('\n')

const fixPrompt = (a, k) => {
  const last = PREV.last
  const findings = PREV.tracked.filter((f) => a.items.includes(f.id))
  const advisories = PREV.advisories.filter((f) => a.items.includes(f.id))
  const notMet = a.items.filter((id) => AC_IDS.includes(id))
  const others = FIX.assignments.filter((o) => o.id !== a.id)
  return [
    `수정 ${k}/${MAX_FIX}회차 · 배정 ${a.id}. 배정된 차단 원인을 근본적으로 해결하라.` +
      (k === MAX_FIX ? ' 마지막 수정 기회다 — 다음 검수를 통과하지 못하면 워크플로는 FAILED로 끝난다.' : ''),
    '',
    '## 스펙',
    SPEC_TEXT,
    '',
    '## 내 배정',
    `- 담당 파일·디렉터리: ${filesLabel(a.files)}`,
    ...(a.instructions ? [`- 리드 지시: ${a.instructions}`] : []),
    `- 직전 검수 총평: ${last.summary}`,
    ...(findings.length
      ? ['', '## 반드시 해결할 차단 지적 — 모두 resolutions에 FIXED 또는 DISPUTED로 보고할 것', ...findings.map((f) => findingBlock(f))]
      : []),
    ...(notMet.length
      ? [
          '',
          '## 미충족 수락 기준 (NOT_MET)',
          ...notMet.map((id) => `- ${id}: ${AC_BODY[id]} — 검수 근거: ${last.ac_results[id]?.evidence || '판정 없음'}`),
        ]
      : []),
    ...(a.items.includes('CHECKS')
      ? [
          '',
          '## 실패한 검증',
          `- ${last.checks.summary}`,
          ...(last.missing_preexisting_evidence
            ? ['- 검수자가 PREEXISTING_ONLY를 주장했으나 근거가 비어 있어 실패로 처리되었다. 기존 실패라면 위치·내용·무관 근거를 checks_run 요약에 적어라.']
            : []),
        ]
      : []),
    ...(advisories.length
      ? ['', '## 선택 반영 권고 (minor · nit — 비용이 작고 안전할 때만)', ...advisories.map((f) => findingBlock(f))]
      : []),
    ...(others.length
      ? ['', '## 동시에 진행 중인 다른 배정 — 이 파일들은 건드리지 말 것', ...others.map((o) => `- ${o.id}: ${filesLabel(o.files)}`)]
      : []),
    '',
    '에이전트 정의(.claude/agents/fixer.md)의 절차를 따르고, 수정 후 검증 명령을 재실행한 뒤 구조화 출력으로 반환하라.',
  ].join('\n')
}

// ---------------------------------------------------------------- 결과 · PR 요약
const escapeCell = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ')

const prSummary = (r, checksSummary) => {
  const lines = [
    `## ${r.title}`,
    '',
    `- **워크플로 결과**: \`${r.status}\` (블라인드 검수 ${r.round}회 · 수정 ${r.fixes_used}회${r.waived.length ? ` · 리드 면제 ${r.waived.length}건` : ''})`,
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
  if (r.plan.length) {
    lines.push('', '### 작업 분담', '| 단계 | ID | 등급 | 결과 | 내용 |', '|---|---|---|---|---|')
    for (const p of r.plan) lines.push(`| ${p.stage} | ${p.id} | ${escapeCell(p.tier)} | ${p.status} | ${escapeCell(p.title)} |`)
  }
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
  if (r.waived.length) {
    lines.push('', '### 리드가 면제한 차단 지적', ...r.waived.map((w) => `- ${w.id} ${w.title} — 사유: ${w.reason}`))
  }
  if (r.remaining) lines.push('', '### 남은 차단 지적', ...r.remaining.map((x) => `- ${x}`))
  if (r.advisories.length) lines.push('', '### 참고 권고사항 (minor / nit — 비차단)', ...r.advisories.map((a) => `- ${a}`))
  if (r.project_md_updates) {
    lines.push('', '### `.claude/PROJECT.md` 갱신 권장', ...r.project_md_updates.map((u) => `- ${u}`))
  }
  return lines.join('\n')
}

// ---------------------------------------------------------------- 실행 상태
// 누적 상태(라운드·추적 지적·면제·작업 경과)는 이어서 호출할 때 state에서 이어받는다.
const run = {
  round: PREV ? PREV.round : 0,
  fixes: PREV ? PREV.fixes_used : 0,
  tracked: PREV ? PREV.tracked : [], // 추적 중인 모든 blocker·major 지적 (면제분 제외)
  waived: PREV ? PREV.waived : [],
  work: PREV ? [...PREV.history.work] : [],
  changed: PREV ? [...PREV.history.changed_files] : [],
  mdUpdates: PREV ? [...PREV.history.project_md_updates] : [],
  plan: PREV ? [...PREV.history.plan] : [],
}
const trail = [] // 이번 호출의 단계 기록
const reports = [] // 이번 호출의 워커·수정자 보고 (리드만 본다)

const makeState = (kind, extra = {}) =>
  seal({
    v: STATE_VERSION,
    kind,
    spec: SPEC,
    round: run.round,
    fixes_used: run.fixes,
    tracked: run.tracked,
    waived: run.waived,
    history: { work: run.work, changed_files: run.changed, project_md_updates: run.mdUpdates, plan: run.plan },
    ...extra,
  })

const record = (report) => {
  for (const f of report.changed_files || []) {
    const path = typeof f === 'string' ? f.trim() : ''
    if (path && !run.changed.includes(path)) run.changed.push(path)
  }
  const update = text(report.project_md_update_needed)
  if (update && update !== '없음' && !run.mdUpdates.includes(update)) run.mdUpdates.push(update)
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

const acResultsOf = (review) =>
  AC_IDS.map((id) => ({
    id,
    status: review.ac_results?.[id]?.status || 'NOT_MET',
    evidence: review.ac_results?.[id]?.evidence || '판정 없음',
  }))

// review는 현재 작업 트리를 검수한 결과일 때만 넘긴다(중단되면 직전 검수는 이미 낡았다).
// 이어서 할 일이 있으면 state와 next 안내를 함께 넘긴다.
const finish = (status, { review = null, ev = null, summary = '', reason = '', remaining = [], state = null, next = '', extra = {} } = {}) => {
  const result = {
    title: SPEC.title,
    stage: STAGE,
    status,
    round: run.round,
    max_review: MAX_REVIEW,
    fixes_used: run.fixes,
    max_fix: MAX_FIX,
    summary: summary || review?.summary || '',
    reports,
    plan: run.plan,
    work_summaries: run.work,
    changed_files: run.changed,
    ac_results: review ? acResultsOf(review) : [],
    advisories: ev ? ev.advisory.map(findingLine) : [],
    waived: run.waived,
    ...(ev && ev.preexisting.length ? { preexisting_failures: ev.preexisting } : {}),
    ...(remaining.length ? { remaining } : {}),
    ...(run.mdUpdates.length ? { project_md_updates: run.mdUpdates } : {}),
    ...(reason ? { reason } : {}),
    ...extra,
    ...(state ? { next, state } : {}),
    trail,
  }
  if (status === 'PASSED' || status === 'FAILED') result.pr_summary = prSummary(result, review ? review.checks.summary : '')
  return result
}

// 검수 한 라운드: 블라인드 검수 → (추적 중인 차단 지적이 있으면) 재확인 → 판정.
// 같은 작업 트리에서 검증 명령이 서로 간섭하지 않도록 두 검수자는 차례로 실행한다.
const reviewRound = async (round) => {
  phase('검수')
  const prior = run.tracked
  const priorIds = prior.map((f) => f.id)
  const aborted = (who, error) =>
    finish('ABORTED', {
      reason: `${who} ${round} 에이전트 실행 실패: ${error} (변경은 작업 트리에 남아 있음)`,
      state: makeState('review'),
      next: NEXT.review,
    })

  const rv = await call(BLIND_PROMPT, {
    agentType: 'reviewer',
    ...modelOpts(CONFIG.review),
    label: `검수 ${round}/${MAX_REVIEW} · ${SPEC.title}`,
    phase: '검수',
    schema: REVIEW_SCHEMA,
  })
  if (rv.error) return aborted('검수', rv.error)
  let verify = null
  if (prior.length) {
    const vf = await call(verifyPrompt(prior), {
      agentType: 'reviewer',
      ...modelOpts(CONFIG.verify),
      label: `재확인 ${round}/${MAX_REVIEW} · ${SPEC.title}`,
      phase: '검수',
      schema: buildVerifySchema(priorIds),
    })
    if (vf.error) return aborted('재확인', vf.error)
    verify = vf.data
  }

  const review = rv.data
  const ev = evaluateReview(review, verify, round, priorIds)
  run.round = round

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

  // 이전 차단 지적에 이번 판정을 기록하고, 새 차단 지적을 추적 대상에 넣는다.
  run.tracked = [
    ...prior.map((f) => {
      const v = verify?.prior_findings?.[f.id]
      return { ...f, last: { round, status: v?.status || 'UNRESOLVED', evidence: v?.evidence || '판정 없음' } }
    }),
    ...ev.blocking,
  ]

  if (ev.pass) return finish('PASSED', { review, ev, summary: `검수 ${round} PASS — ${review.summary}` })

  const openFindings = run.tracked.filter((f) => ev.unresolvedPrior.includes(f.id) || ev.blocking.includes(f))
  const openItems = [
    ...openFindings.map((f) => ({ id: f.id, kind: 'finding', severity: f.severity, title: f.title, location: f.location, detail: f.problem, ...(f.last ? { last: f.last } : {}) })),
    ...ev.notMet.map((id) => ({ id, kind: 'ac', title: AC_BODY[id], detail: review.ac_results?.[id]?.evidence || '판정 없음' })),
    ...(ev.checksOk
      ? []
      : [{ id: 'CHECKS', kind: 'checks', title: '검증 명령 실패', detail: review.checks.summary + (ev.missingPreexistingEvidence ? ' (PREEXISTING_ONLY 근거 누락으로 실패 처리)' : '') }]),
  ]
  const openState = {
    open: openItems.map((o) => o.id),
    advisories: ev.advisory,
    last: {
      summary: review.summary,
      checks: { status: review.checks.status, summary: review.checks.summary, preexisting: ev.preexisting },
      missing_preexisting_evidence: ev.missingPreexistingEvidence,
      ac_results: Object.fromEntries(acResultsOf(review).map((a) => [a.id, { status: a.status, evidence: a.evidence }])),
    },
  }

  if (round === MAX_REVIEW) {
    const remaining = [
      ...openFindings.map(findingLine),
      ...ev.notMet.map((id) => `${id} [NOT_MET] ${review.ac_results?.[id]?.evidence || '판정 없음'}`),
      ...(ev.checksOk ? [] : [`검증 실패: ${review.checks.summary}`]),
    ]
    // 남은 것이 차단 지적뿐이면 리드가 오탐을 면제할 수 있도록 면제 전용 state를 준다.
    const waivable = ev.checksOk && ev.notMet.length === 0
    return finish('FAILED', {
      review,
      ev,
      remaining,
      ...(waivable ? { state: makeState('final', openState), next: NEXT.final, extra: { open_items: openItems } } : {}),
    })
  }

  return finish('NEEDS_FIX', {
    review,
    ev,
    state: makeState('fix', openState),
    next: NEXT.fix,
    extra: {
      open_items: openItems,
      advisory_items: ev.advisory.map((f) => ({ id: f.id, severity: f.severity, title: f.title, location: f.location, detail: f.problem })),
    },
  })
}

// ---------------------------------------------------------------- 실행: build
if (STAGE === 'build') {
  phase('구현')
  const pending = TASKS.filter((t) => !DONE[t.id])
  log(
    `${SPEC.title}: 구현 시작 (작업 ${pending.length}개` +
      (pending.length < TASKS.length ? ` · 이미 완료 ${TASKS.length - pending.length}개` : '') +
      `, AC ${AC_IDS.length}개, 최대 수정 ${MAX_FIX}회)`
  )

  // 의존성이 없는 작업은 동시에, 의존 작업은 선행 작업이 끝나는 즉시 시작한다.
  const running = new Map()
  const runTask = (t) => {
    if (!running.has(t.id)) {
      running.set(
        t.id,
        (async () => {
          if (DONE[t.id]) return { id: t.id, status: 'DONE', resumed: true, ...DONE[t.id] }
          const deps = await Promise.all(t.dependsOn.map((d) => runTask(TASKS.find((x) => x.id === d))))
          const unmet = deps.filter((d) => d.status !== 'DONE')
          if (unmet.length) {
            return { id: t.id, status: 'SKIPPED', reason: `선행 작업 미완료: ${unmet.map((d) => `${d.id}(${d.status})`).join(', ')}` }
          }
          const res = await call(workerPrompt(t, deps), {
            agentType: 'developer',
            ...tierOpts(t.tier),
            label: `구현 ${t.id} · ${t.title} (${t.tier})`,
            phase: '구현',
            schema: buildDevSchema(t.acs),
          })
          if (res.error) return { id: t.id, status: 'ABORTED', reason: res.error }
          return { id: t.id, ...res.data }
        })()
      )
    }
    return running.get(t.id)
  }
  const outcomes = await Promise.all(TASKS.map(runTask))

  const done = { ...DONE }
  for (const [i, o] of outcomes.entries()) {
    if (o.resumed) continue
    const t = TASKS[i]
    run.plan.push({ stage: '구현', id: t.id, tier: tierLabel(t.tier), status: o.status, title: t.title })
    if (o.status === 'DONE' || o.status === 'BLOCKED') record(o)
    if (o.status === 'DONE') {
      run.work.push(`[구현 ${t.id}] ${o.summary}`)
      done[t.id] = { summary: o.summary, changed_files: o.changed_files || [], handoff_notes: o.handoff_notes || '' }
    }
    reports.push({ ...o, title: t.title, tier: tierLabel(t.tier) })
    trail.push({
      stage: 'build',
      task: t.id,
      tier: t.tier,
      status: o.status,
      changed_files: (o.changed_files || []).length,
      checks: (o.checks_run || []).map((c) => `${c.command}:${c.result}`),
      ...(hasFailedCheck(o.checks_run) ? { self_check_failed: true } : {}),
    })
  }

  const aborted = outcomes.filter((o) => o.status === 'ABORTED')
  const blocked = outcomes.filter((o) => o.status === 'BLOCKED')
  if (aborted.length || blocked.length) {
    const resume = { state: makeState('tasks', { tasks: TASKS, done }), next: NEXT.tasks }
    if (aborted.length) {
      return finish('ABORTED', { reason: `워커 실행 실패: ${aborted.map((o) => `${o.id}(${o.reason})`).join(', ')}`, ...resume })
    }
    return finish('BLOCKED', { reason: blocked.map((o) => `${o.id}: ${o.blocked_reason || o.summary}`).join(' / '), ...resume })
  }

  return await reviewRound(run.round + 1)
}

// ---------------------------------------------------------------- 실행: review (중단된 검수만 다시)
if (STAGE === 'review') return await reviewRound(run.round + 1)

// ---------------------------------------------------------------- 실행: fix
const k = run.fixes + 1
run.waived = [
  ...run.waived,
  ...FIX.waived.map((w) => ({ ...w, title: run.tracked.find((f) => f.id === w.id)?.title || '' })),
]
run.tracked = run.tracked.filter((f) => !FIX.waived.some((w) => w.id === f.id))
for (const w of FIX.waived) log(`${SPEC.title}: ${w.id} 리드 면제 — ${w.reason}`)

if (!FIX.assignments.length) {
  // 열린 항목이 모두 면제된 차단 지적뿐이다. 작업 트리는 직전 검수 그대로이므로 그 검수로 통과를 확정한다.
  trail.push({ stage: 'waive', round: run.round, waived: FIX.waived.map((w) => w.id) })
  const last = PREV.last
  const review = {
    summary: last.summary,
    checks: { status: last.checks.status, summary: last.checks.summary },
    ac_results: last.ac_results,
  }
  const ev = { advisory: PREV.advisories, preexisting: last.checks.preexisting }
  return finish('PASSED', { review, ev, summary: `검수 ${run.round}의 남은 차단 지적을 리드가 면제하여 통과 (${last.summary})` })
}

phase('수정')
log(`${SPEC.title}: 수정 ${k}/${MAX_FIX} 시작 (배정 ${FIX.assignments.length}개)`)
const fixCalls = await Promise.all(
  FIX.assignments.map((a) =>
    call(fixPrompt(a, k), {
      agentType: 'fixer',
      ...tierOpts(a.tier),
      label: `수정 ${k}/${MAX_FIX} · ${a.id} (${a.tier})`,
      phase: '수정',
      schema: buildFixSchema(a.items.filter((id) => run.tracked.some((f) => f.id === id))),
    })
  )
)
const fixFailed = []
for (const [i, a] of FIX.assignments.entries()) {
  const c = fixCalls[i]
  if (c.error) {
    fixFailed.push(`${a.id}(${c.error})`)
    reports.push({ id: a.id, tier: tierLabel(a.tier), items: a.items, status: 'ABORTED', reason: c.error })
  } else {
    reports.push({ id: a.id, tier: tierLabel(a.tier), items: a.items, status: 'DONE', ...c.data })
  }
}
if (fixFailed.length) {
  // 재시도용 state: 이번 면제와 성공한 배정의 변경 파일을 반영하고, 수정 횟수는 쓰지 않은 것으로 둔다.
  for (const c of fixCalls) if (c.data) record(c.data)
  return finish('ABORTED', {
    reason: `수정 에이전트 실행 실패: ${fixFailed.join(', ')} (수정 이후 재검수 결과 없음)`,
    state: makeState('fix', {
      open: PREV.open.filter((id) => !FIX.waived.some((w) => w.id === id)),
      advisories: PREV.advisories,
      last: PREV.last,
    }),
    next: NEXT.retryFix,
  })
}
run.fixes = k

for (const [i, a] of FIX.assignments.entries()) {
  const fx = fixCalls[i].data
  record(fx)
  run.work.push(`[수정 ${k} · ${a.id}] ${fx.summary}`)
  run.plan.push({ stage: `수정 ${k}`, id: a.id, tier: tierLabel(a.tier), status: 'DONE', title: a.items.join(', ') })
  trail.push({
    stage: 'fix',
    round: k,
    assignment: a.id,
    tier: a.tier,
    items: a.items,
    disputed: Object.entries(fx.resolutions || {}).filter(([, r]) => r.action === 'DISPUTED').map(([id]) => id),
    checks: (fx.checks_run || []).map((c) => `${c.command}:${c.result}`),
  })
}

return await reviewRound(run.round + 1)
