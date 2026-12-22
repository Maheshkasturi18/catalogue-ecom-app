// Tests run against their own database so they can never touch development data.
export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgresql://catalogue:catalogue@localhost:5434/catalogue_test'
