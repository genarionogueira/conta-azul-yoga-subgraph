import { describe, expect, it, vi } from 'vitest'
import type { Db } from 'mongodb'
import {
  batchLoadSaleValorTotals,
  computeSaleValorTotalFromLines,
} from '../../src/lib/sales/compute-sale-valor-total.js'

describe('computeSaleValorTotalFromLines', () => {
  it('GivenSale1Lines_WhenCompute_ThenReturns601', () => {
    const result = computeSaleValorTotalFromLines([
      { quantidade: 2, valor: 150.5 },
      { quantidade: 1, valor: 300 },
    ])
    expect(result).toBe(601)
  })

  it('GivenSale2SingleLine_WhenCompute_ThenReturns150', () => {
    const result = computeSaleValorTotalFromLines([{ quantidade: 3, valor: 50 }])
    expect(result).toBe(150)
  })

  it('GivenEmptyLines_WhenCompute_ThenReturnsNull', () => {
    expect(computeSaleValorTotalFromLines([])).toBeNull()
  })

  it('GivenLineWithNullValor_WhenCompute_ThenSkipsLine', () => {
    const result = computeSaleValorTotalFromLines([
      { quantidade: 2, valor: null },
      { quantidade: 1, valor: 100 },
    ])
    expect(result).toBe(100)
  })

  it('GivenMixedSkipAndSum_WhenCompute_ThenSumsUsableLinesOnly', () => {
    const result = computeSaleValorTotalFromLines([
      { quantidade: null, valor: 50 },
      { quantidade: 2, valor: 25 },
      { quantidade: 1, valor: null },
    ])
    expect(result).toBe(50)
  })

  it('GivenNoUsableLines_WhenCompute_ThenReturnsNull', () => {
    const result = computeSaleValorTotalFromLines([
      { quantidade: null, valor: 10 },
      { quantidade: 1, valor: null },
    ])
    expect(result).toBeNull()
  })
})

describe('batchLoadSaleValorTotals', () => {
  it('GivenSaleItemsInMongo_WhenBatchLoad_ThenReturnsTotalsBySaleId', async () => {
    const find = vi.fn().mockReturnValue({
      toArray: async () => [
        { saleId: 'sale-1', quantidade: 2, valor: 150.5 },
        { saleId: 'sale-1', quantidade: 1, valor: 300 },
        { saleId: 'sale-2', quantidade: 3, valor: 50 },
      ],
    })
    const db = {
      collection: vi.fn().mockReturnValue({ find }),
    } as unknown as Db

    const result = await batchLoadSaleValorTotals(db, 'tenant-1', 'store-1', [
      'sale-1',
      'sale-2',
    ])

    expect(find).toHaveBeenCalledWith({
      tenantId: 'tenant-1',
      storeId: 'store-1',
      saleId: { $in: ['sale-1', 'sale-2'] },
    })
    expect(result.get('sale-1')).toBe(601)
    expect(result.get('sale-2')).toBe(150)
  })

  it('GivenEmptySaleIds_WhenBatchLoad_ThenReturnsEmptyMap', async () => {
    const db = {
      collection: vi.fn(),
    } as unknown as Db

    const result = await batchLoadSaleValorTotals(db, 'tenant-1', 'store-1', [])
    expect(result.size).toBe(0)
    expect(db.collection).not.toHaveBeenCalled()
  })
})
