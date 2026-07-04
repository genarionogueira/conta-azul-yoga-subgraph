import { describe, expect, it, vi } from 'vitest'
import { createRateGate } from '../../../src/lib/http-rate-gate/create-rate-gate.js'
import { RateGateTimeoutError } from '../../../src/lib/http-rate-gate/errors.js'

describe('http-rate-gate', () => {
  it('GivenFreshBucket_WhenAcquire_ThenAllows', async () => {
    const redis = { eval: vi.fn().mockResolvedValue(0) }
    const gate = createRateGate(redis as never, {
      keyPrefix: 'test:ratelimit',
      requestsPerSecond: 9,
      requestsPerMinute: 550,
      waitPolicy: 'block',
    })
    await gate.acquire('tenant-1:store-1')
    expect(redis.eval).toHaveBeenCalled()
  })

  it('GivenExhaustedBucket_WhenBlockPolicy_ThenEventuallyAcquires', async () => {
    const redis = {
      eval: vi
        .fn()
        .mockResolvedValueOnce(10)
        .mockResolvedValueOnce(10)
        .mockResolvedValue(0),
    }
    const gate = createRateGate(redis as never, {
      keyPrefix: 'test:ratelimit',
      requestsPerSecond: 9,
      requestsPerMinute: 550,
      waitPolicy: 'block',
    })
    await gate.acquire('tenant-1:store-1')
    expect(redis.eval).toHaveBeenCalledTimes(3)
  })

  it('GivenExhaustedBucket_WhenMaxWaitPolicy_ThenThrowsRateGateTimeoutError', async () => {
    const redis = { eval: vi.fn().mockResolvedValue(50) }
    const gate = createRateGate(redis as never, {
      keyPrefix: 'test:ratelimit',
      requestsPerSecond: 9,
      requestsPerMinute: 550,
      waitPolicy: { maxWaitMs: 1 },
    })
    await expect(gate.acquire('tenant-1:store-1')).rejects.toBeInstanceOf(
      RateGateTimeoutError
    )
  })

  it('GivenDifferentKeyPrefix_WhenAcquire_ThenUsesScopedKeys', async () => {
    const redis = { eval: vi.fn().mockResolvedValue(0) }
    const gate = createRateGate(redis as never, {
      keyPrefix: 'custom:prefix',
      requestsPerSecond: 9,
      requestsPerMinute: 550,
      waitPolicy: 'block',
    })
    await gate.acquire('scope-a')
    expect(redis.eval).toHaveBeenCalledWith(
      expect.any(String),
      2,
      'custom:prefix:scope-a:sec',
      'custom:prefix:scope-a:min',
      expect.any(String),
      '9',
      '550'
    )
  })
})
