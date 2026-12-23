import { randomUUID } from 'node:crypto'
import request from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { getAuctionRow, getBidRows, pool, setEnd } from './helpers/db.js'
import { startServer } from './helpers/server.js'
import { payWin } from './helpers/shop.js'
import { bid, setupWorld } from './helpers/world.js'

let srv
beforeAll(async () => {
  srv = await startServer()
})
afterAll(async () => {
  await srv.close()
  await pool.end()
})

describe('bid amount rules', () => {
  let w
  // starting price 1000, increment 100
  beforeEach(async () => {
    w = await setupWorld(srv.url)
  })

  it('accepts a first bid exactly equal to the starting price', async () => {
    const res = await bid(w.agent1, w.auctionId, '1000')
    expect(res.status).toBe(201)
    expect(res.body.auction.current_bid).toBe('1000.00')
    expect(res.body.auction.next_min_bid).toBe('1100.00')
  })

  it('rejects a first bid one paisa below the starting price, with a clear message', async () => {
    const res = await bid(w.agent1, w.auctionId, '999.99')
    expect(res.status).toBe(409)
    expect(res.body.error.code).toBe('BID_TOO_LOW')
    expect(res.body.error.message).toMatch(/Minimum bid is .*1,000/)
    expect(await getBidRows(w.auctionId)).toHaveLength(0)
  })

  it('requires current bid + increment for later bids (exactly the minimum is accepted)', async () => {
    await bid(w.agent1, w.auctionId, '1000')
    expect((await bid(w.agent2, w.auctionId, '1099.99')).status).toBe(409)
    expect((await bid(w.agent2, w.auctionId, '1100')).status).toBe(201)
    const row = await getAuctionRow(w.auctionId)
    expect(row.current_bid).toBe('1100.00')
    expect(row.bid_count).toBe(2)
  })

  it('rejects an equal bid and a lower bid', async () => {
    await bid(w.agent1, w.auctionId, '2000')
    expect((await bid(w.agent2, w.auctionId, '2000')).status).toBe(409)
    expect((await bid(w.agent2, w.auctionId, '1500')).status).toBe(409)
  })

  it.each([['abc'], ['-5'], ['0'], ['100.123'], ['1e5'], [''], ['12 34']])('rejects the invalid amount %j with 400', async (amount) => {
    const res = await bid(w.agent1, w.auctionId, amount)
    expect(res.status).toBe(400)
    expect(res.body.error.code).toBe('VALIDATION_ERROR')
  })

  it('keeps full decimal precision (no float rounding)', async () => {
    const res = await bid(w.agent1, w.auctionId, '1000.10')
    expect(res.body.auction.current_bid).toBe('1000.10')
    // 1000.10 + 100 = 1100.10 exactly
    expect((await bid(w.agent2, w.auctionId, '1100.09')).status).toBe(409)
    expect((await bid(w.agent2, w.auctionId, '1100.10')).status).toBe(201)
  })

  it('does not let the highest bidder outbid themselves', async () => {
    await bid(w.agent1, w.auctionId, '1000')
    const res = await bid(w.agent1, w.auctionId, '1100')
    expect(res.status).toBe(409)
    expect(res.body.error.code).toBe('ALREADY_HIGHEST_BIDDER')
    const row = await getAuctionRow(w.auctionId)
    expect(row.current_bid).toBe('1000.00')
    expect(row.bid_count).toBe(1)
  })

  it('lets a bidder bid again once someone else has outbid them', async () => {
    await bid(w.agent1, w.auctionId, '1000')
    await bid(w.agent2, w.auctionId, '1100')
    expect((await bid(w.agent1, w.auctionId, '1200')).status).toBe(201)
  })

  it('accepts only one of two parallel bids from the same user (different keys)', async () => {
    const results = await Promise.all([
      bid(w.agent1, w.auctionId, '1000').then((r) => r),
      bid(w.agent1, w.auctionId, '1100').then((r) => r),
    ])
    expect(results.map((r) => r.status).sort()).toEqual([201, 409])
    expect(await getBidRows(w.auctionId)).toHaveLength(1)
  })

  it('still answers a retry of the leader\'s own accepted bid with the same result', async () => {
    const key = randomUUID()
    const first = await bid(w.agent1, w.auctionId, '1000', key)
    const retry = await bid(w.agent1, w.auctionId, '1000', key)
    expect(first.status).toBe(201)
    expect(retry.status).toBe(200) // a replay is answered with 200, not a second 201
    expect(retry.body.replayed).toBe(true)
    expect(await getBidRows(w.auctionId)).toHaveLength(1)
  })
})

describe('who may bid', () => {
  let w
  beforeEach(async () => {
    w = await setupWorld(srv.url)
  })

  it('rejects anonymous users with 401', async () => {
    const res = await bid(request.agent(srv.url), w.auctionId, '1000')
    expect(res.status).toBe(401)
  })

  it("blocks the seller/admin from bidding on listings", async () => {
    const res = await bid(w.sellerAgent, w.auctionId, '1000')
    expect(res.status).toBe(403)
    expect(await getBidRows(w.auctionId)).toHaveLength(0)
  })

  it('returns 404 for an unknown auction', async () => {
    expect((await bid(w.agent1, 999999, '1000')).status).toBe(404)
  })
})

describe('auction state rules', () => {
  it('rejects a bid after the end time, and closes the auction as a side effect', async () => {
    const w = await setupWorld(srv.url)
    await setEnd(w.auctionId, '-1 second')
    const res = await bid(w.agent1, w.auctionId, '1000')
    expect(res.status).toBe(409)
    expect(res.body.error.code).toBe('AUCTION_ENDED')
    expect((await getAuctionRow(w.auctionId)).status).toBe('closed_unsold') // the close was committed
    expect(await getBidRows(w.auctionId)).toHaveLength(0)
  })

  it('rejects a bid made exactly at the end time (the end is exclusive)', async () => {
    const w = await setupWorld(srv.url)
    await setEnd(w.auctionId, '0 seconds') // end_time = "now"; by the time the request runs, it has passed
    expect((await bid(w.agent1, w.auctionId, '1000')).status).toBe(409)
  })

  it('keeps rejecting once the auction is closed', async () => {
    const w = await setupWorld(srv.url)
    await bid(w.agent1, w.auctionId, '1000')
    await setEnd(w.auctionId, '-1 second')
    await bid(w.agent2, w.auctionId, '1100') // triggers the close
    const res = await bid(w.agent2, w.auctionId, '5000')
    expect(res.status).toBe(409)
    expect(res.body.error.code).toBe('AUCTION_ENDED')
  })

  it('rejects bids on an auction that has not started', async () => {
    const w = await setupWorld(srv.url, { start: '1 hour', end: '2 hours' })
    const res = await bid(w.agent1, w.auctionId, '1000')
    expect(res.status).toBe(409)
    expect(res.body.error.code).toBe('AUCTION_NOT_STARTED')
  })

  it('opens a scheduled auction once its start time has passed', async () => {
    const w = await setupWorld(srv.url, { start: '1 hour', end: '2 hours' })
    await pool.query(`UPDATE auctions SET start_time = clock_timestamp() - interval '1 second' WHERE id = $1`, [w.auctionId])
    expect((await bid(w.agent1, w.auctionId, '1000')).status).toBe(201)
    expect((await getAuctionRow(w.auctionId)).status).toBe('open')
  })

  it('rejects bids on a cancelled auction', async () => {
    const w = await setupWorld(srv.url)
    await pool.query(`UPDATE auctions SET status = 'cancelled' WHERE id = $1`, [w.auctionId])
    const res = await bid(w.agent1, w.auctionId, '1000')
    expect(res.status).toBe(409)
    expect(res.body.error.code).toBe('AUCTION_CANCELLED')
  })
})

describe('anti-sniping', () => {
  let w
  beforeEach(async () => {
    w = await setupWorld(srv.url)
  })

  it('extends the end time by exactly 2 minutes for a bid in the last 2 minutes', async () => {
    await setEnd(w.auctionId, '90 seconds')
    const before = (await getAuctionRow(w.auctionId)).end_time
    const res = await bid(w.agent1, w.auctionId, '1000')
    const after = (await getAuctionRow(w.auctionId)).end_time
    expect(res.status).toBe(201)
    expect(res.body.extended).toBe(true)
    expect(after.getTime() - before.getTime()).toBe(2 * 60 * 1000)
  })

  it('does not extend for a bid outside the last 2 minutes', async () => {
    await setEnd(w.auctionId, '3 minutes')
    const before = (await getAuctionRow(w.auctionId)).end_time
    const res = await bid(w.agent1, w.auctionId, '1000')
    expect(res.body.extended).toBe(false)
    expect((await getAuctionRow(w.auctionId)).end_time.getTime()).toBe(before.getTime())
  })

  it('extends again for a later bid that is also inside the window (no cap)', async () => {
    await setEnd(w.auctionId, '60 seconds')
    await bid(w.agent1, w.auctionId, '1000') // +2 min
    await setEnd(w.auctionId, '30 seconds') // pretend the time ran down again
    const before = (await getAuctionRow(w.auctionId)).end_time
    await bid(w.agent2, w.auctionId, '1100')
    expect((await getAuctionRow(w.auctionId)).end_time.getTime() - before.getTime()).toBe(2 * 60 * 1000)
  })

  it('does not extend when a bid is rejected', async () => {
    await bid(w.agent1, w.auctionId, '1000')
    await setEnd(w.auctionId, '60 seconds')
    const before = (await getAuctionRow(w.auctionId)).end_time
    await bid(w.agent2, w.auctionId, '1000') // too low
    expect((await getAuctionRow(w.auctionId)).end_time.getTime()).toBe(before.getTime())
  })
})

describe('idempotency', () => {
  let w
  beforeEach(async () => {
    w = await setupWorld(srv.url)
  })

  it('a retry with the same key returns the earlier result and stores ONE bid', async () => {
    const key = randomUUID()
    const first = await bid(w.agent1, w.auctionId, '1000', key)
    const retry = await bid(w.agent1, w.auctionId, '1000', key)
    expect(first.status).toBe(201)
    expect(retry.status).toBe(200)
    expect(retry.body.replayed).toBe(true)
    expect(retry.body.bid.id).toBe(first.body.bid.id)
    expect(await getBidRows(w.auctionId)).toHaveLength(1)
  })

  it('two simultaneous requests with the same key store ONE bid (double-click)', async () => {
    const key = randomUUID()
    const results = await Promise.all([bid(w.agent1, w.auctionId, '1000', key), bid(w.agent1, w.auctionId, '1000', key)])
    expect(results.map((r) => r.status).sort()).toEqual([200, 201])
    expect(await getBidRows(w.auctionId)).toHaveLength(1)
  })

  it('refuses a key that already belongs to a different user', async () => {
    const key = randomUUID()
    await bid(w.agent1, w.auctionId, '1000', key)
    const res = await bid(w.agent2, w.auctionId, '2000', key)
    expect(res.status).toBe(409)
    expect(res.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED')
  })
})

describe('concurrent bids (the row lock)', () => {
  it('10 parallel bids of the same amount: exactly one is accepted', async () => {
    const w = await setupWorld(srv.url)
    const results = await Promise.all(Array.from({ length: 10 }, (_, i) => bid(i % 2 ? w.agent1 : w.agent2, w.auctionId, '1000')))
    expect(results.filter((r) => r.status === 201)).toHaveLength(1)
    expect(results.filter((r) => r.status === 409)).toHaveLength(9)
    const bids = await getBidRows(w.auctionId)
    expect(bids).toHaveLength(1)
    expect((await getAuctionRow(w.auctionId)).bid_count).toBe(1)
  })

  it('parallel different amounts: final state is the highest bid and history never decreases', async () => {
    const w = await setupWorld(srv.url)
    const amounts = Array.from({ length: 10 }, (_, i) => 1000 + i * 100) // 1000 .. 1900
    const shuffled = [...amounts].sort(() => Math.random() - 0.5)
    const results = await Promise.all(shuffled.map((a, i) => bid(i % 2 ? w.agent1 : w.agent2, w.auctionId, String(a))))

    const accepted = results.filter((r) => r.status === 201)
    const stored = (await getBidRows(w.auctionId)).map((b) => Number(b.amount))
    const row = await getAuctionRow(w.auctionId)

    // the auction always shows the highest accepted bid (a leader's own higher bid is rejected, so it is not always 1900)
    expect(Number(row.current_bid)).toBe(Math.max(...stored))
    expect(stored).toHaveLength(accepted.length) // every 201 is stored, nothing else is
    expect(row.bid_count).toBe(stored.length)
    // in the order they were committed, each accepted bid beat the previous by at least the increment
    stored.forEach((v, i) => i > 0 && expect(v).toBeGreaterThanOrEqual(stored[i - 1] + 100))
    expect(new Set(stored).size).toBe(stored.length) // no duplicate amounts
    // and nobody was accepted twice in a row (the leader cannot outbid themselves)
    const bidders = (await getBidRows(w.auctionId)).map((b) => b.bidder_id)
    bidders.forEach((id, i) => i > 0 && expect(id).not.toBe(bidders[i - 1]))
  })

  it('the database itself refuses a duplicate amount even if the application were wrong', async () => {
    const w = await setupWorld(srv.url)
    await bid(w.agent1, w.auctionId, '1000')
    await expect(
      pool.query(`INSERT INTO bids (auction_id, bidder_id, amount, idempotency_key) VALUES ($1, $2, 1000, 'other')`, [w.auctionId, w.buyer2.id]),
    ).rejects.toMatchObject({ code: '23505' })
  })
})

describe('what clients can see', () => {
  it('never exposes the reserve price or user ids, only reserve_met and masked names', async () => {
    const w = await setupWorld(srv.url, { reserve: '5000' })
    await bid(w.agent1, w.auctionId, '1000')
    const anon = request.agent(srv.url)
    const bodies = [
      (await anon.get(`/api/auctions/${w.auctionId}`)).text,
      (await anon.get(`/api/auctions/${w.auctionId}/bids`)).text,
      (await anon.get(`/api/products/${w.productId}`)).text,
      (await anon.get('/api/products')).text,
    ]
    for (const body of bodies) {
      expect(body).not.toMatch(/reserve_price/)
      expect(body).not.toMatch(/bidder_id|highest_bidder_id|winner_id/)
      expect(body).not.toMatch(/5000/) // the reserve amount itself
    }
    const state = (await anon.get(`/api/auctions/${w.auctionId}`)).body.auction
    expect(state.reserve_met).toBe(false)
    expect(state.highest_bidder).toBe('R***l')
    const history = (await anon.get(`/api/auctions/${w.auctionId}/bids`)).body.items
    expect(history[0].bidder).toBe('R***l')
    expect(history[0].is_you).toBe(false)
  })

  it('flags the viewer\'s own bids and leading position', async () => {
    const w = await setupWorld(srv.url)
    await bid(w.agent1, w.auctionId, '1000')
    const mine = (await w.agent1.get(`/api/auctions/${w.auctionId}`)).body.auction
    const theirs = (await w.agent2.get(`/api/auctions/${w.auctionId}`)).body.auction
    expect(mine.you_are_highest).toBe(true)
    expect(theirs.you_are_highest).toBe(false)
    expect((await w.agent1.get(`/api/auctions/${w.auctionId}/bids`)).body.items[0].is_you).toBe(true)
  })

  it('lets the winner pay from the auction page flags: you_won, then you_paid after paying', async () => {
    const w = await setupWorld(srv.url)
    await bid(w.agent1, w.auctionId, '1000')
    await setEnd(w.auctionId, '-1 second')
    const won = (await w.agent1.get(`/api/auctions/${w.auctionId}`)).body.auction
    expect([won.status, won.you_won, won.you_paid]).toEqual(['closed_sold', true, false])
    const other = (await w.agent2.get(`/api/auctions/${w.auctionId}`)).body.auction
    expect([other.you_won, other.you_paid]).toEqual([false, false])
    expect((await payWin(w.agent2, w.auctionId)).status).toBe(404)
    expect((await payWin(w.agent1, w.auctionId)).status).toBe(201)
    const paid = (await w.agent1.get(`/api/auctions/${w.auctionId}`)).body.auction
    expect([paid.you_won, paid.you_paid]).toEqual([true, true])
  })

  it('hides the Buy-Now option after the first bid', async () => {
    const w = await setupWorld(srv.url, { buyNow: '9000' })
    expect((await w.agent1.get(`/api/auctions/${w.auctionId}`)).body.auction.buy_now_available).toBe(true)
    await bid(w.agent1, w.auctionId, '1000')
    const after = (await w.agent1.get(`/api/auctions/${w.auctionId}`)).body.auction
    expect(after.buy_now_available).toBe(false)
    expect(after.buy_now_price).toBeNull()
  })
})
