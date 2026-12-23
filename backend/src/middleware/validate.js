import { badRequest } from '../utils/errors.js'

// Checks req[source] against a Zod schema and stores the cleaned result in req.valid (Express 5's req.query cannot be overwritten).
export const validate = (schema, source = 'body') => (req, _res, next) => {
  const result = schema.safeParse(req[source])
  if (!result.success) {
    const details = result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }))
    return next(badRequest('Invalid input', 'VALIDATION_ERROR', details))
  }
  req.valid = { ...req.valid, [source]: result.data }
  next()
}
