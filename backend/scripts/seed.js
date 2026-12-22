// Idempotent seed: safe to run repeatedly. Later modules add products and auctions here.
import bcrypt from 'bcryptjs'
import { pool } from '../src/db/pool.js'

// Demo credentials. These are throwaway values for local testing, documented in the README.
export const DEMO_PASSWORD = 'Password123!'

const USERS = [
  { email: 'admin@marketplace.test', name: 'Admin Seller', role: 'admin' },
  { email: 'buyer1@marketplace.test', name: 'Rahul Sharma', role: 'buyer' },
  { email: 'buyer2@marketplace.test', name: 'Priya Nair', role: 'buyer' },
]

const CATEGORIES = [
  { name: 'Electronics', slug: 'electronics' },
  { name: 'Home & Kitchen', slug: 'home-kitchen' },
  { name: 'Fashion', slug: 'fashion' },
  { name: 'Collectibles', slug: 'collectibles' },
  { name: 'Sports & Outdoors', slug: 'sports-outdoors' },
]

async function seed() {
  const hash = await bcrypt.hash(DEMO_PASSWORD, 10)
  for (const u of USERS) {
    await pool.query(
      `INSERT INTO users (email, name, role, password_hash) VALUES ($1, $2, $3, $4)
       ON CONFLICT (lower(email)) DO UPDATE SET name = EXCLUDED.name, role = EXCLUDED.role,
         password_hash = EXCLUDED.password_hash`,
      [u.email, u.name, u.role, hash],
    )
  }
  for (const c of CATEGORIES) {
    await pool.query('INSERT INTO categories (name, slug) VALUES ($1, $2) ON CONFLICT (slug) DO NOTHING', [c.name, c.slug])
  }
  console.log(`Seeded ${USERS.length} users and ${CATEGORIES.length} categories`)
}

seed()
  .catch((err) => {
    console.error('Seed failed:', err.message)
    process.exitCode = 1
  })
  .finally(() => pool.end())
