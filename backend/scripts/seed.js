// Seed script. Users and categories are upserted. Catalogue and transactional data
// (products, auctions, bids, carts, orders) are reset every run so that auction end
// times are fresh, relative to *now*. Re-run `npm run db:seed` to restart the demo.
import bcrypt from 'bcryptjs'
import { pool } from '../src/db/pool.js'
import { readFile } from 'node:fs/promises'
import pgvector from 'pgvector'
import { embeddingText, textHash } from '../src/ai/embeddingText.js'
import { CATEGORIES, PRODUCTS } from './seedData.js'

// Demo credentials. Throwaway values for local testing, documented in the README.
export const DEMO_PASSWORD = 'Password123!'

const USERS = [
  { email: 'admin@marketplace.test', name: 'Admin Seller', role: 'admin' },
  { email: 'buyer1@marketplace.test', name: 'Rahul Sharma', role: 'buyer' },
  { email: 'buyer2@marketplace.test', name: 'Priya Nair', role: 'buyer' },
]

const placeholder = (title, cat, v) => `/api/placeholder?t=${encodeURIComponent(title)}&c=${cat}&v=${v}`
const minutes = (n) => `${n} minutes`

/** Precomputed vectors (made once by `npm run ai:embed`) so Similar items works without an API key. */
async function loadSeedEmbeddings() {
  try {
    return JSON.parse(await readFile(new URL('./seedEmbeddings.json', import.meta.url), 'utf8'))
  } catch {
    return null
  }
}

async function seed() {
  const precomputed = await loadSeedEmbeddings()
  let embedded = 0
  let stale = 0
  const client = await pool.connect()
  try {
    await client.query('BEGIN')

    const hash = await bcrypt.hash(DEMO_PASSWORD, 10)
    for (const u of USERS) {
      await client.query(
        `INSERT INTO users (email, name, role, password_hash) VALUES ($1, $2, $3, $4)
         ON CONFLICT (lower(email)) DO UPDATE SET name = EXCLUDED.name, role = EXCLUDED.role,
           password_hash = EXCLUDED.password_hash`,
        [u.email, u.name, u.role, hash],
      )
    }
    for (const c of CATEGORIES) {
      await client.query('INSERT INTO categories (name, slug) VALUES ($1, $2) ON CONFLICT (slug) DO NOTHING', [c.name, c.slug])
    }

    await client.query('TRUNCATE order_items, orders, cart_items, bids, auctions, products RESTART IDENTITY CASCADE')

    const { rows: userRows } = await client.query('SELECT id, email FROM users')
    const idOf = (email) => userRows.find((u) => u.email === email).id
    const sellerId = idOf('admin@marketplace.test')
    const buyers = [idOf('buyer1@marketplace.test'), idOf('buyer2@marketplace.test')] // bids refer to buyers by 1/2
    const { rows: catRows } = await client.query('SELECT id, slug FROM categories')
    const catId = (slug) => catRows.find((c) => c.slug === slug).id

    let auctions = 0
    for (const p of PRODUCTS) {
      const { rows } = await client.query(
        `INSERT INTO products (seller_id, category_id, title, description, specs, images, listing_type, price, stock)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
        [
          sellerId, catId(p.category), p.title, p.description, JSON.stringify(p.specs),
          [placeholder(p.title, p.category, 1), placeholder(p.title, p.category, 2)],
          p.listing_type, p.price ?? null, p.stock,
        ],
      )
      const productId = rows[0].id
      const categoryName = CATEGORIES.find((c) => c.slug === p.category).name
      const known = precomputed?.items?.[p.title]
      if (known) {
        // only use a vector if it was made from exactly this text (otherwise it would describe a different product)
        if (known.hash === textHash(embeddingText({ ...p, category: categoryName }))) {
          await client.query('UPDATE products SET embedding = $2::vector, embedding_model = $3 WHERE id = $1', [productId, pgvector.toSql(known.vector), precomputed.model])
          embedded++
        } else stale++
      }
      const a = p.auction
      if (!a) continue
      auctions++

      const status = a.start > 0 ? 'scheduled' : 'open'
      const { rows: ar } = await client.query(
        `INSERT INTO auctions (product_id, start_time, end_time, starting_price, reserve_price, min_increment, buy_now_price, status)
         VALUES ($1, now() + $2::interval, now() + $3::interval, $4, $5, $6, $7, $8) RETURNING id`,
        [productId, minutes(a.start), minutes(a.end), a.starting, a.reserve ?? null, a.increment, a.buyNow ?? null, status],
      )
      // Pre-existing bids keep the auction row consistent with the bid history
      for (const [who, amount, agoMin] of a.bids ?? []) {
        const bidder = buyers[who - 1]
        await client.query(
          `INSERT INTO bids (auction_id, bidder_id, amount, idempotency_key, created_at)
           VALUES ($1, $2, $3, $4, now() - $5::interval)`,
          [ar[0].id, bidder, amount, `seed-${ar[0].id}-${amount}`, minutes(agoMin)],
        )
        await client.query(
          `UPDATE auctions SET current_bid = $2, highest_bidder_id = $3, bid_count = bid_count + 1 WHERE id = $1`,
          [ar[0].id, amount, bidder],
        )
      }
    }

    await client.query('COMMIT')
    console.log(`Seeded ${USERS.length} users, ${CATEGORIES.length} categories, ${PRODUCTS.length} products (${auctions} auctions)`)
    if (embedded) console.log(`Loaded ${embedded} precomputed product embeddings (${precomputed.model})`)
    if (stale) console.log(`WARNING: ${stale} embeddings are out of date for the current seed data. Run: npm run ai:embed`)
    if (!precomputed) console.log('No scripts/seedEmbeddings.json yet: Similar items falls back to same-category until you run: npm run ai:embed')
  } catch (err) {
    await client.query('ROLLBACK')
    throw err
  } finally {
    client.release()
  }
}

seed()
  .catch((err) => {
    console.error('Seed failed:', err.message)
    process.exitCode = 1
  })
  .finally(() => pool.end())
