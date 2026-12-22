/** An error that is safe to show to the client. Everything else becomes a 500. */
export class AppError extends Error {
  constructor(status, code, message, details) {
    super(message)
    this.status = status
    this.code = code
    this.details = details
  }
}

export const badRequest = (message, code = 'BAD_REQUEST', details) => new AppError(400, code, message, details)
export const unauthorized = (message = 'Please log in') => new AppError(401, 'UNAUTHORIZED', message)
export const forbidden = (message = 'You do not have permission to do that') => new AppError(403, 'FORBIDDEN', message)
export const notFound = (message = 'Not found') => new AppError(404, 'NOT_FOUND', message)
export const conflict = (message, code = 'CONFLICT') => new AppError(409, code, message)
