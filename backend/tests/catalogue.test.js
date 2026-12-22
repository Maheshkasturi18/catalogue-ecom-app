import request from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { pool, resetDb, setEnd } from './helpers/db.js'
import { createAuction, createCategory, createFixedProduct, createUser } from './helpers/factories.js'
import { startServer } from './helpers/server.js'

let srv
let api
beforeAll(async () => {
  srv = await startServer()
  api = request(srv.url)
})
afterAll(async () => {
  await srv.close()
  await pool.end()
})

const titles = (res) => res.body.items.map((i) => i.title)

describe('catalogue', () => {
  let seller, audio, home
  beforeEach(async () => {
    await resetDb()
    seller = await createUser({ role: 'admin' })
    audio = await createCategory('audio')
    home = await createCategory('home')
    await createFixedProduct({ seller, categoryId: audio, title: 'Wireless Headphones', description: 'Noise cancelling over-ear', price: '8999' })
    await createFixedProduct({ seller, categoryId: audio, title: 'Pocket Speaker', description: 'Small and loud', price: '1999' })
    await createFixedProduct({ seller, categoryId: home, title: 'Red Leather Sofa', description: 'Three seater', price: '49999' })
    await createFixedProduct({ seller, categoryId: home, title: 'Discount 50% Mug', description: 'Ceramic', price: '299' })
  })

  it('lists active products with pagination info', async () => {
    const res = await api.get('/api/products?limit=3')
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ total: 4, page: 1, limit: 3, total_pages: 2 })
    expect(res.body.items).toHaveLength(3)
    expect((await api.get('/api/products?limit=3&page=2')).body.items).toHaveLength(1)
  })

  it('searches by whole word, by partial word, and across the description', async () => {
    expect(titles(await api.get('/api/products?q=headphones'))).toEqual(['Wireless Headphones'])
    expect(titles(await api.get('/api/products?q=head'))).toEqual(['Wireless Headphones'])
    expect(titles(await api.get('/api/products?q=three'))).toEqual(['Red Leather Sofa'])
    expect(titles(await api.get('/api/products?q=red%20leather'))).toEqual(['Red Leather Sofa'])
    expect((await api.get('/api/products?q=zzzznothing')).body.items).toHaveLength(0)
  })

  it('treats search text literally (LIKE wildcards and SQL are not interpreted)', async () => {
    expect(titles(await api.get('/api/products?q=%25'))).toEqual(['Discount 50% Mug']) // a lone "%"
    const inj = await api.get(`/api/products?q=${encodeURIComponent("'; DROP TABLE products;--")}`)
    expect(inj.status).toBe(200)
    expect((await api.get('/api/products')).body.total).toBe(4) // table still intact
  })

  it('filters by category', async () => {
    expect(titles(await api.get('/api/products?category=audio&sort=price_asc'))).toEqual(['Pocket Speaker', 'Wireless Headphones'])
    expect((await api.get('/api/products?category=nope')).body.total).toBe(0)
  })

  it('sorts by price both ways', async () => {
    const asc = (await api.get('/api/products?sort=price_asc')).body.items.map((i) => Number(i.display_price))
    const desc = (await api.get('/api/products?sort=price_desc')).body.items.map((i) => Number(i.display_price))
    expect(asc).toEqual([299, 1999, 8999, 49999])
    expect(desc).toEqual([49999, 8999, 1999, 299])
  })

  it('sorts newest first', async () => {
    await createFixedProduct({ seller, categoryId: home, title: 'Brand New Thing', price: '10' })
    expect(titles(await api.get('/api/products?sort=newest'))[0]).toBe('Brand New Thing')
  })

  it('"ending soon" lists live auctions by end time, soonest first, then everything else', async () => {
    await createAuction({ seller, categoryId: audio, title: 'Ends in 3 days', end: '3 days' })
    await createAuction({ seller, categoryId: audio, title: 'Ends in 5 minutes', end: '5 minutes' })
    await createAuction({ seller, categoryId: audio, title: 'Ends in 2 hours', end: '2 hours' })
    const t = titles(await api.get('/api/products?sort=ending_soon&limit=48'))
    expect(t.slice(0, 3)).toEqual(['Ends in 5 minutes', 'Ends in 2 hours', 'Ends in 3 days'])
    expect(t).toHaveLength(7)
  })

  it('shows an auction at its current bid (or starting price) when sorting by price', async () => {
    await createAuction({ seller, categoryId: home, title: 'Cheap auction', startingPrice: '150' })
    const asc = (await api.get('/api/products?sort=price_asc')).body.items
    expect(asc[0].title).toBe('Cheap auction')
    expect(asc[0].display_price).toBe('150.00')
  })

  it('filters by listing type', async () => {
    await createAuction({ seller, categoryId: home, title: 'An auction' })
    expect(titles(await api.get('/api/products?type=auction'))).toEqual(['An auction'])
    expect((await api.get('/api/products?type=fixed')).body.total).toBe(4)
  })

  it('hides ended auctions and archived products from the list', async () => {
    const ended = await createAuction({ seller, categoryId: home, title: 'Already over' })
    await setEnd(ended.auctionId, '-1 minute') // time is up even though no job has closed it yet
    await createFixedProduct({ seller, categoryId: home, title: 'Retired', status: 'archived' })
    const t = titles(await api.get('/api/products?limit=48'))
    expect(t).not.toContain('Already over')
    expect(t).not.toContain('Retired')
  })

  it('returns product detail with specs and auction info, and 404 for unknown or archived', async () => {
    const a = await createAuction({ seller, categoryId: audio, title: 'Detail auction', reserve: '4000' })
    const detail = (await api.get(`/api/products/${a.productId}`)).body
    expect(detail.auction).toMatchObject({ status: 'open', starting_price: '1000.00', next_min_bid: '1000.00', reserve_met: false })
    expect(detail.seller_name).toBeDefined()
    expect((await api.get('/api/products/999999')).status).toBe(404)
    const archived = await createFixedProduct({ seller, categoryId: home, title: 'Gone', status: 'archived' })
    expect((await api.get(`/api/products/${archived.productId}`)).status).toBe(404)
  })

  it.each([['sort=hack'], ['limit=1000'], ['page=0'], ['type=other']])('rejects invalid query %s with 400', async (qs) => {
    expect((await api.get(`/api/products?${qs}`)).status).toBe(400)
  })

  it('lists categories with live product counts', async () => {
    const { items } = (await api.get('/api/categories')).body
    expect(items.find((c) => c.slug === 'audio').product_count).toBe(2)
    expect(items.find((c) => c.slug === 'home').product_count).toBe(2)
  })
})
