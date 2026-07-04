import { describe, expect, it, vi } from 'vitest'
import { createRateLimiter } from '../../../src/lib/conta-azul-api/rate-limiter.js'
import { RateGateTimeoutError } from '../../../src/lib/http-rate-gate/errors.js'

describe('rate-limiter', () => {
  it('GivenFreshBucket_WhenAcquire_ThenAllowsRequests', async () => {
    const redis = { eval: vi.fn().mockResolvedValue(0) }
    const limiter = createRateLimiter(redis as never)
    await limiter.acquire('tenant-1', 'store-1')
    expect(redis.eval).toHaveBeenCalled()
  })

  it('GivenExhaustedBucket_WhenInteractiveMaxWait_ThenThrowsRateGateTimeoutError', async () => {
    const redis = { eval: vi.fn().mockResolvedValue(50) }
    const limiter = createRateLimiter(redis as never, { maxWaitMs: 1 })
    await expect(limiter.acquire('tenant-1', 'store-1')).rejects.toBeInstanceOf(
      RateGateTimeoutError
    )
  })

  it('GivenExhaustedBucket_WhenBlockPolicy_ThenEventuallyAcquires', async () => {
    const redis = {
      eval: vi
        .fn()
        .mockResolvedValueOnce(10)
        .mockResolvedValueOnce(10)
        .mockResolvedValue(0),
    }
    const limiter = createRateLimiter(redis as never, 'block')
    await limiter.acquire('tenant-1', 'store-1')
    expect(redis.eval).toHaveBeenCalledTimes(3)
  })
})
