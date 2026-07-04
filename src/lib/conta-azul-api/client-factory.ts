import type { Redis } from 'ioredis'
import type { WaitPolicy } from '../http-rate-gate/index.js'
import { createRateLimiter } from './rate-limiter.js'
import { createContaAzulClient } from '../conta-azul-client.js'

export function createLimitedContaAzulClient(
  redis: Redis,
  accessToken: string,
  tenantId: string,
  storeId: string,
  waitPolicy: WaitPolicy = 'block'
) {
  const limiter = createRateLimiter(redis, waitPolicy)
  return createContaAzulClient(accessToken, undefined, {
    tenantId,
    storeId,
    limiter,
  })
}
