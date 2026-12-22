import { readdir, readFile } from 'node:fs/promises'
import { pool as defaultPool } from './pool.js'

const MIGRATIONS_DIR = new URL('./migrations/', import.meta.url)

/**
 * Applies every not-yet-applied `NNN_name.sql` file in ./migrations, in order.
 * Each file runs in its own transaction and is recorded in schema_migrations.
 */
export async function runMigrations(pool = defaultPool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename    TEXT PRIMARY KEY,
      applied_at  TIMESTAMPTZ NOT NULL DEFAULT now()
    )`)

  const files = (await readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith('.sql')).sort()
  const { rows } = await pool.query('SELECT filename FROM schema_migrations')
  const applied = new Set(rows.map((r) => r.filename))
  const ran = []

  for (const file of files) {
    if (applied.has(file)) continue
    const sql = await readFile(new URL(file, MIGRATIONS_DIR), 'utf8')
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      await client.query(sql)
      await client.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [file])
      await client.query('COMMIT')
      ran.push(file)
    } catch (err) {
      await client.query('ROLLBACK')
      throw new Error(`Migration ${file} failed: ${err.message}`)
    } finally {
      client.release()
    }
  }
  return ran
}
