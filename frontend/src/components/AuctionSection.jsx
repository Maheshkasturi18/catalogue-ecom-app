import { useAuction } from '../hooks/useAuction'
import BidHistory from './BidHistory'
import BidPanel from './BidPanel'
import { BuyNowButton } from './ListingActions'

/** Live price panel + bid history for an auction listing. */
export default function AuctionSection({ auctionId }) {
  const { auction, bids, offsetMs, connected, justExtended, error, placeBid, payForWin } = useAuction(auctionId)

  if (!auction) return <p className="text-sm text-gray-500">{error ?? 'Loading auction…'}</p>
  const live = auction.status === 'open' || auction.status === 'scheduled'

  return (
    <div className="space-y-4">
      <BidPanel auction={auction} offsetMs={offsetMs} justExtended={justExtended} onBid={placeBid} onPay={payForWin} />
      <BuyNowButton auction={auction} />
      {live && (
        <p className="flex items-center gap-1.5 text-xs text-gray-500">
          <span className={`inline-block h-2 w-2 rounded-full ${connected ? 'bg-emerald-500' : 'bg-amber-500'}`} />
          {connected ? 'Live: updates appear instantly' : 'Reconnecting…'}
        </p>
      )}
      <BidHistory bids={bids} />
    </div>
  )
}
