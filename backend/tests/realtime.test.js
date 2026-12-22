import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { runDueTransitions } from '../src/services/auctionService.js'
import { pool, setEnd } from './helpers/db.js'
import { createAuction } from './helpers/factories.js'
import { startServer } from './helpers/server.js'
import { openStream } from './helpers/sse.js'
import { bid, setupWorld } from './helpers/world.js'

let srv
beforeAll(async () => {
  srv = await startServer()
})
afterAll(async () => {
  await srv.close()
  await pool.end()
})

describe('live updates over SSE', () => {
  it('another viewer receives a new bid within 2 seconds, with a masked bidder', async () => {
    const w = await setupWorld(srv.url, { reserve: '9999' })
    const stream = await openStream(`${srv.url}/api/auctions/${w.auctionId}/stream`)
    try {
      expect(stream.status).toBe(200)
      const started = Date.now()
      await bid(w.agent1, w.auctionId, '1000')
      const event = await stream.waitFor('bid', 2000)
      expect(Date.now() - started).toBeLessThan(2000)
      expect(event.data.auction.current_bid).toBe('1000.00')
      expect(event.data.auction.bid_count).toBe(1)
      expect(event.data.bid.bidder).toBe('R***l')
      expect(JSON.stringify(event.data)).not.toMatch(/reserve_price|9999|bidder_id/)
    } finally {
      stream.close()
    }
  })

  it('does not announce a bid that was rejected', async () => {
    const w = await setupWorld(srv.url)
    await bid(w.agent1, w.auctionId, '1000')
    const stream = await openStream(`${srv.url}/api/auctions/${w.auctionId}/stream`)
    try {
      await bid(w.agent2, w.auctionId, '1050') // below the 1100 minimum
      await new Promise((r) => setTimeout(r, 300))
      expect(stream.events.filter((e) => e.type === 'bid')).toHaveLength(0)
    } finally {
      stream.close()
    }
  })

  it('reports an anti-snipe extension in the bid event', async () => {
    const w = await setupWorld(srv.url)
    await setEnd(w.auctionId, '60 seconds')
    const stream = await openStream(`${srv.url}/api/auctions/${w.auctionId}/stream`)
    try {
      await bid(w.agent1, w.auctionId, '1000')
      const event = await stream.waitFor('bid')
      expect(event.data.extended).toBe(true)
    } finally {
      stream.close()
    }
  })

  it('sends a closed event when the auction ends', async () => {
    const w = await setupWorld(srv.url)
    await bid(w.agent1, w.auctionId, '1000')
    const stream = await openStream(`${srv.url}/api/auctions/${w.auctionId}/stream`)
    try {
      await setEnd(w.auctionId, '-1 second')
      await runDueTransitions()
      const event = await stream.waitFor('closed')
      expect(event.data.auction.status).toBe('closed_sold')
      expect(event.data.auction.outcome).toBe('sold')
    } finally {
      stream.close()
    }
  })

  it('only sends events for the auction being watched', async () => {
    const w = await setupWorld(srv.url)
    const second = await createAuction({ seller: w.seller, categoryId: w.categoryId, title: 'Second auction' })
    const stream = await openStream(`${srv.url}/api/auctions/${w.auctionId}/stream`)
    try {
      await bid(w.agent1, second.auctionId, '1000') // a bid on the OTHER auction
      await new Promise((r) => setTimeout(r, 300))
      expect(stream.events).toHaveLength(0)
      await bid(w.agent1, w.auctionId, '1000') // and one on the watched auction
      expect((await stream.waitFor('bid')).data.auction.id).toBe(w.auctionId)
    } finally {
      stream.close()
    }
  })

  it('returns 404 for the stream of an unknown auction', async () => {
    const res = await request(srv.url).get('/api/auctions/999999/stream')
    expect(res.status).toBe(404)
  })
})
