import { createUser } from './factories.js'
import { loginAgent } from './server.js'

/** Creates `n` extra logged-in buyers (for tests that need more people than setupShop gives). */
export default async function setupMore(url, n) {
  const agents = []
  for (let i = 0; i < n; i++) agents.push(await loginAgent(url, await createUser({ name: `Extra Buyer ${i}` })))
  return agents
}
