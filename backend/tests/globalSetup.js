import pg from 'pg'
import { runMigrations } from '../src/db/migrate.js'
import { TEST_DATABASE_URL } from './testEnv.js'

/** Creates the test database if needed and applies all migrations. Runs once per test run. */
export default async function setup() {
  const url = new URL(TEST_DATABASE_URL)
  const dbName = url.pathname.slice(1)
  if (!/^[a-z0-9_]+_test$/.test(dbName)) {
    throw new Error(`Refusing to run tests: database name "${dbName}" must end in _test`)
  }

  const admin = new pg.Client({ connectionString: Object.assign(new URL(TEST_DATABASE_URL), { pathname: '/postgres' }).href })
  await admin.connect()
  try {
    const { rowCount } = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName])
    if (!rowCount) await admin.query(`CREATE DATABASE ${dbName}`) // name validated above
  } finally {
    await admin.end()
  }

  const pool = new pg.Pool({ connectionString: TEST_DATABASE_URL })
  try {
    await runMigrations(pool)
  } finally {
    await pool.end()
  }
}
