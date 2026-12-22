import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { setEmailSink } from '../src/services/notificationService.js'
import { pool } from './helpers/db.js'
import { createFixedProduct } from './helpers/factories.js'
import { startServer } from './helpers/server.js'
import { addToCart, checkout, setupShop } from './helpers/shop.js'

let srv, shop, a
const emails = []
beforeAll(async () => {
  srv = await startServer()
  setEmailSink((m) => emails.push(m))
})
afterAll(async () => {
  await srv.close()
  await pool.end()
})
beforeEach(async () => {
  emails.length = 0
  shop = await setupShop(srv.url, 6)
  a = shop.people[0].agent
})

const fixed = (over = {}) => createFixedProduct({ seller: shop.seller, categoryId: shop.categoryId, ...over })
const stockOf = async (id) => (await pool.query('SELECT stock FROM products WHERE id = $1', [id])).rows[0].stock
const orderCount = async (status) =>
  (await pool.query(status ? 'SELECT count(*)::int n FROM orders WHERE status = $1' : 'SELECT count(*)::int n FROM orders', status ? [status] : [])).rows[0].n

describe('successful checkout', () => {
  it('creates a paid order, takes stock, snapshots prices and empties the cart', async () => {
    const lamp = await fixed({ title: 'Lamp', price: '799.50', stock: 5 })
    const mug = await fixed({ title: 'Mug', price: '120', stock: 10 })
    await addToCart(a, lamp.productId, 2)
    await addToCart(a, mug.productId, 3)

    const res = await checkout(a)
    expect(res.status).toBe(201)
    expect(res.body.order.status).toBe('paid')
    expect(res.body.order.total).toBe('1959.00') // 2 x 799.50 + 3 x 120, exact
    expect(res.body.order.items.map((i) => [i.title, i.quantity, i.unit_price])).toEqual([
      ['Lamp', 2, '799.50'],
      ['Mug', 3, '120.00'],
    ])
    expect(await stockOf(lamp.productId)).toBe(3)
    expect(await stockOf(mug.productId)).toBe(7)
    expect((await a.get('/api/cart')).body.items).toHaveLength(0)
  })

  it('keeps the price paid even if the catalogue price changes later', async () => {
    const { productId } = await fixed({ price: '100', stock: 5 })
    await addToCart(a, productId)
    const { body } = await checkout(a)
    await pool.query('UPDATE products SET price = 999 WHERE id = $1', [productId])
    const order = (await a.get(`/api/orders/${body.order.id}`)).body.order
    expect(order.items[0].unit_price).toBe('100.00')
    expect(order.total).toBe('100.00')
  })

  it('charges the price at checkout time if it changed after the item was added', async () => {
    const { productId } = await fixed({ price: '100', stock: 5 })
    await addToCart(a, productId)
    await pool.query('UPDATE products SET price = 130 WHERE id = $1', [productId])
    expect((await checkout(a)).body.order.total).toBe('130.00')
  })

  it('"sends" a confirmation email (to the console in dev, captured here)', async () => {
    const { productId } = await fixed({ title: 'Lamp', price: '100' })
    await addToCart(a, productId)
    await checkout(a)
    expect(emails).toHaveLength(1)
    expect(emails[0]).toMatchObject({ to: shop.people[0].user.email })
    expect(emails[0].subject).toMatch(/confirmed/)
  })

  it('rejects an empty cart', async () => {
    const res = await checkout(a)
    expect(res.status).toBe(400)
    expect(res.body.error.code).toBe('CART_EMPTY')
  })
})

describe('stock safety (no overselling)', () => {
  it('stock 1, five buyers check out at the same moment: exactly one order, stock never negative', async () => {
    const { productId } = await fixed({ stock: 1 })
    for (const p of shop.people.slice(0, 5)) await addToCart(p.agent, productId)

    const results = await Promise.all(shop.people.slice(0, 5).map((p) => checkout(p.agent)))
    expect(results.filter((r) => r.status === 201)).toHaveLength(1)
    expect(results.filter((r) => r.status === 409)).toHaveLength(4)
    for (const r of results.filter((r) => r.status === 409)) expect(r.body.error.code).toBe('OUT_OF_STOCK')
    expect(await orderCount('paid')).toBe(1)
    expect(await stockOf(productId)).toBe(0)
  })

  it('stock 5, ten buyers want 1 each: exactly 5 succeed', async () => {
    const { productId } = await fixed({ stock: 5 })
    const more = (await import('./helpers/setupMore.js')).default
    const buyers = await more(srv.url, 10)
    for (const b of buyers) await addToCart(b, productId)
    const results = await Promise.all(buyers.map((b) => checkout(b)))
    expect(results.filter((r) => r.status === 201)).toHaveLength(5)
    expect(await stockOf(productId)).toBe(0)
    expect(await orderCount('paid')).toBe(5)
  })

  it('a buyer asking for more than remains gets a clear message and nothing changes', async () => {
    const { productId } = await fixed({ title: 'Rare', stock: 3 })
    await addToCart(a, productId, 3)
    await pool.query('UPDATE products SET stock = 2 WHERE id = $1', [productId]) // someone else bought one
    const res = await checkout(a)
    expect(res.status).toBe(409)
    expect(res.body.error.message).toBe('Only 2 of Rare left')
    expect(await stockOf(productId)).toBe(2)
    expect(await orderCount()).toBe(0)
  })

  it('is all-or-nothing: if the second item is unavailable, the first item\'s stock is not taken', async () => {
    const ok = await fixed({ title: 'Plenty', stock: 10 })
    const scarce = await fixed({ title: 'Scarce', stock: 1 })
    await addToCart(a, ok.productId, 2)
    await addToCart(a, scarce.productId)
    await pool.query('UPDATE products SET stock = 0 WHERE id = $1', [scarce.productId])
    const res = await checkout(a)
    expect(res.status).toBe(409)
    expect(await stockOf(ok.productId)).toBe(10) // rolled back
    expect(await orderCount()).toBe(0)
    expect((await a.get('/api/cart')).body.items).toHaveLength(2) // cart kept
  })

  it('the database refuses negative stock even if the application were wrong', async () => {
    const { productId } = await fixed({ stock: 1 })
    await expect(pool.query('UPDATE products SET stock = stock - 2 WHERE id = $1', [productId])).rejects.toMatchObject({ code: '23514' })
  })

  it('two buyers with overlapping multi-item carts in opposite order do not deadlock', async () => {
    const x = await fixed({ title: 'X', stock: 10 })
    const y = await fixed({ title: 'Y', stock: 10 })
    await addToCart(shop.people[0].agent, x.productId)
    await addToCart(shop.people[0].agent, y.productId)
    await addToCart(shop.people[1].agent, y.productId)
    await addToCart(shop.people[1].agent, x.productId)
    const results = await Promise.all([checkout(shop.people[0].agent), checkout(shop.people[1].agent)])
    expect(results.map((r) => r.status)).toEqual([201, 201])
  })
})

describe('payment failure', () => {
  it('rolls everything back, records a failed order, keeps the cart, and a retry can succeed', async () => {
    const { productId } = await fixed({ price: '300', stock: 4 })
    await addToCart(a, productId, 2)

    const declined = await checkout(a, { simulateFailure: true })
    expect(declined.status).toBe(402)
    expect(declined.body.error.code).toBe('PAYMENT_DECLINED')
    expect(await stockOf(productId)).toBe(4) // stock restored
    const failed = (await a.get('/api/orders')).body.items
    expect(failed).toHaveLength(1)
    expect(failed[0]).toMatchObject({ status: 'failed', total: '600.00' })
    expect((await a.get('/api/cart')).body.items).toHaveLength(1)

    const retry = await checkout(a) // a new attempt (new key)
    expect(retry.status).toBe(201)
    expect(await stockOf(productId)).toBe(2)
    expect(await orderCount('paid')).toBe(1)
  })

  it('repeating a declined attempt with the same key returns the same decline, not a new order', async () => {
    const { productId } = await fixed({ stock: 4 })
    await addToCart(a, productId)
    const key = randomUUID()
    const first = await checkout(a, { key, simulateFailure: true })
    const again = await checkout(a, { key })
    expect(first.status).toBe(402)
    expect(again.status).toBe(402)
    expect(again.body.error.details.order_id).toBe(first.body.error.details.order_id)
    expect(await orderCount()).toBe(1)
  })
})

describe('idempotency (no double charge)', () => {
  it('the same key twice, one after the other: one order, stock taken once', async () => {
    const { productId } = await fixed({ stock: 5 })
    await addToCart(a, productId)
    const key = randomUUID()
    const first = await checkout(a, { key })
    const second = await checkout(a, { key })
    expect(first.status).toBe(201)
    expect(second.status).toBe(200)
    expect(second.body.replayed).toBe(true)
    expect(second.body.order.id).toBe(first.body.order.id)
    expect(await stockOf(productId)).toBe(4)
    expect(await orderCount()).toBe(1)
  })

  it('a double-click (two simultaneous requests, same key): one order, stock taken once', async () => {
    const { productId } = await fixed({ stock: 5 })
    await addToCart(a, productId)
    const key = randomUUID()
    const results = await Promise.all([checkout(a, { key }), checkout(a, { key })])
    expect(results.map((r) => r.status).sort()).toEqual([200, 201])
    expect(await stockOf(productId)).toBe(4)
    expect(await orderCount()).toBe(1)
  })

  it('two simultaneous requests with DIFFERENT keys still buy the cart once', async () => {
    const { productId } = await fixed({ stock: 5 })
    await addToCart(a, productId)
    const results = await Promise.all([checkout(a), checkout(a)])
    expect(results.map((r) => r.status).sort()).toEqual([201, 400]) // the second finds an empty cart
    expect(await stockOf(productId)).toBe(4)
  })
})

describe('orders', () => {
  it('lists only my orders and hides other people\'s with 404', async () => {
    const { productId } = await fixed({ stock: 5 })
    await addToCart(a, productId)
    const { body } = await checkout(a)
    expect((await a.get('/api/orders')).body.items).toHaveLength(1)
    const other = shop.people[1].agent
    expect((await other.get('/api/orders')).body.items).toHaveLength(0)
    expect((await other.get(`/api/orders/${body.order.id}`)).status).toBe(404)
    expect((await a.get(`/api/orders/${body.order.id}`)).status).toBe(200)
  })
})
