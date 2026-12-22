import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { getAuctionRow, getBidRows, pool, setEnd } from './helpers/db.js'
import { createAuction } from './helpers/factories.js'
import { startServer } from './helpers/server.js'
import { openStream } from './helpers/sse.js'
import { addToCart, checkout, setupShop } from './helpers/shop.js'
import { bid } from './helpers/world.js'

let srv, shop, a, b
beforeAll(async () => {
  srv = await startServer()
})
afterAll(async () => {
  await srv.close()
  await pool.end()
})
beforeEach(async () => {
  shop = await setupShop(srv.url, 3)
  ;[{ agent: a }, { agent: b }] = shop.people
})

const buyNowAuction = (over = {}) =>
  createAuction({ seller: shop.seller, categoryId: shop.categoryId, startingPrice: '1000', increment: '100', buyNow: '9000', title: 'Buy-now item', ...over })
const paidOrders = async () => (await pool.query(`SELECT count(*)::int n FROM orders WHERE status = 'paid'`)).rows[0].n

describe('Buy-Now', () => {
  it('ends the auction in the buyer\'s favour, creates a paid order at the Buy-Now price, and blocks later bids', async () => {
    const { productId, auctionId } = await buyNowAuction()
    await addToCart(a, productId)

    const res = await checkout(a)
    expect(res.status).toBe(201)
    expect(res.body.order).toMatchObject({ status: 'paid', total: '9000.00' })
    expect(res.body.order.items[0]).toMatchObject({ purchase_type: 'buy_now', unit_price: '9000.00', quantity: 1 })

    const row = await getAuctionRow(auctionId)
    expect(row.status).toBe('closed_sold')
    expect(row.winner_id).toBe(shop.people[0].user.id)
    expect((await pool.query('SELECT stock FROM products WHERE id = $1', [productId])).rows[0].stock).toBe(0)

    const late = await bid(b, auctionId, '2000')
    expect(late.status).toBe(409)
    expect(late.body.error.code).toBe('AUCTION_ENDED')
    expect(await getBidRows(auctionId)).toHaveLength(0)
  })

  it('tells watchers the auction is over immediately (SSE closed event)', async () => {
    const { productId, auctionId } = await buyNowAuction()
    const stream = await openStream(`${srv.url}/api/auctions/${auctionId}/stream`)
    try {
      await addToCart(a, productId)
      await checkout(a)
      const event = await stream.waitFor('closed')
      expect(event.data.auction.status).toBe('closed_sold')
    } finally {
      stream.close()
    }
  })

  it('is refused once a bid exists: clear message, auction and bids untouched, cart item flagged', async () => {
    const { productId, auctionId } = await buyNowAuction()
    await addToCart(a, productId) // added while still available
    await bid(b, auctionId, '1000')

    const cart = (await a.get('/api/cart')).body
    expect(cart.items[0].available).toBe(false)
    expect(cart.items[0].problem).toMatch(/Buy Now is no longer available/)
    expect(cart.total).toBe('0.00')

    const res = await checkout(a)
    expect(res.status).toBe(409)
    expect(res.body.error.code).toBe('BUY_NOW_UNAVAILABLE')
    expect(res.body.error.message).toMatch(/received a bid/)
    expect((await getAuctionRow(auctionId)).status).toBe('open')
    expect(await paidOrders()).toBe(0)
    expect((await addToCart(a, productId)).status).toBe(409) // and it cannot be added again
  })

  it('is refused after the auction has ended', async () => {
    const { productId, auctionId } = await buyNowAuction()
    await addToCart(a, productId)
    await setEnd(auctionId, '-1 second')
    const res = await checkout(a)
    expect(res.status).toBe(409)
    expect(res.body.error.message).toMatch(/already ended/)
    expect(await paidOrders()).toBe(0)
  })

  it('two buyers press Buy Now at the same moment: exactly one gets it', async () => {
    const { productId, auctionId } = await buyNowAuction()
    await addToCart(a, productId)
    await addToCart(b, productId)
    const results = await Promise.all([checkout(a), checkout(b)])
    expect(results.map((r) => r.status).sort()).toEqual([201, 409])
    expect(await paidOrders()).toBe(1)
    const row = await getAuctionRow(auctionId)
    expect([shop.people[0].user.id, shop.people[1].user.id]).toContain(row.winner_id)
  })

  it('Buy Now racing a bid: exactly one of them wins, and the state is consistent', async () => {
    for (let round = 0; round < 5; round++) {
      shop = await setupShop(srv.url, 3)
      ;[{ agent: a }, { agent: b }] = shop.people
      const { productId, auctionId } = await buyNowAuction()
      await addToCart(a, productId)
      const [buy, offer] = await Promise.all([checkout(a), bid(b, auctionId, '1000')])
      const bids = await getBidRows(auctionId)
      if (buy.status === 201) {
        expect(offer.status).toBe(409) // the bid arrived after the auction was closed
        expect(bids).toHaveLength(0)
        expect(await paidOrders()).toBe(1)
      } else {
        expect(buy.status).toBe(409) // the bid landed first, Buy Now is gone
        expect(offer.status).toBe(201)
        expect(bids).toHaveLength(1)
        expect(await paidOrders()).toBe(0)
      }
    }
  })

  it('a declined payment leaves the auction open and bidding possible', async () => {
    const { productId, auctionId } = await buyNowAuction()
    await addToCart(a, productId)
    const res = await checkout(a, { simulateFailure: true })
    expect(res.status).toBe(402)
    const row = await getAuctionRow(auctionId)
    expect(row.status).toBe('open')
    expect(row.winner_id).toBeNull()
    expect((await pool.query('SELECT stock FROM products WHERE id = $1', [productId])).rows[0].stock).toBe(1)
    expect((await bid(b, auctionId, '1000')).status).toBe(201)
  })

  it('a Buy-Now and a fixed item can be bought together in one order', async () => {
    const { productId } = await buyNowAuction()
    const { createFixedProduct } = await import('./helpers/factories.js')
    const mug = await createFixedProduct({ seller: shop.seller, categoryId: shop.categoryId, title: 'Mug', price: '120', stock: 4 })
    await addToCart(a, productId)
    await addToCart(a, mug.productId, 2)
    const res = await checkout(a)
    expect(res.status).toBe(201)
    expect(res.body.order.total).toBe('9240.00')
    expect(res.body.order.items.map((i) => i.purchase_type).sort()).toEqual(['buy_now', 'fixed'])
  })
})
