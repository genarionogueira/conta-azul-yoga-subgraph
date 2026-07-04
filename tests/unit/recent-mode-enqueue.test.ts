import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const isReconcileWorkflowRunning = vi.fn()
const startStoreReconcileWorkflow = vi.fn()
const failPendingJob = vi.fn()
const findActiveBackfill = vi.fn()
const findActiveReconcile = vi.fn()
const createPending = vi.fn()
const invalidateBackfillStartCache = vi.fn()
const planBackfillWindowsForStore = vi.fn()
const supersedeActiveIncrementalJobs = vi.fn()

vi.mock('../../src/lib/temporal/client.js', () => ({
  isReconcileWorkflowRunning: (...args: unknown[]) => isReconcileWorkflowRunning(...args),
  startStoreReconcileWorkflow: (...args: unknown[]) => startStoreReconcileWorkflow(...args),
}))

vi.mock('../../src/lib/sync/backfill-discovery.js', () => ({
  planBackfillWindowsForStore: (...args: unknown[]) => planBackfillWindowsForStore(...args),
  invalidateBackfillStartCache: (...args: unknown[]) => invalidateBackfillStartCache(...args),
}))

vi.mock('../../src/lib/mongo/connection.js', () => ({
  getDb: vi.fn(),
}))

vi.mock('../../src/lib/sync/store-sync-job-buffer.js', () => ({
  getStoreSyncProgressBuffer: () => ({
    clearStore: vi.fn(),
  }),
}))

vi.mock('../../src/lib/sync/store-sync-job-repository.js', () => ({
  StoreSyncJobRepository: vi.fn().mockImplementation(() => ({
    findActiveBackfill,
    findActiveReconcile,
    createPending,
    failPendingJob,
    supersedeActiveIncrementalJobs,
  })),
}))

describe('recent mode enqueue dedupe', () => {
  beforeEach(() => {
    vi.resetModules()
    isReconcileWorkflowRunning.mockResolvedValue(true)
    startStoreReconcileWorkflow.mockResolvedValue('wf-id')
    findActiveBackfill.mockResolvedValue(null)
    createPending.mockResolvedValue(undefined)
    failPendingJob.mockResolvedValue(undefined)
    supersedeActiveIncrementalJobs.mockResolvedValue(undefined)
    invalidateBackfillStartCache.mockResolvedValue(undefined)
    planBackfillWindowsForStore.mockResolvedValue([{ chunkIndex: 0 }])
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  it('allows BACKFILL when only a RECENT job is active', async () => {
    findActiveReconcile.mockResolvedValue({
      jobId: 'job-recent',
      mode: 'RECENT',
    })

    const { enqueueStoreReconcileJob } = await import(
      '../../src/lib/sync/store-sync-job-service.js'
    )
    const redis = {} as never
    const result = await enqueueStoreReconcileJob(redis, {
      tenantId: 'tenant-1',
      storeId: 'store-1',
      trigger: 'connect',
      mode: 'BACKFILL',
    })

    expect(result.enqueued).toBe(true)
    expect(invalidateBackfillStartCache).toHaveBeenCalledWith(redis, 'tenant-1', 'store-1')
    expect(startStoreReconcileWorkflow).toHaveBeenCalled()
    expect(planBackfillWindowsForStore).not.toHaveBeenCalled()
    expect(createPending).toHaveBeenCalledWith(
      expect.objectContaining({
        phase: 'BACKFILL',
        salesChunkTotal: 0,
      })
    )
  })

  it('blocks a second RECENT while one is active', async () => {
    findActiveReconcile.mockResolvedValue({
      jobId: 'job-recent',
      mode: 'RECENT',
    })

    const { enqueueStoreReconcileJob } = await import(
      '../../src/lib/sync/store-sync-job-service.js'
    )
    const redis = {} as never
    const result = await enqueueStoreReconcileJob(redis, {
      tenantId: 'tenant-1',
      storeId: 'store-1',
      trigger: 'connect',
      mode: 'RECENT',
    })

    expect(result.enqueued).toBe(false)
    expect(result.jobId).toBe('job-recent')
    expect(startStoreReconcileWorkflow).not.toHaveBeenCalled()
  })

  it('blocks a second BACKFILL while backfill is active', async () => {
    findActiveBackfill.mockResolvedValue({ jobId: 'job-backfill', mode: 'BACKFILL' })
    findActiveReconcile.mockResolvedValue({ jobId: 'job-backfill', mode: 'BACKFILL' })

    const { enqueueStoreReconcileJob } = await import(
      '../../src/lib/sync/store-sync-job-service.js'
    )
    const redis = {} as never
    const result = await enqueueStoreReconcileJob(redis, {
      tenantId: 'tenant-1',
      storeId: 'store-1',
      trigger: 'connect',
      mode: 'BACKFILL',
    })

    expect(result.enqueued).toBe(false)
    expect(startStoreReconcileWorkflow).not.toHaveBeenCalled()
    expect(planBackfillWindowsForStore).not.toHaveBeenCalled()
  })

  it('marks pending job failed when workflow start throws', async () => {
    isReconcileWorkflowRunning.mockResolvedValue(false)
    findActiveReconcile.mockResolvedValue(null)
    startStoreReconcileWorkflow.mockRejectedValue(new Error('Failed to connect before the deadline'))

    const { enqueueStoreReconcileJob } = await import(
      '../../src/lib/sync/store-sync-job-service.js'
    )
    const redis = {} as never

    await expect(
      enqueueStoreReconcileJob(redis, {
        tenantId: 'tenant-1',
        storeId: 'store-1',
        trigger: 'connect',
        mode: 'RECENT',
      })
    ).rejects.toThrow('Failed to connect before the deadline')

    expect(failPendingJob).toHaveBeenCalledWith(
      expect.any(String),
      'Failed to connect before the deadline'
    )
  })
})
