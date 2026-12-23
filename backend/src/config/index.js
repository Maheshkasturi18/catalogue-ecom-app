import { fileURLToPath } from 'node:url'
import dotenv from 'dotenv'

dotenv.config({ path: fileURLToPath(new URL('../../.env', import.meta.url)), quiet: true })

export const config = {
  port: Number(process.env.PORT || 4000),
  nodeEnv: process.env.NODE_ENV || 'development',
  sessionSecret: process.env.SESSION_SECRET || 'dev-only-change-me',
  corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:5173',
  databaseUrl:
    process.env.DATABASE_URL ||
    'postgresql://catalogue:catalogue@localhost:5434/catalogue',
  pgPoolMax: Number(process.env.PG_POOL_MAX || 20),
  ai: {
    llm: {
      provider: process.env.LLM_PROVIDER || 'gemini',
      model: process.env.LLM_MODEL || 'gemini-3.5-flash-lite',
      timeoutMs: Number(process.env.LLM_TIMEOUT_MS || 10000),
    },
    embedding: {
      provider: process.env.EMBEDDING_PROVIDER || 'gemini', 
      model: process.env.EMBEDDING_MODEL || 'gemini-embedding-001',
      dimensions: Number(process.env.EMBEDDING_DIMENSIONS || 768),
      timeoutMs: Number(process.env.EMBEDDING_TIMEOUT_MS || 10000),
    },
    gemini: {
      apiKey: process.env.GEMINI_API_KEY,
      baseUrl: process.env.GEMINI_API_BASE || 'https://generativelanguage.googleapis.com/v1beta',
    },
    assistant: {
      topK: 6,
      minSimilarity: Number(process.env.ASSISTANT_MIN_SIMILARITY || 0.6),
      rateLimitPerMinute: Number(process.env.ASSISTANT_RATE_LIMIT_PER_MIN || 10),
    },
  },
}
