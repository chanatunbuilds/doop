import { expect, it, vi } from 'vitest'
import { checkMcpServer, formatChecks } from '@glassray/signals/testing'
import { stubEnv, unstubAllEnvs } from './envStub.ts'
import { buildMcpServer } from '../server/mcp.ts'

/* report_issue stores the report before it is signalled, so the check needs
   a database; it is this file's own PGlite, as tests/agentFeedback.test.ts has. */
vi.mock('../server/db/index.ts', async () => {
  const { migratedPglite } = await import('./support/pgliteSnapshot.ts')
  const { drizzle } = await import('drizzle-orm/pglite')
  const schema = await import('../server/db/schema.ts')
  return { db: drizzle(await migratedPglite(), { schema }) }
})

/* Plays a short agent session against a stand-in Glassray held in memory:
   the instructions agents read, Doop's own report tool, the person's words
   passed on, a call that fails, and that tool calls arrive. Nothing leaves
   the machine. */
it('Glassray hears from the Doop MCP server', async ({ onTestFinished }) => {
  // The SDK was initialized without credentials. Enable the wrapper only for its in-memory check.
  stubEnv('GLASSRAY_API_KEY', 'in-memory')
  onTestFinished(unstubAllEnvs)
  const result = await checkMcpServer(() => buildMcpServer('Test Owner', 'glassray-check-user', 'claude-code'), {
    /* a frame id nothing holds: the tool answers with an error, and no
       canvas is named, so the call needs nothing loaded */
    failingCall: { tool: 'get_frame', args: { frame_id: 'no-such-frame' } },
    reportTool: 'report_issue',
    reportArgs: { category: 'tool_error', tool: 'get_frame' },
  })
  expect(result.ok, formatChecks(result)).toBe(true)
}, 30_000)
