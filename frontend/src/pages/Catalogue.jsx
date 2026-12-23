import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { api } from '../api'
import ProductCard from '../components/ProductCard'

const SORTS = [
  ['newest', 'Newest'],
  ['price_asc', 'Price: low to high'],
  ['price_desc', 'Price: high to low'],
  ['ending_soon', 'Ending soon'],
]

const control =
  'rounded-md border border-gray-300 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200'

export default function Catalogue() {
  // Filters live in the URL, so results are shareable and the back button works
  const [params, setParams] = useSearchParams()
  const q = params.get('q') ?? ''
  const category = params.get('category') ?? ''
  const type = params.get('type') ?? ''
  const page = Number(params.get('page') ?? 1)
  const sort = params.get('sort') ?? (q ? 'relevance' : 'newest')

  const [categories, setCategories] = useState([])
  // The query string that was sent to the API; the response remembers which one it answers
  const qs = new URLSearchParams()
  if (q) qs.set('q', q)
  if (category) qs.set('category', category)
  if (type) qs.set('type', type)
  if (params.get('sort')) qs.set('sort', params.get('sort'))
  if (page > 1) qs.set('page', page)
  const qsKey = qs.toString()

  const [result, setResult] = useState({ key: null, data: null, offsetMs: 0, error: null })
  const loading = result.key !== qsKey
  const { data, offsetMs, error } = result

  useEffect(() => {
    api.get('/categories').then((d) => setCategories(d.items)).catch(() => {})
  }, [])

  useEffect(() => {
    let stale = false // ignore responses that arrive after a newer request started
    api
      .get(`/products?${qsKey}`)
      .then((d) => !stale && setResult({ key: qsKey, data: d, offsetMs: Date.parse(d.server_time) - Date.now(), error: null }))
      .catch((e) => !stale && setResult({ key: qsKey, data: null, offsetMs: 0, error: e.message }))
    return () => {
      stale = true
    }
  }, [qsKey])

  function update(changes) {
    setParams((prev) => {
      const next = new URLSearchParams(prev)
      for (const [k, v] of Object.entries(changes)) {
        if (v) next.set(k, v)
        else next.delete(k)
      }
      if (!('page' in changes)) next.delete('page') // any filter change goes back to page 1
      return next
    })
  }

  const applySearch = (term) => update(term ? { q: term, sort: '' } : { q: '' })

  // The box keeps what the user types; the search runs 400 ms after they stop typing, also when they clear it.
  const [text, setText] = useState(q)
  const [seenQ, setSeenQ] = useState(q)
  if (q !== seenQ) {
    setSeenQ(q)
    if (q !== text.trim()) setText(q)
  }
  const timer = useRef(null)
  useEffect(() => () => clearTimeout(timer.current), [])

  const onType = (e) => {
    const value = e.target.value
    setText(value)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => applySearch(value.trim()), 400)
  }

  const onSearch = (e) => {
    e.preventDefault()
    clearTimeout(timer.current)
    applySearch(text.trim())
  }

  return (
    <main className="mx-auto max-w-5xl px-4 py-6">
      <form onSubmit={onSearch} className="flex gap-2">
        <input
          name="q"
          value={text}
          onChange={onType}
          placeholder="Search by title, category, price or listing type…"
          aria-label="Search products"
          className={`${control} flex-1 py-2.5`}
        />
        <button type="submit" className="rounded-md bg-indigo-600 px-5 font-medium text-white hover:bg-indigo-700">
          Search
        </button>
      </form>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button
          onClick={() => update({ category: '' })}
          className={`rounded-full border px-3 py-1 text-sm ${!category ? 'border-indigo-600 bg-indigo-600 text-white' : 'border-gray-300 bg-white hover:bg-gray-50'}`}
        >
          All
        </button>
        {categories.map((c) => (
          <button
            key={c.id}
            onClick={() => update({ category: c.slug })}
            className={`rounded-full border px-3 py-1 text-sm ${category === c.slug ? 'border-indigo-600 bg-indigo-600 text-white' : 'border-gray-300 bg-white hover:bg-gray-50'}`}
          >
            {c.name} <span className="opacity-60">{c.product_count}</span>
          </button>
        ))}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-3">
        <select className={control} value={type} onChange={(e) => update({ type: e.target.value })} aria-label="Listing type">
          <option value="">All listings</option>
          <option value="fixed">Fixed price</option>
          <option value="auction">Auctions</option>
        </select>
        <select className={control} value={sort} onChange={(e) => update({ sort: e.target.value })} aria-label="Sort by">
          {q && <option value="relevance">Most relevant</option>}
          {SORTS.map(([v, label]) => (
            <option key={v} value={v}>
              {label}
            </option>
          ))}
        </select>
        {data && (
          <span className="ml-auto text-sm text-gray-500">
            {data.total} result{data.total === 1 ? '' : 's'}
          </span>
        )}
      </div>

      {error && <p className="mt-4 text-red-600">{error}</p>}

      <ul className={`mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 ${loading ? 'opacity-60' : ''}`}>
        {data?.items.map((p) => (
          <ProductCard key={p.id} product={p} offsetMs={offsetMs} />
        ))}
      </ul>

      {data && data.items.length === 0 && !loading && (
        <p className="mt-10 text-center text-gray-500">No products match your search.</p>
      )}

      {data && data.total_pages > 1 && (
        <nav className="mt-8 flex items-center justify-center gap-3 text-sm" aria-label="Pagination">
          <button disabled={page <= 1} onClick={() => update({ page: page - 1 })} className="rounded-md border border-gray-300 bg-white px-3 py-1.5 disabled:opacity-40">
            Previous
          </button>
          <span>
            Page {data.page} of {data.total_pages}
          </span>
          <button disabled={page >= data.total_pages} onClick={() => update({ page: page + 1 })} className="rounded-md border border-gray-300 bg-white px-3 py-1.5 disabled:opacity-40">
            Next
          </button>
        </nav>
      )}
    </main>
  )
}
