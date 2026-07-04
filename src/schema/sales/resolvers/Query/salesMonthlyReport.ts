import type { AppContext } from '../../../../context.js'
import { getTokenStore, listConnectedStoreIds } from '../../../../context.js'
import { requireStoreAccess } from '../../../../lib/auth/store-access.js'
import { isWorkerAuth } from '../../../../lib/auth/worker-auth.js'
import { requireTenant } from '../../../../lib/auth/tenant-context.js'
import { connectionRepository } from '../../../../lib/credentials/index.js'
import { diagnoseEntityQuery } from '../../../../lib/diagnostics/generic-query.js'
import type { BoolExp } from '../../../../lib/filter/types.js'
import type { EntityDef } from '../../../../lib/entity/types.js'
import { getDb } from '../../../../lib/mongo/connection.js'
import {
  applyBreakdown,
  buildMonthlySalesPipeline,
  computeTotals,
  defaultReportDateRange,
  DEFAULT_SALES_MONTHLY_REPORT_TIPO_IN,
  mapAggregateDocs,
  type SalesMonthlyReportBreakdown,
  type StoreMonthAggregateDoc,
} from '../../../../lib/sales/monthly-sales-pipeline.js'

const SALE_ENTITY: EntityDef = {
  name: 'Sale',
  fields: [
    { name: 'id', type: 'ID', nullable: false },
    { name: 'storeId', type: 'ID', nullable: false },
  ],
  mongo: { collection: 'sales' },
  rest: null,
  tenant: { field: 'storeId' },
  cache: null,
  key: null,
}

export interface SalesMonthlyReportArgs {
  startDate?: string | null
  endDate?: string | null
  storeIds?: string[] | null
  breakdown?: SalesMonthlyReportBreakdown | null
  tipoIn?: string[] | null
  situacaoNomeIn?: string[] | null
}

function buildDiagnosticsWhere(storeIds: string[]): BoolExp | null {
  if (storeIds.length === 0) {
    return null
  }
  if (storeIds.length === 1) {
    return { storeId: { _eq: storeIds[0] } }
  }
  return { storeId: { _in: storeIds } }
}

export async function salesMonthlyReport(
  _parent: unknown,
  args: SalesMonthlyReportArgs,
  context: AppContext
) {
  const tenantId = requireTenant(context)
  const resolvedStoreIds =
    args.storeIds && args.storeIds.length > 0
      ? args.storeIds
      : await listConnectedStoreIds(tenantId)

  if (!isWorkerAuth(context.authClaims)) {
    for (const storeId of resolvedStoreIds) {
      await requireStoreAccess(context, storeId)
    }
  }

  const defaultDates = defaultReportDateRange()
  const startDate = args.startDate ?? defaultDates.startDate
  const endDate = args.endDate ?? defaultDates.endDate
  const tipoIn = args.tipoIn?.length
    ? args.tipoIn
    : [...DEFAULT_SALES_MONTHLY_REPORT_TIPO_IN]
  // Default accepts Portuguese (VENDA) and English (SALE) tipo values. Sync
  // normalization maps SALE→VENDA on write; dual default covers pre-normalization docs.
  const breakdown: SalesMonthlyReportBreakdown = args.breakdown ?? 'ROLLUP'

  if (resolvedStoreIds.length === 0) {
    const diagnostics = await diagnoseEntityQuery({
      entity: SALE_ENTITY,
      tenantId,
      where: buildDiagnosticsWhere(resolvedStoreIds),
      tokenStore: getTokenStore(),
      connectionRepository,
      db: getDb(),
      syncMutationName: 'syncSales',
    })
    return {
      rows: [],
      totals: computeTotals([]),
      storeIds: [],
      diagnostics,
    }
  }

  const pipeline = buildMonthlySalesPipeline({
    tenantId,
    storeIds: resolvedStoreIds,
    startDate,
    endDate,
    tipoIn,
    situacaoNomeIn: args.situacaoNomeIn,
  })

  const aggregateDocs = (await getDb()
    .collection('sales')
    .aggregate(pipeline)
    .toArray()) as StoreMonthAggregateDoc[]

  const storeRows = mapAggregateDocs(aggregateDocs)
  const rows = applyBreakdown(storeRows, breakdown)
  const totals = computeTotals(rows)

  let diagnostics: Awaited<ReturnType<typeof diagnoseEntityQuery>> = []
  if (rows.length === 0) {
    diagnostics = await diagnoseEntityQuery({
      entity: SALE_ENTITY,
      tenantId,
      where: buildDiagnosticsWhere(resolvedStoreIds),
      tokenStore: getTokenStore(),
      connectionRepository,
      db: getDb(),
      syncMutationName: 'syncSales',
    })
  }

  return {
    rows,
    totals,
    storeIds: [...resolvedStoreIds].sort(),
    diagnostics,
  }
}
