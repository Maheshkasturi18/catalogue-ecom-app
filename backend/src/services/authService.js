import bcrypt from 'bcryptjs'
import * as userQueries from '../queries/user.js'
import { appError, conflict } from '../utils/errors.js'

const COST = 10
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', COST)

const toPublic = ({ id, email, name, role }) => ({ id, email, name, role })

// Creates a buyer account with a hashed password; a duplicate email gives EMAIL_TAKEN.
export async function signup({ email, name, password }) {
  const passwordHash = await bcrypt.hash(password, COST)
  try {
    return toPublic(await userQueries.createBuyer({ email, name, passwordHash }))
  } catch (err) {
    if (err.code === '23505') throw conflict('An account with this email already exists', 'EMAIL_TAKEN')
    throw err
  }
}

// Checks the password, comparing against a dummy hash for unknown emails so the timing does not reveal which accounts exist.
export async function login({ email, password }) {
  const user = await userQueries.findByEmail(email)
  const ok = await bcrypt.compare(password, user?.password_hash ?? DUMMY_HASH)
  if (!user || !ok) throw appError(401, 'INVALID_CREDENTIALS', 'Incorrect email or password')
  return toPublic(user)
}
