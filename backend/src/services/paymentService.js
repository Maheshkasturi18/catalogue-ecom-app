import { randomUUID } from 'node:crypto'

// Mock payment gateway that succeeds unless a decline is simulated; a real provider could replace it behind this one function.
export async function charge({ amount, simulateFailure = false }) {
  if (simulateFailure) return { ok: false, reason: 'Card declined (simulated)' }
  return { ok: true, reference: `mock_${randomUUID()}`, amount }
}
