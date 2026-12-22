import { defineConfig } from 'vitest/config'
import { TEST_DATABASE_URL } from './tests/testEnv.js'

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.js'],
    globalSetup: ['./tests/globalSetup.js'],
    // All files share one database, so run them one after another. Concurrency is exercised
    // INSIDE tests (parallel requests), not between test files.
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 30_000,
    env: {
      NODE_ENV: 'test',
      DATABASE_URL: TEST_DATABASE_URL, // dotenv never overrides an already-set variable
      SESSION_SECRET: 'test-secret',
      // Tests never call a real AI service, whatever is in a developer's .env
      LLM_PROVIDER: 'fake',
      EMBEDDING_PROVIDER: 'fake',
      GEMINI_API_KEY: '',
    },
  },
})
