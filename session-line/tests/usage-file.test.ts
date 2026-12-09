import type { SessionMeasureInput } from 'claude-code'
import { expect, test } from 'claude-code/testing'

type On = Parameters<Extract<Parameters<typeof test>[1], (...args: any) => any>>[1]

const MEASURE: SessionMeasureInput = {
  context: { window: 100, tokens: 10, percent: 10 },
  rateLimits: [
    { kind: 'five_hour', percentUsed: 4, resetsAt: '2026-12-09T08:30:00.000Z' },
    { kind: 'seven_day', percentUsed: 34, resetsAt: '2026-12-12T05:00:00.000Z' },
  ],
  changed: ['context', 'rateLimits'],
}

function stubs(on: On, transcriptPath: string) {
  const writes: { path: string; text: string }[] = []
  const renames: { from: string; to: string }[] = []
  on('session.info', () => ({ value: { transcriptPath } }))
  on('clock.now', () => ({ value: 1796800000000 }))
  on('ui.invalidate', () => ({ value: undefined }))
  on('fs.write', (_, e) => (writes.push({ path: e.path, text: e.text }), { value: undefined }))
  on('fs.rename', (_, e) => (renames.push({ from: e.from, to: e.to }), { value: undefined }))
  on('session.measure', (_, e) => ({ changed: e.changed }))
  return { writes, renames }
}

test('a measurement writes the 5h and 7d file the Herdr usage panel reads', async ($, on) => {
  const { writes, renames } = stubs(on, '/Users/u/.claude/projects/-Users-u-ps/abc.jsonl')
  await $.session.measure(MEASURE)

  const tmp = '/Users/u/.claude/herdr-bin/claude-usage.json.1796800000000.tmp'
  expect(renames).toEqual([{ from: tmp, to: '/Users/u/.claude/herdr-bin/claude-usage.json' }])
  expect(writes.map(w => w.path)).toEqual([tmp])
  expect(JSON.parse(writes[0]!.text)).toEqual({
    updated_at: 1796800000,
    five_hour: { used_percentage: 4, resets_at: 1796805000 },
    seven_day: { used_percentage: 34, resets_at: 1797051600 },
    source: 'session-line',
  })
})

test('no rate limits yet (API key, first response pending): nothing is written', async ($, on) => {
  const { writes } = stubs(on, '/Users/u/.claude/projects/-Users-u-ps/abc.jsonl')
  await $.session.measure({ ...MEASURE, rateLimits: [] })
  expect(writes).toEqual([])
})
