import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  isMisleadingActiveJob,
  mapJobToStoreSyncProcess,
  resolvePrimaryJob,
} from '../../src/lib/sync/resolve-store-sync-process.js'
import type { StoreSyncJobDoc } from '../../src/lib/sync/store-sync-job-repository.js'

const mockFindActiveJob = vi.fn()
const mockFindLatestJobForStore = vi.fn()
const mockFindLatestCompleteJob = vi.fn()
const mockFindLatestBackfillJob = vi.fn()

class MockStoreSyncJobRepository {
  findActiveJob = mockFindActiveJob
  findLatestJobForStore = mockFindLatestJobForStore
  findLatestCompleteJob = mockFindLatestCompleteJob
  findLatestBackfillJob = mockFindLatestBackfillJob
}

function baseJob(overrides: Partial<StoreSyncJobDoc> = {}): StoreSyncJobDoc {
  const now = new Date('2026-07-03T20:00:00.000Z')
  return {
    jobId: 'job-1',
    tenantId: 'tenant-a',
    storeId: 'store-a',
    phase: 'BACKFILL',
    status: 'RUNNING',
    percentage: 42,
    resources: [],
    months: [],
    startedAt: now,
    updatedAt: now,
    ...overrides,
  }
}

describe('mapJobToStoreSyncProcess', () => {
  it('GivenNullJob_WhenMap_ThenReturnsIdleState', () => {
    const result = mapJobToStoreSyncProcess(null, 'store-x', 'tenant-x')

    expect(result.state).toBe('IDLE')
    expect(result.jobId).toBeNull()
    expect(result.percentage).toBeNull()
    expect(result.partialFailure).toBe(false)
    expect(result.deadLetterCount).toBe(0)
    expect(result.lastFailedJob).toBeNull()
    expect(result.storeId).toBe('store-x')
    expect(result.tenantId).toBe('tenant-x')
  })

  it('GivenRunningBackfill_WhenMap_ThenReturnsSyncingWithPercentage', () => {
    const result = mapJobToStoreSyncProcess(baseJob({ percentage: 42 }), 'store-a', 'tenant-a')

    expect(result.state).toBe('SYNCING')
    expect(result.percentage).toBe(42)
    expect(result.phase).toBe('BACKFILL')
    expect(result.status).toBe('RUNNING')
  })

  it('GivenCompleteBackfill_WhenMap_ThenReturnsCompleted', () => {
    const result = mapJobToStoreSyncProcess(
      baseJob({ status: 'COMPLETE', percentage: 100 }),
      'store-b',
      'tenant-b'
    )

    expect(result.state).toBe('COMPLETED')
    expect(result.percentage).toBe(100)
  })

  it('GivenPartialFailureMeta_WhenMap_ThenSurfacesLastFailedJob', () => {
    const failed = baseJob({
      jobId: 'bf-fail',
      status: 'FAILED',
      percentage: 95,
      errorMessage: 'failed_month_chunks: count=1 indices=[2] months=[2026-04]',
    })
    const complete = baseJob({
      jobId: 'inc-done',
      phase: 'INCREMENTAL',
      status: 'COMPLETE',
      percentage: 100,
    })

    const result = mapJobToStoreSyncProcess(complete, 'store-a', 'tenant-a', {
      partialFailure: true,
      lastFailedJob: failed,
      deadLetterCount: 1,
    })

    expect(result.state).toBe('COMPLETED')
    expect(result.partialFailure).toBe(true)
    expect(result.deadLetterCount).toBe(1)
    expect(result.lastFailedJob?.jobId).toBe('bf-fail')
    expect(result.lastFailedJob?.errorMessage).toContain('failed_month_chunks')
  })

  it('GivenFailedIncremental_WhenMap_ThenReturnsFailedWithError', () => {
    const result = mapJobToStoreSyncProcess(
      baseJob({
        phase: 'INCREMENTAL',
        status: 'FAILED',
        percentage: 12,
        errorMessage: 'sync blew up',
      }),
      'store-c',
      'tenant-c'
    )

    expect(result.state).toBe('FAILED')
    expect(result.errorMessage).toBe('sync blew up')
    expect(result.phase).toBe('INCREMENTAL')
  })
})

describe('resolvePrimaryJob', () => {
  afterEach(() => {
    mockFindActiveJob.mockReset()
    mockFindLatestJobForStore.mockReset()
    mockFindLatestCompleteJob.mockReset()
    mockFindLatestBackfillJob.mockReset()
  })

  it('GivenActiveIncremental_WhenResolve_ThenDelegatesToFindActiveJob', async () => {
    const incremental = baseJob({
      jobId: 'inc-0',
      phase: 'INCREMENTAL',
      percentage: 0,
      status: 'RUNNING',
    })

    mockFindActiveJob.mockResolvedValue(incremental)

    const repo = new MockStoreSyncJobRepository() as unknown as import('../../src/lib/sync/store-sync-job-repository.js').StoreSyncJobRepository
    const result = await resolvePrimaryJob(repo, 'tenant-a', 'store-a')

    expect(result.job?.jobId).toBe('inc-0')
    expect(result.partialFailure).toBe(false)
    expect(mockFindActiveJob).toHaveBeenCalledWith('tenant-a', 'store-a')
    expect(mockFindLatestBackfillJob).not.toHaveBeenCalled()
  })

  it('GivenNoActiveJob_WhenResolve_ThenUsesLatestCompleteBackfill', async () => {
    const backfill = baseJob({ jobId: 'bf-60', percentage: 60, status: 'COMPLETE' })

    mockFindActiveJob.mockResolvedValue(null)
    mockFindLatestBackfillJob.mockResolvedValue(backfill)
    mockFindLatestCompleteJob.mockResolvedValue(backfill)

    const repo = new MockStoreSyncJobRepository() as unknown as import('../../src/lib/sync/store-sync-job-repository.js').StoreSyncJobRepository
    const result = await resolvePrimaryJob(repo, 'tenant-b', 'store-b')

    expect(result.job?.jobId).toBe('bf-60')
    expect(mockFindLatestCompleteJob).toHaveBeenCalledWith('tenant-b', 'store-b')
  })

  it('GivenNewestRunningAndOldestPending_WhenResolvePrimaryJob_ThenReturnsNewestRunning', async () => {
    const newest = baseJob({
      jobId: '8b990aa0-cf60-4bda-a06c-a8090f5cf7ff',
      phase: 'INCREMENTAL',
      status: 'RUNNING',
      percentage: 99,
      startedAt: new Date('2026-07-04T15:51:28.801Z'),
      updatedAt: new Date('2026-07-04T15:56:35.589Z'),
    })

    mockFindActiveJob.mockResolvedValue(newest)

    const repo = new MockStoreSyncJobRepository() as unknown as import('../../src/lib/sync/store-sync-job-repository.js').StoreSyncJobRepository
    const result = await resolvePrimaryJob(repo, 'tenant-a', 'mcp-cursor-test')

    expect(result.job?.jobId).toBe('8b990aa0-cf60-4bda-a06c-a8090f5cf7ff')
    expect(result.job?.status).toBe('RUNNING')
  })

  it('GivenMisleadingPendingWithCompleteResources_WhenResolve_ThenReturnsLatestComplete', async () => {
    const misleading = baseJob({
      jobId: 'inc-stuck',
      phase: 'INCREMENTAL',
      status: 'PENDING',
      percentage: 0,
      resources: [
        { resource: 'sales', total: 1, completed: 1, status: 'COMPLETE' },
        { resource: 'sale_items', total: 1, completed: 1, status: 'COMPLETE' },
      ],
    })
    const complete = baseJob({
      jobId: 'inc-done',
      phase: 'INCREMENTAL',
      status: 'COMPLETE',
      percentage: 100,
      startedAt: new Date('2026-07-04T15:50:00.000Z'),
      updatedAt: new Date('2026-07-04T15:51:00.000Z'),
    })

    mockFindActiveJob.mockResolvedValue(misleading)
    mockFindLatestCompleteJob.mockResolvedValue(complete)

    const repo = new MockStoreSyncJobRepository() as unknown as import('../../src/lib/sync/store-sync-job-repository.js').StoreSyncJobRepository
    const result = await resolvePrimaryJob(repo, 'tenant-a', 'mcp-cursor-test')

    expect(result.job?.jobId).toBe('inc-done')
    expect(result.job?.status).toBe('COMPLETE')
  })

  it('GivenNoActiveAndReapedIncrementalFailed_WhenResolve_ThenReturnsLatestComplete', async () => {
    const reaped = baseJob({
      jobId: 'inc-reaped',
      phase: 'INCREMENTAL',
      status: 'FAILED',
      percentage: 100,
      errorMessage: 'reaped: stale incremental before dual-write fix',
      updatedAt: new Date('2026-07-04T16:17:33.537Z'),
    })
    const complete = baseJob({
      jobId: 'inc-done',
      phase: 'INCREMENTAL',
      status: 'COMPLETE',
      percentage: 100,
      updatedAt: new Date('2026-07-04T16:17:33.531Z'),
    })

    mockFindActiveJob.mockResolvedValue(null)
    mockFindLatestBackfillJob.mockResolvedValue(null)
    mockFindLatestJobForStore.mockResolvedValue(reaped)
    mockFindLatestCompleteJob.mockResolvedValue(complete)

    const repo = new MockStoreSyncJobRepository() as unknown as import('../../src/lib/sync/store-sync-job-repository.js').StoreSyncJobRepository
    const result = await resolvePrimaryJob(repo, 'tenant-a', 'mcp-cursor-test')

    expect(result.job?.jobId).toBe('inc-done')
    expect(result.job?.status).toBe('COMPLETE')
    expect(result.partialFailure).toBe(false)
  })

  it('GivenFailedBackfillAndLaterIncrementalComplete_WhenResolve_ThenReturnsCompleteWithPartialFailure', async () => {
    const failedBackfill = baseJob({
      jobId: 'bf-fail',
      phase: 'BACKFILL',
      status: 'FAILED',
      percentage: 95,
      errorMessage: 'failed_month_chunks: count=1 indices=[2] months=[2026-04]',
      updatedAt: new Date('2026-07-04T10:00:00.000Z'),
    })
    const completeIncremental = baseJob({
      jobId: 'inc-done',
      phase: 'INCREMENTAL',
      status: 'COMPLETE',
      percentage: 100,
      updatedAt: new Date('2026-07-04T12:00:00.000Z'),
    })

    mockFindActiveJob.mockResolvedValue(null)
    mockFindLatestBackfillJob.mockResolvedValue(failedBackfill)
    mockFindLatestCompleteJob.mockResolvedValue(completeIncremental)

    const repo = new MockStoreSyncJobRepository() as unknown as import('../../src/lib/sync/store-sync-job-repository.js').StoreSyncJobRepository
    const result = await resolvePrimaryJob(repo, 'tenant-a', 'store-a')

    expect(result.job?.jobId).toBe('inc-done')
    expect(result.job?.status).toBe('COMPLETE')
    expect(result.partialFailure).toBe(true)
    expect(result.lastFailedJob?.jobId).toBe('bf-fail')
    expect(mockFindLatestCompleteJob).toHaveBeenCalledWith('tenant-a', 'store-a', {
      sinceUpdatedAt: failedBackfill.updatedAt,
    })
  })

  it('GivenNoActiveAndFailedBackfill_WhenResolve_ThenReturnsFailedBackfill', async () => {
    const failedBackfill = baseJob({
      jobId: 'bf-fail',
      phase: 'BACKFILL',
      status: 'FAILED',
      errorMessage: 'connect failed',
    })

    mockFindActiveJob.mockResolvedValue(null)
    mockFindLatestBackfillJob.mockResolvedValue(failedBackfill)
    mockFindLatestCompleteJob.mockResolvedValue(null)

    const repo = new MockStoreSyncJobRepository() as unknown as import('../../src/lib/sync/store-sync-job-repository.js').StoreSyncJobRepository
    const result = await resolvePrimaryJob(repo, 'tenant-a', 'store-a')

    expect(result.job?.jobId).toBe('bf-fail')
    expect(result.job?.status).toBe('FAILED')
    expect(result.partialFailure).toBe(false)
  })
})

describe('isMisleadingActiveJob', () => {
  it('GivenFreshPendingIncremental_WhenCheck_ThenNotMisleading', () => {
    const job = baseJob({
      phase: 'INCREMENTAL',
      status: 'PENDING',
      percentage: 0,
      startedAt: new Date('2026-07-04T15:59:00.000Z'),
    })

    expect(isMisleadingActiveJob(job, Date.parse('2026-07-04T15:59:30.000Z'))).toBe(false)
  })

  it('GivenStalePendingIncremental_WhenCheck_ThenMisleading', () => {
    const job = baseJob({
      phase: 'INCREMENTAL',
      status: 'PENDING',
      percentage: 0,
      startedAt: new Date('2026-07-04T15:00:00.000Z'),
    })

    expect(isMisleadingActiveJob(job, Date.parse('2026-07-04T15:02:00.000Z'))).toBe(true)
  })
})
