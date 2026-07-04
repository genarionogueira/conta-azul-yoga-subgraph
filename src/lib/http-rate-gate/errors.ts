export class RateGateTimeoutError extends Error {
  readonly retryAfterMs: number

  constructor(retryAfterMs: number, message = 'Rate gate acquire timed out') {
    super(message)
    this.name = 'RateGateTimeoutError'
    this.retryAfterMs = retryAfterMs
  }
}

export class HttpRateLimitError extends Error {
  readonly retryAfterMs: number

  constructor(retryAfterMs: number, message = 'HTTP rate limit exceeded') {
    super(message)
    this.name = 'HttpRateLimitError'
    this.retryAfterMs = retryAfterMs
  }
}
