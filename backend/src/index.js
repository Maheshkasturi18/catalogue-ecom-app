import express from 'express'
import cors from 'cors'
import helmet from 'helmet'
import morgan from 'morgan'
import session from 'express-session'
import connectPgSimple from 'connect-pg-simple'
import { config } from './config/index.js'
import { pool, query } from './db/pool.js'
import authRouter from './routes/auth.js'
import productsRouter from './routes/products.js'
import categoriesRouter from './routes/categories.js'
import placeholderRouter from './routes/placeholder.js'
import { loadUser } from './middleware/auth.js'
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js'

const app = express()
if (config.nodeEnv === 'production' && config.sessionSecret === 'dev-only-change-me') {
  throw new Error('SESSION_SECRET must be set in production')
}

const PgSession = connectPgSimple(session)

app.use(helmet())
app.use(morgan(config.nodeEnv === 'production' ? 'combined' : 'dev'))
app.use(cors({ origin: config.corsOrigin, credentials: true }))
app.use(express.json())
app.use(
  session({
    store: new PgSession({ pool, tableName: 'session' }),
    secret: config.sessionSecret,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      secure: config.nodeEnv === 'production',
      maxAge: 1000 * 60 * 60 * 24 * 7,
    },
  }),
)

app.use(loadUser)

app.get('/api/health', async (_req, res) => {
  try {
    const { rows } = await query(
      "SELECT extversion FROM pg_extension WHERE extname = 'vector'",
    )
    res.json({ status: 'ok', db: 'up', pgvector: rows[0]?.extversion ?? null })
  } catch (err) {
    res.status(503).json({ status: 'error', db: 'down', message: err.message })
  }
})

app.use('/api/auth', authRouter)
app.use('/api/products', productsRouter)
app.use('/api/categories', categoriesRouter)
app.use('/api/placeholder', placeholderRouter)

app.use(notFoundHandler)
// Express 5 forwards rejected promises from async handlers to this handler
app.use(errorHandler)

app.listen(config.port, () => {
  console.log(`API listening on http://localhost:${config.port}`)
})
