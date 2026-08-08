import type { Collection, Document, ObjectId } from 'mongodb'

export const ENTITY_ID_COLLECTIONS = [
  'sales',
  'sale_items',
  'conta_azul_categories',
  'vendedores',
] as const

export const ENTITY_ID_FILTER = {
  tenantId: { $type: 'string' },
  storeId: { $type: 'string' },
  id: { $type: 'string' },
} as const

type DuplicateIdentityGroup = {
  ids: ObjectId[]
}

export function buildDuplicateIdentityPipeline(): Document[] {
  return [
    { $match: ENTITY_ID_FILTER },
    {
      $sort: {
        tenantId: 1,
        storeId: 1,
        id: 1,
        _syncedAt: -1,
        _id: -1,
      },
    },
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
    { $match: { count: { $gt: 1 } } },
    { $project: { _id: 0, ids: 1 } },
  ]
}

export async function dedupeEntityIds(
  collection: Collection,
  options: { dryRun: boolean }
): Promise<{ groups: number; deleted: number }> {
  const groups = await collection
    .aggregate<DuplicateIdentityGroup>(buildDuplicateIdentityPipeline(), {
      allowDiskUse: true,
    })
    .toArray()

  if (options.dryRun || groups.length === 0) {
    return { groups: groups.length, deleted: 0 }
  }

  const duplicateIds = groups.flatMap(({ ids }) => ids.slice(1))
  let deleted = 0

  for (let offset = 0; offset < duplicateIds.length; offset += 1_000) {
    const batch = duplicateIds.slice(offset, offset + 1_000)
    const result = await collection.deleteMany({ _id: { $in: batch } })
    deleted += result.deletedCount
  }

  return { groups: groups.length, deleted }
}
