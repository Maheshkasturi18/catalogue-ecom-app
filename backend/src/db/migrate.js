import { readFile } from 'node:fs/promises'
import { config } from '../config/index.js'
import { pool } from './pool.js'

async function migrate() {
  const file = new URL('./schema.sql', import.meta.url)
  const sql = (await readFile(file, 'utf8')).replaceAll(
    '{{EMBEDDING_DIM}}',
    String(config.embedding.dimensions),
  )
  await pool.query(sql)
}

migrate()
  .then(() => console.log('Migration complete'))
  .catch((err) => {
    console.error('Migration failed:', err.message)
    process.exitCode = 1
  })
  .finally(() => pool.end())
