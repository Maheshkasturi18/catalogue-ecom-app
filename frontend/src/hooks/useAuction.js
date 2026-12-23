import { useCallback, useEffect, useRef, useState } from 'react'
import { API_BASE, api } from '../api'

const POLL_MS = 10_000 // slow safety-net refresh in case an event is ever missed

/**
 * Live state of one auction: initial fetch, then Server-Sent Events push updates.
 * - On every (re)connect the full state is refetched, because SSE is not durable.
 * - A slow poll acts as a backup.
 * - Events are applied only if they are not older than what we already show.
 */
export function useAuction(auctionId) {
  const [auction, setAuction] = useState(null)
  const [bids, setBids] = useState([])
  const [offsetMs, setOffsetMs] = useState(0) // server time minus client time
  const [connected, setConnected] = useState(false)
  const [justExtended, setJustExtended] = useState(false) // true for a few seconds after anti-sniping adds time
  const flashTimer = useRef(null)
  const [error, setError] = useState(null)
  // Bid amounts are unique per auction, so "my last accepted amount === current bid" means I lead
  const myAmount = useRef(null)

  const flashExtended = useCallback(() => {
    setJustExtended(true)
    clearTimeout(flashTimer.current)
    flashTimer.current = setTimeout(() => setJustExtended(false), 8000)
  }, [])

  const applyState = useCallback((next) => {
    setOffsetMs(Date.parse(next.server_time) - Date.now())
    setAuction((cur) => {
      if (cur && new Date(next.end_time) > new Date(cur.end_time) && next.bid_count > cur.bid_count) flashExtended()
      return next
    })
  }, [flashExtended])

  const refresh = useCallback(async () => {
    try {
      const [a, b] = await Promise.all([api.get(`/auctions/${auctionId}`), api.get(`/auctions/${auctionId}/bids`)])
      if (a.auction.you_are_highest) myAmount.current = a.auction.current_bid
      applyState(a.auction)
      setBids(b.items)
      setError(null)
    } catch (e) {
      setError(e.message)
    }
  }, [auctionId, applyState])

  useEffect(() => {
    // Defer so the first fetch is not a synchronous setState inside the effect body
    const first = setTimeout(refresh, 0)
    const poll = setInterval(refresh, POLL_MS)
    const es = new EventSource(`${API_BASE}/auctions/${auctionId}/stream`)

    es.onopen = () => {
      setConnected(true)
      refresh() // (re)connected: never trust what we missed
    }
    es.onerror = () => setConnected(false) // the browser reconnects by itself

    const onEvent = (e) => {
      const ev = JSON.parse(e.data)
      if (ev.type === 'closed') return refresh() // final state, incl. whether I won
      setOffsetMs(Date.parse(ev.auction.server_time) - Date.now())
      setAuction((cur) => {
        // ignore a stale event that arrived out of order
        if (cur && ev.auction.bid_count < cur.bid_count) return cur
        if (cur && new Date(ev.auction.end_time) > new Date(cur.end_time) && ev.auction.bid_count > cur.bid_count) flashExtended()
        return {
          ...ev.auction,
          you_are_highest: ev.auction.current_bid != null && ev.auction.current_bid === myAmount.current,
          you_won: cur?.you_won ?? false,
          you_paid: cur?.you_paid ?? false,
        }
      })
      if (ev.type === 'bid' && ev.bid) {
        setBids((cur) =>
          cur.some((b) => b.amount === ev.bid.amount)
            ? cur
            : [{ id: `live-${ev.bid.amount}`, amount: ev.bid.amount, created_at: ev.bid.created_at, bidder: ev.bid.bidder, is_you: ev.bid.amount === myAmount.current }, ...cur],
        )
      }
    }
    for (const t of ['bid', 'state', 'closed']) es.addEventListener(t, onEvent)

    return () => {
      clearTimeout(first)
      clearInterval(poll)
      clearTimeout(flashTimer.current)
      es.close()
    }
  }, [auctionId, refresh, flashExtended])

  /** Places a bid. `idempotencyKey` makes a retry of the same attempt safe. */
  const placeBid = useCallback(
    async (amount, idempotencyKey) => {
      const send = () => api.post(`/auctions/${auctionId}/bids`, { amount }, { 'Idempotency-Key': idempotencyKey })
      let res
      try {
        res = await send()
      } catch (err) {
        // A network failure or gateway error (502-504) leaves us unsure whether the bid landed.
        // Retrying with the SAME key is safe: the server returns the earlier result instead of bidding twice.
        const transient = err instanceof TypeError || (err.status >= 502 && err.status <= 504)
        if (!transient) throw err
        res = await send()
      }
      myAmount.current = res.bid.amount
      applyState(res.auction)
      api.get(`/auctions/${auctionId}/bids`).then((b) => setBids(b.items)).catch(() => {})
      return res
    },
    [auctionId, applyState],
  )

  // Pays for the auction the user won, then reloads the state so the button turns into "Paid".
  const payForWin = useCallback(
    async (idempotencyKey, simulateFailure) => {
      await api.post(`/wins/${auctionId}/pay`, simulateFailure ? { simulate_failure: true } : {}, { 'Idempotency-Key': idempotencyKey })
      await refresh()
    },
    [auctionId, refresh],
  )

  return { auction, bids, offsetMs, connected, justExtended, error, placeBid, payForWin, refresh }
}
