import { afterEach, describe, expect, it, vi } from 'vitest'
import { GraphQLError } from 'graphql'
import { WORKER_JWT_SUBJECT } from '../../src/lib/auth/worker-auth.js'
import {
  getStoreSyncProgressBuffer,
  resetStoreSyncJobBufferForTests,
} from '../../src/lib/sync/store-sync-job-buffer.js'
import { loadingStatus } from '../../src/schema/sync/resolvers/Query/loadingStatus.js'
import { createTestContext } from '../helpers/test-context.js'

const mockListConnectedStoreIds = vi.fn()
const mockFindLatestJobForStore = vi.fn()
const mockFindActiveJob = vi.fn()
const mockFindLatestCompleteJob = vi.fn()

const mockFindLatestBackfillJob = vi.fn()

vi.mock('../../src/lib/redis/create-redis-client.js', () => ({
  createRedisClient: () => ({
    scard: vi.fn(async () => 0),
  }),
}))

vi.mock('../../src/lib/mongo/connection.js', () => ({
  getDb: () => ({}),
}))

vi.mock('../../src/schema/auth/oauth-services.js', () => ({
  connectionService: {
    listConnectedStoreIds: (...args: unknown[]) => mockListConnectedStoreIds(...args),
  },
}))

vi.mock('../../src/lib/sync/store-sync-job-repository.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/lib/sync/store-sync-job-repository.js')>()
  return {
    ...actual,
    StoreSyncJobRepository: class {
      findLatestJobForStore = mockFindLatestJobForStore
      findActiveJob = mockFindActiveJob
      findLatestCompleteJob = mockFindLatestCompleteJob
      findLatestBackfillJob = mockFindLatestBackfillJob
    },
  }
})

describe('loadingStatus query', () => {
  afterEach(() => {
    resetStoreSyncJobBufferForTests()
    mockListConnectedStoreIds.mockReset()
    mockFindLatestJobForStore.mockReset()
    mockFindLatestCompleteJob.mockReset()
    mockFindLatestBackfillJob.mockReset()
  })

  it('GivenConnectedStores_WhenQuery_ThenReturnsLatestJobPerStore', async () => {
    const job = {
      jobId: 'job-1',
      tenantId: 'dev-tenant',
      storeId: 'store-1',
      phase: 'BACKFILL',
      status: 'RUNNING',
      percentage: 55,
      resources: [],
      months: [
        {
          monthKey: '2026-07',
          label: 'Jul 2026',
          dataInicio: '2026-07-01',
          dataFim: '2026-07-31',
          sales: 0.7,
          saleItems: 0.5,
          saleItemsCompleted: 5,
          saleItemsTotal: 10,
          status: 'RUNNING',
        },
      ],
      startedAt: new Date('2026-07-01T00:00:00.000Z'),
      updatedAt: new Date('2026-07-01T01:00:00.000Z'),
    }
    mockListConnectedStoreIds.mockResolvedValue(['store-1'])
    mockFindActiveJob.mockResolvedValue(job)

    const result = await loadingStatus(null, {}, createTestContext({ tenantId: 'dev-tenant' }))

    expect(result).toHaveLength(1)
    expect(result[0]?.storeId).toBe('store-1')
    expect(result[0]?.overallPercentage).toBe(55)
    expect(result[0]?.months[0]?.sales).toBe(0.7)
  })

  it('GivenOtherTenant_ThenReturnsForbidden', async () => {
    await expect(
      loadingStatus(null, {}, createTestContext({ authClaims: { sub: WORKER_JWT_SUBJECT } }))
    ).rejects.toThrow(GraphQLError)
  })
})

describe('storeSyncProgressByStore typed subscription buffer', () => {
  afterEach(() => {
    resetStoreSyncJobBufferForTests()
    mockFindActiveJob.mockReset()
    mockFindLatestCompleteJob.mockReset()
  })

  it('emits typed event with months', async () => {
    mockFindActiveJob.mockResolvedValue({ jobId: 'job-a' })

    const { storeSyncProgressByStoreSubscription } = await import(
      '../../src/schema/sync/resolvers/Subscription/storeSyncProgressByStore.js'
    )

    const stream = await storeSyncProgressByStoreSubscription(
      null,
      { storeId: 'store-1' },
      createTestContext({ tenantId: 'tenant-1' })
    )
    const iterator = stream[Symbol.asyncIterator]()

    getStoreSyncProgressBuffer().append('tenant-1', 'store-1', {
      jobId: 'job-a',
      tenantId: 'tenant-1',
      storeId: 'store-1',
      type: 'SYNC_JOB_PROGRESS',
      phase: 'BACKFILL',
      status: 'RUNNING',
      percentage: 55,
      categories: 1,
      vendedores: 0,
      months: [
        {
          monthKey: '2026-07',
          label: 'Jul 2026',
          dataInicio: '2026-07-01',
          dataFim: '2026-07-31',
          sales: 0.7,
          saleItems: 0.5,
          saleItemsCompleted: 5,
          saleItemsTotal: 10,
          status: 'RUNNING',
        },
      ],
      at: '2026-07-01T00:00:00.000Z',
    })

    const first = await Promise.race([
      iterator.next(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('timeout waiting for event')), 500)
      ),
    ])

    expect(first.value?.storeId).toBe('store-1')
    expect(first.value?.months?.[0]?.sales).toBe(0.7)
    expect(first.value?.months?.[0]?.saleItems).toBe(0.5)
  })
})
