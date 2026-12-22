import * as productQueries from '../queries/product.js'
import { syncAuction } from './auctionService.js'
import { notFound } from '../utils/errors.js'

// Builds the auction summary shared by list cards and the detail page; Buy-Now disappears after the first bid.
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
    buy_now_available: r.listing_type === 'auction_buynow' && r.bid_count === 0 && r.auction_status === 'open',
  }
}

// Builds a product card; price is the fixed price (null for auctions) and display_price is whatever to show.
const card = (r) => ({
  id: r.id,
  title: r.title,
  listing_type: r.listing_type,
  category: r.category,
  category_slug: r.category_slug,
  image: r.image,
  price: r.price,
  display_price: r.display_price,
  stock: r.stock,
  auction: auctionBlock(r),
  created_at: r.created_at,
  server_time: r.server_time,
})

// Returns one page of product cards for the given search, filter and sort options.
export async function listProducts(filters) {
  const rows = await productQueries.searchProducts(filters)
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

// Returns the product detail page data, closing the auction first if its time has passed.
export async function getProduct(id) {
  let r = await productQueries.findProductById(id)
  if (!r) throw notFound('Product not found')
  if (r.auction_id) {
    await syncAuction(r.auction_id)
    r = await productQueries.findProductById(id)
  }
  return {
    ...card({ ...r, image: r.images[0], display_price: r.price ?? r.current_bid ?? r.starting_price }),
    description: r.description,
    specs: r.specs,
    images: r.images,
    seller_name: r.seller_name,
    auction: r.auction_id
      ? { ...auctionBlock(r), min_increment: r.min_increment, next_min_bid: r.next_min_bid, reserve_met: r.reserve_met }
      : null,
    server_time: r.server_time,
  }
}

// Lists the categories with their product counts.
export const listCategories = () => productQueries.listCategories()

// Returns product cards for the given ids, used by Similar items and the assistant.
export async function cardsByIds(ids) {
  return (await productQueries.getCardsByIds(ids)).map(card)
}
