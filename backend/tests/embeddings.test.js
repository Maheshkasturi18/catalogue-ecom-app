import request from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { AiError } from '../src/ai/errors.js'
import { embeddingText, textHash } from '../src/ai/embeddingText.js'
import { aiStatus, setEmbeddingProvider } from '../src/ai/providers/index.js'
import { embedProducts } from '../src/services/embeddingService.js'
import { pool, resetDb } from './helpers/db.js'
import { createCategory, createFixedProduct, createUser } from './helpers/factories.js'
import { installFakes } from './helpers/ai.js'
import { config } from '../src/config/index.js'
import { loginAgent, startServer } from './helpers/server.js'

let srv, fakes, admin, seller, categoryId
beforeAll(async () => {
  srv = await startServer()
})
afterAll(async () => {
  await srv.close()
  await pool.end()
})
beforeEach(async () => {
  fakes = installFakes()
  await resetDb()
  categoryId = await createCategory('gadgets')
  seller = await createUser({ role: 'admin', name: 'Admin Seller' })
  admin = await loginAgent(srv.url, seller)
})

const row = async (id) => (await pool.query('SELECT embedding IS NOT NULL AS has, embedding_model, vector_dims(embedding) AS dims FROM products WHERE id = $1', [id])).rows[0]

describe('embedding text', () => {
  it('describes title, category, description and specs, and fingerprints it', () => {
    const t = embeddingText({ title: 'Lamp', category: 'Home', description: 'Bright.', specs: { Power: '9 W', Colour: 'White' } })
    expect(t).toBe('Lamp. Category: Home. Bright. Specifications: Power: 9 W; Colour: White.')
    expect(textHash(t)).toMatch(/^[0-9a-f]{16}$/)
    expect(textHash(t)).not.toBe(textHash(t + '!'))
  })
})

describe('embedding products', () => {
  it('stores a 768-dimension vector and the model name', async () => {
    const { productId } = await createFixedProduct({ seller, categoryId, title: 'Desk lamp' })
    expect(await embedProducts()).toBe(1)
    expect(await row(productId)).toEqual({ has: true, embedding_model: 'fake-bow', dims: 768 })
  })

  it('onlyMissing skips products that already have a vector', async () => {
    await createFixedProduct({ seller, categoryId, title: 'One' })
    await embedProducts()
    expect(fakes.embeddings.calls).toHaveLength(1)
    await createFixedProduct({ seller, categoryId, title: 'Two' })
    expect(await embedProducts({ onlyMissing: true })).toBe(1)
  })

  it('embeds as documents (not queries)', async () => {
    await createFixedProduct({ seller, categoryId })
    await embedProducts()
    expect(fakes.embeddings.calls[0].kind).toBe('document')
  })

  it('refuses to store a vector of the wrong size', async () => {
    await createFixedProduct({ seller, categoryId })
    setEmbeddingProvider({ model: 'broken', embed: async (texts) => texts.map(() => [1, 0, 0]) })
    await expect(embedProducts()).rejects.toThrow(/size/)
  })
})

describe('keeping vectors fresh when an admin edits', () => {
  const create = (body) => admin.post('/api/admin/products').send({ category_id: categoryId, listing_type: 'fixed', price: '100', ...body })

  it('embeds a new listing so it is searchable by meaning at once', async () => {
    const res = await create({ title: 'Brand new gadget', description: 'A shiny gadget' })
    expect(res.status).toBe(201)
    expect(await row(res.body.product.id)).toMatchObject({ has: true, dims: 768 })
  })

  it('re-embeds when the title or description changes, but not for a price change', async () => {
    const { body } = await create({ title: 'Gadget', description: 'one' })
    const before = fakes.embeddings.calls.length
    await admin.patch(`/api/admin/products/${body.product.id}`).send({ price: '120' })
    expect(fakes.embeddings.calls.length).toBe(before)
    await admin.patch(`/api/admin/products/${body.product.id}`).send({ description: 'a completely different description' })
    expect(fakes.embeddings.calls.length).toBe(before + 1)
  })

  it('an AI outage never blocks creating or editing a listing', async () => {
    setEmbeddingProvider({ model: 'down', embed: async () => { throw new AiError('provider down') } })
    const res = await create({ title: 'Still works' })
    expect(res.status).toBe(201)
    expect((await row(res.body.product.id)).has).toBe(false) // just no vector yet
    expect((await admin.patch(`/api/admin/products/${res.body.product.id}`).send({ title: 'Still works v2' })).status).toBe(200)
  })
})

describe('status endpoint', () => {
  it('explains a missing Gemini key (without printing any key)', () => {
    const saved = { llm: config.ai.llm, embedding: config.ai.embedding }
    config.ai.llm = { ...saved.llm, provider: 'gemini' }
    config.ai.embedding = { ...saved.embedding, provider: 'gemini' }
    try {
      const status = aiStatus()
      expect(status.llm.ready).toBe(false)
      expect(status.embeddings.ready).toBe(false)
      expect(status.problems.join(' ')).toMatch(/GEMINI_API_KEY is not set/)
    } finally {
      Object.assign(config.ai, saved)
    }
  })

  it('reports AI readiness without ever exposing a key', async () => {
    const res = await request(srv.url).get('/api/health')
    expect(res.body.ai.llm).toMatchObject({ provider: 'fake', ready: true })
    expect(JSON.stringify(res.body)).not.toMatch(/key|secret/i)
    expect(aiStatus().embeddings.dimensions).toBe(768)
  })
})
