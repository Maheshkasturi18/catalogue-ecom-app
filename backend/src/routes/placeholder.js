import { Router } from 'express'

const router = Router()

const esc = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

function hue(str) {
  let h = 0
  for (const ch of str) h = (h * 31 + ch.charCodeAt(0)) % 360
  return h
}

/** Greedy word wrap into at most 3 lines. */
function wrap(text, max = 20) {
  const lines = []
  let line = ''
  for (const w of text.split(/\s+/)) {
    if ((line + ' ' + w).trim().length > max && line) (lines.push(line), (line = w))
    else line = (line + ' ' + w).trim()
  }
  if (line) lines.push(line)
  return lines.slice(0, 3)
}

// GET /api/placeholder?t=Title&c=category-slug&v=1
// Generates an offline-safe SVG so seeded listings have images without third-party hosts.
// Loaded through <img>, so nothing in it can execute; text is still escaped.
router.get('/', (req, res) => {
  const title = String(req.query.t ?? 'Product').slice(0, 80)
  const cat = String(req.query.c ?? 'general').slice(0, 40)
  const v = Number(req.query.v) === 2 ? 2 : 1
  const h = (hue(cat) + (v === 2 ? 25 : 0)) % 360
  const lines = wrap(title)
  const text = lines
    .map((l, i) => `<text x="400" y="${290 + (i - (lines.length - 1) / 2) * 54}" text-anchor="middle" font-size="44" font-weight="700" fill="#fff">${esc(l)}</text>`)
    .join('')
  const shape =
    v === 2
      ? `<circle cx="680" cy="110" r="150" fill="#fff" opacity="0.12"/><circle cx="90" cy="520" r="100" fill="#fff" opacity="0.1"/>`
      : `<rect x="-60" y="380" width="620" height="300" rx="40" fill="#fff" opacity="0.1" transform="rotate(-12 250 530)"/><circle cx="700" cy="90" r="90" fill="#fff" opacity="0.12"/>`
  res
    .type('image/svg+xml')
    .set('Cache-Control', 'public, max-age=86400')
    .send(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 600" font-family="Segoe UI, Helvetica, Arial, sans-serif"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${h},60%,42%)"/><stop offset="1" stop-color="hsl(${(h + 40) % 360},65%,30%)"/></linearGradient></defs><rect width="800" height="600" fill="url(#g)"/>${shape}${text}<text x="400" y="560" text-anchor="middle" font-size="22" fill="#fff" opacity="0.75">${esc(cat.replace(/-/g, ' ').toUpperCase())}</text></svg>`,
    )
})

export default router
