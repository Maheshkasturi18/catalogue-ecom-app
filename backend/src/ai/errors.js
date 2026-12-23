/** Anything that goes wrong talking to an AI provider. `retryable` = a quick second attempt may work. */
export class AiError extends Error {
  constructor(message, { code = 'AI_ERROR', status, retryable = false } = {}) {
    super(message)
    this.name = 'AiError'
    this.code = code
    this.status = status
    this.retryable = retryable
  }
}

export class AiNotConfiguredError extends AiError {
  constructor(message = 'AI is not configured') {
    super(message, { code: 'AI_NOT_CONFIGURED' })
    this.name = 'AiNotConfiguredError'
  }
}

/** The model answered, but not with usable output (blocked, truncated, invalid JSON, wrong shape). */
export class AiOutputError extends AiError {
  constructor(message) {
    super(message, { code: 'AI_BAD_OUTPUT', retryable: true })
    this.name = 'AiOutputError'
  }
}
