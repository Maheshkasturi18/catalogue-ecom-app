import { formatMoney } from '../utils/format'
import Countdown from './Countdown'

/** Price / current bid summary shared by cards and the product page. */
export default function PriceBlock({ product, offsetMs, large = false }) {
  const { auction } = product
  const amount = large ? 'text-3xl' : 'text-lg'

  if (!auction) {
    return (
      <div>
        <p className={`${amount} font-bold text-gray-900`}>{formatMoney(product.price)}</p>
        {product.stock === 0 ? (
          <p className="text-sm font-medium text-red-600">Out of stock</p>
        ) : product.stock <= 3 ? (
          <p className="text-sm text-amber-700">Only {product.stock} left</p>
        ) : null}
      </div>
    )
  }

  const scheduled = auction.status === 'scheduled'
  return (
    <div>
      <p className="text-xs uppercase tracking-wide text-gray-500">
        {auction.bid_count > 0 ? `Current bid · ${auction.bid_count} bid${auction.bid_count === 1 ? '' : 's'}` : 'Starting bid'}
      </p>
      <p className={`${amount} font-bold text-gray-900`}>{formatMoney(product.display_price)}</p>
      <p className="text-sm text-gray-600">
        {scheduled ? (
          <Countdown endTime={auction.start_time} offsetMs={offsetMs} prefix="Starts in " />
        ) : (
          <Countdown endTime={auction.end_time} offsetMs={offsetMs} prefix="Ends in " />
        )}
      </p>
      {auction.buy_now_available && (
        <p className="mt-1 text-sm text-violet-700">Buy Now {formatMoney(auction.buy_now_price)}</p>
      )}
    </div>
  )
}
