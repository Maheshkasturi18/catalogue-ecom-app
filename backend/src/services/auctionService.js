import { pool, withTransaction } from '../db/pool.js'
import * as auctionQueries from '../queries/auction.js'
import { eventBus, auctionTopic } from '../realtime/eventBus.js'
import { appError, conflict, forbidden, notFound } from '../utils/errors.js'
import { formatInr } from '../utils/money.js'
import { maskName } from '../utils/maskName.js'
import { sendEmail } from './notificationService.js'

// Builds the public shape sent to clients: no reserve price, no user ids, masked bidder name.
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

// Adds the viewer-specific flags to the public state.
const withUserFlags = (s, publicState) => ({ ...publicState, you_are_highest: s.you_are_highest, you_won: s.you_won, you_paid: s.you_paid })

// Sends the auction's current state to everyone watching it, and emails the winner when it closes sold.
export const publishState = async (auctionId, type, extra = {}) => {
  const s = await auctionQueries.getPublicState(pool, auctionId)
  if (!s) return
  eventBus.publish(auctionTopic(auctionId), { type, auction: toPublic(s), ...extra })
  if (type === 'closed' && s.status === 'closed_sold') await notifyWinner(auctionId)
}

// Emails the winner of a closed auction.
async function notifyWinner(auctionId) {
  const w = await auctionQueries.getWinner(pool, auctionId)
  if (!w) return
  sendEmail({
    to: w.email,
    subject: `You won: ${w.title}`,
    body: `Hi ${w.name},\nYou won "${w.title}" for ${formatInr(w.current_bid)}. Open My wins to pay.`,
  })
}

// Opens and closes whatever is due, for one auction or for all when no id is given.
const applyDueTransitions = (id = null) =>
  withTransaction(async (db) => ({
    opened: await auctionQueries.openDue(db, id),
    closed: await auctionQueries.closeDue(db, id),
  }))

// Brings one auction up to date before it is read or bid on, even if the background job is late.
export async function syncAuction(id) {
  const { opened, closed } = await applyDueTransitions(id)
  if (closed.length) await publishState(id, 'closed')
  else if (opened.length) await publishState(id, 'state')
}

// Handles every due auction in one pass; called by the background job.
export async function runDueTransitions() {
  const { opened, closed } = await applyDueTransitions()
  for (const id of closed) await publishState(id, 'closed')
  for (const id of opened) if (!closed.includes(id)) await publishState(id, 'state')
  return { opened, closed }
}

// Returns the public state of an auction, including whether the viewer is leading or won.
export async function getAuction(id, user) {
  await syncAuction(id)
  const s = await auctionQueries.getPublicState(pool, id, user?.id ?? null)
  if (!s) throw notFound('Auction not found')
  return withUserFlags(s, toPublic(s))
}

// Throws a 404 unless the auction exists.
export async function ensureAuctionExists(id) {
  if (!(await auctionQueries.auctionExists(pool, id))) throw notFound('Auction not found')
}

// Returns the bid history with bidder names masked.
export async function getBids(id, user) {
  await ensureAuctionExists(id)
  const rows = await auctionQueries.listBids(pool, id, user?.id ?? null)
  return rows.map((b) => ({ id: b.id, amount: b.amount, created_at: b.created_at, bidder: maskName(b.bidder_name), is_you: b.is_you }))
}

// Places a bid inside one transaction that first locks the auction row, so two bids can never interleave.
export async function placeBid({ auctionId, user, amount, idempotencyKey }) {
  const outcome = await withTransaction(async (db) => {
    if (!(await auctionQueries.lockAuction(db, auctionId))) return { error: notFound('Auction not found') }

    const prior = await auctionQueries.findBidByKey(db, auctionId, idempotencyKey)
    if (prior) {
      return prior.bidder_id === user.id
        ? { replayed: prior }
        : { error: conflict('This idempotency key was already used', 'IDEMPOTENCY_KEY_REUSED') }
    }

    const c = await auctionQueries.getBidContext(db, auctionId, amount)

    if (user.role !== 'buyer' || user.id === c.seller_id) {
      return { error: forbidden('Sellers and admins cannot bid on listings') }
    }
    if (c.status === 'cancelled') return { error: conflict('This auction was cancelled', 'AUCTION_CANCELLED') }
    if (c.status.startsWith('closed_')) return { error: conflict('This auction has ended', 'AUCTION_ENDED') }

    if (c.ended) {
      await auctionQueries.closeDue(db, auctionId)
      return { error: conflict('This auction has ended', 'AUCTION_ENDED'), publish: 'closed' }
    }
    if (c.not_started) return { error: conflict('This auction has not started yet', 'AUCTION_NOT_STARTED') }
    if (c.status === 'scheduled') await auctionQueries.openDue(db, auctionId)

    if (c.highest_bidder_id === user.id) {
      return { error: conflict('You are already the highest bidder. You can bid again once someone outbids you.', 'ALREADY_HIGHEST_BIDDER') }
    }
    if (!c.amount_ok) {
      return { error: appError(409, 'BID_TOO_LOW', `Minimum bid is ${formatInr(c.min_bid)}`, { min_bid: c.min_bid }) }
    }

    const bid = await auctionQueries.insertBid(db, { auctionId, bidderId: user.id, amount, key: idempotencyKey })
    const updated = await auctionQueries.applyBid(db, { auctionId, bidderId: user.id, amount })
    return { bid, extended: updated.end_time > c.end_time }
  }).catch((err) => {
    if (err.code === '23505') throw conflict('Another bid for this amount was just placed. Try a higher amount.', 'BID_CONFLICT')
    throw err
  })

  if (outcome.publish) await publishState(auctionId, outcome.publish)
  if (outcome.error) throw outcome.error

  const accepted = outcome.bid ?? outcome.replayed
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
