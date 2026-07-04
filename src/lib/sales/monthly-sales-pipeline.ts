import type { Document } from 'mongodb'

export const EXCLUDED_SITUACAO_NOMES = [
  'CANCELADA',
  'CANCELADO',
  'REJEITADA',
  'REJEITADO',
] as const

export const DEFAULT_SALES_MONTHLY_REPORT_TIPO_IN = ['VENDA', 'SALE'] as const

export type SalesMonthlyReportBreakdown = 'ROLLUP' | 'BY_STORE'

export interface MonthlySalesPipelineInput {
  tenantId: string
  storeIds: string[]
  startDate: string
  endDate: string
  tipoIn: string[]
  situacaoNomeIn?: string[] | null
}

export interface StoreMonthAggregateDoc {
  month: string
  storeId: string
  saleCount: number
  grossRevenue: number
}

export interface MonthlyReportRow {
  month: string
  storeId: string | null
  saleCount: number
  grossRevenue: number
  averageTicket: number
  contributingStoreCount: number
}

export interface MonthlyReportTotals {
  saleCount: number
  grossRevenue: number
  averageTicket: number
}

function formatUtcDate(date: Date): string {
  const year = date.getUTCFullYear()
  const month = String(date.getUTCMonth() + 1).padStart(2, '0')
  const day = String(date.getUTCDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export function defaultReportDateRange(now = new Date()): { startDate: string; endDate: string } {
  const endDate = formatUtcDate(now)
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11, 1))
  return { startDate: formatUtcDate(start), endDate }
}

export function buildMonthlySalesPipeline(input: MonthlySalesPipelineInput): Document[] {
  const match: Record<string, unknown> = {
    tenantId: input.tenantId,
    storeId: { $in: input.storeIds },
    data: { $gte: input.startDate, $lte: input.endDate },
    totalFaturado: { $ne: null },
    tipo: { $in: input.tipoIn },
  }

  if (input.situacaoNomeIn?.length) {
    match.situacaoNome = { $in: input.situacaoNomeIn }
  } else {
    match.situacaoNome = { $nin: [...EXCLUDED_SITUACAO_NOMES] }
  }

  return [
    { $match: match },
    {
      $group: {
        _id: { month: { $substrCP: ['$data', 0, 7] }, storeId: '$storeId' },
        saleCount: { $sum: 1 },
        grossRevenue: { $sum: '$totalFaturado' },
      },
    },
    {
      $project: {
        _id: 0,
        month: '$_id.month',
        storeId: '$_id.storeId',
        saleCount: 1,
        grossRevenue: 1,
      },
    },
    { $sort: { month: 1, storeId: 1 } },
  ]
}

export function mapAggregateDocs(docs: StoreMonthAggregateDoc[]): MonthlyReportRow[] {
  return docs.map((doc) => ({
    month: doc.month,
    storeId: doc.storeId,
    saleCount: doc.saleCount,
    grossRevenue: doc.grossRevenue,
    averageTicket: doc.saleCount > 0 ? doc.grossRevenue / doc.saleCount : 0,
    contributingStoreCount: 1,
  }))
}

export function reduceToRollup(rows: MonthlyReportRow[]): MonthlyReportRow[] {
  const byMonth = new Map<
    string,
    { saleCount: number; grossRevenue: number; stores: Set<string> }
  >()

  for (const row of rows) {
    const entry = byMonth.get(row.month) ?? {
      saleCount: 0,
      grossRevenue: 0,
      stores: new Set<string>(),
    }
    entry.saleCount += row.saleCount
    entry.grossRevenue += row.grossRevenue
    if (row.storeId) {
      entry.stores.add(row.storeId)
    }
    byMonth.set(row.month, entry)
  }

  return [...byMonth.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([month, entry]) => ({
      month,
      storeId: null,
      saleCount: entry.saleCount,
      grossRevenue: entry.grossRevenue,
      averageTicket: entry.saleCount > 0 ? entry.grossRevenue / entry.saleCount : 0,
      contributingStoreCount: entry.stores.size,
    }))
}

export function computeTotals(rows: MonthlyReportRow[]): MonthlyReportTotals {
  const saleCount = rows.reduce((sum, row) => sum + row.saleCount, 0)
  const grossRevenue = rows.reduce((sum, row) => sum + row.grossRevenue, 0)
  return {
    saleCount,
    grossRevenue,
    averageTicket: saleCount > 0 ? grossRevenue / saleCount : 0,
  }
}

export function applyBreakdown(
  rows: MonthlyReportRow[],
  breakdown: SalesMonthlyReportBreakdown
): MonthlyReportRow[] {
  if (breakdown === 'BY_STORE') {
    return rows
  }
  return reduceToRollup(rows)
}
