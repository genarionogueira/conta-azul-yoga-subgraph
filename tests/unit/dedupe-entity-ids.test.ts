import { ObjectId } from 'mongodb'
import { describe, expect, it, vi } from 'vitest'
import {
  ENTITY_ID_COLLECTIONS,
  buildDuplicateIdentityPipeline,
  dedupeEntityIds,
} from '../../src/lib/mongo/dedupe-entity-ids.js'
import type { Collection } from 'mongodb'

function mockCollection(groups: Array<{ ids: ObjectId[] }>) {
  const aggregate = vi.fn().mockReturnValue({
    toArray: async () => groups,
  })
  const deleteMany = vi.fn().mockImplementation(
    async (filter: { _id: { $in: ObjectId[] } }) => ({
      deletedCount: filter._id.$in.length,
    })
  )
  return {
    collection: { aggregate, deleteMany } as unknown as Collection,
    aggregate,
    deleteMany,
  }
}

describe('dedupeEntityIds', () => {
  it('GivenThreeDupDocs_WhenDedupe_ThenKeepsNewestSyncedAtDeletesOthers', async () => {
    const newest = new ObjectId()
    const older = new ObjectId()
    const oldest = new ObjectId()
    const { collection, deleteMany } = mockCollection([
      { ids: [newest, older, oldest] },
    ])

    const result = await dedupeEntityIds(collection, { dryRun: false })

    expect(result).toEqual({ groups: 1, deleted: 2 })
    expect(deleteMany).toHaveBeenCalledWith({
      _id: { $in: [older, oldest] },
    })
  })

  it('GivenEqualSyncedAt_WhenDedupe_ThenTieBreakByObjectIdDescending', () => {
    const pipeline = buildDuplicateIdentityPipeline()

    expect(pipeline).toContainEqual({
      $sort: {
        tenantId: 1,
        storeId: 1,
        id: 1,
        _syncedAt: -1,
        _id: -1,
      },
    })
  })

  it('GivenDryRun_WhenDedupe_ThenDeletedZeroAndReportsGroups', async () => {
    const { collection, deleteMany } = mockCollection([
      { ids: [new ObjectId(), new ObjectId()] },
      { ids: [new ObjectId(), new ObjectId(), new ObjectId()] },
    ])

    const result = await dedupeEntityIds(collection, { dryRun: true })

    expect(result).toEqual({ groups: 2, deleted: 0 })
    expect(deleteMany).not.toHaveBeenCalled()
  })

  it('GivenNoDuplicates_WhenDedupe_ThenDeletedZero', async () => {
    const { collection, deleteMany } = mockCollection([])

    const result = await dedupeEntityIds(collection, { dryRun: false })

    expect(result).toEqual({ groups: 0, deleted: 0 })
    expect(deleteMany).not.toHaveBeenCalled()
  })

  it('GivenMalformedIdentityDocs_WhenDedupe_ThenPipelineExcludesThemFromDeletion', () => {
    const pipeline = buildDuplicateIdentityPipeline()

    expect(pipeline[0]).toEqual({
      $match: {
        tenantId: { $type: 'string' },
        storeId: { $type: 'string' },
        id: { $type: 'string' },
      },
    })
  })

  it('GivenDupsAcrossTwoStores_WhenDedupe_ThenOnlyCollapsesWithinSameTenantStoreId', async () => {
    const keepButanta = new ObjectId()
    const removeButanta = new ObjectId()
    const { collection, aggregate, deleteMany } = mockCollection([
      { ids: [keepButanta, removeButanta] },
    ])

    await dedupeEntityIds(collection, { dryRun: false })

    expect(aggregate).toHaveBeenCalledWith(
      expect.arrayContaining([
        {
          $group: {
            _id: {
              tenantId: '$tenantId',
              storeId: '$storeId',
              id: '$id',
            },
            ids: { $push: '$_id' },
            count: { $sum: 1 },
          },
        },
      ]),
      { allowDiskUse: true }
    )
    expect(deleteMany).toHaveBeenCalledWith({
      _id: { $in: [removeButanta] },
    })
  })

  it('GivenDupsAcrossTwoTenants_WhenDedupe_ThenDoesNotCrossTenantDelete', async () => {
    const pipeline = buildDuplicateIdentityPipeline()

    expect(pipeline).toContainEqual({
      $group: {
        _id: {
          tenantId: '$tenantId',
          storeId: '$storeId',
          id: '$id',
        },
        ids: { $push: '$_id' },
        count: { $sum: 1 },
      },
    })
  })

  it('GivenMixedCollectionsConfig_WhenScriptListsTargets_ThenIncludesSalesSaleItemsCategoriesVendedores', () => {
    expect(ENTITY_ID_COLLECTIONS).toEqual([
      'sales',
      'sale_items',
      'conta_azul_categories',
      'vendedores',
    ])
  })
})
