import { config } from '../../config/index.js'
import { cardsByIds, listProducts } from '../../services/catalogueService.js'
import { getEmbeddings, getLlm } from '../providers/index.js'
import { generateStructured } from '../structured.js'
import { SYSTEM_PROMPT, assistantReply, buildPrompt } from './prompt.js'
import { catalogueHasEmbeddings, retrieveProducts } from './retrieval.js'

const MAX_HISTORY_TURNS = 4
const MAX_SHOWN = 3 // product cards per answer; keep in step with SYSTEM_PROMPT
const STOPWORDS = new Set(['the', 'and', 'for', 'with', 'that', 'this', 'what', 'which', 'have', 'has', 'are', 'you', 'can', 'any', 'some', 'show', 'need', 'want', 'looking', 'find', 'under', 'about', 'please', 'something', 'good', 'best'])

const MESSAGES = {
  noMatch: "I couldn't find anything in the catalogue that matches that. Try describing the kind of product you want, or browse the categories.",
  unavailable: 'The AI assistant is unavailable right now, so here are products that match your words.',
  unavailableNone: 'The AI assistant is unavailable right now, and no products matched your words. Try the search box or the categories.',
  grounded: 'Here are the closest matches from our catalogue.',
}

// Search all keywords together first, then one at a time, until we have enough
async function keywordFallback(message) {
  const words = [...new Set((message.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []).filter((w) => !STOPWORDS.has(w)))].slice(0, 4)
  const queries = words.length > 1 ? [words.join(' '), ...words] : words
  const found = new Map()
  for (const q of queries) {
    const { items } = await listProducts({ q, sort: 'relevance', page: 1, limit: 6 })
    for (const item of items) found.set(item.id, item)
    if (found.size >= MAX_SHOWN) break
  }
  return [...found.values()].slice(0, MAX_SHOWN)
}

async function fallback(message, reason, retrieved = []) {
  console.warn(`Assistant fell back to non-AI results: ${reason}`)
  const products = retrieved.length ? await cardsByIds(retrieved.slice(0, MAX_SHOWN).map((p) => p.id)) : await keywordFallback(message)
  return { mode: 'fallback', reason, answer: products.length ? MESSAGES.unavailable : MESSAGES.unavailableNone, products }
}

const errorCode = (err, otherwise) => (err.isAiError ? err.code : otherwise)

// RAG: embed the question, retrieve products, ask the model, check its ids, build cards from the DB
export async function chat({ message, history = [] }) {
  let retrieved
  try {
    const [vector] = await getEmbeddings().embed([message], { kind: 'query' })
    const { topK: limit, minSimilarity } = config.ai.assistant
    retrieved = await retrieveProducts(vector, { limit, minSimilarity })
  } catch (err) {
    return fallback(message, errorCode(err, 'RETRIEVAL_FAILED'))
  }

  if (retrieved.length === 0) {
    // Without any vectors, "no match" would be misleading
    if (!(await catalogueHasEmbeddings())) return fallback(message, 'NO_EMBEDDINGS')
    return { mode: 'no_match', answer: MESSAGES.noMatch, products: [] }
  }

  let reply
  try {
    reply = await generateStructured(getLlm(), {
      system: SYSTEM_PROMPT,
      prompt: buildPrompt({ question: message, history: history.slice(-MAX_HISTORY_TURNS), products: retrieved }),
      schema: assistantReply,
    })
  } catch (err) {
    return fallback(message, errorCode(err, 'LLM_FAILED'), retrieved)
  }

  // Grounding check: any id we did not retrieve means the model's text cannot be trusted
  const allowed = new Set(retrieved.map((p) => p.id))
  const ids = [...new Set(reply.product_ids)]
  if (ids.some((id) => !allowed.has(id))) {
    console.warn('Assistant reply referenced products outside the retrieved set; discarding its text')
    const safeIds = [...new Set([...ids.filter((id) => allowed.has(id)), ...allowed])].slice(0, MAX_SHOWN)
    return { mode: 'grounded_fallback', reason: 'ungrounded_answer', answer: MESSAGES.grounded, products: await cardsByIds(safeIds) }
  }

  return { mode: 'ai', answer: reply.answer, products: await cardsByIds(ids.slice(0, MAX_SHOWN)) } // prices come from the DB, never the model
}
