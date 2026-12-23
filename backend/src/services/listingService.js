import { auctionProblems } from '../validation/listing.js'
import { placeholderUrl } from '../utils/placeholderUrl.js'
import { withTransaction, pool } from '../db/pool.js'
import * as listingQueries from '../queries/listing.js'
import { publishState } from './auctionService.js'
import { badRequest, conflict, notFound } from '../utils/errors.js'
import { embedProductBestEffort } from './embeddingService.js'

const LOCKED_AFTER_FIRST_BID = ['starting_price', 'min_increment', 'reserve_price', 'start_time', 'buy_now_price']
const iso = (d) => new Date(d).toISOString()

const invalid = (path, message) => badRequest('Invalid input', 'VALIDATION_ERROR', [{ path, message }])

// Lists all products for the admin table.
export const listAll = () => listingQueries.listForAdmin(pool)

// Returns one product's full editable record, including the reserve price.
export async function getOne(id) {
  const row = await listingQueries.getForAdmin(pool, id)
  if (!row) throw notFound('Product not found')
  return row
}

// Creates a product (and its auction), then embeds it so it becomes searchable by meaning.
export async function createListing(user, input) {
  const id = await withTransaction(async (db) => {
    const category = await listingQueries.getCategory(db, input.category_id)
    if (!category) throw invalid('category_id', 'Unknown category')
    const isAuction = input.listing_type !== 'fixed'
    const productId = await listingQueries.insertProduct(db, {
      seller_id: user.id,
      category_id: category.id,
      title: input.title,
      description: input.description,
      specs: input.specs,
      images: input.images.length ? input.images : [placeholderUrl(input.title, 1), placeholderUrl(input.title, 2)],
      listing_type: input.listing_type,
      price: isAuction ? null : input.price,
      stock: isAuction ? 1 : input.stock,
    })
    if (isAuction) await listingQueries.insertAuction(db, productId, input.auction)
    return productId
  })
  await embedProductBestEffort(id)
  return getOne(id)
}

// Edits a listing under a row lock, enforcing the rules that freeze auction settings once bidding has started.
export async function updateListing(id, patch) {
  const auctionId = await withTransaction(async (db) => {
    if (!(await listingQueries.lockForUpdate(db, id))) throw notFound('Product not found')
    const cur = await listingQueries.getForAdmin(db, id)

    const product = {}
    for (const k of ['title', 'description', 'category_id', 'images', 'status']) if (patch[k] !== undefined) product[k] = patch[k]
    if (patch.specs !== undefined) product.specs = JSON.stringify(patch.specs)
    if (patch.category_id !== undefined && !(await listingQueries.getCategory(db, patch.category_id))) throw invalid('category_id', 'Unknown category')
    if (patch.price !== undefined) {
      if (cur.listing_type !== 'fixed') throw invalid('price', 'Only fixed-price listings have a price')
      product.price = patch.price
    }
    if (patch.stock !== undefined) {
      if (cur.listing_type !== 'fixed') throw invalid('stock', 'An auction always sells exactly one item')
      product.stock = patch.stock
    }

    let auction = {}
    if (patch.auction) {
      if (!cur.auction_id) throw invalid('auction', 'This listing has no auction')
      if (cur.auction_status.startsWith('closed_') || cur.auction_status === 'cancelled') {
        throw conflict('This auction has ended and can no longer be edited', 'LISTING_LOCKED')
      }
      const a = patch.auction
      if (cur.bid_count > 0) {
        for (const k of LOCKED_AFTER_FIRST_BID) {
          if (a[k] !== undefined) throw conflict(`${k} cannot be changed after the first bid`, 'LISTING_LOCKED')
        }
        if (a.end_time && new Date(a.end_time) <= new Date(cur.end_time)) {
          throw conflict('After the first bid, the end time can only be extended', 'LISTING_LOCKED')
        }
      }
      if (a.start_time !== undefined && cur.auction_status === 'open') {
        throw conflict('The auction has already started, so the start time cannot change', 'LISTING_LOCKED')
      }
      const merged = {
        start_time: iso(cur.start_time), end_time: iso(cur.end_time),
        starting_price: cur.starting_price, reserve_price: cur.reserve_price,
        min_increment: cur.min_increment, buy_now_price: cur.buy_now_price, ...a,
      }
      if (cur.listing_type === 'auction' && merged.buy_now_price != null) throw invalid('auction.buy_now_price', 'This listing type has no Buy-Now price')
      if (cur.listing_type === 'auction_buynow' && merged.buy_now_price == null) throw invalid('auction.buy_now_price', 'Enter a Buy-Now price')
      const problems = auctionProblems(merged, { requireFuture: a.end_time !== undefined })
      if (problems.length) throw badRequest('Invalid input', 'VALIDATION_ERROR', problems)
      auction = a
    }

    await listingQueries.updateColumns(db, 'products', 'id', id, product)
    await listingQueries.updateColumns(db, 'auctions', 'id', cur.auction_id, auction)
    return Object.keys(auction).length ? cur.auction_id : null
  })

  if (auctionId) await publishState(auctionId, 'state')
  if (['title', 'description', 'specs', 'category_id'].some((k) => patch[k] !== undefined)) await embedProductBestEffort(id)
  return getOne(id)
}
