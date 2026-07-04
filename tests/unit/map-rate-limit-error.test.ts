import { describe, expect, it } from 'vitest'
import { GraphQLError } from 'graphql'
import {
  ContaAzulRateLimitError,
  HttpRateLimitError,
  RateGateTimeoutError,
} from '../../src/lib/conta-azul-api/errors.js'
import { mapRateLimitError } from '../../src/lib/conta-azul-api/map-rate-limit-error.js'

describe('mapRateLimitError', () => {
  it('GivenRateGateTimeout_WhenMapped_ThenGraphQLRateLimited', () => {
    expect(() => mapRateLimitError(new RateGateTimeoutError(750))).toThrow(GraphQLError)
    try {
      mapRateLimitError(new RateGateTimeoutError(750))
    } catch (err) {
      expect(err).toBeInstanceOf(GraphQLError)
      const gqlErr = err as GraphQLError
      expect(gqlErr.extensions?.code).toBe('RATE_LIMITED')
      expect(gqlErr.extensions?.retryAfterMs).toBe(750)
    }
  })

  it('GivenHttp429_WhenMapped_ThenGraphQLRateLimited', () => {
    try {
      mapRateLimitError(new HttpRateLimitError(2000))
    } catch (err) {
      expect(err).toBeInstanceOf(GraphQLError)
      const gqlErr = err as GraphQLError
      expect(gqlErr.extensions?.code).toBe('RATE_LIMITED')
      expect(gqlErr.extensions?.retryAfterMs).toBe(2000)
    }
  })

  it('GivenLegacyContaAzulRateLimitError_WhenMapped_ThenGraphQLRateLimited', () => {
    try {
      mapRateLimitError(new ContaAzulRateLimitError(500))
    } catch (err) {
      expect(err).toBeInstanceOf(GraphQLError)
      const gqlErr = err as GraphQLError
      expect(gqlErr.extensions?.code).toBe('RATE_LIMITED')
      expect(gqlErr.extensions?.retryAfterMs).toBe(500)
    }
  })

  it('GivenOtherError_WhenMapped_ThenRethrows', () => {
    expect(() => mapRateLimitError(new Error('boom'))).toThrow('boom')
  })
})
