import { describe, it, expect } from 'vitest'
import { gqlClient, gqlRaw } from './helpers/gql-client.js'

describe('Sale date filter and valorTotal (e2e)', () => {
  it('GivenDateRangeFilter_WhenQuerySales_ThenReturnsMatchingSalesWithValorTotal', async () => {
    const data = await gqlClient<{
      sales: {
        nodes: Array<{ id: string; data: string; valorTotal: number | null }>
        totalCount: number
      }
    }>(
      `
      query SalesByDateRange($where: Sale_bool_exp!) {
        sales(where: $where, first: 50) {
          nodes {
            id
            data
            valorTotal
          }
          totalCount
        }
      }
    `,
      {
        where: {
          storeId: { _eq: 'store-1' },
          data: { _gte: '2026-01-15', _lte: '2026-01-31' },
        },
      }
    )

    expect(data.sales.totalCount).toBe(1)
    expect(data.sales.nodes).toEqual([
      { id: 'sale-1', data: '2026-01-15', valorTotal: 601 },
    ])
  })

  it('GivenNarrowDateRange_WhenQuerySales_ThenExcludesSalesOutsideRange', async () => {
    const data = await gqlClient<{
      sales: {
        nodes: Array<{ id: string }>
        totalCount: number
      }
    }>(
      `
      query SalesByDateRange($where: Sale_bool_exp!) {
        sales(where: $where, first: 50) {
          nodes { id }
          totalCount
        }
      }
    `,
      {
        where: {
          storeId: { _eq: 'store-1' },
          data: { _gte: '2026-02-01', _lte: '2026-02-28' },
        },
      }
    )

    expect(data.sales.totalCount).toBe(1)
    expect(data.sales.nodes[0]?.id).toBe('sale-2')
  })

  it('GivenFebruarySale_WhenQueryValorTotal_ThenReturnsSumOfLineItems', async () => {
    const data = await gqlClient<{
      sales: {
        nodes: Array<{ id: string; valorTotal: number | null }>
      }
    }>(
      `
      query SalesByDateRange($where: Sale_bool_exp!) {
        sales(where: $where, first: 50) {
          nodes { id valorTotal }
        }
      }
    `,
      {
        where: {
          storeId: { _eq: 'store-1' },
          data: { _gte: '2026-02-01', _lte: '2026-02-28' },
        },
      }
    )

    expect(data.sales.nodes).toEqual([{ id: 'sale-2', valorTotal: 150 }])
  })

  it('GivenInvalidDateLiteral_WhenQuerySales_ThenReturnsValidationError', async () => {
    const result = await gqlRaw(
      `
      query InvalidDate($where: Sale_bool_exp!) {
        sales(where: $where, first: 10) {
          nodes { id }
        }
      }
    `,
      {
        where: {
          storeId: { _eq: 'store-1' },
          data: { _eq: '2026-13-40' },
        },
      }
    )

    expect(result.errors?.length ?? 0).toBeGreaterThan(0)
  })
})
