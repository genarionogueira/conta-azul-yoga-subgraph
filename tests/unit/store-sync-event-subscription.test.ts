import { afterEach, describe, expect, it, vi } from 'vitest'
import { createTestContext } from '../helpers/test-context.js'
import {
  resetStoreSyncEventRepositoryForTests,
  StoreSyncEventRepository,
} from '../../src/lib/sync/store-sync-event-repository.js'
import type { StoreSyncEventDoc } from '../../src/lib/sync/store-sync-event-repository.js'

vi.mock('../../src/lib/auth/store-access.js', () => ({
  applyStoreAccessFloor: vi.fn(async (_ctx: unknown, where: unknown) => where),
}))

function createInsertOnlyRepo() {
  const collection = {
    insertOne: vi.fn(async (doc: Record<string, unknown>) => doc),
  }
  const repo = new StoreSyncEventRepository(() => ({ collection: () => collection }) as never)
  return { repo, collection }
}

function sampleEvent(overrides: Partial<StoreSyncEventDoc> = {}): Omit<StoreSyncEventDoc, 'id'> {
  return {
    tenantId: 'tenant-1',
    storeId: 'store-1',
    kind: 'WORKER_RECONCILE',
    eventType: 'RECONCILE_COMPLETED',
    jobId: null,
    phase: null,
    status: null,
    percentage: null,
    message: null,
    occurredAt: '2026-07-01T12:00:00.000Z',
    occurredAtEpoch: 1_751_366_400_000,
    ...overrides,
  }
}

describe('storeSyncEvents subscription', () => {
  afterEach(() => {
    resetStoreSyncEventRepositoryForTests()
  })

  it('emits RECONCILE_COMPLETED for eventType filter and not WORKER_LOG', async () => {
    const { repo } = createInsertOnlyRepo()
    const { storeSyncEventsSubscription } = await import(
      '../../src/schema/sync/resolvers/Subscription/storeSyncEvents.js'
    )

    const stream = await storeSyncEventsSubscription(
      null,
      { where: { eventType: { _eq: 'RECONCILE_COMPLETED' } } },
      createTestContext({ tenantId: 'tenant-1' })
    )
    const iterator = stream[Symbol.asyncIterator]()

    const pending = iterator.next()

    await repo.insert(sampleEvent({ eventType: 'WORKER_LOG' }))
    await repo.insert({ ...sampleEvent({ eventType: 'RECONCILE_COMPLETED' }), id: 'rec-1' })

    const result = await Promise.race([
      pending,
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('timeout waiting for filtered event')), 500)
      ),
    ])

    expect(result.value).toEqual(
      expect.objectContaining({ eventType: 'RECONCILE_COMPLETED', id: 'rec-1' })
    )
  })

  it('respects occurredAtEpoch range filter', async () => {
    const { repo } = createInsertOnlyRepo()
    const { storeSyncEventsSubscription } = await import(
      '../../src/schema/sync/resolvers/Subscription/storeSyncEvents.js'
    )

    const stream = await storeSyncEventsSubscription(
      null,
      {
        where: {
          occurredAtEpoch: { _gte: 1_751_366_000_000, _lte: 1_751_367_000_000 },
        },
      },
      createTestContext({ tenantId: 'tenant-1' })
    )
    const iterator = stream[Symbol.asyncIterator]()

    const pending = iterator.next()

    await repo.insert({
      ...sampleEvent({
        occurredAtEpoch: 1_751_400_000_000,
        occurredAt: '2026-07-02T00:00:00.000Z',
      }),
      id: 'outside',
    })
    await repo.insert({
      ...sampleEvent({
        occurredAtEpoch: 1_751_366_500_000,
        occurredAt: '2026-07-01T12:08:20.000Z',
      }),
      id: 'inside',
    })

    const result = await Promise.race([
      pending,
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('timeout waiting for ranged event')), 500)
      ),
    ])

    expect(result.value).toEqual(expect.objectContaining({ id: 'inside' }))
  })

  it('ignores events from other tenants', async () => {
    const { repo } = createInsertOnlyRepo()
    const { storeSyncEventsSubscription } = await import(
      '../../src/schema/sync/resolvers/Subscription/storeSyncEvents.js'
    )

    const stream = await storeSyncEventsSubscription(
      null,
      { where: { eventType: { _eq: 'RECONCILE_COMPLETED' } } },
      createTestContext({ tenantId: 'tenant-1' })
    )
    const iterator = stream[Symbol.asyncIterator]()

    const pending = iterator.next()

    await repo.insert({
      ...sampleEvent({ tenantId: 'tenant-other' }),
      id: 'other-tenant',
    })
    await repo.insert({ ...sampleEvent(), id: 'same-tenant' })

    const result = await Promise.race([
      pending,
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('timeout waiting for tenant-scoped event')), 500)
      ),
    ])

    expect(result.value).toEqual(expect.objectContaining({ id: 'same-tenant' }))
  })
})

describe('StoreSyncEventRepository insert from subscriber path', () => {
  afterEach(() => {
    resetStoreSyncEventRepositoryForTests()
  })

  it('insert via repository triggers subscription bridge consumers', async () => {
    resetStoreSyncEventRepositoryForTests()
    const { repo } = createInsertOnlyRepo()

    const { subscribeStoreSyncEvents } = await import(
      '../../src/lib/sync/store-sync-event-subscription-bridge.js'
    )

    const stream = subscribeStoreSyncEvents('tenant-1', {
      eventType: { _eq: 'RECONCILE_COMPLETED' },
    })
    const iterator = stream[Symbol.asyncIterator]()
    const pending = iterator.next()

    await repo.insert(sampleEvent({ eventType: 'RECONCILE_COMPLETED' }))

    const result = await Promise.race([
      pending,
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('timeout')), 500)
      ),
    ])

    expect(result.value).toEqual(
      expect.objectContaining({ eventType: 'RECONCILE_COMPLETED' })
    )
  })
})
