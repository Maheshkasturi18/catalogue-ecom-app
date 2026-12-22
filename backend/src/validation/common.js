import { z } from 'zod'

// Validates a numeric :id route parameter.
export const idParam = z.object({ id: z.coerce.number().int().positive() })
