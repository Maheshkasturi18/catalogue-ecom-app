import { pool } from '../db/pool.js'
import * as cartQueries from '../queries/cart.js'
import { syncAuction } from './auctionService.js'
import { badRequest, conflict, notFound } from '../utils/errors.js'

export const MAX_QTY = 99

// Explains in words why a cart line cannot be bought right now (null when it can).
function problemFor(row) {
  if (row.available) return null
  if (row.product_status !== 'active') return 'This item is no longer available'
  if (row.purchase_type === 'buy_now') return 'Buy Now is no longer available (a bid was placed or the auction ended)'
  if (row.stock === 0) return 'Out of stock'
  return `Only ${row.stock} left in stock`
}

// Returns the cart with live prices, a problem message per unavailable line, and a total of the buyable lines.
export async function getCart(user) {
  const rows = await cartQueries.listCart(pool, user.id)
  return {
    items: rows.map((r) => ({
      product_id: r.product_id,
      title: r.title,
      image: r.image,
      listing_type: r.listing_type,
      purchase_type: r.purchase_type,
      qty: r.qty,
      stock: r.stock,
      unit_price: r.unit_price,
      line_total: r.line_total,
      available: r.available,
      problem: problemFor(r),
    })),
    total: rows[0]?.cart_total ?? '0.00',
    item_count: rows.reduce((n, r) => n + r.qty, 0),
  }
}

// Adds a fixed-price item (adding to its quantity) or a Buy-Now item (always quantity 1); plain auctions are refused.
export async function addItem(user, { product_id, qty }) {
  let p = await cartQueries.getProductForCart(pool, product_id)
  if (!p || p.status !== 'active') throw notFound('Product not found')

  if (p.listing_type === 'auction') {
    throw badRequest('Auctions cannot be added to the cart. Place a bid instead.', 'AUCTION_NOT_CARTABLE')
  }
  if (p.listing_type === 'auction_buynow') {
    await syncAuction(p.auction_id)
    p = await cartQueries.getProductForCart(pool, product_id)
    if (!p.buy_now_open) throw conflict('Buy Now is no longer available for this item', 'BUY_NOW_UNAVAILABLE')
    await cartQueries.upsertItem(pool, user.id, p.id, 1, 'buy_now')
    return getCart(user)
  }

  if (p.stock === 0) throw conflict(`${p.title} is out of stock`, 'OUT_OF_STOCK')
  const total = (await cartQueries.getQty(pool, user.id, p.id)) + qty
  if (total > p.stock) throw conflict(`Only ${p.stock} of ${p.title} available`, 'INSUFFICIENT_STOCK')
  await cartQueries.upsertItem(pool, user.id, p.id, total, 'fixed')
  return getCart(user)
}

// Sets the quantity of a fixed-price line already in the cart.
export async function setQty(user, productId, qty) {
  const p = await cartQueries.getProductForCart(pool, productId)
  if (!p || (await cartQueries.getQty(pool, user.id, productId)) === 0) throw notFound('That item is not in your cart')
  if (p.listing_type !== 'fixed') throw badRequest('Buy-Now items always have quantity 1', 'BAD_QUANTITY')
  if (qty > p.stock) throw conflict(`Only ${p.stock} of ${p.title} available`, 'INSUFFICIENT_STOCK')
  await cartQueries.upsertItem(pool, user.id, productId, qty, 'fixed')
  return getCart(user)
}

// Removes a line from the cart.
export async function removeItem(user, productId) {
  if (!(await cartQueries.removeItem(pool, user.id, productId))) throw notFound('That item is not in your cart')
  return getCart(user)
}
