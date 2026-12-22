import { formatDateTime, formatMoney } from '../utils/format'

export default function BidHistory({ bids }) {
  return (
    <div>
      <h2 className="mb-1 font-semibold">Bid history</h2>
      {bids.length === 0 ? (
        <p className="text-sm text-gray-500">No bids yet. Be the first.</p>
      ) : (
        <ul className="divide-y divide-gray-100 rounded-lg border border-gray-200 bg-white text-sm">
          {bids.map((b, i) => (
            <li key={b.id} className={`flex items-center justify-between px-3 py-2 ${i === 0 ? 'font-medium' : ''}`}>
              <span>
                {b.is_you ? 'You' : b.bidder}
                {i === 0 && <span className="ml-2 rounded bg-emerald-100 px-1.5 py-0.5 text-xs text-emerald-800">Highest</span>}
              </span>
              <span className="text-right">
                {formatMoney(b.amount)}
                <span className="ml-3 text-xs font-normal text-gray-400">{formatDateTime(b.created_at)}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
