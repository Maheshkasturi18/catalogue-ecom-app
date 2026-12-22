import pgvector from 'pgvector'
import { pool } from './pool.js'
import { embed, productText } from '../services/embeddings.js'

const categories = [
  { name: 'Electronics', slug: 'electronics' },
  { name: 'Home & Kitchen', slug: 'home-kitchen' },
  { name: 'Clothing', slug: 'clothing' },
]

const products = [
  { sku: 'EL-001', name: 'Wireless Headphones', description: 'Over-ear Bluetooth headphones with noise cancelling.', price: 129.99, stock: 40, category: 'electronics' },
  { sku: 'EL-002', name: 'Mechanical Keyboard', description: 'Compact 75% keyboard with hot-swappable switches.', price: 89.5, stock: 25, category: 'electronics' },
  { sku: 'HK-001', name: 'Pour-Over Coffee Set', description: 'Glass carafe, dripper and reusable filter for slow coffee.', price: 34, stock: 60, category: 'home-kitchen' },
  { sku: 'HK-002', name: 'Cast Iron Skillet', description: '10-inch pre-seasoned skillet for searing and baking.', price: 42.75, stock: 35, category: 'home-kitchen' },
  { sku: 'CL-001', name: 'Merino Wool Sweater', description: 'Lightweight crew-neck sweater, warm and breathable.', price: 79, stock: 50, category: 'clothing' },
]

async function seed() {
  for (const c of categories) {
    await pool.query(
      'INSERT INTO categories (name, slug) VALUES ($1, $2) ON CONFLICT (slug) DO NOTHING',
      [c.name, c.slug],
    )
  }
  for (const p of products) {
    const vector = pgvector.toSql(await embed(productText(p)))
    await pool.query(
      `INSERT INTO products (sku, name, description, price, stock, category_id, embedding)
       VALUES ($1, $2, $3, $4, $5, (SELECT id FROM categories WHERE slug = $6), $7::vector)
       ON CONFLICT (sku) DO UPDATE
         SET name = EXCLUDED.name, description = EXCLUDED.description,
             price = EXCLUDED.price, stock = EXCLUDED.stock,
             embedding = EXCLUDED.embedding, updated_at = now()`,
      [p.sku, p.name, p.description, p.price, p.stock, p.category, vector],
    )
  }
  console.log(`Seeded ${categories.length} categories and ${products.length} products`)
}

seed()
  .catch((err) => {
    console.error('Seed failed:', err.message)
    process.exitCode = 1
  })
  .finally(() => pool.end())
