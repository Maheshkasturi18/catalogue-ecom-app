import http from 'node:http'
import request from 'supertest'
import { createApp } from '../../src/app.js'
import { PASSWORD } from './factories.js'

/** Starts the real app on an ephemeral port (needed for SSE and truly parallel requests). */
export async function startServer() {
  const server = http.createServer(createApp())
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const url = `http://127.0.0.1:${server.address().port}`
  return {
    url,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections?.() // drop open SSE streams so close() can finish
        server.close(resolve)
      }),
  }
}

/** A supertest agent that is logged in as `user` (keeps the session cookie). */
export async function loginAgent(url, user) {
  const agent = request.agent(url)
  const res = await agent.post('/api/auth/login').send({ email: user.email, password: PASSWORD })
  if (res.status !== 200) throw new Error(`login failed for ${user.email}: ${res.status}`)
  return agent
}

export const anonAgent = (url) => request.agent(url)
