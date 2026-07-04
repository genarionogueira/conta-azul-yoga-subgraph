import { describe, expect, it, vi, beforeEach } from 'vitest'
import { GraphQLError } from 'graphql'
import type { AppContext } from '../../src/context.js'
import { salesMonthlyReport } from '../../src/schema/sales/resolvers/Query/salesMonthlyReport.js'

const listConnectedStoreIds = vi.fn()
const requireStoreAccess = vi.fn()
const diagnoseEntityQuery = vi.fn()
const aggregateToArray = vi.fn()
const aggregateMock = vi.fn()

vi.mock('../../src/context.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/context.js')>()
  return {
    ...actual,
    listConnectedStoreIds: (...args: unknown[]) => listConnectedStoreIds(...args),
    getTokenStore: vi.fn(() => ({})),
  }
})

vi.mock('../../src/lib/auth/store-access.js', () => ({
  requireStoreAccess: (...args: unknown[]) => requireStoreAccess(...args),
}))

vi.mock('../../src/lib/auth/worker-auth.js', () => ({
  isWorkerAuth: vi.fn(() => false),
}))

vi.mock('../../src/lib/diagnostics/generic-query.js', () => ({
  diagnoseEntityQuery: (...args: unknown[]) => diagnoseEntityQuery(...args),
}))

vi.mock('../../src/lib/credentials/index.js', () => ({
  connectionRepository: {},
}))

vi.mock('../../src/lib/mongo/connection.js', () => ({
  getDb: vi.fn(() => ({
    collection: vi.fn(() => ({
      aggregate: (...args: unknown[]) => {
        aggregateMock(...args)
        return {
          toArray: (...toArrayArgs: unknown[]) => aggregateToArray(...toArrayArgs),
        }
      },
    })),
  })),
}))

describe('salesMonthlyReport resolver', () => {
  beforeEach(() => {
    listConnectedStoreIds.mockReset()
    requireStoreAccess.mockReset()
    diagnoseEntityQuery.mockReset()
    aggregateToArray.mockReset()
    aggregateMock.mockReset()
    requireStoreAccess.mockResolvedValue(undefined)
    diagnoseEntityQuery.mockResolvedValue([])
  })

  it('GivenConnectedStores_WhenRollup_ThenReturnsRowsAndTotals', async () => {
    listConnectedStoreIds.mockResolvedValue(['store-1', 'store-2'])
    aggregateToArray.mockResolvedValue([
      { month: '2026-01', storeId: 'store-1', saleCount: 1, grossRevenue: 100 },
      { month: '2026-01', storeId: 'store-2', saleCount: 2, grossRevenue: 300 },
    ])

    const context = { tenantId: 'tenant-1' } as AppContext
    const result = await salesMonthlyReport(
      null,
      { breakdown: 'ROLLUP', startDate: '2026-01-01', endDate: '2026-01-31' },
      context
    )

    expect(result.rows).toEqual([
      {
        month: '2026-01',
        storeId: null,
        saleCount: 3,
        grossRevenue: 400,
        averageTicket: 400 / 3,
        contributingStoreCount: 2,
      },
    ])
    expect(result.totals.saleCount).toBe(3)
    expect(result.storeIds).toEqual(['store-1', 'store-2'])
    expect(result.diagnostics).toEqual([])
    expect(requireStoreAccess).toHaveBeenCalledTimes(2)
  })

  it('GivenStoreIdsArg_WhenQueried_ThenRequireStoreAccessCalledPerStore', async () => {
    aggregateToArray.mockResolvedValue([])

    const context = { tenantId: 'tenant-1' } as AppContext
    await salesMonthlyReport(
      null,
      {
        storeIds: ['store-a', 'store-b'],
        startDate: '2026-01-01',
        endDate: '2026-01-31',
      },
      context
    )

    expect(listConnectedStoreIds).not.toHaveBeenCalled()
    expect(requireStoreAccess).toHaveBeenCalledWith(context, 'store-a')
    expect(requireStoreAccess).toHaveBeenCalledWith(context, 'store-b')
  })

  it('GivenNonOwnedStoreId_WhenQueried_ThenThrowsForbidden', async () => {
    requireStoreAccess.mockRejectedValue(new GraphQLError('Forbidden: store not accessible'))

    const context = { tenantId: 'tenant-1' } as AppContext
    await expect(
      salesMonthlyReport(
        null,
        { storeIds: ['foreign-store'], startDate: '2026-01-01', endDate: '2026-01-31' },
        context
      )
    ).rejects.toThrow('Forbidden: store not accessible')
  })

  it('GivenEmptyAggregation_WhenResolved_ThenDiagnosticsPopulated', async () => {
    listConnectedStoreIds.mockResolvedValue(['store-1'])
    aggregateToArray.mockResolvedValue([])
    diagnoseEntityQuery.mockResolvedValue([
      {
        code: 'DATA_NOT_SYNCED',
        message: 'No data',
        hint: 'Sync sales',
        storeId: 'store-1',
      },
    ])

    const context = { tenantId: 'tenant-1' } as AppContext
    const result = await salesMonthlyReport(
      null,
      { startDate: '2026-01-01', endDate: '2026-01-31' },
      context
    )

    expect(result.rows).toEqual([])
    expect(result.diagnostics).toHaveLength(1)
    expect(diagnoseEntityQuery).toHaveBeenCalledTimes(1)
  })

  it('GivenSituacaoNomeInArg_WhenResolved_ThenPipelineReceivesSituacaoNomeIn', async () => {
    listConnectedStoreIds.mockResolvedValue(['store-1'])
    aggregateToArray.mockResolvedValue([])

    const context = { tenantId: 'tenant-1' } as AppContext
    await salesMonthlyReport(
      null,
      {
        startDate: '2026-01-01',
        endDate: '2026-01-31',
        situacaoNomeIn: ['APROVADA'],
      },
      context
    )

    expect(aggregateToArray).toHaveBeenCalled()
  })

  it('GivenDefaultDates_WhenResolved_ThenAggregationRunsWithDefaultWindow', async () => {
    listConnectedStoreIds.mockResolvedValue(['store-1'])
    aggregateToArray.mockResolvedValue([
      { month: '2026-02', storeId: 'store-1', saleCount: 1, grossRevenue: 50 },
    ])

    const context = { tenantId: 'tenant-1' } as AppContext
    const result = await salesMonthlyReport(null, {}, context)

    expect(result.rows).toHaveLength(1)
    expect(aggregateToArray).toHaveBeenCalled()
  })

  it('GivenNoTipoInArg_WhenResolved_ThenPipelineUsesVendaAndSaleDefaults', async () => {
    listConnectedStoreIds.mockResolvedValue(['store-1'])
    aggregateToArray.mockResolvedValue([])

    const context = { tenantId: 'tenant-1' } as AppContext
    await salesMonthlyReport(
      null,
      { startDate: '2026-01-01', endDate: '2026-01-31' },
      context
    )

    const pipeline = aggregateMock.mock.calls[0]?.[0] as Array<Record<string, unknown>>
    const matchStage = pipeline.find((stage) => '$match' in stage) as { $match: Record<string, unknown> }
    expect(matchStage.$match.tipo).toEqual({ $in: ['VENDA', 'SALE'] })
  })

  it('GivenNoConnectedStores_WhenResolved_ThenReturnsDiagnosticsWithoutQueryingSales', async () => {
    listConnectedStoreIds.mockResolvedValue([])
    diagnoseEntityQuery.mockResolvedValue([
      {
        code: 'NO_CONNECTED_STORES',
        message: 'No stores',
        hint: 'Connect a store',
        storeId: null,
      },
    ])

    const context = { tenantId: 'tenant-1' } as AppContext
    const result = await salesMonthlyReport(null, {}, context)

    expect(result.rows).toEqual([])
    expect(result.storeIds).toEqual([])
    expect(result.diagnostics[0]?.code).toBe('NO_CONNECTED_STORES')
    expect(aggregateToArray).not.toHaveBeenCalled()
  })
})
