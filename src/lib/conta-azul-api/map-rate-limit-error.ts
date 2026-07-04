import { GraphQLError } from 'graphql'
import {
  ContaAzulRateLimitError,
  HttpRateLimitError,
  isRateLimitError,
  RateGateTimeoutError,
} from './errors.js'

export function mapRateLimitError(err: unknown): never {
  if (err instanceof RateGateTimeoutError || err instanceof HttpRateLimitError) {
    throw new GraphQLError('RATE_LIMITED', {
      extensions: {
        code: 'RATE_LIMITED',
        retryAfterMs: err.retryAfterMs,
      },
    })
  }
  if (err instanceof ContaAzulRateLimitError) {
    throw new GraphQLError('RATE_LIMITED', {
      extensions: {
        code: 'RATE_LIMITED',
        retryAfterMs: err.retryAfterMs,
      },
    })
  }
  if (isRateLimitError(err)) {
    throw new GraphQLError('RATE_LIMITED', {
      extensions: {
        code: 'RATE_LIMITED',
        retryAfterMs: err.retryAfterMs,
      },
    })
  }
  throw err
}
