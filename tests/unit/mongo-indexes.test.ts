import { describe, expect, it, vi } from 'vitest'
import { MongoServerError } from 'mongodb'
import {
  ensureCategoriesIndexes,
  ensureConnectionsIndexes,
  ensureSaleItemIndexes,
  ensureSalesIndexes,
  ensureStoreSyncEventIndexes,
  ensureVendedoresIndexes,
} from '../../src/lib/mongo/indexes.js'
import type { Db } from 'mongodb'

describe('ensureCategoriesIndexes', () => {
  it('GivenDb_WhenEnsuringIndexes_ThenSyncedAtIndexHasNoTtl', async () => {
    const createIndex = vi.fn().mockResolvedValue('ok')
    const db = {
      collection: vi.fn().mockReturnValue({ createIndex }),
    } as unknown as Db

    await ensureCategoriesIndexes(db)

    const syncedAtCall = createIndex.mock.calls.find(
      (call) => JSON.stringify(call[0]) === JSON.stringify({ _syncedAt: 1 })
    )
    expect(syncedAtCall).toBeDefined()
    expect(syncedAtCall?.[1]).toBeUndefined()

    const expiresAtCall = createIndex.mock.calls.find(
      (call) => JSON.stringify(call[0]) === JSON.stringify({ expiresAt: 1 })
    )
    expect(expiresAtCall).toBeDefined()
  })

  it('GivenIndexOptionsConflict_WhenEnsuringIndexes_ThenContinuesWithoutThrowing', async () => {
    const conflict = new MongoServerError('IndexOptionsConflict')
    conflict.code = 85
    const createIndex = vi
      .fn()
      .mockRejectedValueOnce(conflict)
      .mockResolvedValue('ok')
    const db = {
      collection: vi.fn().mockReturnValue({ createIndex }),
    } as unknown as Db

    await expect(ensureCategoriesIndexes(db)).resolves.toBeUndefined()
  })
})

describe('ensureSalesIndexes', () => {
  it('GivenDb_WhenEnsuringIndexes_ThenCreatesSalesLookupIndexes', async () => {
    const createIndex = vi.fn().mockResolvedValue('ok')
    const db = {
      collection: vi.fn().mockReturnValue({ createIndex }),
    } as unknown as Db

    await ensureSalesIndexes(db)

    expect(createIndex.mock.calls.some(
      (call) => JSON.stringify(call[0]) === JSON.stringify({ data: 1 })
    )).toBe(true)
    expect(createIndex.mock.calls.some(
      (call) => JSON.stringify(call[0]) === JSON.stringify({ tenantId: 1, storeId: 1, id: 1 })
    )).toBe(true)
  })
})

describe('ensureConnectionsIndexes', () => {
  it('GivenDb_WhenEnsuringIndexes_ThenCreatesConnectionLookupIndexes', async () => {
    const createIndex = vi.fn().mockResolvedValue('ok')
    const db = {
      collection: vi.fn().mockReturnValue({ createIndex }),
    } as unknown as Db

    await ensureConnectionsIndexes(db)

    expect(
      createIndex.mock.calls.some(
        (call) =>
          JSON.stringify(call[0]) === JSON.stringify({ tenantId: 1, connectionId: 1 }) &&
          call[1]?.unique === true
      )
    ).toBe(true)
    expect(
      createIndex.mock.calls.some(
        (call) => JSON.stringify(call[0]) === JSON.stringify({ tenantId: 1, connectedAt: -1 })
      )
    ).toBe(true)
    expect(
      createIndex.mock.calls.some(
        (call) => JSON.stringify(call[0]) === JSON.stringify({ tenantId: 1, id: 1 })
      )
    ).toBe(false)
  })
})

describe('ensureStoreSyncEventIndexes', () => {
  it('GivenDb_WhenEnsuringIndexes_ThenCreatesStoreSyncEventLookupIndexes', async () => {
    const createIndex = vi.fn().mockResolvedValue('ok')
    const db = {
      collection: vi.fn().mockReturnValue({ createIndex }),
    } as unknown as Db

    await ensureStoreSyncEventIndexes(db)

    expect(
      createIndex.mock.calls.some(
        (call) =>
          JSON.stringify(call[0]) ===
          JSON.stringify({ tenantId: 1, storeId: 1, occurredAt: -1 })
      )
    ).toBe(true)
    expect(
      createIndex.mock.calls.some(
        (call) => JSON.stringify(call[0]) === JSON.stringify({ tenantId: 1, eventType: 1 })
      )
    ).toBe(true)
  })
})

describe('ensureSaleItemIndexes', () => {
  it('GivenDb_WhenEnsuringIndexes_ThenCreatesSaleItemLookupIndexes', async () => {
    const createIndex = vi.fn().mockResolvedValue('ok')
    const db = {
      collection: vi.fn().mockReturnValue({ createIndex }),
    } as unknown as Db

    await ensureSaleItemIndexes(db)

    expect(createIndex.mock.calls.some(
      (call) => JSON.stringify(call[0]) === JSON.stringify({ saleId: 1 })
    )).toBe(true)
    expect(createIndex.mock.calls.some(
      (call) => JSON.stringify(call[0]) === JSON.stringify({ tenantId: 1, storeId: 1, id: 1 })
    )).toBe(true)
  })
})

function hasUniqueIdentityIndex(createIndex: ReturnType<typeof vi.fn>): boolean {
  return createIndex.mock.calls.some(
    (call) =>
      JSON.stringify(call[0]) ===
        JSON.stringify({ tenantId: 1, storeId: 1, id: 1 }) &&
      call[1]?.unique === true &&
      JSON.stringify(call[1]?.partialFilterExpression) ===
        JSON.stringify({
          tenantId: { $type: 'string' },
          storeId: { $type: 'string' },
          id: { $type: 'string' },
        })
  )
}

describe('entity identity indexes', () => {
  it('GivenEnsureSalesIndexes_WhenCalled_ThenIdentityKeyIsUniqueTrue', async () => {
    const createIndex = vi.fn().mockResolvedValue('ok')
    const db = {
      collection: vi.fn().mockReturnValue({ createIndex }),
    } as unknown as Db

    await ensureSalesIndexes(db)

    expect(hasUniqueIdentityIndex(createIndex)).toBe(true)
  })

  it('GivenEnsureSaleItemIndexes_WhenCalled_ThenIdentityKeyIsUniqueTrue', async () => {
    const createIndex = vi.fn().mockResolvedValue('ok')
    const db = {
      collection: vi.fn().mockReturnValue({ createIndex }),
    } as unknown as Db

    await ensureSaleItemIndexes(db)

    expect(hasUniqueIdentityIndex(createIndex)).toBe(true)
  })

  it('GivenEnsureCategoriesIndexes_WhenCalled_ThenIdentityKeyIsUniqueTrue', async () => {
    const createIndex = vi.fn().mockResolvedValue('ok')
    const db = {
      collection: vi.fn().mockReturnValue({ createIndex }),
    } as unknown as Db

    await ensureCategoriesIndexes(db)

    expect(hasUniqueIdentityIndex(createIndex)).toBe(true)
  })

  it('GivenEnsureVendedoresIndexes_WhenCalled_ThenIdentityKeyIsUniqueTrue', async () => {
    const createIndex = vi.fn().mockResolvedValue('ok')
    const db = {
      collection: vi.fn().mockReturnValue({ createIndex }),
    } as unknown as Db

    await ensureVendedoresIndexes(db)

    expect(hasUniqueIdentityIndex(createIndex)).toBe(true)
  })

  it('GivenIndexOptionsConflict85AndUniqueTrue_WhenCreateIndexSafe_ThenDropIndexAndRecreate', async () => {
    const conflict = new MongoServerError('IndexOptionsConflict')
    conflict.code = 85
    let identityAttempts = 0
    const createIndex = vi.fn().mockImplementation(
      async (key: Record<string, number>, options?: { unique?: boolean }) => {
        if (
          JSON.stringify(key) ===
            JSON.stringify({ tenantId: 1, storeId: 1, id: 1 }) &&
          options?.unique &&
          identityAttempts++ === 0
        ) {
          throw conflict
        }
        return 'ok'
      }
    )
    const dropIndex = vi.fn().mockResolvedValue(undefined)
    const db = {
      collection: vi.fn().mockReturnValue({ createIndex, dropIndex }),
    } as unknown as Db

    await ensureSalesIndexes(db)

    expect(dropIndex).toHaveBeenCalledWith('tenantId_1_storeId_1_id_1')
    expect(identityAttempts).toBe(2)
  })

  it('GivenIndexOptionsConflict85AndNotUnique_WhenCreateIndexSafe_ThenSwallowsWithoutThrow', async () => {
    const conflict = new MongoServerError('IndexOptionsConflict')
    conflict.code = 85
    const createIndex = vi
      .fn()
      .mockRejectedValueOnce(conflict)
      .mockResolvedValue('ok')
    const dropIndex = vi.fn()
    const db = {
      collection: vi.fn().mockReturnValue({ createIndex, dropIndex }),
    } as unknown as Db

    await expect(ensureCategoriesIndexes(db)).resolves.toBeUndefined()
    expect(dropIndex).not.toHaveBeenCalled()
  })

  it('GivenIndexKeySpecsConflict86_WhenCreateIndexSafe_ThenDropAndRecreate', async () => {
    const conflict = new MongoServerError('IndexKeySpecsConflict')
    conflict.code = 86
    const createIndex = vi
      .fn()
      .mockRejectedValueOnce(conflict)
      .mockResolvedValue('ok')
    const dropIndex = vi.fn().mockResolvedValue(undefined)
    const db = {
      collection: vi.fn().mockReturnValue({ createIndex, dropIndex }),
    } as unknown as Db

    await ensureCategoriesIndexes(db)

    expect(dropIndex).toHaveBeenCalledWith('storeId_1')
    expect(createIndex).toHaveBeenCalledTimes(9)
  })
})
