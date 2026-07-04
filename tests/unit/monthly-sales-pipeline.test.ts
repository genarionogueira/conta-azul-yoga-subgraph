import { describe, expect, it } from 'vitest'
import {
  EXCLUDED_SITUACAO_NOMES,
  applyBreakdown,
  buildMonthlySalesPipeline,
  computeTotals,
  defaultReportDateRange,
  DEFAULT_SALES_MONTHLY_REPORT_TIPO_IN,
  mapAggregateDocs,
  reduceToRollup,
  type MonthlyReportRow,
} from '../../src/lib/sales/monthly-sales-pipeline.js'

const BASE_INPUT = {
  tenantId: 'tenant-1',
  storeIds: ['store-a', 'store-b'],
  startDate: '2026-01-01',
  endDate: '2026-03-31',
  tipoIn: ['VENDA'],
} as const

function matchStage(pipeline: Record<string, unknown>[]): Record<string, unknown> {
  const stage = pipeline[0]
  expect(stage).toEqual({ $match: expect.any(Object) })
  return (stage.$match ?? {}) as Record<string, unknown>
}

describe('monthly-sales-pipeline', () => {
  it('GivenRollupInput_WhenBuild_ThenMatchStageExcludesCancelledStatusesByDefault', () => {
    const pipeline = buildMonthlySalesPipeline({ ...BASE_INPUT })
    const match = matchStage(pipeline as Record<string, unknown>[])
    expect(match.situacaoNome).toEqual({ $nin: [...EXCLUDED_SITUACAO_NOMES] })
    expect(match).not.toHaveProperty('situacaoNomeIn')
  })

  it('GivenSituacaoNomeIn_WhenBuild_ThenMatchStageUsesInclusionNotExclusion', () => {
    const pipeline = buildMonthlySalesPipeline({
      ...BASE_INPUT,
      situacaoNomeIn: ['APROVADA', 'FATURADA'],
    })
    const match = matchStage(pipeline as Record<string, unknown>[])
    expect(match.situacaoNome).toEqual({ $in: ['APROVADA', 'FATURADA'] })
    expect(match.situacaoNome).not.toEqual({ $nin: expect.any(Array) })
  })

  it('GivenDefaultTipoIn_WhenBuild_ThenMatchStageFiltersTipoVenda', () => {
    const pipeline = buildMonthlySalesPipeline({ ...BASE_INPUT, tipoIn: ['VENDA'] })
    const match = matchStage(pipeline as Record<string, unknown>[])
    expect(match.tipo).toEqual({ $in: ['VENDA'] })
  })

  it('GivenDateRange_WhenBuild_ThenMatchStageUsesGteLteOnData', () => {
    const pipeline = buildMonthlySalesPipeline({
      ...BASE_INPUT,
      startDate: '2025-06-01',
      endDate: '2025-12-31',
    })
    const match = matchStage(pipeline as Record<string, unknown>[])
    expect(match.data).toEqual({ $gte: '2025-06-01', $lte: '2025-12-31' })
  })

  it('GivenByStoreRows_WhenReduceRollup_ThenSumsRowsAcrossStoresPerMonth', () => {
    const rows: MonthlyReportRow[] = [
      {
        month: '2026-01',
        storeId: 'store-a',
        saleCount: 2,
        grossRevenue: 100,
        averageTicket: 50,
        contributingStoreCount: 1,
      },
      {
        month: '2026-01',
        storeId: 'store-b',
        saleCount: 3,
        grossRevenue: 450,
        averageTicket: 150,
        contributingStoreCount: 1,
      },
    ]

    const rollup = reduceToRollup(rows)
    expect(rollup).toEqual([
      {
        month: '2026-01',
        storeId: null,
        saleCount: 5,
        grossRevenue: 550,
        averageTicket: 110,
        contributingStoreCount: 2,
      },
    ])
  })

  it('GivenEmptyRows_WhenReduceRollup_ThenReturnsEmptyArrayNotError', () => {
    expect(reduceToRollup([])).toEqual([])
    expect(computeTotals([])).toEqual({
      saleCount: 0,
      grossRevenue: 0,
      averageTicket: 0,
    })
  })

  it('GivenSaleCountZero_WhenAverageTicket_ThenReturnsZeroNotNaN', () => {
    const totals = computeTotals([
      {
        month: '2026-01',
        storeId: null,
        saleCount: 0,
        grossRevenue: 0,
        averageTicket: 0,
        contributingStoreCount: 0,
      },
    ])
    expect(totals.averageTicket).toBe(0)
    expect(Number.isNaN(totals.averageTicket)).toBe(false)
  })

  it('GivenNoTipoInOverride_WhenBuild_ThenUsesProvidedTipoList', () => {
    const pipeline = buildMonthlySalesPipeline({
      ...BASE_INPUT,
      tipoIn: ['ORCAMENTO', 'VENDA'],
    })
    const match = matchStage(pipeline as Record<string, unknown>[])
    expect(match.tipo).toEqual({ $in: ['ORCAMENTO', 'VENDA'] })
  })

  it('GivenAggregateDocs_WhenMapAndApplyBreakdown_ThenRollupMatchesReducer', () => {
    const docs = mapAggregateDocs([
      { month: '2026-02', storeId: 'store-a', saleCount: 1, grossRevenue: 75 },
      { month: '2026-02', storeId: 'store-b', saleCount: 2, grossRevenue: 200 },
    ])
    const rollup = applyBreakdown(docs, 'ROLLUP')
    expect(rollup[0]?.saleCount).toBe(3)
    expect(rollup[0]?.grossRevenue).toBe(275)
  })

  it('GivenReferenceDate_WhenDefaultReportDateRange_ThenSpansTwelveMonths', () => {
    const range = defaultReportDateRange(new Date('2026-07-04T12:00:00.000Z'))
    expect(range).toEqual({ startDate: '2025-08-01', endDate: '2026-07-04' })
  })

  it('GivenDefaultTipoInConstant_WhenRead_ThenIncludesVendaAndSale', () => {
    expect(DEFAULT_SALES_MONTHLY_REPORT_TIPO_IN).toEqual(['VENDA', 'SALE'])
  })
})
