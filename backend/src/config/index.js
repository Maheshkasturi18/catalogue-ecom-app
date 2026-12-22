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
}
