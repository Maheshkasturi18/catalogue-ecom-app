import { z } from 'zod'

// Validates the :auctionId route parameter.
export const auctionParam = z.object({ auctionId: z.coerce.number().int().positive() })

// Validates a payment request; simulate_failure lets a demo show a declined payment.
export const payBody = z.object({ simulate_failure: z.boolean().optional() })
