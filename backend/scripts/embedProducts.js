// Usage:
//   npm run ai:embed              embeds the SEED products and writes scripts/seedEmbeddings.json
//                                 (commit that file so reviewers without an API key still get Similar items)
//   npm run ai:embed -- --db      embeds products in the database that have no vector yet
import { writeFile } from 'node:fs/promises'
import { config } from '../src/config/index.js'
import { embeddingText, textHash } from '../src/ai/embeddingText.js'
import { getEmbeddings } from '../src/ai/providers/index.js'
import { pool } from '../src/db/pool.js'
import { embedProducts } from '../src/services/embeddingService.js'
import { CATEGORIES, PRODUCTS } from './seedData.js'

const round = (v) => Math.round(v * 1e6) / 1e6 // 6 decimals keeps the JSON file small and loses nothing useful

async function main() {
  if (process.argv.includes('--db')) {
    const n = await embedProducts({ onlyMissing: true })
    console.log(`Embedded ${n} product(s) in the database.`)
    return
  }
  const provider = getEmbeddings()
  const texts = PRODUCTS.map((p) => embeddingText({ ...p, category: CATEGORIES.find((c) => c.slug === p.category).name }))
  console.log(`Embedding ${texts.length} seed products with ${provider.model} (${provider.dimensions} dimensions)...`)
  const vectors = await provider.embed(texts, { kind: 'document' })
  const items = {}
  PRODUCTS.forEach((p, i) => {
    items[p.title] = { hash: textHash(texts[i]), vector: vectors[i].map(round) }
  })
  const file = new URL('./seedEmbeddings.json', import.meta.url)
  await writeFile(file, JSON.stringify({ model: provider.model, dimensions: config.ai.embedding.dimensions, items }))
  console.log('Wrote scripts/seedEmbeddings.json. Now run: npm run db:seed')
}

main()
  .catch((err) => {
    console.error(`ai:embed failed: ${err.message}`)
    process.exitCode = 1
  })
  .finally(() => pool.end())
