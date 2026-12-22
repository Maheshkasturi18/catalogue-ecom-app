import { Router } from 'express'
import { z } from 'zod'
import { requireAuth } from '../middleware/auth.js'
import { validate } from '../middleware/validate.js'
import * as authService from '../services/authService.js'

const router = Router()

const email = z.string().trim().pipe(z.email('Enter a valid email')).transform((e) => e.toLowerCase())
// bcrypt only uses the first 72 bytes, so reject longer passwords instead of silently truncating
const password = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .refine((p) => Buffer.byteLength(p) <= 72, 'Password is too long (max 72 bytes)')

// `role` is not in the schema, so a client can never choose it (unknown keys are dropped)
const signupSchema = z.object({ email, password, name: z.string().trim().min(1, 'Name is required').max(60) })
const loginSchema = z.object({ email, password: z.string().min(1, 'Password is required') })

const promisify = (fn) => new Promise((resolve, reject) => fn((err) => (err ? reject(err) : resolve())))

/** New session id on every login/signup, to prevent session fixation. */
async function startSession(req, userId) {
  await promisify((cb) => req.session.regenerate(cb))
  req.session.userId = userId
  await promisify((cb) => req.session.save(cb))
}

router.post('/signup', validate(signupSchema), async (req, res) => {
  const user = await authService.signup(req.valid.body)
  await startSession(req, user.id)
  res.status(201).json({ user })
})

router.post('/login', validate(loginSchema), async (req, res) => {
  const user = await authService.login(req.valid.body)
  await startSession(req, user.id)
  res.json({ user })
})

router.post('/logout', async (req, res) => {
  await promisify((cb) => req.session.destroy(cb))
  res.clearCookie('connect.sid')
  res.status(204).end()
})

router.get('/me', requireAuth, (req, res) => res.json({ user: req.user }))

export default router
