import { pool } from './pool.js'
import { runMigrations } from './migrate.js'

runMigrations()
  .then((ran) => console.log(ran.length ? `Applied: ${ran.join(', ')}` : 'Database is up to date'))
  .catch((err) => {
    console.error(err.message)
    process.exitCode = 1
  })
  .finally(() => pool.end())
