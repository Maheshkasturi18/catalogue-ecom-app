import pg from 'pg'
import { config } from '../config/index.js'

// BIGINT ids fit safely in a JS number at this scale. NUMERIC (money) is deliberately
// left as a string so no float rounding ever touches it.
pg.types.setTypeParser(pg.types.builtins.INT8, (v) => Number(v))

export const pool = new pg.Pool({ connectionString: config.databaseUrl })

pool.on('error', (err) => console.error('Unexpected Postgres error', err))

export const query = (text, params) => pool.query(text, params)
