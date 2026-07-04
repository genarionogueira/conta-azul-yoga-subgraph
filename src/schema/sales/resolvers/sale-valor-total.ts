import type { AppContext } from '../../../context.js'
import { requireTenant } from '../../../lib/auth/tenant-context.js'
import { getDb } from '../../../lib/mongo/connection.js'
import { createSaleValorTotalBatcher } from '../../../lib/sales/sale-valor-total-batcher.js'

function getBatcher(context: AppContext) {
  if (!context.saleValorTotalBatcher) {
    context.saleValorTotalBatcher = createSaleValorTotalBatcher(getDb)
  }
  return context.saleValorTotalBatcher
}

export async function resolveSaleValorTotal(
  parent: unknown,
  _args: unknown,
  context: AppContext
): Promise<number | null> {
  const sale = parent as Record<string, unknown>
  const tenantId = requireTenant(context)
  const storeId = sale.storeId != null ? String(sale.storeId) : null
  const saleId = sale.id != null ? String(sale.id) : null
  if (!storeId || !saleId) {
    return null
  }
  return getBatcher(context).load(tenantId, storeId, saleId)
}
