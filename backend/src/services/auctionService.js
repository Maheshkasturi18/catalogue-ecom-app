import { pool, withTransaction } from '../db/pool.js'
import * as repo from '../repositories/auctionRepository.js'
import { eventBus, auctionTopic } from '../realtime/eventBus.js'
import { AppError, conflict, forbidden, notFound } from '../utils/errors.js'
import { formatInr, maskName } from '../utils/money.js'
import { sendEmail } from './notificationService.js'

/** Shape sent to clients. No reserve price, no user ids; bidders are masked. */
function toPublic(s) {
  const buyNowAvailable = s.listing_type === 'auction_buynow' && s.bid_count === 0 && s.status === 'open'
  const sold = s.status === 'closed_sold'
  return {
    id: s.id,
    product_id: s.product_id,
    listing_type: s.listing_type,
    status: s.status,
    start_time: s.start_time,
    end_time: s.end_time,
    starting_price: s.starting_price,
    min_increment: s.min_increment,
    current_bid: s.current_bid,
    bid_count: s.bid_count,
    next_min_bid: s.next_min_bid,
    reserve_met: s.reserve_met,
    buy_now_available: buyNowAvailable,
    buy_now_price: buyNowAvailable ? s.buy_now_price : null,
    highest_bidder: s.highest_bidder_name ? maskName(s.highest_bidder_name) : null,
    outcome: sold ? 'sold' : s.status === 'closed_unsold' ? 'unsold' : null,
    server_time: s.server_time,
  }
}

const withUserFlags = (s, publicState) => ({ ...publicState, you_are_highest: s.you_are_highest, you_won: s.you_won })

export const publishState = async (auctionId, type, extra = {}) => {
  const s = await repo.getPublicState(pool, auctionId)
  if (!s) return
  eventBus.publish(auctionTopic(auctionId), { type, auction: toPublic(s), ...extra })
  if (type === 'closed' && s.status === 'closed_sold') await notifyWinner(auctionId)
}

async function notifyWinner(auctionId) {
  const w = await repo.getWinner(pool, auctionId)
  if (!w) return
  sendEmail({
    to: w.email,
    subject: `You won: ${w.title}`,
    body: `Hi ${w.name},\nYou won "${w.title}" for ${formatInr(w.current_bid)}. Open My wins to pay.`,
  })
}

/**
 * Lazy transitions (scheduled->open, open->closed). Called before every read and bid so the
 * result is correct even if the background closer is late or not running.
 */
export async function syncAuction(id) {
  const { opened, closed } = await withTransaction(async (db) => ({
    opened: await repo.openDue(db, id),
    closed: await repo.closeDue(db, id),
  }))
  if (closed.length) await publishState(id, 'closed')
  else if (opened.length) await publishState(id, 'state')
}

/** Used by the background job: handles every due auction in one pass. */
export async function runDueTransitions() {
  const { opened, closed } = await withTransaction(async (db) => ({
    opened: await repo.openDue(db),
    closed: await repo.closeDue(db),
  }))
  for (const id of closed) await publishState(id, 'closed')
  for (const id of opened) if (!closed.includes(id)) await publishState(id, 'state')
  return { opened, closed }
}

export async function getAuction(id, user) {
  await syncAuction(id)
  const s = await repo.getPublicState(pool, id, user?.id ?? null)
  if (!s) throw notFound('Auction not found')
  return withUserFlags(s, toPublic(s))
}

export async function getBids(id, user) {
  if (!(await repo.auctionExists(pool, id))) throw notFound('Auction not found')
  const rows = await repo.listBids(pool, id, user?.id ?? null)
  return rows.map((b) => ({ id: b.id, amount: b.amount, created_at: b.created_at, bidder: maskName(b.bidder_name), is_you: b.is_you }))
}

/**
 * Places a bid. Safe under concurrency because every bidder on an auction must first take
 * the row lock (SELECT ... FOR UPDATE), so steps "check minimum" and "write bid" never
 * interleave between two bidders. The UNIQUE(auction_id, amount) and
 * UNIQUE(auction_id, idempotency_key) constraints are a second line of defence.
 */
export async function placeBid({ auctionId, user, amount, idempotencyKey }) {
  const outcome = await withTransaction(async (db) => {
    // 1. serialise bidders on this auction
    if (!(await repo.lockAuction(db, auctionId))) return { error: notFound('Auction not found') }

    // 2. a retry with the same key returns the earlier result instead of bidding twice
    const prior = await repo.findBidByKey(db, auctionId, idempotencyKey)
    if (prior) {
      return prior.bidder_id === user.id
        ? { replayed: prior }
        : { error: conflict('This idempotency key was already used', 'IDEMPOTENCY_KEY_REUSED') }
    }

    // 3. read the rules' inputs while holding the lock, using the database clock
    const c = await repo.getBidContext(db, auctionId, amount)

    // Sellers/admins cannot bid; neither can the product's own seller
    if (user.role !== 'buyer' || user.id === c.seller_id) {
      return { error: forbidden('Sellers and admins cannot bid on listings') }
    }
    if (c.status === 'cancelled') return { error: conflict('This auction was cancelled', 'AUCTION_CANCELLED') }
    if (c.status.startsWith('closed_')) return { error: conflict('This auction has ended', 'AUCTION_ENDED') }

    // The time is up: close it now (and COMMIT that), then reject this bid
    if (c.ended) {
      await repo.closeDue(db, auctionId)
      return { error: conflict('This auction has ended', 'AUCTION_ENDED'), publish: 'closed' }
    }
    if (c.not_started) return { error: conflict('This auction has not started yet', 'AUCTION_NOT_STARTED') }
    if (c.status === 'scheduled') await repo.openDue(db, auctionId)

    // 4. increment rule (first bid >= starting price, later bids >= current + increment)
    if (!c.amount_ok) {
      return {
        error: new AppError(409, 'BID_TOO_LOW', `Minimum bid is ${formatInr(c.min_bid)}`, { min_bid: c.min_bid }),
      }
    }

    // 5. write the bid and update the auction (anti-sniping extends end_time)
    const bid = await repo.insertBid(db, { auctionId, bidderId: user.id, amount, key: idempotencyKey })
    const updated = await repo.applyBid(db, { auctionId, bidderId: user.id, amount })
    return { bid, extended: updated.end_time > c.end_time }
  }).catch((err) => {
    // Backstop: the unique constraints fired, so another bid for this amount/key won
    if (err.code === '23505') throw conflict('Another bid for this amount was just placed. Try a higher amount.', 'BID_CONFLICT')
    throw err
  })

  if (outcome.publish) await publishState(auctionId, outcome.publish)
  if (outcome.error) throw outcome.error

  const accepted = outcome.bid ?? outcome.replayed
  // 6. only AFTER commit: tell the viewers, so we never announce a bid that rolled back
  if (outcome.bid) {
    await publishState(auctionId, 'bid', {
      bid: { amount: accepted.amount, created_at: accepted.created_at, bidder: maskName(user.name) },
      extended: outcome.extended,
    })
  }
  return {
    replayed: Boolean(outcome.replayed),
    bid: { id: accepted.id, amount: accepted.amount, created_at: accepted.created_at },
    extended: Boolean(outcome.extended),
    auction: await getAuction(auctionId, user),
  }
}
