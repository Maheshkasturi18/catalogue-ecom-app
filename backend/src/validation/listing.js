import { z } from 'zod'

// Money is accepted as a decimal string with up to 2 decimals and handled by Postgres as NUMERIC.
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

// Checks the auction fields against each other and returns a list of problems (empty when valid).
export function auctionProblems(a, { requireFuture }) {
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

// Validates a new listing, including which fields each listing type needs.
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

// Validates an edit; strict, so trying to change the immutable listing_type is an error.
export const updateSchema = z
  .object({
    ...Object.fromEntries(Object.entries(common).map(([k, s]) => [k, s.optional()])),
    price: money.optional(),
    auction: auctionFields.partial().optional(),
  })
  .strict()

