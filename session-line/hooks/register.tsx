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

export const register: Register = on => {
  let branch: string | null = null
  let branchCwd = ''
  let branchAt = 0

  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await saveUsage($, (await $.session.usage()).rateLimits).catch(() => {})
    return started
  })

  // 응답마다: 컨텍스트가 바뀌면 다시 그리고(턴 중간에도), 사용률 파일을 새로 쓴다.
  on('session.measure', async ($, e, next) => {
    if (e.changed.includes('context')) $.ui.invalidate('ui.render')
    await saveUsage($, e.rateLimits).catch(() => {})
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
