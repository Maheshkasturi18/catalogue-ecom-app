import bcrypt from 'bcryptjs'
import { pool } from './db.js'

export const PASSWORD = 'Password123!'
const HASH = bcrypt.hashSync(PASSWORD, 4) // cheap cost: tests create many users
let n = 0

export async function createUser({ role = 'buyer', name = 'Rahul Sharma', email } = {}) {
  email ??= `user${++n}@test.local`
  const { rows } = await pool.query(
    `INSERT INTO users (email, name, role, password_hash) VALUES ($1, $2, $3, $4) RETURNING id, email, name, role`,
    [email, name, role, HASH],
  )
  return rows[0]
}

export async function createCategory(slug = 'general') {
  const { rows } = await pool.query(
    `INSERT INTO categories (name, slug) VALUES ($1, $2) ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name RETURNING id`,
    [slug, slug],
  )
  return rows[0].id
}

export async function createFixedProduct({ seller, categoryId, title = 'Fixed item', description = '', price = '500', stock = 5, status = 'active' }) {
  const { rows } = await pool.query(
    `INSERT INTO products (seller_id, category_id, title, description, listing_type, price, stock, status, images)
     VALUES ($1, $2, $3, $4, 'fixed', $5, $6, $7, ARRAY['/img/a.svg']) RETURNING id`,
    [seller.id, categoryId, title, description, price, stock, status],
  )
  return { productId: rows[0].id }
}

/**
 * Creates an auction listing. Times are SQL intervals relative to the database clock, so tests
 * never depend on the Node process clock. Defaults: started an hour ago, ends in an hour.
 */
export async function createAuction({
  seller, categoryId, title = 'Auction item', description = '', startingPrice = '1000', increment = '100',
  reserve = null, buyNow = null, start = '-1 hour', end = '1 hour',
}) {
  const type = buyNow ? 'auction_buynow' : 'auction'
  const { rows: p } = await pool.query(
    `INSERT INTO products (seller_id, category_id, title, description, listing_type, price, stock, images)
     VALUES ($1, $2, $3, $4, $5, NULL, 1, ARRAY['/img/a.svg']) RETURNING id`,
    [seller.id, categoryId, title, description, type],
  )
  const { rows: a } = await pool.query(
    `INSERT INTO auctions (product_id, start_time, end_time, starting_price, reserve_price, min_increment, buy_now_price, status)
     VALUES ($1, clock_timestamp() + $2::interval, clock_timestamp() + $3::interval, $4, $5, $6, $7,
             CASE WHEN $2::interval <= interval '0' THEN 'open' ELSE 'scheduled' END) RETURNING id`,
    [p[0].id, start, end, startingPrice, reserve, increment, buyNow],
  )
  return { productId: p[0].id, auctionId: a[0].id }
}
