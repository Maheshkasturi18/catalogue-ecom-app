import * as repo from '../repositories/productRepository.js'
import { syncAuction } from './auctionService.js'
import { notFound } from '../utils/errors.js'

/** Shape shared by list cards and the detail page. */
function auctionBlock(r) {
  if (!r.auction_id) return null
  return {
    id: r.auction_id,
    status: r.auction_status,
    start_time: r.start_time,
    end_time: r.end_time,
    starting_price: r.starting_price,
    current_bid: r.current_bid,
    bid_count: r.bid_count,
    buy_now_price: r.buy_now_price,
    // Buy-Now disappears after the first bid (documented decision)
    buy_now_available:
      r.listing_type === 'auction_buynow' && r.bid_count === 0 && r.auction_status === 'open',
  }
}

const card = (r) => ({
  id: r.id,
  title: r.title,
  listing_type: r.listing_type,
  category: r.category,
  category_slug: r.category_slug,
  image: r.image,
  price: r.price, // fixed price, null for auctions
  display_price: r.display_price, // fixed price, or current bid / starting price
  stock: r.stock,
  auction: auctionBlock(r),
  created_at: r.created_at,
  server_time: r.server_time,
})

export async function listProducts(filters) {
  const rows = await repo.searchProducts(filters)
  const total = rows[0]?.total ?? 0
  return {
    items: rows.map(card),
    page: filters.page,
    limit: filters.limit,
    total,
    total_pages: Math.ceil(total / filters.limit),
    server_time: rows[0]?.server_time ?? new Date(),
  }
}

export async function getProduct(id) {
  let r = await repo.findProductById(id)
  if (!r) throw notFound('Product not found')
  if (r.auction_id) {
    // Make sure an expired auction shows as closed even if the background job is late
    await syncAuction(r.auction_id)
    r = await repo.findProductById(id)
  }
  return {
    ...card({ ...r, image: r.images[0], display_price: r.price ?? r.current_bid ?? r.starting_price }),
    description: r.description,
    specs: r.specs,
    images: r.images,
    seller_name: r.seller_name,
    auction: r.auction_id
      ? {
          ...auctionBlock(r),
          min_increment: r.min_increment,
          next_min_bid: r.next_min_bid,
          reserve_met: r.reserve_met,
        }
      : null,
    server_time: r.server_time,
  }
}

export const listCategories = () => repo.listCategories()

/** Product cards for a list of ids (used by Similar items and the assistant). */
export async function cardsByIds(ids) {
  return (await repo.getCardsByIds(ids)).map(card)
}
