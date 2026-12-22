import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { api } from '../api'
import { formatDateTime, formatMoney } from '../utils/format'

const STATUS = {
  paid: 'bg-emerald-100 text-emerald-800',
  failed: 'bg-red-100 text-red-800',
  pending: 'bg-amber-100 text-amber-800',
}
const TYPE_LABEL = { fixed: '', buy_now: 'Buy Now', auction_win: 'Auction win' }

export default function Orders() {
  const [orders, setOrders] = useState(null)
  const [error, setError] = useState(null)
  const [params] = useSearchParams()
  const placed = params.get('placed')

  useEffect(() => {
    api.get('/orders').then((d) => setOrders(d.items)).catch((e) => setError(e.message))
  }, [])

  return (
    <main className="mx-auto max-w-3xl px-4 py-6">
      <h1 className="text-2xl font-bold">Your orders</h1>
      {placed && (
        <p role="status" className="mt-3 rounded bg-emerald-50 p-3 text-emerald-800">
          Thank you! Order #{placed} is confirmed. A confirmation email was "sent" (logged on the server console).
        </p>
      )}
      {error && <p className="mt-3 text-red-600">{error}</p>}
      {orders && orders.length === 0 && (
        <p className="mt-6 text-gray-600">No orders yet. <Link to="/" className="text-indigo-600 hover:underline">Start shopping</Link></p>
      )}
      <ul className="mt-4 space-y-4">
        {orders?.map((o) => (
          <li key={o.id} className="rounded-lg border border-gray-200 bg-white p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-semibold">Order #{o.id}</p>
              <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS[o.status]}`}>{o.status}</span>
            </div>
            <p className="text-sm text-gray-500">{formatDateTime(o.created_at)}</p>
            <ul className="mt-2 divide-y divide-gray-100 text-sm">
              {o.items.map((i) => (
                <li key={i.product_id} className="flex items-center justify-between gap-3 py-1.5">
                  <span>
                    {i.title} {i.quantity > 1 && `× ${i.quantity}`}
                    {TYPE_LABEL[i.purchase_type] && <span className="ml-2 rounded bg-violet-100 px-1.5 py-0.5 text-xs text-violet-800">{TYPE_LABEL[i.purchase_type]}</span>}
                  </span>
                  <span>{formatMoney(i.unit_price)}</span>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-right font-semibold">Total {formatMoney(o.total)}</p>
          </li>
        ))}
      </ul>
    </main>
  )
}
