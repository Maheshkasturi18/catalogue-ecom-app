import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { useCart } from '../context/CartContext'

/** "Add to cart" for fixed-price products. */
export function AddToCart({ product }) {
  const { user } = useAuth()
  const { add } = useCart()
  const [qty, setQty] = useState(1)
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)

  if (product.stock === 0) return <p className="font-medium text-red-600">Out of stock</p>
  if (!user)
    return (
      <p className="text-sm">
        <Link to="/login" className="font-medium text-indigo-600 hover:underline">Log in</Link> to add this to your cart.
      </p>
    )
  if (user.role !== 'buyer') return <p className="text-sm text-gray-600">Sellers and admins cannot buy listings.</p>

  async function onAdd() {
    setBusy(true)
    setMsg(null)
    try {
      await add(product.id, qty)
      setMsg({ ok: true, text: 'Added to your cart.' })
    } catch (e) {
      setMsg({ ok: false, text: e.message })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <label htmlFor="qty" className="text-sm text-gray-600">Qty</label>
        <input
          id="qty" type="number" min="1" max={Math.min(product.stock, 99)} value={qty}
          onChange={(e) => setQty(Math.max(1, Number(e.target.value) || 1))}
          className="w-20 rounded-md border border-gray-300 px-2 py-2 text-sm"
        />
        <button onClick={onAdd} disabled={busy} className="flex-1 rounded-md bg-indigo-600 px-4 py-2 font-medium text-white hover:bg-indigo-700 disabled:opacity-60">
          {busy ? 'Adding…' : 'Add to cart'}
        </button>
      </div>
      {msg && (
        <p role="status" className={`text-sm ${msg.ok ? 'text-emerald-700' : 'text-red-600'}`}>
          {msg.text} {msg.ok && <Link to="/cart" className="font-medium underline">View cart</Link>}
        </p>
      )}
    </div>
  )
}

/** "Buy Now" for an auction that still allows it (disappears live after the first bid). */
export function BuyNowButton({ auction }) {
  const { user } = useAuth()
  const { add } = useCart()
  const [msg, setMsg] = useState(null)
  if (!auction.buy_now_available || user?.role !== 'buyer') return null

  async function onClick() {
    setMsg(null)
    try {
      await add(auction.product_id, 1)
      setMsg({ ok: true, text: 'Buy Now added to your cart.' })
    } catch (e) {
      setMsg({ ok: false, text: e.message })
    }
  }
  return (
    <div className="space-y-1">
      <button onClick={onClick} className="w-full rounded-md border border-violet-600 px-4 py-2 font-medium text-violet-700 hover:bg-violet-50">
        Add Buy Now to cart
      </button>
      {msg && (
        <p role="status" className={`text-sm ${msg.ok ? 'text-emerald-700' : 'text-red-600'}`}>
          {msg.text} {msg.ok && <Link to="/cart" className="font-medium underline">View cart</Link>}
        </p>
      )}
    </div>
  )
}
