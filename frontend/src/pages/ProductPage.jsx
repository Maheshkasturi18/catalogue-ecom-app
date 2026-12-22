import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { api } from '../api'
import ListingBadge from '../components/ListingBadge'
import PriceBlock from '../components/PriceBlock'
import { formatDateTime, formatMoney } from '../utils/format'

export default function ProductPage() {
  const { id } = useParams()
  return <ProductDetail key={id} id={id} /> // new id = fresh state
}

function ProductDetail({ id }) {
  const [product, setProduct] = useState(null)
  const [offsetMs, setOffsetMs] = useState(0)
  const [error, setError] = useState(null)
  const [active, setActive] = useState(0)

  useEffect(() => {
    let stale = false
    api
      .get(`/products/${id}`)
      .then((d) => {
        if (stale) return
        setProduct(d)
        setOffsetMs(Date.parse(d.server_time) - Date.now())
      })
      .catch((e) => !stale && setError(e.status === 404 ? 'This product was not found.' : e.message))
    return () => {
      stale = true
    }
  }, [id])

  if (error)
    return (
      <main className="mx-auto max-w-5xl px-4 py-10">
        <p className="text-red-600">{error}</p>
        <Link to="/" className="mt-3 inline-block text-indigo-600 hover:underline">
          Back to catalogue
        </Link>
      </main>
    )
  if (!product) return <main className="mx-auto max-w-5xl px-4 py-10 text-gray-500">Loading…</main>

  const { auction } = product
  return (
    <main className="mx-auto max-w-5xl px-4 py-6">
      <Link to="/" className="text-sm text-indigo-600 hover:underline">
        ← Back to catalogue
      </Link>

      <div className="mt-4 grid gap-8 md:grid-cols-2">
        <section>
          <img src={product.images[active]} alt={product.title} className="aspect-[4/3] w-full rounded-lg bg-gray-100 object-cover" />
          {product.images.length > 1 && (
            <div className="mt-3 flex gap-2">
              {product.images.map((src, i) => (
                <button
                  key={src}
                  onClick={() => setActive(i)}
                  aria-label={`Show image ${i + 1}`}
                  className={`overflow-hidden rounded-md border-2 ${i === active ? 'border-indigo-600' : 'border-transparent'}`}
                >
                  <img src={src} alt="" className="h-16 w-20 object-cover" />
                </button>
              ))}
            </div>
          )}
        </section>

        <section className="space-y-4">
          <div className="flex items-center gap-2">
            <ListingBadge type={product.listing_type} />
            <span className="text-sm text-gray-500">{product.category}</span>
          </div>
          <h1 className="text-2xl font-bold leading-tight">{product.title}</h1>

          <div className="rounded-lg border border-gray-200 bg-white p-4">
            <PriceBlock product={product} offsetMs={offsetMs} large />
            {auction && (
              <dl className="mt-3 space-y-1 border-t border-gray-100 pt-3 text-sm text-gray-600">
                <div className="flex justify-between">
                  <dt>Minimum next bid</dt>
                  <dd className="font-medium text-gray-900">{formatMoney(auction.next_min_bid)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt>Bid increment</dt>
                  <dd>{formatMoney(auction.min_increment)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt>{auction.status === 'scheduled' ? 'Starts' : 'Ends'}</dt>
                  <dd>{formatDateTime(auction.status === 'scheduled' ? auction.start_time : auction.end_time)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt>Reserve</dt>
                  <dd>{auction.reserve_met ? 'Met' : 'Not met yet'}</dd>
                </div>
              </dl>
            )}
          </div>

          <p className="text-sm text-gray-500">Sold by {product.seller_name}</p>

          <div>
            <h2 className="mb-1 font-semibold">Description</h2>
            <p className="leading-relaxed text-gray-700">{product.description}</p>
          </div>

          <div>
            <h2 className="mb-1 font-semibold">Specifications</h2>
            <table className="w-full text-sm">
              <tbody>
                {Object.entries(product.specs).map(([k, v]) => (
                  <tr key={k} className="border-b border-gray-100">
                    <th className="w-2/5 py-1.5 pr-3 text-left font-medium text-gray-500">{k}</th>
                    <td className="py-1.5">{v}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </main>
  )
}
