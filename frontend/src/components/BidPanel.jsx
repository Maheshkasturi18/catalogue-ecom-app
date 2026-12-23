import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { formatDateTime, formatMoney } from '../utils/format'
import Countdown from './Countdown'
import PaymentBox from './PaymentBox'

const AMOUNT = /^\d{1,10}(\.\d{1,2})?$/

export default function BidPanel({ auction, offsetMs, justExtended, onBid, onPay }) {
  const { user } = useAuth()
  const [typed, setTyped] = useState(null) // null = follow the suggested minimum
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const key = useRef(crypto.randomUUID())

  const value = typed ?? String(Number(auction.next_min_bid))
  const open = auction.status === 'open'

  async function submit(e) {
    e.preventDefault()
    setError(null)
    if (!AMOUNT.test(value.trim())) return setError('Enter a valid amount, e.g. 6500 or 6500.50')
    setBusy(true)
    try {
      await onBid(value.trim(), key.current)
      key.current = crypto.randomUUID() // next attempt is a new bid
      setTyped(null)
    } catch (err) {
      setError(err.message) // same key is kept, so a network retry cannot double-bid
    } finally {
      setBusy(false)
    }
  }

  // ----- ended
  if (auction.status.startsWith('closed_') || auction.status === 'cancelled') {
    return (
      <div className="rounded-lg border border-gray-200 bg-white p-4">
        <p className="text-xs uppercase tracking-wide text-gray-500">Auction ended</p>
        {auction.outcome === 'sold' ? (
          <>
            <p className="text-3xl font-bold">{formatMoney(auction.current_bid)}</p>
            <p className="text-sm text-gray-600">Sold to {auction.highest_bidder} after {auction.bid_count} bids</p>
            {auction.you_won && auction.you_paid && (
              <p className="mt-2 rounded bg-emerald-50 p-2 text-sm font-medium text-emerald-800">You won this auction and paid for it. <Link to="/orders" className="underline">View your orders</Link>.</p>
            )}
            {auction.you_won && !auction.you_paid && (
              <div className="mt-3 space-y-2">
                <p className="rounded bg-emerald-50 p-2 text-sm font-medium text-emerald-800">You won this auction. Pay now, or find it later under <Link to="/wins" className="underline">My wins</Link>.</p>
                <PaymentBox amount={auction.current_bid} label="Pay Now" onPaid={onPay} />
              </div>
            )}
          </>
        ) : (
          <>
            {auction.bid_count > 0 && <p className="text-3xl font-bold">{formatMoney(auction.current_bid)}</p>}
            <p className="mt-1 text-gray-700">
              {auction.status === 'cancelled'
                ? 'This auction was cancelled.'
                : auction.bid_count > 0
                  ? 'Ended without a sale: the highest bid did not reach the seller\'s reserve price, so nobody won.'
                  : 'Ended without a sale: there were no bids.'}
            </p>
          </>
        )}
      </div>
    )
  }

  return (
    <div className="rounded-lg border border-gray-200 bg-white p-4">
      <p className="text-xs uppercase tracking-wide text-gray-500">
        {auction.bid_count > 0 ? `Current bid · ${auction.bid_count} bid${auction.bid_count === 1 ? '' : 's'}` : 'Starting bid'}
      </p>
      <p className="text-3xl font-bold text-gray-900" data-testid="current-bid">
        {formatMoney(auction.current_bid ?? auction.starting_price)}
      </p>
      <p className="text-sm text-gray-600">
        {open ? (
          <Countdown endTime={auction.end_time} offsetMs={offsetMs} prefix="Ends in " />
        ) : (
          <Countdown endTime={auction.start_time} offsetMs={offsetMs} prefix="Starts in " />
        )}
        <span className="text-gray-400"> · {formatDateTime(open ? auction.end_time : auction.start_time)}</span>
      </p>
      {justExtended && (
        <p className="mt-2 rounded bg-amber-50 p-2 text-sm text-amber-800">A late bid added 2 minutes to the auction.</p>
      )}
      {auction.highest_bidder && (
        <p className="mt-2 text-sm text-gray-600">
          Highest bidder: <span className="font-medium">{auction.you_are_highest ? 'You' : auction.highest_bidder}</span>
          {' · '}Reserve {auction.reserve_met ? 'met' : 'not met yet'}
        </p>
      )}
      {auction.buy_now_available && <p className="mt-1 text-sm text-violet-700">Buy Now {formatMoney(auction.buy_now_price)}</p>}

      <div className="mt-4 border-t border-gray-100 pt-4">
        {!user ? (
          <p className="text-sm">
            <Link to="/login" className="font-medium text-indigo-600 hover:underline">Log in</Link> to place a bid.
          </p>
        ) : user.role !== 'buyer' ? (
          <p className="text-sm text-gray-600">Sellers and admins cannot bid on listings.</p>
        ) : !open ? (
          <p className="text-sm text-gray-600">Bidding opens when the auction starts.</p>
        ) : auction.you_are_highest ? (
          <p data-testid="leading-notice" className="rounded bg-emerald-50 p-2 text-sm font-medium text-emerald-800">
            You are the highest bidder. You can bid again if someone outbids you.
          </p>
        ) : (
          <form onSubmit={submit} className="space-y-2">
            <label className="block text-sm font-medium" htmlFor="bid-amount">
              Your bid <span className="font-normal text-gray-500">(minimum {formatMoney(auction.next_min_bid)})</span>
            </label>
            <div className="flex gap-2">
              <input
                id="bid-amount"
                inputMode="decimal"
                value={value}
                onChange={(e) => {
                  setTyped(e.target.value)
                  key.current = crypto.randomUUID() // a different amount is a different attempt
                }}
                className="min-w-0 flex-1 rounded-md border border-gray-300 px-3 py-2 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200"
              />
              <button type="submit" disabled={busy} className="rounded-md bg-indigo-600 px-5 font-medium text-white hover:bg-indigo-700 disabled:opacity-60">
                {busy ? 'Bidding…' : 'Place bid'}
              </button>
            </div>
            {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
          </form>
        )}
      </div>
    </div>
  )
}
