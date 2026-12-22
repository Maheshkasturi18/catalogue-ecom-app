import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { api } from '../api'
import { useAuth } from './AuthContext'

const CartContext = createContext(null)
const EMPTY = { items: [], total: '0.00', item_count: 0 }

export function CartProvider({ children }) {
  const { user } = useAuth()
  const isBuyer = user?.role === 'buyer'
  const [state, setState] = useState(EMPTY)

  const refresh = useCallback(async () => {
    try {
      setState(await api.get('/cart'))
    } catch {
      /* not logged in or offline: keep what we have */
    }
  }, [])

  // Load the cart when a buyer is logged in. Other users simply see an empty cart (derived below).
  useEffect(() => {
    if (!isBuyer) return
    let stale = false
    api.get('/cart').then((d) => !stale && setState(d)).catch(() => {})
    return () => {
      stale = true
    }
  }, [isBuyer, user?.id])

  const add = useCallback(async (productId, qty = 1) => {
    const next = await api.post('/cart/items', { product_id: productId, qty })
    setState(next)
    return next
  }, [])
  const setQty = useCallback(async (productId, qty) => setState(await api.patch(`/cart/items/${productId}`, { qty })), [])
  const remove = useCallback(async (productId) => setState(await api.del(`/cart/items/${productId}`)), [])

  const cart = isBuyer ? state : EMPTY
  const value = useMemo(() => ({ cart, add, setQty, remove, refresh }), [cart, add, setQty, remove, refresh])
  return <CartContext.Provider value={value}>{children}</CartContext.Provider>
}

// eslint-disable-next-line react-refresh/only-export-components
export const useCart = () => useContext(CartContext)
