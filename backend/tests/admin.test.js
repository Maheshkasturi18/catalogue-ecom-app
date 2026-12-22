import request from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { getAuctionRow, pool, resetDb } from './helpers/db.js'
import { createCategory, createUser } from './helpers/factories.js'
import { loginAgent, startServer } from './helpers/server.js'
import { bid } from './helpers/world.js'

let srv, admin, buyer, categoryId
beforeAll(async () => {
  srv = await startServer()
})
afterAll(async () => {
  await srv.close()
  await pool.end()
})
beforeEach(async () => {
  await resetDb()
  categoryId = await createCategory('misc')
  admin = await loginAgent(srv.url, await createUser({ role: 'admin', name: 'Admin Seller' }))
  buyer = await loginAgent(srv.url, await createUser({ name: 'Rahul Sharma' }))
})

const iso = (offsetMs) => new Date(Date.now() + offsetMs).toISOString()
const HOUR = 3600_000
const auctionBody = (over = {}) => ({
  title: 'Antique clock', category_id: categoryId, listing_type: 'auction',
  auction: { start_time: iso(-60_000), end_time: iso(HOUR), starting_price: '1000', min_increment: '100', reserve_price: '2000', ...over },
})
const create = (agent, body) => agent.post('/api/admin/products').send(body)

describe('creating listings', () => {
  it('creates a fixed-price listing', async () => {
    const res = await create(admin, { title: 'Desk lamp', category_id: categoryId, listing_type: 'fixed', price: '799.50', stock: 12 })
    expect(res.status).toBe(201)
    expect(res.body.product).toMatchObject({ title: 'Desk lamp', price: '799.50', stock: 12, listing_type: 'fixed', auction_id: null })
    expect(res.body.product.images).toHaveLength(2) // placeholders are generated when none are given
  })

  it('creates an open auction, with a secret reserve visible only to admins', async () => {
    const res = await create(admin, auctionBody())
    expect(res.status).toBe(201)
    expect(res.body.product).toMatchObject({ stock: 1, auction_status: 'open', reserve_price: '2000.00' })
    const publicView = await request(srv.url).get(`/api/products/${res.body.product.id}`)
    expect(publicView.text).not.toMatch(/reserve_price|2000/)
  })

  it('creates a scheduled auction when the start time is in the future', async () => {
    const res = await create(admin, auctionBody({ start_time: iso(HOUR), end_time: iso(2 * HOUR) }))
    expect(res.body.product.auction_status).toBe('scheduled')
  })

  it('creates an auction + Buy-Now listing', async () => {
    const res = await create(admin, { ...auctionBody({ buy_now_price: '5000' }), listing_type: 'auction_buynow' })
    expect(res.status).toBe(201)
    expect(res.body.product.buy_now_price).toBe('5000.00')
  })

  it.each([
    ['fixed without a price', { title: 'X item', category_id: 1, listing_type: 'fixed' }, 'price'],
    ['fixed with auction settings', { title: 'X item', category_id: 1, listing_type: 'fixed', price: '10', auction: { start_time: '2030-01-01T00:00:00Z', end_time: '2030-01-02T00:00:00Z', starting_price: '1', min_increment: '1' } }, 'auction'],
    ['auction without settings', { title: 'X item', category_id: 1, listing_type: 'auction' }, 'auction'],
    ['unknown listing type', { title: 'X item', category_id: 1, listing_type: 'raffle' }, 'listing_type'],
    ['short title', { title: 'ab', category_id: 1, listing_type: 'fixed', price: '10' }, 'title'],
    ['bad price format', { title: 'X item', category_id: 1, listing_type: 'fixed', price: '10.999' }, 'price'],
  ])('rejects %s', async (_name, body, path) => {
    const res = await create(admin, { ...body, category_id: categoryId })
    expect(res.status).toBe(400)
    expect(res.body.error.details.map((d) => d.path)).toContain(path)
  })

  it.each([
    ['end before start', { start_time: iso(HOUR), end_time: iso(60_000) }, 'auction.end_time'],
    ['end in the past', { start_time: iso(-2 * HOUR), end_time: iso(-HOUR) }, 'auction.end_time'],
    ['reserve below starting price', { reserve_price: '500' }, 'auction.reserve_price'],
    ['Buy-Now on a plain auction', { buy_now_price: '5000' }, 'auction.buy_now_price'],
    ['zero increment', { min_increment: '0' }, 'auction.min_increment'],
  ])('rejects an auction with %s', async (_name, over, path) => {
    const res = await create(admin, auctionBody(over))
    expect(res.status).toBe(400)
    expect(res.body.error.details.map((d) => d.path)).toContain(path)
  })

  it('rejects an unknown category', async () => {
    const res = await create(admin, { title: 'Desk lamp', category_id: 9999, listing_type: 'fixed', price: '10' })
    expect(res.status).toBe(400)
  })
})

describe('editing listings', () => {
  const makeAuction = async (over) => (await create(admin, auctionBody(over))).body.product

  it('edits text, price and stock of a fixed listing', async () => {
    const p = (await create(admin, { title: 'Desk lamp', category_id: categoryId, listing_type: 'fixed', price: '799', stock: 3 })).body.product
    const res = await admin.patch(`/api/admin/products/${p.id}`).send({ title: 'Desk lamp v2', price: '849', stock: 7 })
    expect(res.status).toBe(200)
    expect(res.body.product).toMatchObject({ title: 'Desk lamp v2', price: '849.00', stock: 7 })
  })

  it('never lets the listing type change', async () => {
    const p = await makeAuction()
    const res = await admin.patch(`/api/admin/products/${p.id}`).send({ listing_type: 'fixed' })
    expect(res.status).toBe(400)
  })

  it('allows changing every auction setting before the first bid', async () => {
    const p = await makeAuction()
    const res = await admin.patch(`/api/admin/products/${p.id}`).send({ auction: { starting_price: '1200', min_increment: '50', reserve_price: '3000' } })
    expect(res.status).toBe(200)
    expect(res.body.product).toMatchObject({ starting_price: '1200.00', min_increment: '50.00', reserve_price: '3000.00' })
  })

  describe('after the first bid', () => {
    let p
    beforeEach(async () => {
      p = await makeAuction()
      expect((await bid(buyer, p.auction_id, '1000')).status).toBe(201)
    })

    it.each([
      ['starting_price', '500'],
      ['min_increment', '10'],
      ['reserve_price', '1500'],
    ])('locks %s', async (field, value) => {
      const res = await admin.patch(`/api/admin/products/${p.id}`).send({ auction: { [field]: value } })
      expect(res.status).toBe(409)
      expect(res.body.error.code).toBe('LISTING_LOCKED')
    })

    it('lets the end time be extended but not shortened', async () => {
      const shorter = await admin.patch(`/api/admin/products/${p.id}`).send({ auction: { end_time: iso(60_000 * 10) } })
      expect(shorter.status).toBe(409)
      const later = await admin.patch(`/api/admin/products/${p.id}`).send({ auction: { end_time: iso(3 * HOUR) } })
      expect(later.status).toBe(200)
      expect((await getAuctionRow(p.auction_id)).end_time.getTime()).toBeGreaterThan(Date.now() + 2 * HOUR)
    })

    it('still allows editing the description', async () => {
      const res = await admin.patch(`/api/admin/products/${p.id}`).send({ description: 'Now with more detail' })
      expect(res.status).toBe(200)
    })
  })

  it('refuses to edit the auction settings of an ended auction', async () => {
    const p = await makeAuction()
    await pool.query(`UPDATE auctions SET status = 'closed_unsold' WHERE id = $1`, [p.auction_id])
    const res = await admin.patch(`/api/admin/products/${p.id}`).send({ auction: { end_time: iso(5 * HOUR) } })
    expect(res.status).toBe(409)
  })

  it('archiving a product hides it from the public catalogue', async () => {
    const p = await makeAuction()
    await admin.patch(`/api/admin/products/${p.id}`).send({ status: 'archived' })
    expect((await request(srv.url).get(`/api/products/${p.id}`)).status).toBe(404)
  })

  it('returns 404 when editing a product that does not exist', async () => {
    expect((await admin.patch('/api/admin/products/999999').send({ title: 'Does not exist' })).status).toBe(404)
  })

  it('lets an edit race a bid safely (the product row lock serialises them)', async () => {
    const p = await makeAuction()
    const [edit, b] = await Promise.all([
      admin.patch(`/api/admin/products/${p.id}`).send({ auction: { starting_price: '1500' } }),
      bid(buyer, p.auction_id, '1000'),
    ])
    const row = await getAuctionRow(p.auction_id)
    // Either the edit won (starting price 1500, so the 1000 bid is too low) or the bid won (the edit is locked)
    if (edit.status === 200) {
      expect(b.status).toBe(409)
      expect(row.starting_price).toBe('1500.00')
    } else {
      expect(edit.status).toBe(409)
      expect(b.status).toBe(201)
      expect(row.starting_price).toBe('1000.00')
    }
  })
})
