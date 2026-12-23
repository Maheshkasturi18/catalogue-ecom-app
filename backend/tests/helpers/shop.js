import { randomUUID } from 'node:crypto'
import { resetDb } from './db.js'
import { createCategory, createUser } from './factories.js'
import { loginAgent } from './server.js'

/** Fresh database with a seller, a category and `buyers` logged-in buyers. */
export async function setupShop(url, buyers = 3) {
  await resetDb()
  const categoryId = await createCategory()
  const seller = await createUser({ role: 'admin', name: 'Admin Seller' })
  const sellerAgent = await loginAgent(url, seller)
  const people = []
  for (let i = 0; i < buyers; i++) {
    const user = await createUser({ name: ['Rahul Sharma', 'Priya Nair', 'Aman Verma', 'Neha Rao', 'Karan Shah', 'Isha Das'][i] ?? `Buyer ${i}` })
    people.push({ user, agent: await loginAgent(url, user) })
  }
  return { categoryId, seller, sellerAgent, people }
}

export const addToCart = (agent, productId, qty = 1) => agent.post('/api/cart/items').send({ product_id: productId, qty })
export const checkout = (agent, { key = randomUUID(), simulateFailure } = {}) =>
  agent.post('/api/checkout').set('Idempotency-Key', key).send(simulateFailure ? { simulate_failure: true } : {})
export const payWin = (agent, auctionId, { key = randomUUID(), simulateFailure } = {}) =>
  agent.post(`/api/wins/${auctionId}/pay`).set('Idempotency-Key', key).send(simulateFailure ? { simulate_failure: true } : {})
