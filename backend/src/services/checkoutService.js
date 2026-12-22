import { pool, withTransaction } from '../db/pool.js'
import * as orderQueries from '../queries/order.js'
import * as cartQueries from '../queries/cart.js'
import { appError, badRequest, conflict, notFound } from '../utils/errors.js'
import { charge } from './paymentService.js'
import { publishState } from './auctionService.js'
import { sendEmail } from './notificationService.js'
import { formatInr } from '../utils/money.js'

// Builds the error thrown inside the transaction on a declined payment, so everything rolls back; it carries what was attempted.
const paymentDeclined = (reason, snapshot) => Object.assign(new Error(reason), { isDeclined: true, snapshot })

// Builds the 402 error for a declined payment.
const declinedError = (orderId) =>
  appError(402, 'PAYMENT_DECLINED', 'Your payment was declined. Nothing was charged and your items were not reserved.', {
    order_id: orderId,
  })

// Records a 'failed' order in its own transaction, because the rollback discarded the original order row.
async function recordFailedOrder(userId, key, snapshot) {
  try {
    return await withTransaction(async (db) => {
      const id = await orderQueries.insertOrder(db, { buyerId: userId, auctionId: snapshot.auctionId, key, status: 'failed' })
      for (const it of snapshot.items) await orderQueries.insertItem(db, id, it.productId, it.quantity, it.unitPrice, it.purchaseType)
      await orderQueries.recomputeTotal(db, id)
      return id
    })
  } catch (err) {
    if (err.code === '23505') return (await orderQueries.findByKey(pool, userId, key)).id
    throw err
  }
}

// Sends the order confirmation email.
function emailPaid(user, order) {
  const lines = order.items.map((i) => `- ${i.title} x${i.quantity} @ ${formatInr(i.unit_price)}`).join('\n')
  sendEmail({ to: user.email, subject: `Order #${order.id} confirmed`, body: `Hi ${user.name},\nThanks for your order. Total ${formatInr(order.total)}.\n${lines}` })
}

// Builds the response for a paid order and emails the confirmation unless this is a replay of an earlier request.
async function orderResponse(user, orderId, replayed) {
  const order = await orderQueries.getOrder(pool, user.id, orderId)
  if (!replayed) emailPaid(user, order)
  return { replayed, order }
}

// Runs a paying transaction one buyer at a time, returning the first result for a repeated key and recording a failed order on a decline.
async function runOrder({ user, idempotencyKey, duplicateError, run }) {
  const result = await withTransaction(async (db) => {
    await orderQueries.lockBuyer(db, user.id)
    const prior = await orderQueries.findByKey(db, user.id, idempotencyKey)
    if (prior) return { orderId: prior.id, replayed: true, status: prior.status }
    return { orderId: await run(db), replayed: false }
  }).catch(async (err) => {
    if (err.isDeclined) throw declinedError(await recordFailedOrder(user.id, idempotencyKey, err.snapshot))
    if (err.code === '23505') throw duplicateError
    throw err
  })
  if (result.status === 'failed') throw declinedError(result.orderId)
  return result
}

// Buys everything in the cart in one transaction: live prices, atomic stock, locked Buy-Now auctions, mock payment, full rollback on a decline.
export async function checkout({ user, idempotencyKey, simulateFailure = false }) {
  const closedAuctions = []

  const { orderId, replayed } = await runOrder({
    user,
    idempotencyKey,
    duplicateError: conflict('This order was already submitted', 'DUPLICATE_ORDER'),
    run: async (db) => {
      const lines = await orderQueries.cartLines(db, user.id)
      if (lines.length === 0) throw badRequest('Your cart is empty', 'CART_EMPTY')

      const orderId = await orderQueries.insertOrder(db, { buyerId: user.id, key: idempotencyKey })
      const snapshot = { items: [], auctionId: null }

      for (const line of lines) {
        if (line.purchase_type === 'fixed') {
          const reserved = await orderQueries.reserveStock(db, line.product_id, line.qty)
          if (!reserved) {
            const p = await orderQueries.describeStockProblem(db, line.product_id)
            if (!p || p.status !== 'active' || p.listing_type !== 'fixed') throw conflict(`${line.title} is no longer available`, 'ITEM_UNAVAILABLE')
            throw conflict(p.stock === 0 ? `${p.title} is out of stock` : `Only ${p.stock} of ${p.title} left`, 'OUT_OF_STOCK')
          }
          await orderQueries.insertItem(db, orderId, line.product_id, line.qty, reserved.price, 'fixed')
          snapshot.items.push({ productId: line.product_id, quantity: line.qty, unitPrice: reserved.price, purchaseType: 'fixed' })
        } else {
          const a = await orderQueries.lockBuyNowAuction(db, line.product_id)
          const reason =
            !a || a.product_status !== 'active' || a.listing_type !== 'auction_buynow' ? 'is no longer available'
            : a.status !== 'open' || a.ended ? 'has already ended'
            : a.bid_count > 0 ? 'has received a bid, so Buy Now is gone'
            : null
          if (reason) throw conflict(`${a?.title ?? line.title} ${reason}`, 'BUY_NOW_UNAVAILABLE')
          if (!(await orderQueries.takeLastUnit(db, line.product_id))) throw conflict(`${a.title} is no longer available`, 'BUY_NOW_UNAVAILABLE')
          await orderQueries.closeAuctionForBuyNow(db, a.id, user.id)
          await orderQueries.insertItem(db, orderId, line.product_id, 1, a.buy_now_price, 'buy_now')
          snapshot.items.push({ productId: line.product_id, quantity: 1, unitPrice: a.buy_now_price, purchaseType: 'buy_now' })
          closedAuctions.push(a.id)
          snapshot.auctionId = lines.filter((l) => l.purchase_type === 'buy_now').length === 1 ? a.id : null
        }
      }

      const total = await orderQueries.recomputeTotal(db, orderId)
      const payment = await charge({ amount: total, simulateFailure })
      if (!payment.ok) throw paymentDeclined(payment.reason, snapshot)

      await orderQueries.setStatus(db, orderId, 'paid')
      await cartQueries.clearCart(db, user.id)
      return orderId
    },
  })

  if (!replayed) for (const id of closedAuctions) await publishState(id, 'closed')
  return orderResponse(user, orderId, replayed)
}

// Pays for an auction the buyer won, with the same guarantees as checkout.
export async function payForWin({ user, auctionId, idempotencyKey, simulateFailure = false }) {
  const { orderId, replayed } = await runOrder({
    user,
    idempotencyKey,
    duplicateError: conflict('This win has already been paid for', 'ALREADY_PAID'),
    run: async (db) => {
      const win = await orderQueries.lockWin(db, auctionId)
      if (!win || win.status !== 'closed_sold' || win.winner_id !== user.id) throw notFound('You have not won this auction')
      if (await orderQueries.isAuctionItemPaid(db, win.product_id)) throw conflict('This win has already been paid for', 'ALREADY_PAID')

      const orderId = await orderQueries.insertOrder(db, { buyerId: user.id, auctionId: win.id, key: idempotencyKey })
      await orderQueries.insertItem(db, orderId, win.product_id, 1, win.current_bid, 'auction_win')
      const total = await orderQueries.recomputeTotal(db, orderId)
      const payment = await charge({ amount: total, simulateFailure })
      if (!payment.ok) {
        const item = { productId: win.product_id, quantity: 1, unitPrice: win.current_bid, purchaseType: 'auction_win' }
        throw paymentDeclined(payment.reason, { auctionId: win.id, items: [item] })
      }
      await orderQueries.setStatus(db, orderId, 'paid')
      return orderId
    },
  })

  return orderResponse(user, orderId, replayed)
}

// Lists the buyer's orders.
export const listOrders = (user) => orderQueries.listOrders(pool, user.id)

// Returns one of the buyer's orders, or 404 if it is not theirs.
export async function getOrder(user, id) {
  const order = await orderQueries.getOrder(pool, user.id, id)
  if (!order) throw notFound('Order not found')
  return order
}

// Lists the auctions the buyer has won.
export const listWins = (user) => orderQueries.listWins(pool, user.id)
