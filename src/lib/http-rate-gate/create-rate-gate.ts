import type { Redis } from 'ioredis'
import { RateGateTimeoutError } from './errors.js'
import { redisAcquireSlot, scopeKeys, sleep } from './redis-acquire.js'
import type { RateGate, RateGateConfig } from './types.js'

export function createRateGate(redis: Redis, config: RateGateConfig): RateGate {
  const { keyPrefix, requestsPerSecond, requestsPerMinute, waitPolicy } = config
  const maxWaitMs = waitPolicy === 'block' ? null : waitPolicy.maxWaitMs

  return {
    async acquire(scopeKey: string): Promise<void> {
      const { secKey, minKey } = scopeKeys(keyPrefix, scopeKey)
      const deadline = maxWaitMs === null ? null : Date.now() + maxWaitMs

      while (true) {
        const waitMs = await redisAcquireSlot(
          redis,
          secKey,
          minKey,
          requestsPerSecond,
          requestsPerMinute
        )

        if (waitMs === 0) {
          return
        }

        if (deadline !== null && Date.now() + waitMs > deadline) {
          throw new RateGateTimeoutError(waitMs)
        }

        await sleep(waitMs)
      }
    },
  }
}
