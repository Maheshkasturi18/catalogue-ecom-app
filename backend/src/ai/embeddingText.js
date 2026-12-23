import { createHash } from 'node:crypto'

/** The text that represents a product to the embedding model: title, category, description and specs. */
export function embeddingText({ title, category, description = '', specs = {} }) {
  const specText = Object.entries(specs ?? {}).map(([k, v]) => `${k}: ${v}`).join('; ')
  return [`${title}.`, `Category: ${category}.`, description, specText && `Specifications: ${specText}.`].filter(Boolean).join(' ')
}

/** Short fingerprint of that text, stored next to precomputed vectors to detect stale ones. */
export const textHash = (text) => createHash('sha256').update(text).digest('hex').slice(0, 16)
