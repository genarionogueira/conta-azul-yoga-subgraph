import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  mapProgressLifecycleToStoreSyncEvent,
  mapWorkerEventToStoreSyncEvent,
  matchesStoreSyncEventWhere,
  shouldPersistProgressLifecycle,
} from '../../src/lib/sync/map-to-store-sync-event.js'
import type { StoreSyncProgressEventPayload, WorkerSyncEventPayload } from '../../src/lib/worker-events/types.js'
import { buildMongoFilter } from '../../src/lib/filter/translator.js'
import {
  resetStoreSyncEventRepositoryForTests,
  StoreSyncEventRepository,
} from '../../src/lib/sync/store-sync-event-repository.js'

function workerPayload(overrides: Partial<WorkerSyncEventPayload> = {}): WorkerSyncEventPayload {
  return {
    type: 'reconcile.completed',
    tenantId: 'tenant-a',
    storeId: 'store-a',
    at: '2026-07-01T12:00:00.000Z',
    ...overrides,
  }
}

function progressPayload(
  overrides: Partial<StoreSyncProgressEventPayload> = {}
): StoreSyncProgressEventPayload {
  return {
    jobId: 'job-1',
    tenantId: 'tenant-a',
    storeId: 'store-a',
    type: 'SYNC_JOB_PROGRESS',
    phase: 'BACKFILL',
    status: 'RUNNING',
    percentage: 10,
    months: [],
    at: '2026-07-01T12:00:00.000Z',
    ...overrides,
  }
}

describe('mapWorkerEventToStoreSyncEvent', () => {
  it('maps reconcile.completed with graphql eventType and aligned timestamps', () => {
    const mapped = mapWorkerEventToStoreSyncEvent(
      workerPayload({ type: 'reconcile.completed' }),
      'stream-1'
    )
    expect(mapped.eventType).toBe('RECONCILE_COMPLETED')
    expect(mapped.kind).toBe('WORKER_RECONCILE')
    expect(mapped.occurredAt).toBe('2026-07-01T12:00:00.000Z')
    expect(mapped.occurredAtEpoch).toBe(Date.parse('2026-07-01T12:00:00.000Z'))
  })

  it('maps worker.log with WORKER_LOG kind', () => {
    const mapped = mapWorkerEventToStoreSyncEvent(
      workerPayload({ type: 'worker.log', message: 'hello' }),
      'stream-2'
    )
    expect(mapped.eventType).toBe('WORKER_LOG')
    expect(mapped.kind).toBe('WORKER_LOG')
    expect(mapped.message).toBe('hello')
  })
})

describe('mapProgressLifecycleToStoreSyncEvent', () => {
  it('maps SYNC_JOB_STARTED to sync.progress.started', () => {
    const mapped = mapProgressLifecycleToStoreSyncEvent(
      progressPayload({ type: 'SYNC_JOB_STARTED', status: 'RUNNING' })
    )
    expect(mapped.eventType).toBe('sync.progress.started')
    expect(mapped.kind).toBe('SYNC_PROGRESS_LIFECYCLE')
    expect(mapped.jobId).toBe('job-1')
    expect(mapped.occurredAtEpoch).toBe(Date.parse('2026-07-01T12:00:00.000Z'))
  })

  it('maps SYNC_JOB_FAILED to sync.progress.failed with error message', () => {
    const mapped = mapProgressLifecycleToStoreSyncEvent(
      progressPayload({
        type: 'SYNC_JOB_FAILED',
        status: 'FAILED',
        errorMessage: 'boom',
      })
    )
    expect(mapped.eventType).toBe('sync.progress.failed')
    expect(mapped.status).toBe('FAILED')
    expect(mapped.message).toBe('boom')
  })
})

describe('shouldPersistProgressLifecycle', () => {
  it('persists first RUNNING transition only', () => {
    expect(shouldPersistProgressLifecycle(progressPayload({ status: 'RUNNING' }), null)).toBe(true)
    expect(
      shouldPersistProgressLifecycle(progressPayload({ status: 'RUNNING' }), 'RUNNING')
    ).toBe(false)
  })

  it('persists COMPLETE and FAILED transitions', () => {
    expect(
      shouldPersistProgressLifecycle(
        progressPayload({ type: 'SYNC_JOB_COMPLETED', status: 'COMPLETE' }),
        'RUNNING'
      )
    ).toBe(true)
    expect(
      shouldPersistProgressLifecycle(
        progressPayload({ type: 'SYNC_JOB_FAILED', status: 'FAILED' }),
        'RUNNING'
      )
    ).toBe(true)
  })
})

describe('matchesStoreSyncEventWhere', () => {
  const baseEvent = {
    id: 'evt-1',
    tenantId: 'tenant-a',
    storeId: 'store-a',
    kind: 'WORKER_RECONCILE',
    eventType: 'RECONCILE_COMPLETED',
    jobId: null,
    phase: null,
    status: null,
    percentage: null,
    message: null,
    occurredAt: '2026-07-01T12:00:00.000Z',
    occurredAtEpoch: 1_751_366_400_000,
  }

  it('matches eventType _eq filter', () => {
    const where = { eventType: { _eq: 'RECONCILE_COMPLETED' } }
    expect(matchesStoreSyncEventWhere(baseEvent, where)).toBe(true)
    expect(
      matchesStoreSyncEventWhere(baseEvent, { eventType: { _eq: 'WORKER_LOG' } })
    ).toBe(false)
  })

  it('matches occurredAtEpoch range filter', () => {
    const where = {
      occurredAtEpoch: { _gte: 1_751_366_000_000, _lte: 1_751_367_000_000 },
    }
    expect(matchesStoreSyncEventWhere(baseEvent, where)).toBe(true)
    expect(
      matchesStoreSyncEventWhere(baseEvent, {
        occurredAtEpoch: { _gte: 1_751_367_000_000 },
      })
    ).toBe(false)
  })

  it('matches buildMongoFilter parity for compound where', () => {
    const where = {
      _and: [
        { storeId: { _eq: 'store-a' } },
        { eventType: { _eq: 'RECONCILE_COMPLETED' } },
      ],
    }
    const mongoFilter = buildMongoFilter(where)
    expect(matchesStoreSyncEventWhere(baseEvent, where)).toBe(true)
    expect(
      matchesStoreSyncEventWhere(
        { ...baseEvent, storeId: 'store-b' },
        where
      )
    ).toBe(false)
    expect(mongoFilter).toEqual(
      expect.objectContaining({
        $and: expect.any(Array),
      })
    )
  })
})

describe('StoreSyncEventRepository', () => {
  function createMockCollection() {
    const docs: Array<Record<string, unknown>> = []
    return {
      insertOne: vi.fn(async (doc: Record<string, unknown>) => {
        docs.push({ ...doc })
      }),
      find: vi.fn(() => ({
        sort: vi.fn(() => ({
          limit: vi.fn(() => ({
            toArray: vi.fn(async () => docs),
          })),
        })),
      })),
      _docs: docs,
    }
  }

  let collection: ReturnType<typeof createMockCollection>
  let repo: StoreSyncEventRepository

  beforeEach(() => {
    resetStoreSyncEventRepositoryForTests()
    collection = createMockCollection()
    repo = new StoreSyncEventRepository(() => ({ collection: () => collection }) as never)
  })

  afterEach(() => {
    resetStoreSyncEventRepositoryForTests()
  })

  it('insert assigns id and emits listener', async () => {
    const listener = vi.fn()
    const { onStoreSyncEventInserted } = await import(
      '../../src/lib/sync/store-sync-event-repository.js'
    )
    onStoreSyncEventInserted(listener)

    const doc = await repo.insert({
      tenantId: 'tenant-a',
      storeId: 'store-a',
      kind: 'WORKER_LOG',
      eventType: 'WORKER_LOG',
      occurredAt: '2026-07-01T12:00:00.000Z',
      occurredAtEpoch: 1_751_366_400_000,
    })

    expect(doc.id).toBeTruthy()
    expect(collection.insertOne).toHaveBeenCalled()
    expect(listener).toHaveBeenCalledWith(expect.objectContaining({ id: doc.id }))
  })

  it('findMany returns inserted docs', async () => {
    await repo.insert({
      tenantId: 'tenant-a',
      storeId: 'store-a',
      kind: 'WORKER_RECONCILE',
      eventType: 'RECONCILE_COMPLETED',
      occurredAt: '2026-07-01T12:00:00.000Z',
      occurredAtEpoch: 1_751_366_400_000,
    })
    await repo.insert({
      tenantId: 'tenant-a',
      storeId: 'store-b',
      kind: 'WORKER_LOG',
      eventType: 'WORKER_LOG',
      occurredAt: '2026-07-02T12:00:00.000Z',
      occurredAtEpoch: 1_751_452_800_000,
    })

    const results = await repo.findMany({ tenantId: 'tenant-a' })
    expect(results).toHaveLength(2)
  })
})
