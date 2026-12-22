import { z } from 'zod'

// Validates a bid; the amount is a decimal string that Postgres compares as NUMERIC, never as a float.
export const bidBody = z.object({
  amount: z
    .union([z.string(), z.number()])
    .transform((v) => String(v).trim())
    .pipe(z.string().regex(/^\d{1,10}(\.\d{1,2})?$/, 'Enter an amount with up to 2 decimal places'))
    .refine((v) => Number(v) > 0, 'Amount must be greater than zero'),
})
