import * as authService from '../services/authService.js'

const promisify = (fn) => new Promise((resolve, reject) => fn((err) => (err ? reject(err) : resolve())))

// Starts a fresh session with a new id, which prevents session fixation.
async function startSession(req, userId) {
  await promisify((cb) => req.session.regenerate(cb))
  req.session.userId = userId
  await promisify((cb) => req.session.save(cb))
}

// Creates a buyer account and logs them in.
export async function signup(req, res) {
  const user = await authService.signup(req.valid.body)
  await startSession(req, user.id)
  res.status(201).json({ user })
}

// Checks the credentials and logs the user in.
export async function login(req, res) {
  const user = await authService.login(req.valid.body)
  await startSession(req, user.id)
  res.json({ user })
}

// Destroys the session and clears its cookie.
export async function logout(req, res) {
  await promisify((cb) => req.session.destroy(cb))
  res.clearCookie('connect.sid')
  res.status(204).end()
}

// Returns the logged-in user.
export const me = (req, res) => res.json({ user: req.user })
