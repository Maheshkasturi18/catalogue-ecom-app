import { randomUUID } from 'node:crypto'

/**
 * Mock payment gateway: there is no real payment provider. It succeeds unless the caller asks it
 * to simulate a decline (the UI has a "simulate a declined payment" checkbox for demos).
 * It sits behind charge() so a real provider could replace it without touching checkout.
 */
export async function charge({ amount, simulateFailure = false }) {
  if (simulateFailure) return { ok: false, reason: 'Card declined (simulated)' }
  return { ok: true, reference: `mock_${randomUUID()}`, amount }
}
