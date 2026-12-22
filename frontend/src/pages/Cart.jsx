import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api } from '../api'
import ListingBadge from '../components/ListingBadge'
import PaymentBox from '../components/PaymentBox'
import { useCart } from '../context/CartContext'
import { formatMoney } from '../utils/format'

export default function Cart() {
  const { cart, setQty, remove, refresh } = useCart()
  const navigate = useNavigate()
  const [error, setError] = useState(null)

  const act = (fn) => async () => {
    setError(null)
    try {
      await fn()
    } catch (e) {
      setError(e.message)
    }
  }
  const blocked = cart.items.some((i) => !i.available)

  async function pay(key, simulate) {
    try {
      const res = await api.post('/checkout', simulate ? { simulate_failure: true } : {}, { 'Idempotency-Key': key })
      await refresh()
      navigate(`/orders?placed=${res.order.id}`)
    } catch (e) {
      await refresh() // stock or Buy-Now may have changed: show the truth
      throw e
    }
  }

  return (
    <main className="mx-auto max-w-4xl px-4 py-6">
      <h1 className="text-2xl font-bold">Your cart</h1>
      {error && <p className="mt-3 text-red-600">{error}</p>}

      {cart.items.length === 0 ? (
        <p className="mt-6 text-gray-600">
          Your cart is empty. <Link to="/" className="text-indigo-600 hover:underline">Browse the catalogue</Link>
        </p>
      ) : (
        <div className="mt-4 grid gap-6 md:grid-cols-[1fr_280px]">
          <ul className="space-y-3">
            {cart.items.map((i) => (
              <li key={i.product_id} className={`flex gap-3 rounded-lg border bg-white p-3 ${i.available ? 'border-gray-200' : 'border-red-300'}`}>
                <img src={i.image} alt="" className="h-20 w-24 rounded object-cover" />
                <div className="min-w-0 flex-1">
                  <Link to={`/products/${i.product_id}`} className="font-medium hover:underline">{i.title}</Link>
                  <div className="mt-0.5 flex items-center gap-2 text-sm text-gray-600">
                    {i.purchase_type === 'buy_now' && <ListingBadge type="auction_buynow" />}
                    {formatMoney(i.unit_price)}{i.purchase_type === 'fixed' && ` × ${i.qty}`}
                  </div>
                  {i.problem && <p className="mt-1 text-sm font-medium text-red-600">{i.problem}</p>}
                  <div className="mt-2 flex items-center gap-3 text-sm">
                    {i.purchase_type === 'fixed' && (
                      <span className="inline-flex items-center rounded border border-gray-300">
                        <button aria-label="Decrease quantity" disabled={i.qty <= 1} onClick={act(() => setQty(i.product_id, i.qty - 1))} className="px-2 py-0.5 disabled:opacity-40">−</button>
                        <span className="px-2">{i.qty}</span>
                        <button aria-label="Increase quantity" disabled={i.qty >= i.stock} onClick={act(() => setQty(i.product_id, i.qty + 1))} className="px-2 py-0.5 disabled:opacity-40">+</button>
                      </span>
                    )}
                    <button onClick={act(() => remove(i.product_id))} className="text-red-600 hover:underline">Remove</button>
                  </div>
                </div>
                <p className="font-semibold">{formatMoney(i.line_total)}</p>
              </li>
            ))}
          </ul>

          <aside className="h-fit space-y-3 rounded-lg border border-gray-200 bg-white p-4">
            <div className="flex items-baseline justify-between">
              <span className="text-gray-600">Total</span>
              <span className="text-2xl font-bold" data-testid="cart-total">{formatMoney(cart.total)}</span>
            </div>
            {blocked && <p className="text-sm text-red-600">Remove the unavailable items to continue.</p>}
            <PaymentBox amount={cart.total} label="Pay" disabled={blocked} onPaid={pay} />
          </aside>
        </div>
      )}
    </main>
  )
}
