import { z } from 'zod'

// Validates catalogue search options; relevance sorting only applies when there is a search term.
export const listQuery = z
  .object({
    q: z.string().trim().max(100).optional(),
    category: z.string().regex(/^[a-z0-9-]+$/).max(50).optional(),
    type: z.enum(['fixed', 'auction']).optional(),
    sort: z.enum(['relevance', 'newest', 'price_asc', 'price_desc', 'ending_soon']).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(48).default(12),
  })
  .transform((v) => ({
    ...v,
    q: v.q || undefined,
    sort: v.sort === 'relevance' && !v.q ? 'newest' : (v.sort ?? (v.q ? 'relevance' : 'newest')),
  }))
