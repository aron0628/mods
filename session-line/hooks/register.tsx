import type { EngineInterface, Register, SessionRateLimit } from 'claude-code'

// 상태줄 자리에 두 줄을 그린다:
//   [모델] | 📁 전체 경로 | 🌿 git 브랜치
//   ☀ 맑음 컨텍스트 14% [=---------]   (곰 상태줄의 🧠 자리에 사용률 따라 바뀌는 날씨)
// 5시간·주간 사용량은 Herdr 사이드바 사용량 칸이 보여 주므로 그리지 않고, 그 칸이 읽는 파일만 쓴다(saveUsage).
// 상태줄 명령(settings.json 의 statusLine)이 있으면 그것도 돈다. 화면에서만 가린다.
const BRANCH_TTL_MS = 5000
// claude-opus-5-5 → Opus 5.5, claude-sonnet-4-5-20250929 → Sonnet 4.5, [1m] → (1M). 모르는 이름은 그대로.
const MODEL_ID = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?(\[1m\])?$/i
const modelName = (id: string) => {
  const m = MODEL_ID.exec(id)
  if (!m || !m[1] || !m[2]) return id
  return m[1][0]!.toUpperCase() + m[1].slice(1) + ' ' + m[2] + (m[3] ? '.' + m[3] : '') + (m[4] ? ' (1M)' : '')
}
// 컨텍스트 날씨: token-weather(Anthropic claude-code-playground, Apache-2.0)의 구간·기호·색.
const WEATHER = [
  { upTo: 25, icon: '☀', word: '맑음', color: 'yellow' },
  { upTo: 50, icon: '☁', word: '흐림', color: 'cyan' },
  { upTo: 75, icon: '☂', word: '소나기', color: 'blue' },
  { upTo: 90, icon: '☇', word: '폭풍', color: 'magenta' },
  { upTo: Infinity, icon: '↯', word: '곧 압축', color: 'red' },
] as const
const GAUGE = 10
// 게이지 색은 곰 상태줄과 같다: 70% 미만 초록, 90% 미만 노랑, 그 위 빨강.
const pctColor = (p: number) => (p >= 90 ? 'red' : p >= 70 ? 'yellow' : 'green')
// Herdr 사용량 칸(~/.config/herdr-app/mods/usage-panel)이 읽는 Claude 5시간·7일 사용률 파일.
// 형식은 ~/.claude/herdr-bin/save-claude-usage.py 와 같다. 설정 폴더(~/.claude)는 대화 기록 경로
// <설정 폴더>/projects/<프로젝트>/<세션>.jsonl 에서 얻는다.
const USAGE_FILE = '/herdr-bin/claude-usage.json'
const CONFIG_DIR = /^(.*)[\\/]projects[\\/][^\\/]+[\\/][^\\/]+$/
const usageEntry = (r: SessionRateLimit | undefined) =>
  r ? { used_percentage: r.percentUsed, resets_at: r.resetsAt ? Math.floor(Date.parse(r.resetsAt) / 1000) : null } : null

async function saveUsage($: EngineInterface, limits: readonly SessionRateLimit[]) {
  const five = limits.find(r => r.kind === 'five_hour')
  const seven = limits.find(r => r.kind === 'seven_day')
  if (!five && !seven) return
  const dir = CONFIG_DIR.exec((await $.session.info()).transcriptPath)?.[1]
  if (!dir) return
  const now = await $.clock.now()
  const path = dir + USAGE_FILE
  const tmp = path + '.' + now + '.tmp'
  const data = { updated_at: Math.floor(now / 1000), five_hour: usageEntry(five), seven_day: usageEntry(seven), source: 'session-line' }
  await $.fs.write(tmp, JSON.stringify(data))
  await $.fs.rename(tmp, path) // 읽는 쪽이 반쯤 쓴 파일을 보지 않게
}

const HOME = /^(\/Users\/[^/]+|\/home\/[^/]+|[A-Za-z]:\\Users\\[^\\]+)(?=$|[\\/])/

// Claude Code 서브에이전트(Agent 도구, 팀원)는 터미널이 따로 없어서 Herdr 가 모른다. 돌고 있는 것들을 이 세션
// 터미널의 라벨에 JSON 으로 남기면 Herdr 사이드바(space-agents)가 세션 줄 아래 하위 줄로 그린다:
//   claude.subagents=[{"name":"backend","task":"백엔드 최신화 사전조사","status":"running"}]   (없으면 라벨을 지운다)
// 자기 터미널: 포그라운드 PID 가 이 Claude Code(CLAUDE_PID)인 것, 없으면 resume.session 라벨이 이 세션인 것.
// hc ls 에는 주소·상태만 있어서 터미널마다 hc get 으로 본다(세션당 한 번).
// 셸 없이 hc 를 바로 불러서 Windows 에서도 같다. Herdr 밖(hc 가 없거나 못 찾음)에서는 아무것도 하지 않는다.
const SUBAGENTS_LABEL = 'claude.subagents'
const SUBAGENTS_MAX = 8
const TASK_MAX = 60
// 끝난(completed·failed·killed) 것은 뺀다. idle 은 메시지를 기다리는 팀원.
const LIVE: ReadonlySet<string> = new Set(['pending', 'running', 'waiting', 'idle'])
type HcTerminal = { address?: string; foreground?: { pid?: number }; labels?: Record<string, string> }
// 세션마다 하나: 찾은 터미널(한 번만 찾는다)과 마지막으로 단 라벨 값(null 이면 아직 안 달았다: 처음 한 번은
// 같은 터미널에 남은 지난 세션의 라벨을 지운다).
type SubagentState = { terminal: Promise<string | null> | null; labelled: string | null }

async function findTerminal($: EngineInterface): Promise<string | null> {
  const env = await $.process.hookEnv()
  const ls = await $.process.run(['hc', 'ls', '--json'], { timeoutMs: 5000 })
  if (ls.exitCode !== 0) return null
  const addresses: string[] = (JSON.parse(ls.stdout).terminals ?? []).map((t: HcTerminal) => t.address).filter(Boolean)
  const list = await Promise.all(addresses.map(async a => {
    const r = await $.process.run(['hc', 'get', a, '--json'], { timeoutMs: 5000 })
    return r.exitCode === 0 ? (JSON.parse(r.stdout) as HcTerminal) : null
  }))
  const mine = list.find(t => env.CLAUDE_PID && String(t?.foreground?.pid) === env.CLAUDE_PID)
    ?? list.find(t => env.CLAUDE_CODE_SESSION_ID && t?.labels?.['resume.session'] === env.CLAUDE_CODE_SESSION_ID)
  return mine?.address ?? null
}

// ended: 보고를 막 마친 에이전트(목록에서 아직 running 일 수 있어서 뺀다).
async function syncSubagents($: EngineInterface, state: SubagentState, ended?: string) {
  state.terminal ??= findTerminal($).catch(() => null)
  const address = await state.terminal
  if (!address) return
  const live = (await $.agent.list()).filter(a => LIVE.has(a.status) && a.id !== ended)
  const value = live.length
    ? JSON.stringify(live.slice(0, SUBAGENTS_MAX).map(a => ({ name: a.name || a.type, task: a.description.slice(0, TASK_MAX), status: a.status })))
    : ''
  if (value === state.labelled) return
  const r = await $.process.run(['hc', 'label', address, SUBAGENTS_LABEL + '=' + value], { timeoutMs: 5000 })
  if (r.exitCode === 0) state.labelled = value
}

export const register: Register = on => {
  let branch: string | null = null
  let branchCwd = ''
  let branchAt = 0
  const subagents: SubagentState = { terminal: null, labelled: null }

  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await saveUsage($, (await $.session.usage()).rateLimits).catch(() => {})
    await syncSubagents($, subagents).catch(() => {})
    return started
  })

  // 응답마다: 컨텍스트가 바뀌면 다시 그리고(턴 중간에도), 사용률 파일을 새로 쓴다. 보고 없이 끝나는
  // 에이전트(팀원 등)가 라벨에 남지 않게 서브에이전트 목록도 다시 맞춘다.
  on('session.measure', async ($, e, next) => {
    if (e.changed.includes('context')) $.ui.invalidate('ui.render')
    await saveUsage($, e.rateLimits).catch(() => {})
    await syncSubagents($, subagents).catch(() => {})
    return next(e)
  })

  on('agent.spawn', async ($, e, next) => {
    const started = await next(e)
    await syncSubagents($, subagents).catch(() => {})
    return started
  })

  on('agent.report', async ($, e, next) => {
    await syncSubagents($, subagents, e.agentId).catch(() => {})
    return next(e)
  })

  on('ui.render', { component: 'StatusLine' }, async ($, e) => {
    const [model, cwd, now, usage] = await Promise.all([$.session.model(), $.session.cwd(), $.clock.now(), $.session.usage()])
    if (cwd !== branchCwd || now - branchAt > BRANCH_TTL_MS) {
      branchCwd = cwd
      branchAt = now
      const r = await $.process.run(['git', 'branch', '--show-current'], { cwd, timeoutMs: 2000 }).catch(() => null)
      branch = r?.exitCode === 0 ? r.stdout.trim() || null : null
    }

    const { Box, Text } = $.ui.resolve(e)
    const line = ['[' + modelName(model) + ']', '📁 ' + cwd.replace(HOME, '~'), ...(branch ? ['🌿 ' + branch] : [])].join(' | ')

    const pct = usage.context.percent
    const w = pct === undefined ? null : WEATHER.find(b => pct < b.upTo) ?? WEATHER[WEATHER.length - 1]!
    const filled = pct === undefined ? 0 : Math.max(0, Math.min(GAUGE, Math.round((GAUGE * pct) / 100)))

    return (
      <Box flexDirection="column">
        <Text wrap="truncate-middle">{line}</Text>
        {w && pct !== undefined ? (
          <Text wrap="truncate-end">
            <Text weight="bold" color={w.color}>{w.icon + ' ' + w.word}</Text>
            {' 컨텍스트 '}
            <Text color={pctColor(pct)}>{pct + '%'}</Text>
            {' ['}
            <Text color={pctColor(pct)}>{'='.repeat(filled)}</Text>
            <Text dimColor>{'-'.repeat(GAUGE - filled)}</Text>
            {']'}
          </Text>
        ) : null}
      </Box>
    )
  })
}
