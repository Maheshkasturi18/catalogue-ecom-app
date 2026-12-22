import { useRef, useState } from 'react'
import { formatMoney } from '../utils/format'

/**
 * Mock payment form shared by checkout and "Pay Now". No card details are collected because there
 * is no real gateway; the checkbox lets a demo show a declined payment.
 * `onPay(idempotencyKey, simulateFailure)` must return a promise.
 */
export default function PaymentBox({ amount, disabled, label = 'Pay now', onPaid }) {
  const [simulate, setSimulate] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const key = useRef(crypto.randomUUID())

  async function pay() {
    setBusy(true)
    setError(null)
    try {
      await onPaid(key.current, simulate)
      key.current = crypto.randomUUID()
    } catch (err) {
      // After a network/gateway error we cannot know if it went through: keep the SAME key so a
      // retry returns the first result instead of charging twice. Any definite answer starts fresh.
      const unsure = err instanceof TypeError || (err.status >= 502 && err.status <= 504)
      if (!unsure) key.current = crypto.randomUUID()
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-2">
      <label className="flex items-center gap-2 text-xs text-gray-500">
        <input type="checkbox" checked={simulate} onChange={(e) => setSimulate(e.target.checked)} />
        Demo: simulate a declined payment
      </label>
      <button
        onClick={pay}
        disabled={busy || disabled}
        className="w-full rounded-md bg-emerald-600 px-4 py-2 font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
      >
        {busy ? 'Processing…' : `${label} ${formatMoney(amount)}`}
      </button>
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
      <p className="text-xs text-gray-400">Mock payment: no real money moves.</p>
    </div>
  )
}
