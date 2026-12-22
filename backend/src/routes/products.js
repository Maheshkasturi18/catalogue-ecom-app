import { Router } from 'express'
import pgvector from 'pgvector'
import { query } from '../db/pool.js'
import { embed, productText } from '../services/embeddings.js'

const router = Router()

const COLUMNS = `p.id, p.sku, p.name, p.description, p.price, p.stock,
  p.image_url, c.name AS category`

// GET /api/products?limit=&offset=
router.get('/', async (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 50, 100)
  const offset = Number(req.query.offset) || 0
  const { rows } = await query(
    `SELECT ${COLUMNS} FROM products p
     LEFT JOIN categories c ON c.id = p.category_id
     ORDER BY p.id LIMIT $1 OFFSET $2`,
    [limit, offset],
  )
  res.json(rows)
})

// GET /api/products/search?q=...  (semantic search using pgvector)
router.get('/search', async (req, res) => {
  const q = String(req.query.q ?? '').trim()
  if (!q) return res.status(400).json({ error: 'q is required' })
  const limit = Math.min(Number(req.query.limit) || 12, 50)
  const vector = pgvector.toSql(await embed(q))
  const { rows } = await query(
    `SELECT ${COLUMNS}, 1 - (p.embedding <=> $1::vector) AS similarity
     FROM products p
     LEFT JOIN categories c ON c.id = p.category_id
     WHERE p.embedding IS NOT NULL
     ORDER BY p.embedding <=> $1::vector
     LIMIT $2`,
    [vector, limit],
  )
  res.json(rows)
})

router.get('/:id', async (req, res) => {
  const { rows } = await query(
    `SELECT ${COLUMNS} FROM products p
     LEFT JOIN categories c ON c.id = p.category_id WHERE p.id = $1`,
    [req.params.id],
  )
  if (!rows[0]) return res.status(404).json({ error: 'Not found' })
  res.json(rows[0])
})

// POST /api/products  - creates a product and stores its embedding
router.post('/', async (req, res) => {
  const { sku, name, description = '', price, stock = 0, image_url = null, category_id = null } = req.body ?? {}
  if (!sku || !name || price == null) {
    return res.status(400).json({ error: 'sku, name and price are required' })
  }
  const vector = pgvector.toSql(await embed(productText({ name, description })))
  const { rows } = await query(
    `INSERT INTO products (sku, name, description, price, stock, image_url, category_id, embedding)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::vector)
     RETURNING id, sku, name, description, price, stock, image_url, category_id`,
    [sku, name, description, price, stock, image_url, category_id, vector],
  )
  res.status(201).json(rows[0])
})

export default router
