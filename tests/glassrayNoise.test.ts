import { afterEach, beforeEach, expect, it, vi } from 'vitest'

/* What Doop sends to Glassray, held in memory: nothing leaves the machine. */
const sent: Record<string, unknown>[] = []
vi.mock('@glassray/signals', () => ({
  init: () => {},
  flush: async () => {},
  signal: (input: Record<string, unknown>) => {
    sent.push(input)
  },
}))

const glassray = await import('../server/glassray.ts')

beforeEach(() => {
  sent.length = 0
  vi.useFakeTimers()
})
afterEach(() => {
  glassray.flushDeletedAgentWork()
  vi.useRealTimers()
})

const frame = (n: number) => ({ id: `f${n}`, name: `Draft ${n}` })

it('a multi-select delete is one signal, with how many frames it covered', () => {
  for (let n = 1; n <= 44; n++) glassray.deletedAgentWork({ canvasId: 'c1', userId: 'u1', frame: frame(n) })
  expect(sent).toHaveLength(0)
  vi.advanceTimersByTime(glassray.DELETE_SWEEP_MS)
  expect(sent).toHaveLength(1)
  expect(sent[0]).toMatchObject({ source: 'user', kind: 'deleted_agent_work', value: 44, work_item: { id: 'c1' } })
  expect((sent[0]!.context as { frames: unknown[] }).frames).toHaveLength(20)
})

it('one delete reads as it did before, and other people and canvases are their own', () => {
  glassray.deletedAgentWork({ canvasId: 'c1', userId: 'u1', frame: frame(1) })
  glassray.deletedAgentWork({ canvasId: 'c2', userId: 'u1', frame: frame(2) })
  glassray.deletedAgentWork({ canvasId: 'c1', userId: 'u2', frame: frame(3) })
  vi.advanceTimersByTime(glassray.DELETE_SWEEP_MS)
  expect(sent).toHaveLength(3)
  expect(sent[0]).toMatchObject({ context: { frame: 'f1', name: 'Draft 1' } })
  expect(sent[0]).not.toHaveProperty('value')
})

it('a delete after the sweep has gone out starts a new one', () => {
  glassray.deletedAgentWork({ canvasId: 'c1', userId: 'u1', frame: frame(1) })
  vi.advanceTimersByTime(glassray.DELETE_SWEEP_MS)
  glassray.deletedAgentWork({ canvasId: 'c1', userId: 'u1', frame: frame(2) })
  vi.advanceTimersByTime(glassray.DELETE_SWEEP_MS)
  expect(sent).toHaveLength(2)
})

it('a sweep still gathering when the server stops is sent, not lost', async () => {
  glassray.deletedAgentWork({ canvasId: 'c1', userId: 'u1', frame: frame(1) })
  glassray.deletedAgentWork({ canvasId: 'c1', userId: 'u1', frame: frame(2) })
  await glassray.flushSignals()
  expect(sent).toHaveLength(1)
  expect(sent[0]).toMatchObject({ kind: 'deleted_agent_work', value: 2 })
  /* and its timer does not send it a second time */
  vi.advanceTimersByTime(glassray.DELETE_SWEEP_MS)
  expect(sent).toHaveLength(1)
})

it("the canvas an agent last worked on is remembered for the person's words, for a while", () => {
  const now = 1_000_000
  glassray.rememberAgentCanvas('u1', 'claude-code', 'c1', now)
  expect(glassray.lastAgentCanvas('u1', 'claude-code', now + 60_000)).toBe('c1')
  expect(glassray.lastAgentCanvas('u1', 'cursor', now), "another of the person's agents is its own").toBeUndefined()
  expect(glassray.lastAgentCanvas('u2', 'claude-code', now)).toBeUndefined()
  expect(glassray.lastAgentCanvas('u1', 'claude-code', now + glassray.AGENT_WORK_FRESH_MS + 1)).toBeUndefined()
})

it('a reply sent twice carries the same id, so it is stored once', () => {
  for (let n = 0; n < 2; n++)
    glassray.userReaction('correction', {
      id: 'doop-reply-r1',
      canvasId: 'c1',
      userId: 'u1',
      message: 'no, rounder corners',
    })
  expect(sent.map((s) => [s.id, s.kind])).toEqual([
    ['doop-reply-r1', 'correction'],
    ['doop-reply-r1', 'correction'],
  ])
})

it('keeps canvas associations separate when client names include a delimiter', () => {
  glassray.rememberAgentCanvas('user:team', 'client', 'canvas')
  expect(glassray.lastAgentCanvas('user', 'team:client')).toBeUndefined()
})
