import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { readMigrationFiles } from 'drizzle-orm/migrator'
import { drizzle } from 'drizzle-orm/pglite'
import { migrate } from 'drizzle-orm/pglite/migrator'
import { expect, it } from 'vitest'
import type { Db } from '../server/db/index.ts'
import { upgradeLegacyJournal } from '../server/db/upgradeLegacyJournal.ts'

const migrationsFolder = path.resolve('server/db/migrations')
const migrations = readMigrationFiles({ migrationsFolder })

/* Build the historical shapes from the migrations that created their tables. In particular
   0074 used to include frame_statuses without print_colors and 0076 added visitor grants.
   Drizzle reads the most recent timestamp, so a single journal row suffices for these cases. */
const preActor = [19, 44, 45, 59, 64, 76, 77, 78]
const cases = [
  { version: '0017', time: 1789786843578, end: 17, omit: [] },
  { version: '0045', time: 1793826097552, end: 46, omit: [19, 44, 45] },
  { version: '0046', time: 1793924448927, end: 46, omit: [19, 44, 45] },
  { version: '0074', time: 1797032518843, end: 79, omit: preActor },
  { version: '0076', time: 1797578052274, end: 88, omit: [19, 44, 45, 64, 83] },
  { version: '0087', time: 1797521496130, end: 87, omit: [] },
]

it.each(cases)(
  'upgrades a $version database twice and preserves existing rows',
  async ({ version, time, end, omit }) => {
    const client = new PGlite()
    try {
      await client.exec(
        'CREATE SCHEMA drizzle; CREATE TABLE drizzle.__drizzle_migrations (id serial PRIMARY KEY, hash text NOT NULL, created_at bigint)',
      )
      await client.query("INSERT INTO drizzle.__drizzle_migrations(hash,created_at) VALUES ('baseline',$1)", [time])
      for (const [i, migration] of migrations.slice(0, end + 1).entries()) {
        if (!omit.includes(i)) await client.exec(migration.sql.join('\n'))
      }
      // These releases predate the combined migration. Neither had feedback.runner.
      const partialRunner = version === '0045' || version === '0046'
      if (partialRunner) {
        await client.exec(`
          ALTER TABLE tasks ADD COLUMN runner text;
          INSERT INTO model_accounts (user_id, kind, connected_at, updated_at) VALUES ('existing', 'first', 1, 1)
        `)
        if (version === '0046')
          await client.exec(`
            CREATE TABLE agent_defaults (user_id text PRIMARY KEY, provider text NOT NULL, updated_at bigint NOT NULL);
            ALTER TABLE model_accounts DROP CONSTRAINT model_accounts_pkey;
            ALTER TABLE model_accounts ADD CONSTRAINT model_accounts_user_id_kind_pk PRIMARY KEY (user_id, kind);
            ALTER TABLE model_accounts ADD COLUMN enabled boolean DEFAULT true NOT NULL;
            UPDATE model_accounts SET enabled = false;
            INSERT INTO agent_defaults VALUES ('existing', 'first', 1)
          `)
      }
      await client.exec(`
        INSERT INTO local_agent_preferences (user_id, enabled, model) VALUES ('existing', true, 'default');
        INSERT INTO canvases(id, name, created_at, updated_at) VALUES ('canvas', 'My canvas', 1, 1)
      `)
      const hasPins = version !== '0087'
      if (hasPins)
        await client.exec(
          "INSERT INTO memory_references VALUES ('pin','canvas','frame','title','<div>saved</div>',30,40,'existing',1)",
        )
      if (version === '0076') await client.exec("INSERT INTO actor_ticket_holders VALUES ('visitor','canvas')")
      const db = drizzle(client)
      if (version === '0076') {
        // A later diverging schema must stop before any writes instead of silently missing columns.
        await client.exec('UPDATE drizzle.__drizzle_migrations SET created_at = 1800000000000')
        await expect(upgradeLegacyJournal(db as unknown as Db, migrationsFolder)).rejects.toThrow(
          'Unrecognized migration history',
        )
        await client.query('UPDATE drizzle.__drizzle_migrations SET created_at = $1', [time])
      }
      for (let run = 0; run < 2; run++) {
        await upgradeLegacyJournal(db as unknown as Db, migrationsFolder)
        await migrate(db, { migrationsFolder })
      }

      if (partialRunner) {
        await client.exec(`
          SELECT runner FROM tasks;
          SELECT runner FROM feedback;
          INSERT INTO model_accounts (user_id, kind, connected_at, updated_at) VALUES ('existing', 'second', 2, 2)
          ON CONFLICT (user_id, kind) DO NOTHING
        `)
        expect((await client.query('SELECT kind, enabled FROM model_accounts ORDER BY kind')).rows).toEqual([
          { kind: 'first', enabled: version === '0045' },
          { kind: 'second', enabled: true },
        ])
        expect((await client.query('SELECT user_id, provider FROM agent_defaults')).rows).toEqual(
          version === '0046' ? [{ user_id: 'existing', provider: 'first' }] : [],
        )
      }
      expect((await client.query('SELECT user_id, enabled FROM local_agent_preferences')).rows).toEqual([
        { user_id: 'existing', enabled: true },
      ])
      expect((await client.query('SELECT html FROM memory_references')).rows).toEqual(
        hasPins ? [{ html: '<div>saved</div>' }] : [],
      )
      expect((await client.query('SELECT user_id FROM actor_ticket_holders')).rows).toEqual(
        version === '0076' ? [{ user_id: 'visitor' }] : [],
      )
      expect(
        (await client.query('SELECT name, print_colors, frame_store, pending_actor_revoke FROM canvases')).rows,
      ).toEqual([{ name: 'My canvas', print_colors: null, frame_store: null, pending_actor_revoke: null }])
      await client.exec(
        'SELECT refresh_token, api_base FROM integrations; SELECT frame_statuses FROM workspaces; SELECT role FROM onboarding_profiles',
      )
      await client.exec("DELETE FROM canvases WHERE id = 'canvas'")
      expect((await client.query('SELECT * FROM actor_ticket_holders')).rows).toEqual([])
    } finally {
      await client.close()
    }
  },
  30_000,
)
