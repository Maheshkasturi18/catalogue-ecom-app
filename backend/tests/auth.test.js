import request from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { pool, resetDb } from './helpers/db.js'
import { PASSWORD, createUser } from './helpers/factories.js'
import { loginAgent, startServer } from './helpers/server.js'

let srv
beforeAll(async () => {
  srv = await startServer()
})
afterAll(async () => {
  await srv.close()
  await pool.end()
})
beforeEach(resetDb)

const signup = (agent, body) => agent.post('/api/auth/signup').send(body)
const valid = { email: 'new@test.local', password: 'longenough1', name: 'New User' }

describe('signup', () => {
  it('creates a buyer and logs them in', async () => {
    const agent = request.agent(srv.url)
    const res = await signup(agent, valid)
    expect(res.status).toBe(201)
    expect(res.body.user).toMatchObject({ email: 'new@test.local', name: 'New User', role: 'buyer' })
    expect(JSON.stringify(res.body)).not.toMatch(/password/)
    expect((await agent.get('/api/auth/me')).body.user.email).toBe('new@test.local')
  })

  it('never lets a client choose the admin role', async () => {
    const res = await signup(request.agent(srv.url), { ...valid, role: 'admin' })
    expect(res.body.user.role).toBe('buyer')
    const { rows } = await pool.query('SELECT role FROM users WHERE email = $1', [valid.email])
    expect(rows[0].role).toBe('buyer')
  })

  it('stores a bcrypt hash, never the password', async () => {
    await signup(request.agent(srv.url), valid)
    const { rows } = await pool.query('SELECT password_hash FROM users WHERE email = $1', [valid.email])
    expect(rows[0].password_hash).toMatch(/^\$2[aby]\$/)
    expect(rows[0].password_hash).not.toContain(valid.password)
  })

  it('treats emails case-insensitively and rejects duplicates with 409', async () => {
    await signup(request.agent(srv.url), valid)
    const res = await signup(request.agent(srv.url), { ...valid, email: 'NEW@Test.Local' })
    expect(res.status).toBe(409)
    expect(res.body.error.code).toBe('EMAIL_TAKEN')
  })

  it.each([
    [{ ...valid, password: 'short' }, 'password'],
    [{ ...valid, email: 'not-an-email' }, 'email'],
    [{ ...valid, name: '  ' }, 'name'],
    [{ ...valid, password: 'x'.repeat(73) }, 'password'],
  ])('rejects invalid input %#', async (body, field) => {
    const res = await signup(request.agent(srv.url), body)
    expect(res.status).toBe(400)
    expect(res.body.error.details.map((d) => d.path)).toContain(field)
  })
})

describe('login, session and logout', () => {
  it('logs in with correct credentials and is recognised afterwards', async () => {
    const user = await createUser({ email: 'a@test.local' })
    const agent = await loginAgent(srv.url, user)
    expect((await agent.get('/api/auth/me')).body.user.id).toBe(user.id)
  })

  it('gives the same generic error for a wrong password and an unknown email', async () => {
    await createUser({ email: 'a@test.local' })
    const wrongPw = await request(srv.url).post('/api/auth/login').send({ email: 'a@test.local', password: 'wrongwrong' })
    const unknown = await request(srv.url).post('/api/auth/login').send({ email: 'nobody@test.local', password: PASSWORD })
    expect(wrongPw.status).toBe(401)
    expect(unknown.status).toBe(401)
    expect(wrongPw.body).toEqual(unknown.body)
  })

  it('issues a new session id on login (no session fixation)', async () => {
    const user = await createUser()
    const agent = request.agent(srv.url)
    await agent.get('/api/auth/me') // anonymous: no cookie is created because nothing is stored
    const first = await agent.post('/api/auth/login').send({ email: user.email, password: PASSWORD })
    const second = await agent.post('/api/auth/login').send({ email: user.email, password: PASSWORD })
    const sid = (r) => r.headers['set-cookie'][0].split(';')[0]
    expect(sid(first)).not.toBe(sid(second))
  })

  it('ends the session on logout', async () => {
    const agent = await loginAgent(srv.url, await createUser())
    expect((await agent.post('/api/auth/logout')).status).toBe(204)
    expect((await agent.get('/api/auth/me')).status).toBe(401)
  })

  it('requires login for /me', async () => {
    expect((await request(srv.url).get('/api/auth/me')).status).toBe(401)
  })

  it('uses an HttpOnly session cookie', async () => {
    const user = await createUser()
    const res = await request(srv.url).post('/api/auth/login').send({ email: user.email, password: PASSWORD })
    expect(res.headers['set-cookie'][0]).toMatch(/HttpOnly/i)
  })
})

describe('role checks are enforced on the server', () => {
  it('blocks anonymous and buyer access to every admin endpoint', async () => {
    const buyer = await loginAgent(srv.url, await createUser())
    const anon = request.agent(srv.url)
    const calls = [
      (a) => a.get('/api/admin/products'),
      (a) => a.get('/api/admin/products/1'),
      (a) => a.post('/api/admin/products').send({}),
      (a) => a.patch('/api/admin/products/1').send({}),
    ]
    for (const call of calls) {
      expect((await call(anon)).status).toBe(401)
      expect((await call(buyer)).status).toBe(403)
    }
  })
})
