import { randomUUID } from 'node:crypto'
import { badRequest } from './errors.js'

// Reads the Idempotency-Key header (one per attempt, so a double click or retry cannot repeat it), or makes one up.
export function idempotencyKey(req) {
  const key = String(req.get('Idempotency-Key') ?? '').trim() || randomUUID()
  if (key.length > 100) throw badRequest('Idempotency-Key is too long', 'BAD_IDEMPOTENCY_KEY')
  return key
}
