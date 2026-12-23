import { randomUUID } from 'node:crypto'
import { resetDb } from './db.js'
import { createAuction, createCategory, createUser } from './factories.js'
import { loginAgent } from './server.js'

/** Fresh database with an admin/seller, two buyers (logged in) and one open auction. */
export async function setupWorld(url, auctionOptions = {}) {
  await resetDb()
  const categoryId = await createCategory()
  const seller = await createUser({ role: 'admin', name: 'Admin Seller' })
  const buyer1 = await createUser({ name: 'Rahul Sharma' })
  const buyer2 = await createUser({ name: 'Priya Nair' })
  const [sellerAgent, agent1, agent2] = await Promise.all([loginAgent(url, seller), loginAgent(url, buyer1), loginAgent(url, buyer2)])
  const auction = await createAuction({ seller, categoryId, ...auctionOptions })
  return { categoryId, seller, buyer1, buyer2, sellerAgent, agent1, agent2, ...auction }
}

/** POST a bid. A fresh idempotency key is used unless one is given. */
export const bid = (agent, auctionId, amount, key = randomUUID()) =>
  agent.post(`/api/auctions/${auctionId}/bids`).set('Idempotency-Key', key).send({ amount })
