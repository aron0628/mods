import type { AgentInfo, AgentSpawnInput } from 'claude-code'
import { expect, test } from 'claude-code/testing'

type On = Parameters<Extract<Parameters<typeof test>[1], (...args: any) => any>>[1]

const agent = (id: string, status: AgentInfo['status'], extra: Partial<AgentInfo> = {}) =>
  ({ id, status, type: 'general-purpose', description: id + ' 작업', ...extra }) as AgentInfo

// Agent 도구가 일반 서브에이전트를 띄울 때의 입력.
const spawn = (extra: Partial<AgentSpawnInput> = {}): AgentSpawnInput => ({
  tool_use_id: 'tu1', prompt: 'p', description: 'd', subagentType: 'general-purpose',
  provider: { plugin: 'engine', tier: 'core' }, parentModel: 'claude-opus-5-5', background: false, fork: false, ...extra,
})

type Terminal = { address: string; foreground?: { pid: number; name?: string }; labels?: Record<string, string> }

// 실제 hc 처럼: hc ls 에는 주소·상태만 있고, 포그라운드·라벨은 hc get <주소> 에만 있다.
function stubs(on: On, terminals: Terminal[]) {
  const labels: string[][] = []
  const agents: AgentInfo[] = []
  on('process.hookEnv', () => ({ value: { CLAUDE_PID: '74630', CLAUDE_CODE_SESSION_ID: 's1' } }))
  on('process.run', (_, e) => {
    const argv = [...e.argv]
    if (argv[1] === 'label') labels.push(argv.slice(2))
    const stdout = argv[1] === 'ls' ? JSON.stringify({ terminals: terminals.map(t => ({ address: t.address, status: 'working' })) })
      : argv[1] === 'get' ? JSON.stringify(terminals.find(t => t.address === argv[2]))
      : '{}'
    return { value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('agent.list', () => ({ value: [...agents] }))
  on('agent.spawn', () => ({ model: 'claude-opus-5-5', agentId: 'a1' }))
  on('agent.report', (_, e) => ({ text: e.text }))
  return { labels, agents }
}

const HERE: Terminal[] = [{ address: 't9', foreground: { pid: 1 } }, { address: 't111', foreground: { pid: 74630, name: 'claude' } }]

test('a started subagent is written to this terminal, and removed when it reports', async ($, on) => {
  const { labels, agents } = stubs(on, HERE)
  agents.push(agent('a1', 'running', { name: 'backend', description: '백엔드 최신화 사전조사' }))
  await $.agent.spawn(spawn({ description: '백엔드 최신화 사전조사', name: 'backend' }))
  expect(labels).toEqual([['t111', 'claude.subagents=[{"name":"backend","task":"백엔드 최신화 사전조사","status":"running"}]']])

  // 보고하는 순간에는 목록에서 아직 running 이어도 뺀다.
  const report = await $.agent.report({ agentId: 'a1', subagentType: 'general-purpose', provider: { plugin: 'engine', tier: 'core' }, status: 'completed', text: 'done' })
  expect(report).toEqual({ text: 'done' })
  expect(labels[1]).toEqual(['t111', 'claude.subagents='])
})

test('unnamed agents show their type; finished ones are left out; nothing is rewritten when unchanged', async ($, on) => {
  const { labels, agents } = stubs(on, HERE)
  agents.push(agent('a1', 'running', { type: 'Explore', description: '파일 찾기' }), agent('a2', 'completed'), agent('a3', 'idle', { name: 'frontend' }))
  await $.agent.spawn(spawn())
  await $.agent.spawn(spawn())
  expect(labels).toEqual([['t111', 'claude.subagents=[{"name":"Explore","task":"파일 찾기","status":"running"},{"name":"frontend","task":"a3 작업","status":"idle"}]']])
})

test('found by its resume.session label when no foreground pid matches', async ($, on) => {
  const { labels, agents } = stubs(on, [{ address: 't5', foreground: { pid: 2 }, labels: { 'resume.session': 's1' } }])
  agents.push(agent('a1', 'running'))
  await $.agent.spawn(spawn())
  expect(labels.map(l => l[0])).toEqual(['t5'])
})

test('outside Herdr (no terminal of this session) no label is written', async ($, on) => {
  const { labels, agents } = stubs(on, [{ address: 't9', foreground: { pid: 1 } }])
  agents.push(agent('a1', 'running'))
  await $.agent.spawn(spawn())
  expect(labels).toEqual([])
})
