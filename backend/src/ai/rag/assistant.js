import { config } from '../../config/index.js'
import { cardsByIds, listProducts } from '../../services/catalogueService.js'
import { AiError } from '../errors.js'
import { getEmbeddings, getLlm } from '../providers/index.js'
import { generateStructured } from '../structured.js'
import { SYSTEM_PROMPT, assistantReply, buildPrompt } from './prompt.js'
import { catalogueHasEmbeddings, retrieveProducts } from './retrieval.js'

const MAX_HISTORY_TURNS = 4
const STOPWORDS = new Set(['the', 'and', 'for', 'with', 'that', 'this', 'what', 'which', 'have', 'has', 'are', 'you', 'can', 'any', 'some', 'show', 'need', 'want', 'looking', 'find', 'under', 'about', 'please', 'something', 'good', 'best'])

const MESSAGES = {
  noMatch: "I couldn't find anything in the catalogue that matches that. Try describing the kind of product you want, or browse the categories.",
  unavailable: 'The AI assistant is unavailable right now, so here are products that match your words.',
  unavailableNone: 'The AI assistant is unavailable right now, and no products matched your words. Try the search box or the categories.',
  grounded: 'Here are the closest matches from our catalogue.',
}

/** Plain keyword search used when the AI cannot be reached. Natural sentences rarely match as a whole, so try the words. */
async function keywordFallback(message) {
  const words = [...new Set((message.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []).filter((w) => !STOPWORDS.has(w)))].slice(0, 4)
  const seen = new Map()
  const attempts = words.length > 1 ? [words.join(' '), ...words] : words
  for (const q of attempts) {
    const { items } = await listProducts({ q, sort: 'relevance', page: 1, limit: 6 })
    for (const item of items) if (!seen.has(item.id)) seen.set(item.id, item)
    if (seen.size >= 6) break
  }
  return [...seen.values()].slice(0, 6)
}

async function fallback(message, reason, retrieved) {
  console.warn(`Assistant fell back to non-AI results: ${reason}`)
  const products = retrieved?.length ? await cardsByIds(retrieved.slice(0, 6).map((p) => p.id)) : await keywordFallback(message)
  return { mode: 'fallback', reason, answer: products.length ? MESSAGES.unavailable : MESSAGES.unavailableNone, products }
}

/**
 * Shopping assistant (RAG):
 *  1. embed the question  2. retrieve available products from pgvector  3. nothing relevant -> say so, no LLM call
 *  4. ask the model for {answer, product_ids} using only the retrieved products as context
 *  5. validate the JSON, and verify EVERY id was in the retrieved set  6. build cards from the database
 *  7. on any AI failure, fall back to retrieved/keyword results so the page still works.
 */
export async function chat({ message, history = [] }) {
  const turns = history.slice(-MAX_HISTORY_TURNS)

  let retrieved
  try {
    const [vector] = await getEmbeddings().embed([message], { kind: 'query' })
    retrieved = await retrieveProducts(vector, { limit: config.ai.assistant.topK, minSimilarity: config.ai.assistant.minSimilarity })
  } catch (err) {
    return fallback(message, err instanceof AiError ? err.code : 'RETRIEVAL_FAILED', null)
  }

  // No product has a vector yet (e.g. before `npm run ai:embed`): semantic search cannot say anything, so use keywords
  if (retrieved.length === 0 && !(await catalogueHasEmbeddings())) return fallback(message, 'NO_EMBEDDINGS', null)

  // Nothing relevant: be honest instead of forcing an answer, and do not spend an LLM call
  if (retrieved.length === 0) return { mode: 'no_match', answer: MESSAGES.noMatch, products: [] }

  let reply
  try {
    reply = await generateStructured(getLlm(), {
      system: SYSTEM_PROMPT,
      prompt: buildPrompt({ question: message, history: turns, products: retrieved }),
      schema: assistantReply,
    })
  } catch (err) {
    return fallback(message, err instanceof AiError ? err.code : 'LLM_FAILED', retrieved)
  }

  // Grounding check: the model may only point at products we retrieved. Anything else (invented id, or a real
  // product that was not in the context) means we cannot trust its text either, so we drop the answer.
  const allowed = new Set(retrieved.map((p) => p.id))
  const ids = [...new Set(reply.product_ids)]
  const invalid = ids.filter((id) => !allowed.has(id))
  if (invalid.length > 0) {
    console.warn(`Assistant reply referenced ${invalid.length} product id(s) outside the retrieved set; discarding its text`)
    const products = await cardsByIds(ids.filter((id) => allowed.has(id)).concat(retrieved.map((p) => p.id)).filter((v, i, a) => a.indexOf(v) === i).slice(0, 3))
    return { mode: 'grounded_fallback', reason: 'ungrounded_answer', answer: MESSAGES.grounded, products }
  }

  const products = await cardsByIds(ids) // prices, stock and bids come from the database, never from the model
  return { mode: 'ai', answer: reply.answer, products }
}
