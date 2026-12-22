import { z } from 'zod'
import { withTransaction, pool } from '../db/pool.js'
import * as repo from '../repositories/listingRepository.js'
import { publishState } from './auctionService.js'
import { badRequest, conflict, notFound } from '../utils/errors.js'
import { embedProductBestEffort } from './embeddingService.js'

// ------------------------------------------------------------------ validation
// Money is validated as a decimal string and handled by Postgres as NUMERIC.
const money = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim())
  .pipe(z.string().regex(/^\d{1,10}(\.\d{1,2})?$/, 'Enter an amount with up to 2 decimal places'))
  .refine((v) => Number(v) > 0, 'Must be greater than zero')
const isoDate = z.iso.datetime({ offset: true, message: 'Enter a valid date and time' })
const imageUrl = z
  .string()
  .max(500)
  .refine((u) => /^https?:\/\//.test(u) || u.startsWith('/'), 'Use an http(s) URL or a /path')

const auctionFields = z.object({
  start_time: isoDate,
  end_time: isoDate,
  starting_price: money,
  reserve_price: money.nullish(),
  min_increment: money,
  buy_now_price: money.nullish(),
})

const common = {
  title: z.string().trim().min(3, 'Title must be at least 3 characters').max(120),
  description: z.string().trim().max(4000),
  category_id: z.coerce.number().int().positive(),
  specs: z.record(z.string().max(60), z.string().max(200)),
  images: z.array(imageUrl).max(8),
  status: z.enum(['active', 'archived']),
  stock: z.coerce.number().int().min(0).max(100000),
}

/** Cross-field rules for an auction. Returns a list of problems (empty = valid). */
function auctionProblems(a, { requireFuture }) {
  const out = []
  const add = (path, message) => out.push({ path: `auction.${path}`, message })
  if (new Date(a.end_time) <= new Date(a.start_time)) add('end_time', 'End time must be after the start time')
  if (requireFuture && new Date(a.end_time) <= new Date()) add('end_time', 'End time must be in the future')
  if (a.reserve_price != null && Number(a.reserve_price) < Number(a.starting_price)) {
    add('reserve_price', 'Reserve price cannot be lower than the starting price')
  }
  if (a.buy_now_price != null && Number(a.buy_now_price) <= Number(a.starting_price)) {
    add('buy_now_price', 'Buy-Now price must be higher than the starting price')
  }
  return out
}

export const createSchema = z
  .object({
    ...common,
    description: common.description.default(''),
    specs: common.specs.default({}),
    images: common.images.default([]),
    status: common.status.default('active'),
    stock: common.stock.default(1),
    listing_type: z.enum(['fixed', 'auction', 'auction_buynow']),
    price: money.nullish(),
    auction: auctionFields.nullish(),
  })
  .superRefine((v, ctx) => {
    const fail = (path, message) => ctx.addIssue({ code: 'custom', path, message })
    if (v.listing_type === 'fixed') {
      if (v.price == null) fail(['price'], 'A fixed-price listing needs a price')
      if (v.auction) fail(['auction'], 'A fixed-price listing cannot have auction settings')
      return
    }
    if (v.price != null) fail(['price'], 'Auction listings use the starting price, not a fixed price')
    if (!v.auction) return fail(['auction'], 'Auction settings are required')
    if (v.listing_type === 'auction_buynow' && v.auction.buy_now_price == null) {
      fail(['auction', 'buy_now_price'], 'Enter a Buy-Now price')
    }
    if (v.listing_type === 'auction' && v.auction.buy_now_price != null) {
      fail(['auction', 'buy_now_price'], 'Choose "Auction + Buy Now" to set a Buy-Now price')
    }
    for (const p of auctionProblems(v.auction, { requireFuture: true })) fail(p.path.split('.'), p.message)
  })

// listing_type is immutable after creation, so an attempt to change it is an error (strict)
export const updateSchema = z
  .object({
    ...Object.fromEntries(Object.entries(common).map(([k, s]) => [k, s.optional()])),
    price: money.optional(),
    auction: auctionFields.partial().optional(),
  })
  .strict()

// ------------------------------------------------------------------- operations
const placeholder = (title, slug, v) => `/api/placeholder?t=${encodeURIComponent(title)}&c=${slug}&v=${v}`
const LOCKED_AFTER_FIRST_BID = ['starting_price', 'min_increment', 'reserve_price', 'start_time', 'buy_now_price']
const iso = (d) => new Date(d).toISOString()

const invalid = (path, message) => badRequest('Invalid input', 'VALIDATION_ERROR', [{ path, message }])

export async function listAll() {
  return repo.listForAdmin(pool)
}

export async function getOne(id) {
  const row = await repo.getForAdmin(pool, id)
  if (!row) throw notFound('Product not found')
  return row
}

export async function createListing(user, input) {
  const id = await withTransaction(async (db) => {
    const category = await repo.getCategory(db, input.category_id)
    if (!category) throw invalid('category_id', 'Unknown category')
    const isAuction = input.listing_type !== 'fixed'
    const productId = await repo.insertProduct(db, {
      seller_id: user.id,
      category_id: category.id,
      title: input.title,
      description: input.description,
      specs: input.specs,
      // No image supplied: generate placeholders so the listing still looks complete
      images: input.images.length ? input.images : [placeholder(input.title, category.slug, 1), placeholder(input.title, category.slug, 2)],
      listing_type: input.listing_type,
      price: isAuction ? null : input.price,
      stock: isAuction ? 1 : input.stock, // an auction sells exactly one item
    })
    if (isAuction) await repo.insertAuction(db, productId, input.auction)
    return productId
  })
  await embedProductBestEffort(id) // a new listing becomes searchable by meaning
  return getOne(id)
}

export async function updateListing(id, patch) {
  const auctionId = await withTransaction(async (db) => {
    // Lock first so an edit can never interleave with a bid on the same auction
    if (!(await repo.lockForUpdate(db, id))) throw notFound('Product not found')
    const cur = await repo.getForAdmin(db, id)

    const product = {}
    for (const k of ['title', 'description', 'category_id', 'images', 'status']) if (patch[k] !== undefined) product[k] = patch[k]
    if (patch.specs !== undefined) product.specs = JSON.stringify(patch.specs)
    if (patch.category_id !== undefined && !(await repo.getCategory(db, patch.category_id))) throw invalid('category_id', 'Unknown category')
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
        // Changing the rules under people who already bid would be unfair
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

    await repo.updateColumns(db, 'products', 'id', id, product)
    await repo.updateColumns(db, 'auctions', 'id', cur.auction_id, auction)
    return Object.keys(auction).length ? cur.auction_id : null
  })

  if (auctionId) await publishState(auctionId, 'state') // viewers see an end-time change at once
  // The text the embedding describes changed, so refresh it (an AI outage never blocks an edit)
  if (['title', 'description', 'specs', 'category_id'].some((k) => patch[k] !== undefined)) await embedProductBestEffort(id)
  return getOne(id)
}
