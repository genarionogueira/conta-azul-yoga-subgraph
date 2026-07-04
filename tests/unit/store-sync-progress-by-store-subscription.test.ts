import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GraphQLError } from 'graphql'
import { WORKER_JWT_SUBJECT } from '../../src/lib/auth/worker-auth.js'
import {
  getStoreSyncProgressBuffer,
  resetStoreSyncJobBufferForTests,
  subscribeStoreSyncProgressByStore,
} from '../../src/lib/sync/store-sync-job-buffer.js'
import { storeSyncProgressByStoreSubscription } from '../../src/schema/sync/resolvers/Subscription/storeSyncProgressByStore.js'
import { createTestContext } from '../helpers/test-context.js'

const mockFindActiveJob = vi.fn()

vi.mock('../../src/lib/mongo/connection.js', () => ({
  getDb: () => ({}),
}))

vi.mock('../../src/lib/sync/store-sync-job-repository.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/lib/sync/store-sync-job-repository.js')>()
  return {
    ...actual,
    StoreSyncJobRepository: class {
      findActiveJob = mockFindActiveJob
    },
  }
})

describe('storeSyncProgressByStore subscription resolver', () => {
  beforeEach(() => {
    mockFindActiveJob.mockReset()
    mockFindActiveJob.mockResolvedValue(null)
  })

  afterEach(() => {
    resetStoreSyncJobBufferForTests()
  })

  it('GivenUserAuth_WhenSubscribe_ThenReturnsAsyncIterable', async () => {
    const result = await storeSyncProgressByStoreSubscription(
      null,
      { storeId: 'store-1' },
      createTestContext({ tenantId: 'tenant-1' })
    )

    expect(result[Symbol.asyncIterator]).toBeTypeOf('function')
  })

  it('GivenWorkerAuth_WhenSubscribe_ThenForbidden', async () => {
    await expect(
      storeSyncProgressByStoreSubscription(
        null,
        { storeId: 'store-1' },
        createTestContext({ authClaims: { sub: WORKER_JWT_SUBJECT } })
      )
    ).rejects.toThrow(GraphQLError)
  })

  it('GivenActiveJob_WhenProgressReported_ThenFiltersByStoreId', async () => {
    mockFindActiveJob.mockResolvedValue({ jobId: 'job-a' })

    const stream = await storeSyncProgressByStoreSubscription(
      null,
      { storeId: 'store-1' },
      createTestContext({ tenantId: 'tenant-1' })
    )
    const iterator = stream[Symbol.asyncIterator]()

    getStoreSyncProgressBuffer().append('tenant-1', 'store-2', {
      jobId: 'job-a',
      tenantId: 'tenant-1',
      storeId: 'store-2',
      type: 'SYNC_JOB_PROGRESS',
      phase: 'BACKFILL',
      status: 'RUNNING',
      percentage: 10,
      months: [],
      at: '2026-07-01T00:00:00.000Z',
    })

    getStoreSyncProgressBuffer().append('tenant-1', 'store-1', {
      jobId: 'job-a',
      tenantId: 'tenant-1',
      storeId: 'store-1',
      type: 'SYNC_JOB_PROGRESS',
      phase: 'BACKFILL',
      status: 'RUNNING',
      percentage: 55,
      months: [],
      at: '2026-07-01T00:00:00.000Z',
    })

    const first = await Promise.race([
      iterator.next(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('timeout waiting for event')), 500)
      ),
    ])

    expect(first.value?.storeId).toBe('store-1')
    expect(first.value?.percentage).toBe(55)
  })

  it('GivenStaleBufferForPreviousJob_WhenActiveJobDiffers_ThenSkipsStaleReplay', async () => {
    getStoreSyncProgressBuffer().append('tenant-1', 'store-1', {
      jobId: 'job-old',
      tenantId: 'tenant-1',
      storeId: 'store-1',
      type: 'SYNC_JOB_PROGRESS',
      phase: 'BACKFILL',
      status: 'RUNNING',
      percentage: 70,
      months: [],
      at: '2026-07-01T00:00:00.000Z',
    })

    const stream = subscribeStoreSyncProgressByStore('tenant-1', 'store-1', 'job-new')
    const iterator = stream[Symbol.asyncIterator]()

    getStoreSyncProgressBuffer().append('tenant-1', 'store-1', {
      jobId: 'job-new',
      tenantId: 'tenant-1',
      storeId: 'store-1',
      type: 'SYNC_JOB_PROGRESS',
      phase: 'BACKFILL',
      status: 'RUNNING',
      percentage: 5,
      months: [],
      at: '2026-07-01T00:00:01.000Z',
    })

    const first = await Promise.race([
      iterator.next(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('timeout waiting for event')), 500)
      ),
    ])

    expect(first.value?.jobId).toBe('job-new')
    expect(first.value?.percentage).toBe(5)
  })

  it('GivenStaleBuffer_WhenClearStore_ThenLatestReturnsNull', () => {
    const buffer = getStoreSyncProgressBuffer()
    buffer.append('tenant-1', 'store-1', {
      jobId: 'job-old',
      tenantId: 'tenant-1',
      storeId: 'store-1',
      type: 'SYNC_JOB_PROGRESS',
      phase: 'BACKFILL',
      status: 'RUNNING',
      percentage: 70,
      months: [],
      at: '2026-07-01T00:00:00.000Z',
    })

    buffer.clearStore('tenant-1', 'store-1')

    expect(buffer.latest('tenant-1', 'store-1')).toBeNull()
  })
})
