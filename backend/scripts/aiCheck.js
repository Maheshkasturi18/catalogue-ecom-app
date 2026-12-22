// `npm run ai:check` - one real call to each AI service. Prints PASS/FAIL, latencies and similarity scores.
// It never prints the API key. Use the similarity numbers to choose ASSISTANT_MIN_SIMILARITY.
import { z } from 'zod'
import { aiStatus, getEmbeddings, getLlm } from '../src/ai/providers/index.js'
import { generateStructured } from '../src/ai/structured.js'
import { retrieveProducts } from '../src/ai/rag/retrieval.js'
import { config } from '../src/config/index.js'
import { pool } from '../src/db/pool.js'

let failed = false
const report = (ok, label, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? '  ' + detail : ''}`)
  if (!ok) failed = true
}
const cosine = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0) // vectors are unit length
const time = async (fn) => {
  const t = Date.now()
  const value = await fn()
  return [value, Date.now() - t]
}

async function main() {
  const s = aiStatus()
  console.log(`LLM:        ${s.llm.provider} / ${s.llm.model}`)
  console.log(`Embeddings: ${s.embeddings.provider} / ${s.embeddings.model} / ${s.embeddings.dimensions} dimensions`)
  console.log(`API key:    ${config.ai.gemini.apiKey ? 'set' : 'NOT SET (put GEMINI_API_KEY in backend/.env)'}\n`)
  if (!config.ai.gemini.apiKey) return report(false, 'GEMINI_API_KEY is missing')

  try {
    const emb = getEmbeddings()
    const [docs, ms1] = await time(() => emb.embed(['wireless noise cancelling headphones for music', 'stainless steel cooking pan for the kitchen'], { kind: 'document' }))
    const [[q], ms2] = await time(() => emb.embed(['headphones for listening to music'], { kind: 'query' }))
    const good = cosine(q, docs[0])
    const bad = cosine(q, docs[1])
    report(docs.every((d) => d.length === config.ai.embedding.dimensions), 'embeddings: vector size', `${docs[0].length} dims, ${ms1} ms (2 docs), ${ms2} ms (query)`)
    report(good > bad, 'embeddings: related text scores higher', `related=${good.toFixed(3)} unrelated=${bad.toFixed(3)}`)
  } catch (err) {
    report(false, 'embeddings call', err.message)
  }

  try {
    const schema = z.object({ answer: z.string(), product_ids: z.array(z.number().int()) })
    const [out, ms] = await time(() => generateStructured(getLlm(), { system: 'Reply with JSON only.', prompt: 'Set answer to the word "ok" and product_ids to [1, 2].', schema }))
    report(Array.isArray(out.product_ids), 'LLM: structured JSON output', `${ms} ms, got ${JSON.stringify(out)}`)
  } catch (err) {
    report(false, 'LLM call', err.message)
  }

  try {
    const probes = ['wireless headphones', 'a gift for a home cook', 'red leather bag', 'quantum physics textbook']
    const emb = getEmbeddings()
    const { rows } = await pool.query('SELECT count(*)::int n FROM products WHERE embedding IS NOT NULL')
    if (rows[0].n === 0) return console.log('\n(no embedded products yet: run `npm run ai:embed` then `npm run db:seed`, then re-run this to calibrate the threshold)')
    console.log(`\nTop match per probe (ASSISTANT_MIN_SIMILARITY is ${config.ai.assistant.minSimilarity}). Pick a value between relevant and irrelevant scores:`)
    for (const text of probes) {
      const [[v]] = [await emb.embed([text], { kind: 'query' })]
      const [top] = await retrieveProducts(v, { limit: 1, minSimilarity: -1 })
      console.log(`  ${top ? top.similarity.toFixed(3) : '  n/a'}  "${text}"  ->  ${top?.title ?? 'nothing'}`)
    }
  } catch (err) {
    report(false, 'threshold probe', err.message)
  }
}

main()
  .catch((err) => report(false, 'ai:check crashed', err.message))
  .finally(async () => {
    await pool.end()
    console.log(failed ? '\nSome checks FAILED. Paste the FAIL lines (they contain no secrets) to get help.' : '\nAll checks passed.')
    process.exitCode = failed ? 1 : 0
  })
