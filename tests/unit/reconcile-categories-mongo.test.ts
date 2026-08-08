import { describe, expect, it, vi, beforeEach } from 'vitest'
import type { Db } from 'mongodb'
import { reconcileCategoriesToMongo } from '../../src/lib/category-sync/reconcile-mongo.js'

describe('reconcileCategoriesToMongo', () => {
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

    const result = await reconcileCategoriesToMongo(
      db,
      'conta_azul_categories',
      'tenant-1',
      'store-1',
      [{ id: '1', nome: 'A', tipo: 'RECEITA' }]
    )

    expect(result.synced).toBe(1)
    expect(collection.updateOne).toHaveBeenCalledWith(
      { tenantId: 'tenant-1', storeId: 'store-1', id: '1' },
      {
        $set: expect.objectContaining({
          id: '1',
          tenantId: 'tenant-1',
          storeId: 'store-1',
        }),
      },
      { upsert: true }
    )
  })

  it('GivenStaleItems_WhenReconcile_ThenDeletesMissing', async () => {
    collection.find.mockReturnValue({
      toArray: async () => [
        { id: 'old', nome: 'Old', tipo: 'DESPESA', tenantId: 'tenant-1', storeId: 'store-1' },
      ],
    })
    collection.deleteMany.mockResolvedValue({ deletedCount: 1 })

    const result = await reconcileCategoriesToMongo(
      db,
      'conta_azul_categories',
      'tenant-1',
      'store-1',
      []
    )

    expect(result.deleted).toBe(1)
    expect(collection.deleteMany).toHaveBeenCalled()
  })

  it('GivenNewCategory_WhenReconcile_ThenUpdateOneUpsertTrueNotInsertOne', async () => {
    collection.find.mockReturnValue({ toArray: async () => [] })
    collection.updateOne.mockResolvedValue({ upsertedCount: 1, modifiedCount: 0 })

    await reconcileCategoriesToMongo(
      db,
      'conta_azul_categories',
      'tenant-1',
      'loja-butanta',
      [{ id: 'cat-1', nome: 'Receitas', tipo: 'RECEITA' }]
    )

    expect(collection.updateOne).toHaveBeenCalledWith(
      { tenantId: 'tenant-1', storeId: 'loja-butanta', id: 'cat-1' },
      {
        $set: expect.objectContaining({
          id: 'cat-1',
          tenantId: 'tenant-1',
          storeId: 'loja-butanta',
        }),
      },
      { upsert: true }
    )
    expect(collection.insertOne).not.toHaveBeenCalled()
  })

  it('GivenSameCategoryIdTwoStores_WhenReconcile_ThenDistinctStoreFilters', async () => {
    collection.find.mockReturnValue({ toArray: async () => [] })
    collection.updateOne.mockResolvedValue({ upsertedCount: 1, modifiedCount: 0 })
    const category = { id: 'cat-1', nome: 'Receitas', tipo: 'RECEITA' }

    await reconcileCategoriesToMongo(
      db,
      'conta_azul_categories',
      'tenant-1',
      'loja-butanta',
      [category]
    )
    await reconcileCategoriesToMongo(
      db,
      'conta_azul_categories',
      'tenant-1',
      'loja-santo-amaro',
      [category]
    )

    expect(collection.updateOne.mock.calls.map(([filter]) => filter)).toEqual([
      { tenantId: 'tenant-1', storeId: 'loja-butanta', id: 'cat-1' },
      { tenantId: 'tenant-1', storeId: 'loja-santo-amaro', id: 'cat-1' },
    ])
  })

  it('GivenDuplicateCategoryIdInBatch_WhenReconcile_ThenNoInsertOne', async () => {
    collection.find.mockReturnValue({ toArray: async () => [] })
    collection.updateOne.mockResolvedValue({ upsertedCount: 1, modifiedCount: 0 })
    const category = { id: 'cat-1', nome: 'Receitas', tipo: 'RECEITA' }

    await reconcileCategoriesToMongo(
      db,
      'conta_azul_categories',
      'tenant-1',
      'loja-butanta',
      [category, category]
    )

    expect(collection.updateOne).toHaveBeenCalledTimes(2)
    expect(collection.insertOne).not.toHaveBeenCalled()
  })
})
