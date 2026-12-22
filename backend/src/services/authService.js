import bcrypt from 'bcryptjs'
import * as users from '../repositories/userRepository.js'
import { AppError, conflict } from '../utils/errors.js'

const COST = 10
// Compared against when the email is unknown, so login takes the same time
// whether or not the account exists.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', COST)

const toPublic = ({ id, email, name, role }) => ({ id, email, name, role })

export async function signup({ email, name, password }) {
  const passwordHash = await bcrypt.hash(password, COST)
  try {
    return toPublic(await users.createBuyer({ email, name, passwordHash }))
  } catch (err) {
    if (err.code === '23505') throw conflict('An account with this email already exists', 'EMAIL_TAKEN')
    throw err
  }
}

export async function login({ email, password }) {
  const user = await users.findByEmail(email)
  const ok = await bcrypt.compare(password, user?.password_hash ?? DUMMY_HASH)
  if (!user || !ok) throw new AppError(401, 'INVALID_CREDENTIALS', 'Incorrect email or password')
  return toPublic(user)
}
