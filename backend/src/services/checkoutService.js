import { pool, withTransaction } from '../db/pool.js'
import * as orders from '../repositories/orderRepository.js'
import * as cartRepo from '../repositories/cartRepository.js'
import { AppError, badRequest, conflict, notFound } from '../utils/errors.js'
import { charge } from './paymentService.js'
import { publishState } from './auctionService.js'
import { sendEmail } from './notificationService.js'
import { formatInr } from '../utils/money.js'

/** Thrown inside the transaction so everything (stock, auction state) rolls back. */
class PaymentDeclined extends Error {
  constructor(reason, snapshot) {
    super(reason)
    this.snapshot = snapshot // what the buyer tried to buy, so a "failed" order can be recorded afterwards
  }
}

const declinedError = (orderId) =>
  new AppError(402, 'PAYMENT_DECLINED', 'Your payment was declined. Nothing was charged and your items were not reserved.', {
    order_id: orderId,
  })

/** Records a failed order after the main transaction rolled back (the rollback itself discards the order row). */
async function recordFailedOrder(userId, key, snapshot) {
  try {
    return await withTransaction(async (db) => {
      const id = await orders.insertOrder(db, { buyerId: userId, auctionId: snapshot.auctionId, key, status: 'failed' })
      for (const it of snapshot.items) await orders.insertItem(db, id, it.productId, it.quantity, it.unitPrice, it.purchaseType)
      await orders.recomputeTotal(db, id)
      return id
    })
  } catch (err) {
    if (err.code === '23505') return (await orders.findByKey(pool, userId, key)).id // a concurrent retry recorded it first
    throw err
  }
}

async function paidOrderResponse(userId, orderId, replayed) {
  return { replayed, order: await orders.getOrder(pool, userId, orderId) }
}

function emailPaid(user, order) {
  const lines = order.items.map((i) => `- ${i.title} x${i.quantity} @ ${formatInr(i.unit_price)}`).join('\n')
  sendEmail({ to: user.email, subject: `Order #${order.id} confirmed`, body: `Hi ${user.name},\nThanks for your order. Total ${formatInr(order.total)}.\n${lines}` })
}

/**
 * Buys everything in the cart in ONE transaction:
 *  - prices are re-read from the database (the cart never stores a price)
 *  - stock is taken with `UPDATE ... WHERE stock >= qty` and the affected rows are checked
 *  - a Buy-Now locks the auction row, so it cannot race a bid or another Buy-Now
 *  - the mock payment runs inside; a decline rolls stock and auctions back
 * The Idempotency-Key makes a double submit return the first result.
 */
export async function checkout({ user, idempotencyKey, simulateFailure = false }) {
  let declined = null
  const closedAuctions = []

  const result = await withTransaction(async (db) => {
    // One checkout at a time per buyer: serialises double clicks and Pay Now races
    await db.query('SELECT pg_advisory_xact_lock($1)', [user.id])
    const prior = await orders.findByKey(db, user.id, idempotencyKey)
    if (prior) return { replayedOrderId: prior.id, status: prior.status }

    const lines = await orders.cartLines(db, user.id)
    if (lines.length === 0) throw badRequest('Your cart is empty', 'CART_EMPTY')

    const orderId = await orders.insertOrder(db, { buyerId: user.id, key: idempotencyKey })
    const snapshot = { items: [], auctionId: null }

    for (const line of lines) {
      if (line.purchase_type === 'fixed') {
        const reserved = await orders.reserveStock(db, line.product_id, line.qty)
        if (!reserved) {
          const p = await orders.describeStockProblem(db, line.product_id)
          if (!p || p.status !== 'active' || p.listing_type !== 'fixed') throw conflict(`${line.title} is no longer available`, 'ITEM_UNAVAILABLE')
          throw conflict(p.stock === 0 ? `${p.title} is out of stock` : `Only ${p.stock} of ${p.title} left`, 'OUT_OF_STOCK')
        }
        await orders.insertItem(db, orderId, line.product_id, line.qty, reserved.price, 'fixed')
        snapshot.items.push({ productId: line.product_id, quantity: line.qty, unitPrice: reserved.price, purchaseType: 'fixed' })
      } else {
        const a = await orders.lockBuyNowAuction(db, line.product_id)
        const reason =
          !a || a.product_status !== 'active' || a.listing_type !== 'auction_buynow' ? 'is no longer available'
          : a.status !== 'open' || a.ended ? 'has already ended'
          : a.bid_count > 0 ? 'has received a bid, so Buy Now is gone'
          : null
        if (reason) throw conflict(`${a?.title ?? line.title} ${reason}`, 'BUY_NOW_UNAVAILABLE')
        if (!(await orders.takeLastUnit(db, line.product_id))) throw conflict(`${a.title} is no longer available`, 'BUY_NOW_UNAVAILABLE')
        await orders.closeAuctionForBuyNow(db, a.id, user.id) // later bids are now rejected
        await orders.insertItem(db, orderId, line.product_id, 1, a.buy_now_price, 'buy_now')
        snapshot.items.push({ productId: line.product_id, quantity: 1, unitPrice: a.buy_now_price, purchaseType: 'buy_now' })
        closedAuctions.push(a.id)
        snapshot.auctionId = lines.filter((l) => l.purchase_type === 'buy_now').length === 1 ? a.id : null
      }
    }

    const total = await orders.recomputeTotal(db, orderId)
    const payment = await charge({ amount: total, simulateFailure })
    if (!payment.ok) throw new PaymentDeclined(payment.reason, snapshot)

    await orders.setStatus(db, orderId, 'paid')
    await cartRepo.clearCart(db, user.id)
    return { orderId }
  }).catch((err) => {
    if (err instanceof PaymentDeclined) {
      declined = err
      return null
    }
    if (err.code === '23505') throw conflict('This order was already submitted', 'DUPLICATE_ORDER')
    throw err
  })

  if (declined) {
    const failedId = await recordFailedOrder(user.id, idempotencyKey, declined.snapshot)
    throw declinedError(failedId)
  }
  if (result.replayedOrderId) {
    if (result.status === 'failed') throw declinedError(result.replayedOrderId)
    return paidOrderResponse(user.id, result.replayedOrderId, true)
  }

  for (const id of closedAuctions) await publishState(id, 'closed') // viewers see a Buy-Now end the auction at once
  const response = await paidOrderResponse(user.id, result.orderId, false)
  emailPaid(user, response.order)
  return response
}

/** "Pay Now" for an auction the buyer won. Same guarantees as checkout. */
export async function payForWin({ user, auctionId, idempotencyKey, simulateFailure = false }) {
  let declined = null

  const result = await withTransaction(async (db) => {
    await db.query('SELECT pg_advisory_xact_lock($1)', [user.id])
    const prior = await orders.findByKey(db, user.id, idempotencyKey)
    if (prior) return { replayedOrderId: prior.id, status: prior.status }

    const win = await orders.lockWin(db, auctionId)
    // Someone else's auction looks exactly like a missing one
    if (!win || win.status !== 'closed_sold' || win.winner_id !== user.id) throw notFound('You have not won this auction')
    if (await orders.isAuctionItemPaid(db, win.product_id)) throw conflict('This win has already been paid for', 'ALREADY_PAID')

    const orderId = await orders.insertOrder(db, { buyerId: user.id, auctionId: win.id, key: idempotencyKey })
    await orders.insertItem(db, orderId, win.product_id, 1, win.current_bid, 'auction_win')
    const total = await orders.recomputeTotal(db, orderId)
    const payment = await charge({ amount: total, simulateFailure })
    if (!payment.ok) {
      throw new PaymentDeclined(payment.reason, { auctionId: win.id, items: [{ productId: win.product_id, quantity: 1, unitPrice: win.current_bid, purchaseType: 'auction_win' }] })
    }
    await orders.setStatus(db, orderId, 'paid')
    return { orderId }
  }).catch((err) => {
    if (err instanceof PaymentDeclined) {
      declined = err
      return null
    }
    if (err.code === '23505') throw conflict('This win has already been paid for', 'ALREADY_PAID') // unique index backstop
    throw err
  })

  if (declined) throw declinedError(await recordFailedOrder(user.id, idempotencyKey, declined.snapshot)) // win stays payable
  if (result.replayedOrderId) {
    if (result.status === 'failed') throw declinedError(result.replayedOrderId)
    return paidOrderResponse(user.id, result.replayedOrderId, true)
  }
  const response = await paidOrderResponse(user.id, result.orderId, false)
  emailPaid(user, response.order)
  return response
}

export const listOrders = (user) => orders.listOrders(pool, user.id)
export async function getOrder(user, id) {
  const order = await orders.getOrder(pool, user.id, id)
  if (!order) throw notFound('Order not found')
  return order
}
export const listWins = (user) => orders.listWins(pool, user.id)
