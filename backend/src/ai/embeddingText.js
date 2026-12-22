import { createHash } from 'crypto'

// The text a product is embedded from
export function embeddingText({ title, category, description = '', specs = {} }) {
  const specText = Object.entries(specs ?? {}).map(([k, v]) => `${k}: ${v}`).join('; ')
  return [`${title}.`, `Category: ${category}.`, description, specText && `Specifications: ${specText}.`].filter(Boolean).join(' ')
}

// Fingerprint of that text, used to detect stale precomputed vectors
export const textHash = (text) => createHash('sha256').update(text).digest('hex').slice(0, 16)
