import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { runDueTransitions } from '../src/services/auctionService.js'
import { setEmailSink } from '../src/services/notificationService.js'
import { pool, setEnd } from './helpers/db.js'
import { createAuction } from './helpers/factories.js'
import { startServer } from './helpers/server.js'
import { payWin, setupShop } from './helpers/shop.js'
import { bid } from './helpers/world.js'

let srv, shop, a, b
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
  shop = await setupShop(srv.url, 3)
  ;[{ agent: a }, { agent: b }] = shop.people
})

/** An auction that `a` wins at 1500 (b bid 1000 first), already closed. */
async function wonAuction(over = {}) {
  const { auctionId, productId } = await createAuction({ seller: shop.seller, categoryId: shop.categoryId, title: 'Won item', ...over })
  await bid(b, auctionId, '1000')
  await bid(a, auctionId, '1500')
  await setEnd(auctionId, '-1 second')
  await runDueTransitions()
  return { auctionId, productId }
}

describe('My wins', () => {
  it('lists an auction the buyer won, with the winning amount and unpaid status', async () => {
    const { auctionId } = await wonAuction()
    const wins = (await a.get('/api/me/wins')).body.items
    expect(wins).toHaveLength(1)
    expect(wins[0]).toMatchObject({ auction_id: auctionId, title: 'Won item', amount: '1500.00', paid: false })
    expect((await b.get('/api/me/wins')).body.items).toHaveLength(0) // the loser sees nothing
  })

  it('does not list auctions that ended unsold (reserve not met) or are still running', async () => {
    await wonAuction({ reserve: '5000', title: 'Reserve not met' })
    const live = await createAuction({ seller: shop.seller, categoryId: shop.categoryId, title: 'Still running' })
    await bid(a, live.auctionId, '1000')
    expect((await a.get('/api/me/wins')).body.items).toHaveLength(0)
  })

  it('"sends" the winner an email when the auction closes', async () => {
    await wonAuction()
    const mail = emails.find((m) => m.subject.startsWith('You won'))
    expect(mail).toBeDefined()
    expect(mail.to).toBe(shop.people[0].user.email)
    expect(mail.body).toMatch(/1,500/)
  })
})

describe('Pay Now', () => {
  it('creates a paid order at the winning price and marks the win as paid', async () => {
    const { auctionId } = await wonAuction()
    const res = await payWin(a, auctionId)
    expect(res.status).toBe(201)
    expect(res.body.order).toMatchObject({ status: 'paid', total: '1500.00', auction_id: auctionId })
    expect(res.body.order.items[0]).toMatchObject({ purchase_type: 'auction_win', unit_price: '1500.00' })
    expect((await a.get('/api/me/wins')).body.items[0].paid).toBe(true)
    expect((await a.get('/api/orders')).body.items).toHaveLength(1)
  })

  it('cannot be paid twice, even by simultaneous requests with different keys', async () => {
    const { auctionId } = await wonAuction()
    const results = await Promise.all([payWin(a, auctionId), payWin(a, auctionId), payWin(a, auctionId)])
    expect(results.filter((r) => r.status === 201)).toHaveLength(1)
    expect(results.filter((r) => r.status === 409).every((r) => r.body.error.code === 'ALREADY_PAID')).toBe(true)
    expect((await pool.query(`SELECT count(*)::int n FROM orders WHERE status = 'paid'`)).rows[0].n).toBe(1)
  })

  it('the same key returns the first result instead of paying again', async () => {
    const { auctionId } = await wonAuction()
    const key = randomUUID()
    const first = await payWin(a, auctionId, { key })
    const again = await payWin(a, auctionId, { key })
    expect(again.status).toBe(200)
    expect(again.body.replayed).toBe(true)
    expect(again.body.order.id).toBe(first.body.order.id)
  })

  it('refuses people who did not win it (404, same as a missing auction)', async () => {
    const { auctionId } = await wonAuction()
    expect((await payWin(b, auctionId)).status).toBe(404) // outbid
    expect((await payWin(shop.people[2].agent, auctionId)).status).toBe(404) // never bid
    expect((await payWin(a, 999999)).status).toBe(404)
  })

  it('refuses an auction that ended with no sale, or is still running', async () => {
    const unsold = await wonAuction({ reserve: '5000' })
    expect((await payWin(a, unsold.auctionId)).status).toBe(404)
    const live = await createAuction({ seller: shop.seller, categoryId: shop.categoryId })
    await bid(a, live.auctionId, '1000')
    expect((await payWin(a, live.auctionId)).status).toBe(404)
  })

  it('a declined payment records a failed order and the win can still be paid afterwards', async () => {
    const { auctionId } = await wonAuction()
    const declined = await payWin(a, auctionId, { simulateFailure: true })
    expect(declined.status).toBe(402)
    expect((await a.get('/api/me/wins')).body.items[0].paid).toBe(false)
    expect((await a.get('/api/orders')).body.items.map((o) => o.status)).toEqual(['failed'])

    const retry = await payWin(a, auctionId)
    expect(retry.status).toBe(201)
    expect((await a.get('/api/orders')).body.items.map((o) => o.status).sort()).toEqual(['failed', 'paid'])
  })

  it('only buyers can pay (anonymous 401, seller 403)', async () => {
    const { auctionId } = await wonAuction()
    expect((await shop.sellerAgent.post(`/api/wins/${auctionId}/pay`).send({})).status).toBe(403)
    expect((await (await import('supertest')).default(srv.url).post(`/api/wins/${auctionId}/pay`).send({})).status).toBe(401)
  })
})
