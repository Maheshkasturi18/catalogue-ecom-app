import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { runDueTransitions } from '../src/services/auctionService.js'
import { getAuctionRow, getBidRows, pool, setEnd } from './helpers/db.js'
import { startServer } from './helpers/server.js'
import { bid, setupWorld } from './helpers/world.js'

let srv
beforeAll(async () => {
  srv = await startServer()
})
afterAll(async () => {
  await srv.close()
  await pool.end()
})

describe('closing an auction', () => {
  it('reserve met: closes as sold and the highest bidder wins', async () => {
    const w = await setupWorld(srv.url, { reserve: '1500' })
    await bid(w.agent1, w.auctionId, '1000')
    await bid(w.agent2, w.auctionId, '1600')
    await setEnd(w.auctionId, '-1 second')
    await runDueTransitions()
    const row = await getAuctionRow(w.auctionId)
    expect(row.status).toBe('closed_sold')
    expect(row.winner_id).toBe(w.buyer2.id)
    expect(row.closed_at).not.toBeNull()
  })

  it('reserve not met: closes unsold with no winner', async () => {
    const w = await setupWorld(srv.url, { reserve: '5000' })
    await bid(w.agent1, w.auctionId, '1000')
    await setEnd(w.auctionId, '-1 second')
    await runDueTransitions()
    const row = await getAuctionRow(w.auctionId)
    expect(row.status).toBe('closed_unsold')
    expect(row.winner_id).toBeNull()
  })

  it('reserve exactly met counts as met', async () => {
    const w = await setupWorld(srv.url, { reserve: '1000' })
    await bid(w.agent1, w.auctionId, '1000')
    await setEnd(w.auctionId, '-1 second')
    await runDueTransitions()
    expect((await getAuctionRow(w.auctionId)).status).toBe('closed_sold')
  })

  it('no reserve: any bid wins; no bids: unsold', async () => {
    const withBid = await setupWorld(srv.url)
    await bid(withBid.agent1, withBid.auctionId, '1000')
    await setEnd(withBid.auctionId, '-1 second')
    await runDueTransitions()
    expect((await getAuctionRow(withBid.auctionId)).status).toBe('closed_sold')

    const noBids = await setupWorld(srv.url)
    await setEnd(noBids.auctionId, '-1 second')
    await runDueTransitions()
    const row = await getAuctionRow(noBids.auctionId)
    expect(row.status).toBe('closed_unsold')
    expect(row.winner_id).toBeNull()
  })

  it('is idempotent: closing twice produces one result', async () => {
    const w = await setupWorld(srv.url)
    await bid(w.agent1, w.auctionId, '1000')
    await setEnd(w.auctionId, '-1 second')
    const first = await runDueTransitions()
    const closedAt = (await getAuctionRow(w.auctionId)).closed_at
    const second = await runDueTransitions()
    expect(first.closed).toEqual([w.auctionId])
    expect(second.closed).toEqual([])
    expect((await getAuctionRow(w.auctionId)).closed_at.getTime()).toBe(closedAt.getTime())
  })

  it('two closers running at the same moment still close it once', async () => {
    const w = await setupWorld(srv.url)
    await bid(w.agent1, w.auctionId, '1000')
    await setEnd(w.auctionId, '-1 second')
    const [a, b] = await Promise.all([runDueTransitions(), runDueTransitions()])
    expect(a.closed.length + b.closed.length).toBe(1)
  })

  it('does not close an auction that is still running', async () => {
    const w = await setupWorld(srv.url)
    await runDueTransitions()
    expect((await getAuctionRow(w.auctionId)).status).toBe('open')
  })

  it('opens a scheduled auction when its start time arrives', async () => {
    const w = await setupWorld(srv.url, { start: '1 hour', end: '2 hours' })
    await runDueTransitions()
    expect((await getAuctionRow(w.auctionId)).status).toBe('scheduled')
    await pool.query(`UPDATE auctions SET start_time = clock_timestamp() - interval '1 second' WHERE id = $1`, [w.auctionId])
    const res = await runDueTransitions()
    expect(res.opened).toContain(w.auctionId)
    expect((await getAuctionRow(w.auctionId)).status).toBe('open')
  })

  it('closes lazily when someone reads an expired auction (no closer needed)', async () => {
    const w = await setupWorld(srv.url)
    await bid(w.agent1, w.auctionId, '1000')
    await setEnd(w.auctionId, '-1 second')
    const state = (await request(srv.url).get(`/api/auctions/${w.auctionId}`)).body.auction
    expect(state.status).toBe('closed_sold')
    expect(state.outcome).toBe('sold')
    expect(state.highest_bidder).toBe('R***l')
  })

  it('shows the viewer whether they won', async () => {
    const w = await setupWorld(srv.url)
    await bid(w.agent2, w.auctionId, '1000')
    await setEnd(w.auctionId, '-1 second')
    expect((await w.agent2.get(`/api/auctions/${w.auctionId}`)).body.auction.you_won).toBe(true)
    expect((await w.agent1.get(`/api/auctions/${w.auctionId}`)).body.auction.you_won).toBe(false)
  })
})

describe('closer vs anti-sniping (the race the closer must lose)', () => {
  it('an auction extended by a bid while the closer waits for the lock is NOT closed', async () => {
    const w = await setupWorld(srv.url)
    await setEnd(w.auctionId, '-1 second') // expired, but no one has closed it yet

    // A bid "in flight": holds the row lock and has already pushed end_time into the future
    const holder = await pool.connect()
    await holder.query('BEGIN')
    await holder.query('SELECT id FROM auctions WHERE id = $1 FOR UPDATE', [w.auctionId])
    await holder.query(`UPDATE auctions SET end_time = clock_timestamp() + interval '2 minutes' WHERE id = $1`, [w.auctionId])

    let settled = false
    const closing = runDueTransitions().then((r) => ((settled = true), r))
    await new Promise((r) => setTimeout(r, 300))
    expect(settled).toBe(false) // the closer is blocked on the lock

    await holder.query('COMMIT')
    holder.release()
    const result = await closing

    expect(result.closed).not.toContain(w.auctionId)
    expect((await getAuctionRow(w.auctionId)).status).toBe('open')
  })

  it('a bid that STARTED before the end time but waited for the lock past it is rejected', async () => {
    // now() is frozen when a transaction begins, so using it would wrongly accept this bid.
    // The rules must use the wall clock read AFTER the lock is acquired.
    const w = await setupWorld(srv.url)
    await setEnd(w.auctionId, '2 seconds') // still open when the bid's transaction begins (generous margin)

    const holder = await pool.connect()
    await holder.query('BEGIN')
    await holder.query('SELECT id FROM auctions WHERE id = $1 FOR UPDATE', [w.auctionId])
    const pending = bid(w.agent1, w.auctionId, '1000').then((r) => r) // .then() sends it now (supertest is lazy); it blocks on the lock
    await new Promise((r) => setTimeout(r, 2600)) // the end time passes while it waits
    await holder.query('COMMIT')
    holder.release()

    const res = await pending
    expect(res.status).toBe(409)
    expect(res.body.error.code).toBe('AUCTION_ENDED')
    expect(await getBidRows(w.auctionId)).toHaveLength(0)
  })

  it('a bid that arrives while the closer holds the lock is rejected, not accepted after the end', async () => {
    const w = await setupWorld(srv.url)
    await bid(w.agent1, w.auctionId, '1000')
    await setEnd(w.auctionId, '-1 second')

    const holder = await pool.connect()
    await holder.query('BEGIN')
    await holder.query('SELECT id FROM auctions WHERE id = $1 FOR UPDATE', [w.auctionId])
    const pending = bid(w.agent2, w.auctionId, '1100').then((r) => r) // waits on the lock
    await new Promise((r) => setTimeout(r, 300))
    await holder.query('COMMIT') // lock released; time is already past end_time
    holder.release()

    const res = await pending
    expect(res.status).toBe(409)
    expect(res.body.error.code).toBe('AUCTION_ENDED')
    expect((await getAuctionRow(w.auctionId)).current_bid).toBe('1000.00')
  })
})
