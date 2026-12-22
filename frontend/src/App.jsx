import { useEffect, useState } from 'react'
import { getHealth, getProducts, searchProducts } from './api'

export default function App() {
  const [health, setHealth] = useState(null)
  const [products, setProducts] = useState([])
  const [query, setQuery] = useState('')
  const [error, setError] = useState(null)

  useEffect(() => {
    getHealth().then(setHealth).catch((e) => setError(e.message))
    getProducts().then(setProducts).catch((e) => setError(e.message))
  }, [])

  async function onSearch(e) {
    e.preventDefault()
    setError(null)
    try {
      setProducts(query.trim() ? await searchProducts(query) : await getProducts())
    } catch (err) {
      setError(err.message)
    }
  }

  return (
    <main className="mx-auto max-w-5xl px-4 py-8 text-left">
      <h1 className="text-3xl font-bold tracking-tight text-gray-900">Catalogue</h1>
      <p className="mt-1 text-sm text-gray-500">
        API: {health ? `ok (db: ${health.db})` : 'checking…'}
      </p>

      <form onSubmit={onSearch} className="mt-4 mb-6 flex gap-2">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search products (semantic)…"
          className="flex-1 rounded-md border border-gray-300 px-3 py-2 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200"
        />
        <button
          type="submit"
          className="rounded-md bg-indigo-600 px-4 py-2 font-medium text-white hover:bg-indigo-700"
        >
          Search
        </button>
      </form>

      {error && <p className="mb-4 text-red-600">{error}</p>}

      <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {products.map((p) => (
          <li key={p.id} className="rounded-lg border border-gray-200 p-4 shadow-sm">
            <h3 className="font-semibold text-gray-900">{p.name}</h3>
            <p className="mt-1 text-sm text-gray-600">{p.description}</p>
            <strong className="mt-3 block text-indigo-600">
              ${Number(p.price).toFixed(2)}
            </strong>
          </li>
        ))}
      </ul>
      {products.length === 0 && !error && <p className="text-gray-500">No products yet.</p>}
    </main>
  )
}
