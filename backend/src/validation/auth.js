import { z } from 'zod'

const email = z.string().trim().pipe(z.email('Enter a valid email')).transform((e) => e.toLowerCase())

// bcrypt only reads the first 72 bytes, so longer passwords are rejected instead of silently cut.
const password = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .refine((p) => Buffer.byteLength(p) <= 72, 'Password is too long (max 72 bytes)')

// Validates signup; there is no role field, so unknown keys (like a role) are dropped and a client can never choose one.
export const signupSchema = z.object({ email, password, name: z.string().trim().min(1, 'Name is required').max(60) })

// Validates login.
export const loginSchema = z.object({ email, password: z.string().min(1, 'Password is required') })
