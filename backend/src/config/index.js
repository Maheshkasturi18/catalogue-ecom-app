import 'dotenv/config'

// Central configuration. Values come from environment variables; the defaults
// match the Postgres container defined in ../docker-compose.yml.
// A .env file in backend/ is loaded automatically by dotenv.
export const config = {
  port: Number(process.env.PORT ?? 4000),
  nodeEnv: process.env.NODE_ENV ?? 'development',
  sessionSecret: process.env.SESSION_SECRET ?? 'dev-only-change-me',
  corsOrigin: process.env.CORS_ORIGIN ?? 'http://localhost:5173',
  databaseUrl:
    process.env.DATABASE_URL ??
    'postgresql://catalogue:catalogue@localhost:5434/catalogue',
  embedding: {
    // 'stub' = deterministic fake vectors (dev only, NOT semantic)
    // 'openai' = real embeddings via OPENAI_API_KEY
    provider: process.env.EMBEDDING_PROVIDER ?? 'stub',
    model: process.env.EMBEDDING_MODEL ?? 'text-embedding-3-small',
    // Must match the model's output size; used for the vector(N) column.
    dimensions: Number(process.env.EMBEDDING_DIMENSIONS ?? 1536),
    openaiApiKey: process.env.OPENAI_API_KEY,
  },
}
