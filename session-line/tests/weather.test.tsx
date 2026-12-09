import { expect, test } from 'claude-code/testing'

const LINE = {
  plugin: 'session-line',
  component: 'StatusLine',
  props: { text: 'bear', isManaged: false, isWorking: false, maxRows: 5, columns: 120 },
} as const

const CASES = [
  [10, '☀ 맑음 컨텍스트 10% [=---------]'],
  [30, '☁ 흐림 컨텍스트 30% [===-------]'],
  [60, '☂ 소나기 컨텍스트 60% [======----]'],
  [80, '☇ 폭풍 컨텍스트 80% [========--]'],
  [95, '↯ 곧 압축 컨텍스트 95% [==========]'],
] as const

for (const [percent, want] of CASES) {
  test('context ' + percent + '% draws its weather', async ($, on) => {
    on('session.model', () => ({ value: 'claude-opus-5-5' }))
    on('session.cwd', () => ({ value: '/tmp' }))
    on('clock.now', () => ({ value: 1000 }))
    on('session.usage', () => ({ value: { startedAt: 0, context: { window: 100, tokens: percent, percent }, rateLimits: [] } }))
    on('process.run', () => ({ value: { exitCode: 128, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))

    const ui = await $.ui.mount({ ...LINE, surface: 'terminal' })
    expect((await ui.find({ type: 'Text', text: /컨텍스트/ }))?.text).toBe(want)
    await ui.unmount()
  })
}
