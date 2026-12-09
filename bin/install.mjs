#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const TEMPLATE_ROOT = path.resolve(__dirname, '..')

const ENGINE_FILES = [
  '.claude/agents/explorer.md',
  '.claude/agents/developer.md',
  '.claude/agents/reviewer.md',
  '.claude/agents/fixer.md',
  '.claude/workflows/dev.js',
]

const TEAM_FILES = [
  '.claude/PROJECT.md',
  '.claude/settings.json',
  'CLAUDE.md',
]

const GITIGNORE_ENTRY = '.claude/settings.local.json'

const HELP = `사용법:
  npx github:soosung476/claude-code-harness-template [옵션]

옵션:
  -u, --update        엔진 파일(.claude/agents/*, .claude/workflows/dev.js)만 최신으로 덮어씀
                      (팀 파일 PROJECT.md · settings.json · CLAUDE.md는 보존)
  -f, --force         모든 하네스 파일을 덮어씀 (기존 팀 설정도 덮어쓰므로 주의)
  -d, --dir <경로>    설치 대상 디렉터리 지정 (기본값: 현재 디렉터리)
      --dry-run       실제 파일을 쓰지 않고 변경 예정 내역만 출력
      --no-gitignore  .gitignore에 .claude/settings.local.json 자동 추가를 건너뜀
  -h, --help          도움말 출력

예시:
  npx github:soosung476/claude-code-harness-template              # 최초 도입 (기존 파일 보존)
  npx github:soosung476/claude-code-harness-template --update     # 엔진 파일만 안전 업데이트
  npx github:soosung476/claude-code-harness-template --dry-run    # 변경 예정 내역 미리보기
`

function parseArgs(argv) {
  const opts = {
    update: false,
    force: false,
    dryRun: false,
    gitignore: true,
    help: false,
    dir: process.cwd(),
  }

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '-h' || arg === '--help') {
      opts.help = true
    } else if (arg === '-u' || arg === '--update') {
      opts.update = true
    } else if (arg === '-f' || arg === '--force') {
      opts.force = true
    } else if (arg === '--dry-run') {
      opts.dryRun = true
    } else if (arg === '--no-gitignore') {
      opts.gitignore = false
    } else if (arg === '-d' || arg === '--dir') {
      const next = argv[i + 1]
      if (!next || next.startsWith('-')) {
        throw new Error(`${arg} 옵션 뒤에 대상 디렉터리 경로가 필요합니다.`)
      }
      opts.dir = path.resolve(next)
      i++
    } else if (arg.startsWith('--dir=')) {
      const val = arg.slice('--dir='.length)
      if (!val) throw new Error('--dir= 뒤에 대상 디렉터리 경로가 필요합니다.')
      opts.dir = path.resolve(val)
    } else {
      throw new Error(`알 수 없는 옵션입니다: ${arg}\n--help로 사용법을 확인하세요.`)
    }
  }
  return opts
}

function filesEqual(a, b) {
  try {
    return fs.readFileSync(a).equals(fs.readFileSync(b))
  } catch {
    return false
  }
}

function copyFileSafe(src, dest, dryRun) {
  if (dryRun) return
  fs.mkdirSync(path.dirname(dest), { recursive: true })
  fs.copyFileSync(src, dest)
}

function ensureGitignore(targetDir, dryRun) {
  const gitignorePath = path.join(targetDir, '.gitignore')
  if (fs.existsSync(gitignorePath)) {
    const content = fs.readFileSync(gitignorePath, 'utf8')
    const lines = content.split(/\r?\n/).map((l) => l.trim())
    if (lines.includes(GITIGNORE_ENTRY) || lines.includes(`/${GITIGNORE_ENTRY}`)) {
      return 'unchanged'
    }
    if (!dryRun) {
      const needsLeadingNewline = content.length > 0 && !content.endsWith('\n')
      const block = `${needsLeadingNewline ? '\n' : ''}${content.length > 0 ? '\n' : ''}# Claude Code 개인 설정\n${GITIGNORE_ENTRY}\n`
      fs.appendFileSync(gitignorePath, block, 'utf8')
    }
    return 'updated'
  }

  if (!dryRun) {
    fs.writeFileSync(gitignorePath, `# Claude Code 개인 설정\n${GITIGNORE_ENTRY}\n`, 'utf8')
  }
  return 'created'
}

function main() {
  let opts
  try {
    opts = parseArgs(process.argv.slice(2))
  } catch (err) {
    console.error(`오류: ${err.message}`)
    process.exit(1)
  }

  if (opts.help) {
    console.log(HELP)
    return
  }

  const targetDir = path.resolve(opts.dir)
  if (targetDir === TEMPLATE_ROOT) {
    console.error('오류: 템플릿 저장소 자체에는 설치할 수 없습니다. 적용할 프로젝트 디렉터리에서 실행하세요.')
    process.exit(1)
  }

  if (!fs.existsSync(targetDir)) {
    console.error(`오류: 대상 디렉터리가 존재하지 않습니다: ${targetDir}`)
    process.exit(1)
  }

  const modeLabel = opts.force ? '전체 덮어쓰기 (--force)' : opts.update ? '엔진 업데이트 (--update)' : '최초 설치 (기존 파일 보존)'
  console.log(`\nClaude Code 경량 하네스 설치${opts.dryRun ? ' [DRY-RUN]' : ''}`)
  console.log(`- 대상: ${targetDir}`)
  console.log(`- 모드: ${modeLabel}\n`)

  const summary = { created: [], updated: [], unchanged: [], skipped: [] }

  const processGroup = (relPaths, allowOverwrite) => {
    for (const rel of relPaths) {
      const src = path.join(TEMPLATE_ROOT, rel)
      const dest = path.join(targetDir, rel)
      if (!fs.existsSync(src)) {
        console.error(`오류: 템플릿 파일을 찾을 수 없습니다: ${rel}`)
        process.exit(1)
      }

      if (!fs.existsSync(dest)) {
        copyFileSafe(src, dest, opts.dryRun)
        summary.created.push(rel)
        console.log(`  [생성] ${rel}`)
      } else if (filesEqual(src, dest)) {
        summary.unchanged.push(rel)
        console.log(`  [동일] ${rel}`)
      } else if (allowOverwrite) {
        copyFileSafe(src, dest, opts.dryRun)
        summary.updated.push(rel)
        console.log(`  [갱신] ${rel}`)
      } else {
        summary.skipped.push(rel)
        console.log(`  [보존] ${rel} (기존 파일 유지 — 템플릿과 차이 있음)`)
      }
    }
  }

  processGroup(ENGINE_FILES, opts.update || opts.force)
  processGroup(TEAM_FILES, opts.force)

  if (opts.gitignore) {
    const giStatus = ensureGitignore(targetDir, opts.dryRun)
    if (giStatus === 'created') {
      console.log(`  [생성] .gitignore (${GITIGNORE_ENTRY} 추가)`)
    } else if (giStatus === 'updated') {
      console.log(`  [갱신] .gitignore (${GITIGNORE_ENTRY} 추가)`)
    } else {
      console.log(`  [동일] .gitignore (${GITIGNORE_ENTRY} 이미 포함)`)
    }
  }

  console.log(
    `\n완료${opts.dryRun ? ' (미리보기)' : ''}: 생성 ${summary.created.length} · 갱신 ${summary.updated.length} · 동일 ${summary.unchanged.length} · 보존 ${summary.skipped.length}`
  )

  if (summary.skipped.some((f) => ENGINE_FILES.includes(f)) && !opts.update && !opts.force) {
    console.log('팁: 엔진 파일(.claude/agents/*, .claude/workflows/dev.js)을 최신으로 갱신하려면 --update 옵션을 사용하세요.')
  }

  if (!opts.dryRun) {
    console.log('\n다음 단계:')
    console.log('  1. .claude/PROJECT.md에 프로젝트 기술 스택·검증 명령·코딩 규약을 채워 주세요.')
    console.log('  2. 프로젝트 전용 테스트/린트 스크립트가 있다면 .claude/settings.json의 permissions.allow에 추가하세요.')
    console.log('  3. 변경 사항을 커밋해 PR로 머지하면 팀원들은 git pull만으로 바로 사용할 수 있습니다.')
  }
}

main()
