import request from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { pool } from './helpers/db.js'
import { createAuction, createFixedProduct } from './helpers/factories.js'
import { startServer } from './helpers/server.js'
import { addToCart, setupShop } from './helpers/shop.js'

let srv, shop, agent
beforeAll(async () => {
  srv = await startServer()
})
afterAll(async () => {
  await srv.close()
  await pool.end()
})
beforeEach(async () => {
  shop = await setupShop(srv.url, 2)
  agent = shop.people[0].agent
})

const fixed = (over = {}) => createFixedProduct({ seller: shop.seller, categoryId: shop.categoryId, ...over })

describe('cart', () => {
  it('adds a fixed-price item and accumulates quantity', async () => {
    const { productId } = await fixed({ price: '250', stock: 10 })
    await addToCart(agent, productId, 2)
    const res = await addToCart(agent, productId, 3)
    expect(res.status).toBe(201)
    expect(res.body.items).toHaveLength(1)
    expect(res.body.items[0]).toMatchObject({ qty: 5, unit_price: '250.00', line_total: '1250.00', available: true, problem: null })
    expect(res.body.total).toBe('1250.00')
    expect(res.body.item_count).toBe(5)
  })

  it('does not let the cart exceed the stock, or take an out-of-stock item', async () => {
    const { productId } = await fixed({ stock: 3 })
    expect((await addToCart(agent, productId, 4)).status).toBe(409)
    await addToCart(agent, productId, 2)
    const over = await addToCart(agent, productId, 2) // 2 + 2 > 3
    expect(over.status).toBe(409)
    expect(over.body.error.code).toBe('INSUFFICIENT_STOCK')
    const none = await fixed({ title: 'Sold out', stock: 0 })
    const res = await addToCart(agent, none.productId)
    expect(res.status).toBe(409)
    expect(res.body.error.code).toBe('OUT_OF_STOCK')
  })

  it('refuses a pure auction (you bid on those)', async () => {
    const { productId } = await createAuction({ seller: shop.seller, categoryId: shop.categoryId })
    const res = await addToCart(agent, productId)
    expect(res.status).toBe(400)
    expect(res.body.error.code).toBe('AUCTION_NOT_CARTABLE')
  })

  it('accepts a Buy-Now auction as a single Buy-Now line, at the Buy-Now price', async () => {
    const { productId } = await createAuction({ seller: shop.seller, categoryId: shop.categoryId, buyNow: '9000' })
    const res = await addToCart(agent, productId, 5) // quantity is ignored: one item
    expect(res.status).toBe(201)
    expect(res.body.items[0]).toMatchObject({ purchase_type: 'buy_now', qty: 1, unit_price: '9000.00', available: true })
  })

  it('rejects unknown and archived products', async () => {
    expect((await addToCart(agent, 999999)).status).toBe(404)
    const { productId } = await fixed({ status: 'archived' })
    expect((await addToCart(agent, productId)).status).toBe(404)
  })

  it('validates quantity', async () => {
    const { productId } = await fixed()
    for (const qty of [0, -1, 1.5, 100, 'x']) expect((await agent.post('/api/cart/items').send({ product_id: productId, qty })).status).toBe(400)
  })

  it('requires a logged-in buyer (anonymous: 401, seller/admin: 403)', async () => {
    expect((await request(srv.url).get('/api/cart')).status).toBe(401)
    expect((await shop.sellerAgent.get('/api/cart')).status).toBe(403)
    expect((await request(srv.url).get('/api/nope-not-a-route')).status).toBe(404) // the shared /api router must not swallow unknown URLs
  })

  it('shows the CURRENT price, not the price at the time it was added', async () => {
    const { productId } = await fixed({ price: '100' })
    await addToCart(agent, productId)
    await pool.query('UPDATE products SET price = 120 WHERE id = $1', [productId])
    const cart = (await agent.get('/api/cart')).body
    expect(cart.items[0].unit_price).toBe('120.00')
    expect(cart.total).toBe('120.00')
  })

  it('adds decimal prices exactly (0.10 + 0.20 = 0.30)', async () => {
    const a = await fixed({ title: 'A', price: '0.10' })
    const b = await fixed({ title: 'B', price: '0.20' })
    await addToCart(agent, a.productId)
    await addToCart(agent, b.productId)
    expect((await agent.get('/api/cart')).body.total).toBe('0.30')
  })

  it('flags items that stopped being available and leaves them out of the total', async () => {
    const a = await fixed({ title: 'Fine', price: '100', stock: 5 })
    const b = await fixed({ title: 'Going', price: '50', stock: 5 })
    await addToCart(agent, a.productId)
    await addToCart(agent, b.productId, 2)
    await pool.query('UPDATE products SET stock = 1 WHERE id = $1', [b.productId])
    const cart = (await agent.get('/api/cart')).body
    const going = cart.items.find((i) => i.title === 'Going')
    expect(going.available).toBe(false)
    expect(going.problem).toMatch(/Only 1 left/)
    expect(cart.total).toBe('100.00')
  })

  it('updates and removes items', async () => {
    const { productId } = await fixed({ price: '10', stock: 4 })
    await addToCart(agent, productId)
    expect((await agent.patch(`/api/cart/items/${productId}`).send({ qty: 4 })).body.items[0].qty).toBe(4)
    expect((await agent.patch(`/api/cart/items/${productId}`).send({ qty: 5 })).status).toBe(409)
    expect((await agent.delete(`/api/cart/items/${productId}`)).body.items).toHaveLength(0)
    expect((await agent.delete(`/api/cart/items/${productId}`)).status).toBe(404)
  })

  it('keeps each buyer\'s cart private', async () => {
    const other = shop.people[1].agent
    const { productId } = await fixed()
    await addToCart(agent, productId)
    expect((await other.get('/api/cart')).body.items).toHaveLength(0)
  })
})
