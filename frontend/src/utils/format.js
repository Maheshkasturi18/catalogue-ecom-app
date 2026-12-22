const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 })

/** Money arrives from the API as a decimal string (e.g. "8999.00"). Display only, never do maths on it. */
export function formatMoney(value) {
  if (value == null) return '—'
  const n = Number(value)
  return inr.format(n).replace(/\.00$/, '')
}

export const formatDateTime = (iso) =>
  new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

export const LISTING_LABELS = {
  fixed: 'Fixed price',
  auction: 'Auction',
  auction_buynow: 'Auction + Buy Now',
}

const pad = (n) => String(n).padStart(2, '0')

export function formatRemaining(ms) {
  if (ms <= 0) return 'Ended'
  const s = Math.floor(ms / 1000)
  const d = Math.floor(s / 86400)
  const h = Math.floor((s % 86400) / 3600)
  const m = Math.floor((s % 3600) / 60)
  if (d > 0) return `${d}d ${h}h`
  if (h > 0) return `${h}h ${pad(m)}m ${pad(s % 60)}s`
  return `${pad(m)}:${pad(s % 60)}`
}
