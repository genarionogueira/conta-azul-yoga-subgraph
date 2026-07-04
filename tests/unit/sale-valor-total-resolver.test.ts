import { describe, expect, it, vi, beforeEach } from 'vitest'
import type { AppContext } from '../../src/context.js'
import { resolveSaleValorTotal } from '../../src/schema/sales/resolvers/sale-valor-total.js'

const batchLoadSaleValorTotals = vi.fn()

vi.mock('../../src/lib/sales/compute-sale-valor-total.js', () => ({
  batchLoadSaleValorTotals: (...args: unknown[]) => batchLoadSaleValorTotals(...args),
  computeSaleValorTotalFromLines: vi.fn(),
}))

vi.mock('../../src/lib/mongo/connection.js', () => ({
  getDb: vi.fn(() => ({})),
}))

describe('resolveSaleValorTotal', () => {
  beforeEach(() => {
    batchLoadSaleValorTotals.mockReset()
  })

  it('GivenSaleWithItems_WhenResolve_ThenReturnsComputedTotal', async () => {
    batchLoadSaleValorTotals.mockResolvedValue(new Map([['sale-1', 601]]))

    const context = { tenantId: 'tenant-1' } as AppContext
    const result = await resolveSaleValorTotal(
      { id: 'sale-1', storeId: 'store-1' },
      {},
      context
    )

    expect(result).toBe(601)
    expect(batchLoadSaleValorTotals).toHaveBeenCalledWith(
      {},
      'tenant-1',
      'store-1',
      ['sale-1']
    )
  })

  it('GivenMissingStoreId_WhenResolve_ThenReturnsNull', async () => {
    const context = { tenantId: 'tenant-1' } as AppContext
    const result = await resolveSaleValorTotal({ id: 'sale-1' }, {}, context)
    expect(result).toBeNull()
    expect(batchLoadSaleValorTotals).not.toHaveBeenCalled()
  })

  it('GivenNoSaleItems_WhenResolve_ThenReturnsNull', async () => {
    batchLoadSaleValorTotals.mockResolvedValue(new Map([['sale-1', null]]))

    const context = { tenantId: 'tenant-1' } as AppContext
    const result = await resolveSaleValorTotal(
      { id: 'sale-1', storeId: 'store-1' },
      {},
      context
    )

    expect(result).toBeNull()
  })
})
