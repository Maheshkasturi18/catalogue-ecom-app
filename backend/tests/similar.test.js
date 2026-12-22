import request from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { embedProducts } from '../src/services/embeddingService.js'
import { pool, resetDb, setEnd } from './helpers/db.js'
import { createAuction, createCategory, createFixedProduct, createUser } from './helpers/factories.js'
import { startServer } from './helpers/server.js'
import { installFakes } from './helpers/ai.js'

let srv, api, seller, audio, kitchen
beforeAll(async () => {
  srv = await startServer()
  api = request(srv.url)
})
afterAll(async () => {
  await srv.close()
  await pool.end()
})
beforeEach(async () => {
  installFakes()
  await resetDb()
  seller = await createUser({ role: 'admin' })
  audio = await createCategory('audio')
  kitchen = await createCategory('kitchen')
})

const item = (over) => createFixedProduct({ seller, categoryId: audio, ...over })
const titles = (res) => res.body.items.map((i) => i.title)

describe('similar items', () => {
  let base
  beforeEach(async () => {
    base = await item({ title: 'Wireless Bluetooth Headphones', description: 'Over-ear wireless headphones with noise cancelling' })
    await item({ title: 'Bluetooth Headphones Pro', description: 'Wireless over-ear headphones, long battery' })
    await item({ title: 'Studio Monitor Speaker', description: 'Powered studio speaker for mixing', categoryId: audio })
    await item({ title: 'Cast Iron Skillet', description: 'Pre-seasoned pan for searing', categoryId: kitchen })
    await embedProducts()
  })

  it('returns the nearest products by meaning, closest first, never the product itself', async () => {
    const res = await api.get(`/api/products/${base.productId}/similar`)
    expect(res.status).toBe(200)
    expect(res.body.method).toBe('embedding')
    expect(titles(res)[0]).toBe('Bluetooth Headphones Pro')
    expect(titles(res)).not.toContain('Wireless Bluetooth Headphones')
    const sims = res.body.items.map((i) => i.similarity)
    expect([...sims].sort((a, b) => b - a)).toEqual(sims)
    expect(sims.every((s) => s > 0 && s <= 1)).toBe(true)
  })

  it('returns product cards with live data from the database', async () => {
    const res = await api.get(`/api/products/${base.productId}/similar`)
    expect(res.body.items[0]).toMatchObject({ listing_type: 'fixed', display_price: '500.00', category: 'audio' })
  })

  it('limits the result to 4', async () => {
    for (let i = 0; i < 6; i++) await item({ title: `Headphones variant ${i}`, description: 'wireless headphones' })
    await embedProducts({ onlyMissing: true })
    expect((await api.get(`/api/products/${base.productId}/similar`)).body.items).toHaveLength(4)
  })

  it('leaves out sold-out items, ended auctions and archived products', async () => {
    const soldOut = await item({ title: 'Sold Out Headphones', description: 'wireless headphones bluetooth', stock: 0 })
    const archived = await item({ title: 'Archived Headphones', description: 'wireless headphones bluetooth', status: 'archived' })
    const over = await createAuction({ seller, categoryId: audio, title: 'Ended Headphones Auction', description: 'wireless headphones bluetooth' })
    await embedProducts({ onlyMissing: true })
    await setEnd(over.auctionId, '-1 minute')
    const t = titles(await api.get(`/api/products/${base.productId}/similar`))
    expect(t).not.toContain('Sold Out Headphones')
    expect(t).not.toContain('Archived Headphones')
    expect(t).not.toContain('Ended Headphones Auction')
    expect([soldOut, archived].length).toBe(2)
  })

  it('includes a live auction when it is similar', async () => {
    await createAuction({ seller, categoryId: audio, title: 'Vintage Wireless Headphones Auction', description: 'wireless headphones bluetooth' })
    await embedProducts({ onlyMissing: true })
    const res = await api.get(`/api/products/${base.productId}/similar`)
    const auction = res.body.items.find((i) => i.title.includes('Auction'))
    expect(auction.auction.status).toBe('open')
  })

  it('falls back to the same category when the product has no embedding', async () => {
    await pool.query('UPDATE products SET embedding = NULL WHERE id = $1', [base.productId])
    const res = await api.get(`/api/products/${base.productId}/similar`)
    expect(res.body.method).toBe('category')
    expect(titles(res)).toEqual(expect.arrayContaining(['Bluetooth Headphones Pro', 'Studio Monitor Speaker']))
    expect(titles(res)).not.toContain('Cast Iron Skillet') // different category
    expect(res.body.items.every((i) => i.reason === 'same_category')).toBe(true)
  })

  it('tops up with same-category items when there are few neighbours', async () => {
    await resetDb()
    seller = await createUser({ role: 'admin' })
    audio = await createCategory('audio')
    const a = await item({ title: 'Only Embedded Headphones', description: 'headphones' })
    await item({ title: 'Plain Category Mate', description: 'something unrelated' })
    await embedProducts({ ids: [a.productId] }) // the other product has no vector
    const res = await api.get(`/api/products/${a.productId}/similar`)
    expect(titles(res)).toEqual(['Plain Category Mate'])
    expect(res.body.method).toBe('category')
  })

  it('returns 404 for an unknown product and 400 for a bad id', async () => {
    expect((await api.get('/api/products/999999/similar')).status).toBe(404)
    expect((await api.get('/api/products/abc/similar')).status).toBe(400)
  })
})
