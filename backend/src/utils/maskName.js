// Masks the first word of a name for the public bid history, e.g. "Rahul Sharma" becomes "R***l".
export function maskName(name) {
  const first = [...String(name ?? '').trim().split(/\s+/)[0]]
  if (first.length === 0) return '***'
  if (first.length === 1) return '*'
  if (first.length === 2) return `${first[0]}*`
  return `${first[0]}***${first[first.length - 1]}`
}
