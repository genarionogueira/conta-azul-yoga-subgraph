import { afterEach, describe, expect, it, vi } from 'vitest'
import { GraphQLError } from 'graphql'
import { WORKER_JWT_SUBJECT } from '../../src/lib/auth/worker-auth.js'
import { storeSyncProcess } from '../../src/schema/sync/resolvers/Query/storeSyncProcess.js'
import { storeSyncProcesses } from '../../src/schema/sync/resolvers/Query/storeSyncProcesses.js'
import { createTestContext } from '../helpers/test-context.js'

const mockResolveStoreSyncProcess = vi.fn()
const mockListStoreSyncProcesses = vi.fn()

vi.mock('../../src/lib/sync/resolve-store-sync-process.js', () => ({
  resolveStoreSyncProcess: (...args: unknown[]) => mockResolveStoreSyncProcess(...args),
  listStoreSyncProcesses: (...args: unknown[]) => mockListStoreSyncProcesses(...args),
}))

describe('storeSyncProcess query', () => {
  afterEach(() => {
    mockResolveStoreSyncProcess.mockReset()
  })

  it('GivenConnectedStore_WhenQuery_ThenReturnsProcess', async () => {
    mockResolveStoreSyncProcess.mockResolvedValue({
      storeId: 'store-1',
      tenantId: 'dev-tenant',
      state: 'SYNCING',
      jobId: 'job-1',
      phase: 'BACKFILL',
      status: 'RUNNING',
      percentage: 55,
      months: [],
      errorMessage: null,
      updatedAt: '2026-07-03T20:00:00.000Z',
    })

    const result = await storeSyncProcess(
      null,
      { storeId: 'store-1' },
      createTestContext({ tenantId: 'dev-tenant' })
    )

    expect(result.state).toBe('SYNCING')
    expect(mockResolveStoreSyncProcess).toHaveBeenCalledWith('dev-tenant', 'store-1')
  })

  it('GivenWorkerAuth_ThenReturnsForbidden', async () => {
    await expect(
      storeSyncProcess(
        null,
        { storeId: 'store-1' },
        createTestContext({ authClaims: { sub: WORKER_JWT_SUBJECT } })
      )
    ).rejects.toThrow(GraphQLError)
  })
})

describe('storeSyncProcesses query', () => {
  afterEach(() => {
    mockListStoreSyncProcesses.mockReset()
  })

  it('GivenConnectedStores_WhenQuery_ThenReturnsBulkProcesses', async () => {
    mockListStoreSyncProcesses.mockResolvedValue([
      {
        storeId: 'store-1',
        tenantId: 'dev-tenant',
        state: 'IDLE',
        jobId: null,
        phase: null,
        status: null,
        percentage: null,
        months: [],
        errorMessage: null,
        updatedAt: '2026-07-03T20:00:00.000Z',
      },
      {
        storeId: 'store-2',
        tenantId: 'dev-tenant',
        state: 'SYNCING',
        jobId: 'job-2',
        phase: 'BACKFILL',
        status: 'RUNNING',
        percentage: 30,
        months: [],
        errorMessage: null,
        updatedAt: '2026-07-03T21:00:00.000Z',
      },
    ])

    const result = await storeSyncProcesses(null, {}, createTestContext({ tenantId: 'dev-tenant' }))

    expect(result).toHaveLength(2)
    expect(result[1]?.percentage).toBe(30)
  })

  it('GivenWorkerAuth_ThenReturnsForbidden', async () => {
    await expect(
      storeSyncProcesses(null, {}, createTestContext({ authClaims: { sub: WORKER_JWT_SUBJECT } }))
    ).rejects.toThrow(GraphQLError)
  })
})
