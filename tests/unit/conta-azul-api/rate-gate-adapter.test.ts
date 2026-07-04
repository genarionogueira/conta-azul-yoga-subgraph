import { describe, expect, it, vi } from 'vitest'
import { createContaAzulRateGate } from '../../../src/lib/conta-azul-api/rate-limiter.js'

describe('conta azul rate gate adapter', () => {
  it('GivenTenantStoreScope_WhenAcquire_ThenUsesContaAzulKeyPrefix', async () => {
    const redis = { eval: vi.fn().mockResolvedValue(0) }
    const gate = createContaAzulRateGate(redis as never, 'block')
    await gate.acquire('tenant-1:store-1')
    expect(redis.eval).toHaveBeenCalledWith(
      expect.any(String),
      2,
      'conta_azul:ratelimit:tenant-1:store-1:sec',
      'conta_azul:ratelimit:tenant-1:store-1:min',
      expect.any(String),
      expect.any(String),
      expect.any(String)
    )
  })
})
