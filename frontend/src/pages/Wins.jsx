import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../api'
import PaymentBox from '../components/PaymentBox'
import { formatDateTime, formatMoney } from '../utils/format'

export default function Wins() {
  const [wins, setWins] = useState(null)
  const [error, setError] = useState(null)

  const load = useCallback(() => api.get('/me/wins').then((d) => setWins(d.items)).catch((e) => setError(e.message)), [])
  useEffect(() => {
    load()
  }, [load])

  return (
    <main className="mx-auto max-w-3xl px-4 py-6">
      <h1 className="text-2xl font-bold">My wins</h1>
      {error && <p className="mt-3 text-red-600">{error}</p>}
      {wins && wins.length === 0 && (
        <p className="mt-6 text-gray-600">You have not won an auction yet. <Link to="/?type=auction&sort=ending_soon" className="text-indigo-600 hover:underline">See auctions ending soon</Link></p>
      )}
      <ul className="mt-4 space-y-4">
        {wins?.map((w) => (
          <li key={w.auction_id} className="flex flex-col gap-4 rounded-lg border border-gray-200 bg-white p-4 sm:flex-row">
            <img src={w.image} alt="" className="h-24 w-32 rounded object-cover" />
            <div className="flex-1">
              <Link to={`/products/${w.product_id}`} className="font-semibold hover:underline">{w.title}</Link>
              <p className="text-sm text-gray-500">Won {formatDateTime(w.closed_at)}{w.bid_count === 0 && ' · Buy Now'}</p>
              <p className="mt-1 text-xl font-bold">{formatMoney(w.amount)}</p>
            </div>
            <div className="sm:w-56">
              {w.paid ? (
                <p className="rounded bg-emerald-50 p-2 text-center text-sm font-medium text-emerald-800">Paid</p>
              ) : (
                <PaymentBox amount={w.amount} label="Pay Now" onPaid={async (key, simulate) => {
                  await api.post(`/wins/${w.auction_id}/pay`, simulate ? { simulate_failure: true } : {}, { 'Idempotency-Key': key })
                  await load()
                }} />
              )}
            </div>
          </li>
        ))}
      </ul>
    </main>
  )
}
