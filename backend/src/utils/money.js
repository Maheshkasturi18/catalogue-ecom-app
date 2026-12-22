const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 })

/** For messages only. Never use the result for calculations. */
export const formatInr = (numericString) => inr.format(Number(numericString)).replace(/\.00$/, '')

/**
 * Masks a display name for public bid history: "Rahul Sharma" -> "R***l".
 * Uses the first word only, and copes with 1- and 2-character names.
 */
export function maskName(name) {
  const first = [...String(name ?? '').trim().split(/\s+/)[0]]
  if (first.length === 0) return '***'
  if (first.length === 1) return '*'
  if (first.length === 2) return `${first[0]}*`
  return `${first[0]}***${first[first.length - 1]}`
}
