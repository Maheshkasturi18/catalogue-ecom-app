import { LISTING_LABELS } from '../utils/format'

const STYLES = {
  fixed: 'bg-emerald-100 text-emerald-800',
  auction: 'bg-amber-100 text-amber-800',
  auction_buynow: 'bg-violet-100 text-violet-800',
}

export default function ListingBadge({ type }) {
  return (
    <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${STYLES[type]}`}>
      {LISTING_LABELS[type]}
    </span>
  )
}
