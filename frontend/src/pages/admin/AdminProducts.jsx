import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../../api'
import { LISTING_LABELS, formatDateTime, formatMoney } from '../../utils/format'

export default function AdminProducts() {
  const [items, setItems] = useState(null)
  const [error, setError] = useState(null)

  useEffect(() => {
    api.get('/admin/products').then((d) => setItems(d.items)).catch((e) => setError(e.message))
  }, [])

  return (
    <main className="mx-auto max-w-5xl px-4 py-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Manage listings</h1>
        <Link to="/admin/products/new" className="rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700">
          New listing
        </Link>
      </div>
      {error && <p className="mt-4 text-red-600">{error}</p>}
      {!items && !error && <p className="mt-4 text-gray-500">Loading…</p>}
      {items && (
        <div className="mt-4 overflow-x-auto rounded-lg border border-gray-200 bg-white">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="bg-gray-50 text-xs uppercase text-gray-500">
              <tr>
                <th className="px-3 py-2">Title</th>
                <th className="px-3 py-2">Type</th>
                <th className="px-3 py-2">Price / bid</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2">Ends</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {items.map((p) => (
                <tr key={p.id}>
                  <td className="px-3 py-2 font-medium">{p.title}</td>
                  <td className="px-3 py-2">{LISTING_LABELS[p.listing_type]}</td>
                  <td className="px-3 py-2">
                    {p.listing_type === 'fixed' ? `${formatMoney(p.price)} · stock ${p.stock}` : `${p.current_bid ? formatMoney(p.current_bid) : 'No bids'} · ${p.bid_count} bid${p.bid_count === 1 ? '' : 's'}`}
                  </td>
                  <td className="px-3 py-2">{p.auction_status ?? p.status}</td>
                  <td className="px-3 py-2">{p.end_time ? formatDateTime(p.end_time) : '—'}</td>
                  <td className="px-3 py-2 text-right">
                    <Link to={`/admin/products/${p.id}/edit`} className="text-indigo-600 hover:underline">Edit</Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </main>
  )
}
