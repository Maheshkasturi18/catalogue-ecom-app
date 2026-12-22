import { query } from '../db/pool.js'

const PUBLIC = 'id, email, name, role'

// Finds a user by email (case-insensitive), including the password hash for login.
export async function findByEmail(email) {
  const { rows } = await query(`SELECT ${PUBLIC}, password_hash FROM users WHERE lower(email) = lower($1)`, [email])
  return rows[0] ?? null
}

// Creates a user, always as a buyer; admins only come from the seed script.
export async function createBuyer({ email, name, passwordHash }) {
  const { rows } = await query(
    `INSERT INTO users (email, name, password_hash, role) VALUES ($1, $2, $3, 'buyer') RETURNING ${PUBLIC}`,
    [email, name, passwordHash],
  )
  return rows[0]
}
