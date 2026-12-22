import { useEffect, useState } from 'react'
import { api } from '../api'
import ProductCard from './ProductCard'

/** "You might also like": nearest products by meaning (pgvector), with a same-category fallback. */
export default function SimilarItems({ productId }) {
  const [data, setData] = useState(null)

  useEffect(() => {
    let stale = false
    api
      .get(`/products/${productId}/similar`)
      .then((d) => !stale && setData({ ...d, offsetMs: d.items[0] ? Date.parse(d.items[0].server_time) - Date.now() : 0 }))
      .catch(() => {})
    return () => {
      stale = true
    }
  }, [productId])

  if (!data || data.items.length === 0) return null
  return (
    <section className="mt-10" aria-labelledby="similar-heading">
      <h2 id="similar-heading" className="mb-3 text-xl font-semibold">You might also like</h2>
      <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {data.items.map((p) => (
          <ProductCard key={p.id} product={p} offsetMs={data.offsetMs} />
        ))}
      </ul>
      {data.method !== 'embedding' && (
        <p className="mt-2 text-xs text-gray-400">Some suggestions are from the same category (semantic matching needs product embeddings).</p>
      )}
    </section>
  )
}
