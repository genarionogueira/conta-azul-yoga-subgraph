import { describe, expect, it, vi, beforeEach } from 'vitest'
import type { Db } from 'mongodb'
import { reconcileSalesToMongo } from '../../src/lib/sale-sync/reconcile-mongo.js'

describe('reconcileSalesToMongo', () => {
  let collection: {
    find: ReturnType<typeof vi.fn>
    insertOne: ReturnType<typeof vi.fn>
    updateOne: ReturnType<typeof vi.fn>
    deleteMany: ReturnType<typeof vi.fn>
  }
  let db: Db

  beforeEach(() => {
    collection = {
      find: vi.fn(),
      insertOne: vi.fn(),
      updateOne: vi.fn(),
      deleteMany: vi.fn().mockResolvedValue({ deletedCount: 0 }),
    }
    db = {
      collection: vi.fn().mockReturnValue(collection),
    } as unknown as Db
  })

  it('GivenNewItems_WhenReconcile_ThenUpsertsDocuments', async () => {
    collection.find.mockReturnValue({
      toArray: async () => [],
    })

    const result = await reconcileSalesToMongo(
      db,
      'sales',
      'tenant-1',
      'store-1',
      [{ id: 'sale-1', tipo: 'VENDA', numero: 1001 }],
      undefined,
      { isFullView: true }
    )

    expect(result.synced).toBe(1)
    expect(collection.updateOne).toHaveBeenCalledWith(
      { tenantId: 'tenant-1', storeId: 'store-1', id: 'sale-1' },
      {
        $set: expect.objectContaining({
          id: 'sale-1',
          tenantId: 'tenant-1',
          storeId: 'store-1',
        }),
      },
      { upsert: true }
    )
  })

  it('GivenUnchangedItems_WhenReconcile_ThenSkipsUpdates', async () => {
    collection.find.mockReturnValue({
      toArray: async () => [
        {
          id: 'sale-1',
          tipo: 'VENDA',
          numero: 1001,
          tenantId: 'tenant-1',
          storeId: 'store-1',
        },
      ],
    })

    const result = await reconcileSalesToMongo(
      db,
      'sales',
      'tenant-1',
      'store-1',
      [{ id: 'sale-1', tipo: 'VENDA', numero: 1001 }],
      undefined,
      { isFullView: true }
    )

    expect(result.synced).toBe(0)
    expect(collection.updateOne).not.toHaveBeenCalled()
  })

  it('GivenChangedFields_WhenReconcile_ThenUpdatesDocument', async () => {
    collection.find.mockReturnValue({
      toArray: async () => [
        {
          id: 'sale-1',
          tipo: 'VENDA',
          numero: 1001,
          tenantId: 'tenant-1',
          storeId: 'store-1',
        },
      ],
    })

    const result = await reconcileSalesToMongo(
      db,
      'sales',
      'tenant-1',
      'store-1',
      [{ id: 'sale-1', tipo: 'ORCAMENTO', numero: 1001 }],
      undefined,
      { isFullView: true }
    )

    expect(result.synced).toBe(1)
    expect(collection.updateOne).toHaveBeenCalled()
  })

  it('GivenReconcileWithoutFullViewScope_WhenSales_ThenUpsertsWithoutDeleting', async () => {
    collection.find.mockReturnValue({
      toArray: async () => [
        {
          id: 'old',
          tipo: 'VENDA',
          tenantId: 'tenant-1',
          storeId: 'store-1',
        },
      ],
    })

    const result = await reconcileSalesToMongo(
      db,
      'sales',
      'tenant-1',
      'store-1',
      [{ id: 'sale-1', tipo: 'VENDA', numero: 1001 }]
    )

    expect(result.deleted).toBe(0)
    expect(collection.deleteMany).not.toHaveBeenCalled()
    expect(result.synced).toBe(1)
  })

  it('GivenNewItemWithTotalFaturado_WhenReconcile_ThenPersistsTotalFaturado', async () => {
    collection.find.mockReturnValue({
      toArray: async () => [],
    })

    await reconcileSalesToMongo(
      db,
      'sales',
      'tenant-1',
      'store-1',
      [{ id: 'sale-1', numero: 1001, totalFaturado: 1675 }],
      undefined,
      { isFullView: true }
    )

    expect(collection.updateOne).toHaveBeenCalledWith(
      { tenantId: 'tenant-1', storeId: 'store-1', id: 'sale-1' },
      {
        $set: expect.objectContaining({
          id: 'sale-1',
          totalFaturado: 1675,
        }),
      },
      { upsert: true }
    )
  })

  it('GivenChangedTotalFaturado_WhenReconcile_ThenUpdatesDocument', async () => {
    collection.find.mockReturnValue({
      toArray: async () => [
        {
          id: 'sale-1',
          numero: 1001,
          totalFaturado: 1850,
          tenantId: 'tenant-1',
          storeId: 'store-1',
        },
      ],
    })

    const result = await reconcileSalesToMongo(
      db,
      'sales',
      'tenant-1',
      'store-1',
      [{ id: 'sale-1', numero: 1001, totalFaturado: 1675 }],
      undefined,
      { isFullView: true }
    )

    expect(result.synced).toBe(1)
    expect(collection.updateOne).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        $set: expect.objectContaining({ totalFaturado: 1675 }),
      }),
      { upsert: true }
    )
  })

  it('GivenEqualTotalFaturado_WhenReconcile_ThenSkipsUpdate', async () => {
    collection.find.mockReturnValue({
      toArray: async () => [
        {
          id: 'sale-1',
          numero: 1001,
          totalFaturado: 1675,
          tenantId: 'tenant-1',
          storeId: 'store-1',
        },
      ],
    })

    const result = await reconcileSalesToMongo(
      db,
      'sales',
      'tenant-1',
      'store-1',
      [{ id: 'sale-1', numero: 1001, totalFaturado: 1675 }],
      undefined,
      { isFullView: true }
    )

    expect(result.synced).toBe(0)
    expect(collection.updateOne).not.toHaveBeenCalled()
  })

  it('GivenStaleItems_WhenFullViewReconcile_ThenDeletesMissing', async () => {
    collection.find.mockReturnValue({
      toArray: async () => [
        {
          id: 'old',
          tipo: 'VENDA',
          tenantId: 'tenant-1',
          storeId: 'store-1',
        },
      ],
    })
    collection.deleteMany.mockResolvedValue({ deletedCount: 1 })

    const result = await reconcileSalesToMongo(
      db,
      'sales',
      'tenant-1',
      'store-1',
      [],
      undefined,
      { isFullView: true }
    )

    expect(result.deleted).toBe(1)
    expect(collection.deleteMany).toHaveBeenCalled()
  })

  it('GivenNewSale_WhenReconcile_ThenUpdateOneUpsertTrueNotInsertOne', async () => {
    collection.find.mockReturnValue({ toArray: async () => [] })
    collection.updateOne.mockResolvedValue({ upsertedCount: 1, modifiedCount: 0 })

    await reconcileSalesToMongo(
      db,
      'sales',
      'tenant-1',
      'loja-butanta',
      [{ id: 'sale-1', tipo: 'VENDA' }]
    )

    expect(collection.updateOne).toHaveBeenCalledWith(
      { tenantId: 'tenant-1', storeId: 'loja-butanta', id: 'sale-1' },
      {
        $set: expect.objectContaining({
          id: 'sale-1',
          tenantId: 'tenant-1',
          storeId: 'loja-butanta',
        }),
      },
      { upsert: true }
    )
    expect(collection.insertOne).not.toHaveBeenCalled()
  })

  it('GivenUnchangedSale_WhenReconcile_ThenNoSpuriousSecondDocument', async () => {
    collection.find.mockReturnValue({
      toArray: async () => [
        {
          id: 'sale-1',
          tipo: 'VENDA',
          tenantId: 'tenant-1',
          storeId: 'loja-butanta',
        },
      ],
    })

    await reconcileSalesToMongo(
      db,
      'sales',
      'tenant-1',
      'loja-butanta',
      [{ id: 'sale-1', tipo: 'VENDA' }]
    )

    expect(collection.insertOne).not.toHaveBeenCalled()
    expect(collection.updateOne).not.toHaveBeenCalled()
  })

  it('GivenSameSaleIdDifferentTenants_WhenReconcile_ThenFiltersUseDistinctTenantIds', async () => {
    collection.find.mockReturnValue({ toArray: async () => [] })
    collection.updateOne.mockResolvedValue({ upsertedCount: 1, modifiedCount: 0 })

    await reconcileSalesToMongo(db, 'sales', 'tenant-A', 'loja-butanta', [
      { id: 'sale-1' },
    ])
    await reconcileSalesToMongo(db, 'sales', 'tenant-B', 'loja-butanta', [
      { id: 'sale-1' },
    ])

    expect(collection.updateOne.mock.calls.map(([filter]) => filter)).toEqual([
      { tenantId: 'tenant-A', storeId: 'loja-butanta', id: 'sale-1' },
      { tenantId: 'tenant-B', storeId: 'loja-butanta', id: 'sale-1' },
    ])
  })

  it('GivenSameTenantTwoStores_WhenReconcileSameSaleId_ThenFiltersUseDistinctStoreIds', async () => {
    collection.find.mockReturnValue({ toArray: async () => [] })
    collection.updateOne.mockResolvedValue({ upsertedCount: 1, modifiedCount: 0 })

    await reconcileSalesToMongo(db, 'sales', 'tenant-1', 'loja-butanta', [
      { id: 'sale-1' },
    ])
    await reconcileSalesToMongo(db, 'sales', 'tenant-1', 'loja-santo-amaro', [
      { id: 'sale-1' },
    ])

    expect(collection.updateOne.mock.calls.map(([filter]) => filter)).toEqual([
      { tenantId: 'tenant-1', storeId: 'loja-butanta', id: 'sale-1' },
      { tenantId: 'tenant-1', storeId: 'loja-santo-amaro', id: 'sale-1' },
    ])
  })

  it('GivenStoreScopedReconcile_WhenWriting_ThenNeverWritesOtherStoreId', async () => {
    collection.find.mockReturnValue({ toArray: async () => [] })
    collection.updateOne.mockResolvedValue({ upsertedCount: 1, modifiedCount: 0 })

    await reconcileSalesToMongo(db, 'sales', 'tenant-1', 'loja-butanta', [
      { id: 'sale-1' },
      { id: 'sale-2' },
    ])

    expect(
      collection.updateOne.mock.calls.every(
        ([filter]) => filter.storeId === 'loja-butanta'
      )
    ).toBe(true)
  })

  it('GivenDuplicateSaleIdInSameBatch_WhenReconcile_ThenOnlyUpsertFilterUsedTwiceNeverInsertOne', async () => {
    collection.find.mockReturnValue({ toArray: async () => [] })
    collection.updateOne.mockResolvedValue({ upsertedCount: 1, modifiedCount: 0 })

    await reconcileSalesToMongo(db, 'sales', 'tenant-1', 'loja-butanta', [
      { id: 'sale-1', numero: 1 },
      { id: 'sale-1', numero: 1 },
    ])

    expect(collection.updateOne).toHaveBeenCalledTimes(2)
    expect(collection.insertOne).not.toHaveBeenCalled()
    expect(
      collection.updateOne.mock.calls.every(
        ([filter, , options]) =>
          filter.tenantId === 'tenant-1' &&
          filter.storeId === 'loja-butanta' &&
          filter.id === 'sale-1' &&
          options.upsert === true
      )
    ).toBe(true)
  })

  it('GivenMissingFromInMemoryMapButSameId_WhenReconcile_ThenStillUpserts', async () => {
    collection.find.mockReturnValue({ toArray: async () => [] })
    collection.updateOne.mockResolvedValue({ upsertedCount: 1, modifiedCount: 0 })

    await reconcileSalesToMongo(db, 'sales', 'tenant-1', 'loja-butanta', [
      { id: 'sale-1' },
    ])

    expect(collection.updateOne.mock.calls[0]?.[2]).toEqual({ upsert: true })
    expect(collection.insertOne).not.toHaveBeenCalled()
  })

  it('GivenConnectionIdProvided_WhenUpserting_ThenSetIncludesConnectionIdWithoutChangingIdentityFilter', async () => {
    collection.find.mockReturnValue({ toArray: async () => [] })
    collection.updateOne.mockResolvedValue({ upsertedCount: 1, modifiedCount: 0 })

    await reconcileSalesToMongo(
      db,
      'sales',
      'tenant-1',
      'loja-butanta',
      [{ id: 'sale-1' }],
      'connection-1'
    )

    expect(collection.updateOne).toHaveBeenCalledWith(
      { tenantId: 'tenant-1', storeId: 'loja-butanta', id: 'sale-1' },
      { $set: expect.objectContaining({ connectionId: 'connection-1' }) },
      { upsert: true }
    )
  })

  it('GivenChangedFields_WhenReconcile_ThenUpdateOneSetsNewFieldsWithUpsertTrue', async () => {
    collection.find.mockReturnValue({
      toArray: async () => [
        {
          id: 'sale-1',
          tipo: 'ORCAMENTO',
          tenantId: 'tenant-1',
          storeId: 'loja-butanta',
        },
      ],
    })
    collection.updateOne.mockResolvedValue({ upsertedCount: 0, modifiedCount: 1 })

    await reconcileSalesToMongo(db, 'sales', 'tenant-1', 'loja-butanta', [
      { id: 'sale-1', tipo: 'VENDA' },
    ])

    expect(collection.updateOne).toHaveBeenCalledWith(
      { tenantId: 'tenant-1', storeId: 'loja-butanta', id: 'sale-1' },
      { $set: expect.objectContaining({ tipo: 'VENDA' }) },
      { upsert: true }
    )
  })

  it('GivenFullViewMissingApiId_WhenReconcile_ThenDeleteManyOnlyStaleIdsForThatTenantStore', async () => {
    collection.find.mockReturnValue({
      toArray: async () => [{ id: 'stale-sale' }],
    })
    collection.deleteMany.mockResolvedValue({ deletedCount: 1 })

    await reconcileSalesToMongo(
      db,
      'sales',
      'tenant-1',
      'loja-butanta',
      [],
      undefined,
      { isFullView: true }
    )

    expect(collection.deleteMany).toHaveBeenCalledWith({
      tenantId: 'tenant-1',
      storeId: 'loja-butanta',
      id: { $in: ['stale-sale'] },
    })
  })

  it('GivenNotFullView_WhenReconcile_ThenDeletedIsZero', async () => {
    collection.find.mockReturnValue({
      toArray: async () => [{ id: 'stale-sale' }],
    })

    const result = await reconcileSalesToMongo(
      db,
      'sales',
      'tenant-1',
      'loja-butanta',
      []
    )

    expect(result.deleted).toBe(0)
    expect(collection.deleteMany).not.toHaveBeenCalled()
  })

  it('GivenFullViewIdListing_WhenExistingIdsFetched_ThenFindDoesNotUseLimit10000AsInsertGate', async () => {
    const limit = vi.fn()
    collection.find.mockReturnValue({
      toArray: async () => [],
      limit,
    })

    await reconcileSalesToMongo(
      db,
      'sales',
      'tenant-1',
      'loja-butanta',
      [],
      undefined,
      { isFullView: true }
    )

    expect(limit).not.toHaveBeenCalled()
  })

  it('GivenNewSale_WhenReconcile_ThenInsertOneNeverCalled', async () => {
    collection.find.mockReturnValue({ toArray: async () => [] })
    collection.updateOne.mockResolvedValue({ upsertedCount: 1, modifiedCount: 0 })

    await reconcileSalesToMongo(db, 'sales', 'tenant-2', 'store-2', [
      { id: 'sale-2' },
    ])

    expect(collection.insertOne).not.toHaveBeenCalled()
  })

  it('GivenUpsertOptions_WhenReconcile_ThenUpsertFlagIsLiterallyTrue', async () => {
    collection.find.mockReturnValue({ toArray: async () => [] })
    collection.updateOne.mockResolvedValue({ upsertedCount: 1, modifiedCount: 0 })

    await reconcileSalesToMongo(db, 'sales', 'tenant-2', 'store-2', [
      { id: 'sale-2' },
    ])

    expect(collection.updateOne.mock.calls[0]?.[2]?.upsert).toBe(true)
  })
})
