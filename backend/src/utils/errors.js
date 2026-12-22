// Builds an error that is safe to show to the client; any other error becomes a 500.
export const appError = (status, code, message, details) =>
  Object.assign(new Error(message), { isAppError: true, status, code, details })

export const badRequest = (message, code = 'BAD_REQUEST', details) => appError(400, code, message, details)
export const unauthorized = (message = 'Please log in') => appError(401, 'UNAUTHORIZED', message)
export const forbidden = (message = 'You do not have permission to do that') => appError(403, 'FORBIDDEN', message)
export const notFound = (message = 'Not found') => appError(404, 'NOT_FOUND', message)
export const conflict = (message, code = 'CONFLICT') => appError(409, code, message)
