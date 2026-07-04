import { describe, expect, it } from 'vitest'
import { Redis } from 'ioredis'
import { DEFAULT_DEV_TENANT_ID } from '../../src/lib/auth/tenant-context.js'
import { gqlClient } from './helpers/gql-client.js'
import { workerAuthHeaders } from './helpers/vendas-rest-persist.js'

const TENANT_ID = DEFAULT_DEV_TENANT_ID
const STORE_ID = 'store-1'

/**
 * E2E stack uses BACKFILL_MONTHS=1, so discovery only walks one month.
 * WireMock returns sales for any date window, so the oldest discovered month
 * is the current month. This test verifies backfill window planning and that
 * worker sync persists totalFaturado from the API `total` field (WireMock vendas.json).
 */
describe('E2E: backfill covers oldest month with totalFaturado', () => {
  it('backfillSalesWindows returns a window and synced sales expose totalFaturado', async () => {
    const redisUrl = process.env.E2E_REDIS_URL
    if (!redisUrl) {
      throw new Error('E2E env not configured')
    }

    const redis = new Redis(redisUrl)
    await redis.del(`conta_azul:backfill:start:${TENANT_ID}:${STORE_ID}`)
    await redis.quit()

    const windows = await gqlClient<{
      backfillSalesWindows: Array<{
        dataInicio: string
        dataFim: string
        chunkIndex: number
        chunkTotal: number
      }>
    }>(
      `query($tenantId: String!, $storeId: String!) {
        backfillSalesWindows(tenantId: $tenantId, storeId: $storeId) {
          dataInicio
          dataFim
          chunkIndex
          chunkTotal
        }
      }`,
      { tenantId: TENANT_ID, storeId: STORE_ID },
      workerAuthHeaders()
    )

    expect(windows.backfillSalesWindows.length).toBeGreaterThan(0)
    const first = windows.backfillSalesWindows[0]
    expect(first.dataInicio).toMatch(/^\d{4}-\d{2}-01$/)
    expect(first.dataFim).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(first.chunkTotal).toBe(windows.backfillSalesWindows.length)

    const sales = await gqlClient<{
      sales: {
        nodes: Array<{ id: string; totalFaturado: number | null; numero: number | null }>
      }
    }>(
      `
      query BackfillSyncedSales($where: Sale_bool_exp!) {
        sales(where: $where, first: 20, order_by: { numero: asc }) {
          nodes { id totalFaturado numero }
        }
      }
      `,
      {
        where: {
          storeId: { _eq: STORE_ID },
          id: { _in: ['sale-1', 'sale-2'] },
        },
      }
    )

    expect(sales.sales.nodes).toEqual(
      expect.arrayContaining([
        { id: 'sale-1', totalFaturado: 150.5, numero: 1001 },
        { id: 'sale-2', totalFaturado: 999.99, numero: 1002 },
      ])
    )
  }, 60_000)
})
