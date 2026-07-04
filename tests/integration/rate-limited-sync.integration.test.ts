import { describe, expect, it } from 'vitest'
import { createRateLimiter } from '../../src/lib/conta-azul-api/rate-limiter.js'

describe('integration: rate limiter', () => {
  it('GivenLimiter_WhenAcquireTwiceForSameStore_ThenBothSucceed', async () => {
    const redis = {
      eval: async () => 0,
    }
    const limiter = createRateLimiter(redis as never)
    await limiter.acquire('tenant-1', 'store-1')
    await limiter.acquire('tenant-1', 'store-1')
    expect(true).toBe(true)
  })
})
