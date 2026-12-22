import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../api'
import { formatMoney } from '../utils/format'
import ListingBadge from './ListingBadge'

// Shown only while developing, so a missing key or missing embeddings is obvious instead of mysterious
const DEV_HINTS = {
  AI_NOT_CONFIGURED: 'GEMINI_API_KEY is not set for the API. Add it to backend/.env (it restarts by itself), then check /api/health.',
  NO_EMBEDDINGS: 'No product has an embedding yet. Run: npm --prefix backend run ai:embed, then npm --prefix backend run db:seed.',
}

const SUGGESTIONS = ['Wireless headphones', 'A gift for someone who loves cooking', 'Something vintage for a collector']

function MiniCard({ product, onNavigate }) {
  return (
    <li>
      <Link to={`/products/${product.id}`} onClick={onNavigate} className="flex items-center gap-3 rounded-md border border-gray-200 bg-white p-2 hover:bg-gray-50">
        <img src={product.image} alt="" className="h-12 w-14 rounded object-cover" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{product.title}</span>
          <span className="flex items-center gap-2 text-xs text-gray-600">
            <ListingBadge type={product.listing_type} />
            {formatMoney(product.display_price)}
          </span>
        </span>
      </Link>
    </li>
  )
}

/** Floating shopping assistant. Answers come from the catalogue (RAG); product cards come from the database. */
export default function AssistantChat() {
  const [open, setOpen] = useState(false)
  const [messages, setMessages] = useState([]) // { role: 'user' | 'assistant', content, products?, mode? }
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const bottom = useRef(null)

  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages, busy, open])

  useEffect(() => {
    if (!open) return
    const onKey = (e) => e.key === 'Escape' && setOpen(false)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  async function send(text) {
    const message = text.trim()
    if (!message || busy) return
    // the server only needs the last few turns, not the product cards
    const history = messages.slice(-4).map(({ role, content }) => ({ role, content }))
    setMessages((m) => [...m, { role: 'user', content: message }])
    setInput('')
    setBusy(true)
    try {
      const res = await api.post('/assistant/chat', { message, history })
      setMessages((m) => [...m, { role: 'assistant', content: res.answer, products: res.products, mode: res.mode, reason: res.reason }])
    } catch (err) {
      setMessages((m) => [...m, { role: 'assistant', content: err.status === 429 ? err.message : 'Sorry, something went wrong. Please try again.', error: true }])
    } finally {
      setBusy(false)
    }
  }

  if (!open) {
    return (
      <button onClick={() => setOpen(true)} className="fixed bottom-4 right-4 z-40 rounded-full bg-indigo-600 px-5 py-3 font-medium text-white shadow-lg hover:bg-indigo-700">
        Ask AI
      </button>
    )
  }

  return (
    <section role="dialog" aria-label="Shopping assistant" className="fixed inset-x-2 bottom-2 z-40 flex max-h-[80vh] flex-col rounded-xl border border-gray-200 bg-white shadow-2xl sm:inset-x-auto sm:right-4 sm:w-96">
      <header className="flex items-center justify-between border-b border-gray-200 px-4 py-3">
        <h2 className="font-semibold">Shopping assistant</h2>
        <button onClick={() => setOpen(false)} aria-label="Close assistant" className="text-gray-500 hover:text-gray-800">✕</button>
      </header>

      <div className="flex-1 space-y-3 overflow-y-auto px-4 py-3" aria-live="polite">
        {messages.length === 0 && (
          <div className="space-y-2 text-sm text-gray-600">
            <p>Ask me about anything in the catalogue. I only recommend products that exist here.</p>
            {SUGGESTIONS.map((s) => (
              <button key={s} onClick={() => send(s)} className="block w-full rounded-md border border-gray-200 px-3 py-2 text-left hover:bg-gray-50">{s}</button>
            ))}
          </div>
        )}
        {messages.map((m, i) => (
          <div key={i} className={m.role === 'user' ? 'text-right' : ''}>
            <p className={`inline-block max-w-[90%] whitespace-pre-wrap rounded-lg px-3 py-2 text-left text-sm ${m.role === 'user' ? 'bg-indigo-600 text-white' : m.error ? 'bg-red-50 text-red-700' : 'bg-gray-100 text-gray-900'}`}>
              {m.content}
            </p>
            {m.mode === 'fallback' && <p className="mt-1 text-xs text-amber-700">AI unavailable: showing keyword matches.</p>}
            {import.meta.env.DEV && m.mode === 'fallback' && (
              <p className="mt-1 text-xs text-gray-500">Dev note: {DEV_HINTS[m.reason] ?? `reason ${m.reason}`}</p>
            )}
            {m.products?.length > 0 && (
              <ul className="mt-2 space-y-2 text-left">
                {m.products.map((p) => <MiniCard key={p.id} product={p} onNavigate={() => setOpen(false)} />)}
              </ul>
            )}
          </div>
        ))}
        {busy && <p className="text-sm text-gray-500">Thinking…</p>}
        <div ref={bottom} />
      </div>

      <form onSubmit={(e) => { e.preventDefault(); send(input) }} className="flex gap-2 border-t border-gray-200 p-3">
        <input
          value={input} onChange={(e) => setInput(e.target.value)} maxLength={500} placeholder="What are you looking for?" aria-label="Your question"
          className="min-w-0 flex-1 rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200"
        />
        <button type="submit" disabled={busy || !input.trim()} className="rounded-md bg-indigo-600 px-4 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50">Send</button>
      </form>
    </section>
  )
}
