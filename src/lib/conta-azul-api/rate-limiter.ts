import type { Redis } from 'ioredis'
import { createRateGate, type RateGate, type WaitPolicy } from '../http-rate-gate/index.js'
import {
  contaAzulAcquireMaxWaitMs,
  contaAzulRpm,
  contaAzulRps,
} from './config.js'

const KEY_PREFIX = 'conta_azul:ratelimit'

export function createContaAzulRateGate(
  redis: Redis,
  waitPolicy: WaitPolicy = 'block'
): RateGate {
  return createRateGate(redis, {
    keyPrefix: KEY_PREFIX,
    requestsPerSecond: contaAzulRps(),
    requestsPerMinute: contaAzulRpm(),
    waitPolicy,
  })
}

export function createInteractiveContaAzulRateGate(redis: Redis): RateGate {
  return createContaAzulRateGate(redis, { maxWaitMs: contaAzulAcquireMaxWaitMs() })
}

export interface RateLimiter {
  acquire(tenantId: string, storeId: string): Promise<void>
}

export function createRateLimiter(redis: Redis, waitPolicy: WaitPolicy = 'block'): RateLimiter {
  const gate = createContaAzulRateGate(redis, waitPolicy)
  return {
    async acquire(tenantId: string, storeId: string): Promise<void> {
      await gate.acquire(`${tenantId}:${storeId}`)
    },
  }
}
