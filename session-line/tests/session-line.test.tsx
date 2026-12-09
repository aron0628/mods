import { expect, test } from 'claude-code/testing'

const LINE = {
  plugin: 'session-line',
  component: 'StatusLine',
  props: { text: 'bear', isManaged: false, isWorking: false, maxRows: 5, columns: 120 },
} as const

test('the line shows model, path from home and branch', async ($, on) => {
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('session.cwd', () => ({ value: '/Users/aron/Documents/workspace/ps' }))
  on('clock.now', () => ({ value: 1000 }))
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 1000000, tokens: 140000, percent: 14 }, rateLimits: [] } }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: 'main\n', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))

  const ui = await $.ui.mount({ ...LINE, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /Opus/ }))?.text).toBe('[Opus 5.5] | 📁 ~/Documents/workspace/ps | 🌿 main')
  expect((await ui.find({ type: 'Text', text: /컨텍스트/ }))?.text).toBe('☀ 맑음 컨텍스트 14% [=---------]')
  // 곰 상태줄(엔진이 그리는 명령 출력)을 가리는 게 의도다.
  expect(await ui.keepsBeneath()).toBe(false)
  await ui.unmount()
})

test('outside a repository the branch is left out', async ($, on) => {
  on('session.model', () => ({ value: 'claude-sonnet-4-5-20250929[1m]' }))
  on('session.cwd', () => ({ value: 'C:\\Users\\aron\\work' }))
  on('clock.now', () => ({ value: 1000 }))
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 200000 }, rateLimits: [] } }))
  on('process.run', () => ({ value: { exitCode: 128, stdout: '', stderr: 'not a git repository', isStdoutTruncated: false, isStderrTruncated: false } }))

  const ui = await $.ui.mount({ ...LINE, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /Sonnet/ }))?.text).toBe('[Sonnet 4.5 (1M)] | 📁 ~\\work')
  // 첫 응답 전에는 컨텍스트 값이 없어서 날씨 줄을 그리지 않는다.
  expect(await ui.find({ type: 'Text', text: /컨텍스트/ })).toBeUndefined()
  await ui.unmount()
})
