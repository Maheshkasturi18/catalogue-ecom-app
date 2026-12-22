import { z } from 'zod'

// Validates a chat message and the recent history sent with it.
export const chatBody = z.object({
  message: z.string().trim().min(1, 'Ask a question').max(500, 'Please keep your question under 500 characters'),
  history: z
    .array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().trim().max(600) }))
    .max(20)
    .default([]),
})
