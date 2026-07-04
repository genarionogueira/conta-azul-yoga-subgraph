import { getDb } from '../mongo/connection.js'

export async function findSalesMissingSaleItems(
  tenantId: string,
  storeId: string,
  monthKey?: string | null
): Promise<string[]> {
  const db = getDb()
  const salesFilter: Record<string, unknown> = { tenantId, storeId }
  if (monthKey) {
    salesFilter.data = { $regex: `^${monthKey}` }
  }

  const sales = await db
    .collection('sales')
    .find(salesFilter, { projection: { id: 1 } })
    .toArray()

  const saleIds = sales
    .map((sale) => (typeof sale.id === 'string' ? sale.id : null))
    .filter((saleId): saleId is string => saleId !== null)

  if (saleIds.length === 0) {
    return []
  }

  const saleIdsWithItems = await db.collection('sale_items').distinct('saleId', {
    tenantId,
    storeId,
    saleId: { $in: saleIds },
  })

  const withItems = new Set(
    saleIdsWithItems.filter((saleId): saleId is string => typeof saleId === 'string')
  )
  return saleIds.filter((saleId) => !withItems.has(saleId))
}
