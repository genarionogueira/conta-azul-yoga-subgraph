import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  getStoreSyncProgressBuffer,
  resetStoreSyncJobBufferForTests,
} from '../../src/lib/sync/store-sync-job-buffer.js'
import { createTestContext } from '../helpers/test-context.js'

vi.mock('../../src/lib/mongo/connection.js', () => ({
  getDb: () => ({}),
}))

const PROCESS_KEYS = [
  'storeId',
  'tenantId',
  'state',
  'jobId',
  'phase',
  'status',
  'percentage',
  'months',
  'errorMessage',
  'updatedAt',
  'partialFailure',
  'deadLetterCount',
  'lastFailedJob',
] as const

let mockPercentage = 10

function jobDoc(percentage: number) {
  const now = new Date('2026-07-03T20:00:00.000Z')
  return {
    jobId: 'job-a',
    tenantId: 'tenant-1',
    storeId: 'store-1',
    phase: 'BACKFILL' as const,
    status: 'RUNNING' as const,
    percentage,
    resources: [],
    months: [],
    startedAt: now,
    updatedAt: now,
  }
}

vi.mock('../../src/lib/redis/create-redis-client.js', () => ({
  createRedisClient: () => ({
    scard: vi.fn(async () => 0),
  }),
}))

vi.mock('../../src/lib/sync/store-sync-job-repository.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/lib/sync/store-sync-job-repository.js')>()
  return {
    ...actual,
    StoreSyncJobRepository: class {
      findActiveJob = vi.fn(async () => jobDoc(mockPercentage))
      findLatestBackfillJob = vi.fn(async () => jobDoc(mockPercentage))
      findLatestCompleteJob = vi.fn(async () => null)
      findLatestJobForStore = vi.fn(async () => jobDoc(mockPercentage))
    },
  }
})

async function runSubscriptionEmitTest(): Promise<{ firstPct: number; secondPct: number }> {
  mockPercentage = 10

  const { storeSyncProcessSubscription } = await import(
    '../../src/schema/sync/resolvers/Subscription/storeSyncProcess.js'
  )

  const stream = await storeSyncProcessSubscription(
    null,
    { storeId: 'store-1' },
    createTestContext({ tenantId: 'tenant-1' })
  )
  const iterator = stream[Symbol.asyncIterator]()

  const first = await Promise.race([
    iterator.next(),
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('timeout waiting for first event')), 500)
    ),
  ])

  mockPercentage = 25
  getStoreSyncProgressBuffer().append('tenant-1', 'store-1', {
    jobId: 'job-a',
    tenantId: 'tenant-1',
    storeId: 'store-1',
    type: 'SYNC_JOB_PROGRESS',
    phase: 'BACKFILL',
    status: 'RUNNING',
    percentage: 25,
    categories: 1,
    vendedores: 0,
    months: [],
    at: '2026-07-03T20:00:01.000Z',
  })

  const second = await Promise.race([
    iterator.next(),
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('timeout waiting for second event')), 500)
    ),
  ])

  return {
    firstPct: first.value?.percentage as number,
    secondPct: second.value?.percentage as number,
  }
}

describe('storeSyncProcess subscription', () => {
  afterEach(() => {
    resetStoreSyncJobBufferForTests()
    mockPercentage = 10
  })

  it('GivenSubscribe_WhenFirstEmit_ThenHasExactProcessKeySet', async () => {
    mockPercentage = 10

    const { storeSyncProcessSubscription } = await import(
      '../../src/schema/sync/resolvers/Subscription/storeSyncProcess.js'
    )

    const stream = await storeSyncProcessSubscription(
      null,
      { storeId: 'store-1' },
      createTestContext({ tenantId: 'tenant-1' })
    )
    const first = await Promise.race([
      stream[Symbol.asyncIterator]().next(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('timeout waiting for event')), 500)
      ),
    ])

    expect(Object.keys(first.value as object).sort()).toEqual([...PROCESS_KEYS].sort())
  })

  it('GivenProgressAppend_WhenSubscribe_ThenPercentageIsMonotonic', async () => {
    const { firstPct, secondPct } = await runSubscriptionEmitTest()
    expect(secondPct).toBeGreaterThanOrEqual(firstPct)
  })

  it('GivenProgressAppend_WhenSubscribeRepeated_ThenMonotonicTenOfTen', async () => {
    for (let i = 0; i < 10; i += 1) {
      resetStoreSyncJobBufferForTests()
      mockPercentage = 10
      const { firstPct, secondPct } = await runSubscriptionEmitTest()
      expect(secondPct).toBeGreaterThanOrEqual(firstPct)
    }
  })
})
