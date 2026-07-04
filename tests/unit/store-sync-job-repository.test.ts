import { beforeEach, describe, expect, it, vi } from 'vitest'
import { StoreSyncJobRepository } from '../../src/lib/sync/store-sync-job-repository.js'

type MockDoc = Record<string, unknown>

function matchesQuery(doc: MockDoc, query: Record<string, unknown>): boolean {
  for (const [key, value] of Object.entries(query)) {
    if (key === 'status' && value && typeof value === 'object' && '$in' in value) {
      const allowed = (value as { $in: string[] }).$in
      if (!allowed.includes(String(doc.status))) return false
      continue
    }
    if (doc[key] !== value) return false
  }
  return true
}

function createMockCollection() {
  const docs = new Map<string, MockDoc>()
  return {
    insertOne: vi.fn(async (doc: MockDoc) => {
      docs.set(String(doc.jobId), { ...doc })
    }),
    findOne: vi.fn(
      async (
        query: Record<string, unknown>,
        options?: { sort?: Record<string, 1 | -1> }
      ) => {
        if (query.jobId) {
          return docs.get(String(query.jobId)) ?? null
        }
        const matches = [...docs.values()].filter((doc) => matchesQuery(doc, query))
        if (options?.sort?.startedAt === -1) {
          matches.sort(
            (a, b) =>
              new Date(String(b.startedAt)).getTime() - new Date(String(a.startedAt)).getTime()
          )
        }
        return matches[0] ?? null
      }
    ),
    updateMany: vi.fn(async (query: Record<string, unknown>, update: { $set: MockDoc }) => {
      let count = 0
      for (const [jobId, doc] of docs.entries()) {
        if (matchesQuery(doc, query)) {
          docs.set(jobId, { ...doc, ...update.$set })
          count++
        }
      }
      return { modifiedCount: count }
    }),
    findOneAndUpdate: vi.fn(
      async (
        query: Record<string, unknown>,
        update: { $set: MockDoc; $setOnInsert?: MockDoc },
        options: { upsert?: boolean; returnDocument?: string }
      ) => {
        const jobId = String(query.jobId)
        const existing = docs.get(jobId) ?? {}
        const merged = {
          ...existing,
          ...update.$set,
          ...(options.upsert ? update.$setOnInsert ?? {} : {}),
          jobId,
        }
        docs.set(jobId, merged)
        return options.returnDocument === 'after' ? merged : existing
      }
    ),
    _docs: docs,
  }
}

function jobDoc(
  overrides: Partial<MockDoc> & { jobId: string; phase: string; status: string }
): MockDoc {
  const startedAt = overrides.startedAt ?? new Date('2026-07-04T12:00:00.000Z')
  return {
    tenantId: 'tenant-1',
    storeId: 'store-1',
    percentage: 0,
    resources: [],
    updatedAt: startedAt,
    ...overrides,
    startedAt,
  }
}

describe('StoreSyncJobRepository', () => {
  let collection: ReturnType<typeof createMockCollection>
  let repo: StoreSyncJobRepository

  beforeEach(() => {
    collection = createMockCollection()
    repo = new StoreSyncJobRepository(() => ({ collection: () => collection }) as never)
  })

  it('creates pending backfill job with sales chunk total', async () => {
    const doc = await repo.createPending({
      jobId: 'job-1',
      tenantId: 'tenant-1',
      storeId: 'store-1',
      phase: 'BACKFILL',
      salesChunkTotal: 3,
    })
    expect(doc.status).toBe('PENDING')
    expect(doc.resources.find((r) => r.resource === 'sales')?.total).toBe(3)
  })

  it('finds active backfill by tenant and store', async () => {
    await repo.createPending({
      jobId: 'job-1',
      tenantId: 'tenant-1',
      storeId: 'store-1',
      phase: 'BACKFILL',
      salesChunkTotal: 1,
    })
    const active = await repo.findActiveBackfill('tenant-1', 'store-1')
    expect(active?.jobId).toBe('job-1')
  })

  it('findActiveReconcile prefers backfill over concurrent incremental', async () => {
    collection._docs.set(
      'job-backfill',
      jobDoc({
        jobId: 'job-backfill',
        phase: 'BACKFILL',
        status: 'RUNNING',
        percentage: 68,
      })
    )
    collection._docs.set(
      'job-inc',
      jobDoc({
        jobId: 'job-inc',
        phase: 'INCREMENTAL',
        status: 'PENDING',
        percentage: 0,
      })
    )
    const active = await repo.findActiveReconcile('tenant-1', 'store-1')
    expect(active?.jobId).toBe('job-backfill')
  })

  it('GivenMultipleActiveBackfills_WhenFindActiveBackfill_ThenReturnsNewestByStartedAt', async () => {
    collection._docs.set(
      'job-old',
      jobDoc({
        jobId: 'job-old',
        phase: 'BACKFILL',
        status: 'PENDING',
        startedAt: new Date('2026-07-04T03:00:00.000Z'),
      })
    )
    collection._docs.set(
      'job-new',
      jobDoc({
        jobId: 'job-new',
        phase: 'BACKFILL',
        status: 'RUNNING',
        startedAt: new Date('2026-07-04T15:51:00.000Z'),
      })
    )

    const active = await repo.findActiveBackfill('tenant-1', 'store-1')

    expect(active?.jobId).toBe('job-new')
  })

  it('GivenMultipleActiveIncrementals_WhenFindActiveReconcile_ThenReturnsNewestByStartedAt', async () => {
    collection._docs.set(
      'job-old',
      jobDoc({
        jobId: 'job-old',
        phase: 'INCREMENTAL',
        status: 'PENDING',
        startedAt: new Date('2026-07-04T03:00:00.000Z'),
      })
    )
    collection._docs.set(
      'job-new',
      jobDoc({
        jobId: 'job-new',
        phase: 'INCREMENTAL',
        status: 'RUNNING',
        startedAt: new Date('2026-07-04T15:51:00.000Z'),
      })
    )

    const active = await repo.findActiveReconcile('tenant-1', 'store-1')

    expect(active?.jobId).toBe('job-new')
  })

  it('GivenMultipleActiveDisconnects_WhenFindActiveDisconnect_ThenReturnsNewestByStartedAt', async () => {
    collection._docs.set(
      'job-old',
      jobDoc({
        jobId: 'job-old',
        phase: 'DISCONNECT',
        status: 'PENDING',
        startedAt: new Date('2026-07-04T03:00:00.000Z'),
      })
    )
    collection._docs.set(
      'job-new',
      jobDoc({
        jobId: 'job-new',
        phase: 'DISCONNECT',
        status: 'RUNNING',
        startedAt: new Date('2026-07-04T15:50:00.000Z'),
      })
    )

    const active = await repo.findActiveDisconnect('tenant-1', 'store-1')

    expect(active?.jobId).toBe('job-new')
  })

  it('GivenActiveIncrementalAndBackfill_WhenCancelActiveJobsForStore_ThenCancelsAllPhases', async () => {
    collection._docs.set(
      'job-backfill',
      jobDoc({ jobId: 'job-backfill', phase: 'BACKFILL', status: 'RUNNING' })
    )
    collection._docs.set(
      'job-inc',
      jobDoc({ jobId: 'job-inc', phase: 'INCREMENTAL', status: 'PENDING' })
    )

    await repo.cancelActiveJobsForStore('tenant-1', 'store-1', 'Store disconnect requested')

    expect(collection._docs.get('job-backfill')?.status).toBe('FAILED')
    expect(collection._docs.get('job-inc')?.status).toBe('FAILED')
  })

  it('GivenCompletedJobs_WhenCancelActiveJobsForStore_ThenDoesNotTouchCompleted', async () => {
    collection._docs.set(
      'job-done',
      jobDoc({ jobId: 'job-done', phase: 'INCREMENTAL', status: 'COMPLETE', percentage: 100 })
    )

    await repo.cancelActiveJobsForStore('tenant-1', 'store-1', 'Store disconnect requested')

    expect(collection._docs.get('job-done')?.status).toBe('COMPLETE')
  })

  it('GivenActiveIncrementalJobs_WhenSupersedeActiveIncrementalJobs_ThenMarksFailedWithReason', async () => {
    collection._docs.set(
      'job-a',
      jobDoc({ jobId: 'job-a', phase: 'INCREMENTAL', status: 'PENDING' })
    )
    collection._docs.set(
      'job-b',
      jobDoc({ jobId: 'job-b', phase: 'INCREMENTAL', status: 'RUNNING' })
    )
    collection._docs.set(
      'job-backfill',
      jobDoc({ jobId: 'job-backfill', phase: 'BACKFILL', status: 'RUNNING' })
    )

    await repo.supersedeActiveIncrementalJobs(
      'tenant-1',
      'store-1',
      'superseded by job-new'
    )

    expect(collection._docs.get('job-a')?.status).toBe('FAILED')
    expect(collection._docs.get('job-a')?.errorMessage).toBe('superseded by job-new')
    expect(collection._docs.get('job-b')?.status).toBe('FAILED')
    expect(collection._docs.get('job-backfill')?.status).toBe('RUNNING')
  })

  it('upsertProgress computes percentage', async () => {
    await repo.createPending({
      jobId: 'job-1',
      tenantId: 'tenant-1',
      storeId: 'store-1',
      phase: 'BACKFILL',
      salesChunkTotal: 1,
    })
    const updated = await repo.upsertProgress({
      jobId: 'job-1',
      tenantId: 'tenant-1',
      storeId: 'store-1',
      phase: 'BACKFILL',
      status: 'RUNNING',
      resources: [
        { resource: 'categories', total: 1, completed: 1, status: 'COMPLETE' },
        { resource: 'sales', total: 1, completed: 1, status: 'COMPLETE' },
        { resource: 'sale_items', total: 2, completed: 2, status: 'COMPLETE' },
        { resource: 'vendedores', total: 1, completed: 1, status: 'COMPLETE' },
      ],
    })
    expect(updated.percentage).toBe(100)
    expect(updated.status).toBe('RUNNING')
  })

  it('upsertProgress persists months', async () => {
    await repo.createPending({
      jobId: 'job-months',
      tenantId: 'tenant-1',
      storeId: 'store-1',
      phase: 'BACKFILL',
      salesChunkTotal: 1,
    })
    const updated = await repo.upsertProgress({
      jobId: 'job-months',
      tenantId: 'tenant-1',
      storeId: 'store-1',
      phase: 'BACKFILL',
      status: 'RUNNING',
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
      percentageOverride: 42,
    })
    expect(updated.months?.[0]?.sales).toBe(0.7)
    expect(updated.percentage).toBe(42)
  })

  it('GivenCompleteJob_WhenUpsertFromProgressEventWithPending_ThenDoesNotDowngrade', async () => {
    collection._docs.set(
      'job-dual',
      jobDoc({
        jobId: 'job-dual',
        phase: 'INCREMENTAL',
        status: 'COMPLETE',
        percentage: 100,
        resources: [
          { resource: 'sales', total: 1, completed: 1, status: 'COMPLETE' },
          { resource: 'sale_items', total: 1, completed: 1, status: 'COMPLETE' },
        ],
      })
    )

    const updated = await repo.upsertFromProgressEvent({
      jobId: 'job-dual',
      tenantId: 'tenant-1',
      storeId: 'store-1',
      phase: 'INCREMENTAL',
      status: 'PENDING',
      percentage: 0,
      months: [],
    })

    expect(updated.status).toBe('COMPLETE')
    expect(updated.percentage).toBe(100)
    expect(updated.resources).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ resource: 'sales', status: 'COMPLETE' }),
      ])
    )
  })

  it('GivenRunningJob_WhenUpsertFromProgressEventWithPending_ThenKeepsRunningAndMaxPercentage', async () => {
    collection._docs.set(
      'job-run',
      jobDoc({
        jobId: 'job-run',
        phase: 'INCREMENTAL',
        status: 'RUNNING',
        percentage: 55,
        resources: [
          { resource: 'sales', total: 10, completed: 5, status: 'RUNNING' },
        ],
      })
    )

    const updated = await repo.upsertFromProgressEvent({
      jobId: 'job-run',
      tenantId: 'tenant-1',
      storeId: 'store-1',
      phase: 'INCREMENTAL',
      status: 'PENDING',
      percentage: 0,
      months: [],
    })

    expect(updated.status).toBe('RUNNING')
    expect(updated.percentage).toBe(55)
  })
})
