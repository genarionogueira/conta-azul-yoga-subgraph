import { describe, it, expect } from 'vitest'
import { MongoClient } from 'mongodb'
import { Redis } from 'ioredis'
import { gqlClient, gqlRaw } from './helpers/gql-client.js'
import { reseedDefaultE2eConnections } from './setup.js'
import { DEFAULT_DEV_TENANT_ID } from '../../src/lib/auth/tenant-context.js'
import { EXCLUDED_SITUACAO_NOMES } from '../../src/lib/sales/monthly-sales-pipeline.js'

const STORE_IDS = ['store-1', 'store-2'] as const
const EXCLUDED = new Set<string>(EXCLUDED_SITUACAO_NOMES)
const CONNECTED_STORES_KEY = `conta_azul:connected_stores:${DEFAULT_DEV_TENANT_ID}`

function tokenKey(storeId: string): string {
  return `conta_azul:token:${DEFAULT_DEV_TENANT_ID}:${storeId}`
}

async function clearTenantConnections(): Promise<void> {
  const redis = new Redis(getRedisUrl())
  try {
    await redis.del(CONNECTED_STORES_KEY)
    for (const storeId of STORE_IDS) {
      await redis.del(tokenKey(storeId))
    }
  } finally {
    await redis.quit()
  }

  const client = new MongoClient(getMongoUrl())
  try {
    await client
      .db()
      .collection('conta_azul_connections')
      .deleteMany({ tenantId: DEFAULT_DEV_TENANT_ID })
  } finally {
    await client.close()
  }
}

async function restoreTenantConnections(): Promise<void> {
  await reseedDefaultE2eConnections(getRedisUrl())

  const client = new MongoClient(getMongoUrl())
  try {
    const db = client.db()
    const now = new Date()
    for (const storeId of STORE_IDS) {
      await db.collection('conta_azul_connections').replaceOne(
        { tenantId: DEFAULT_DEV_TENANT_ID, storeId },
        {
          tenantId: DEFAULT_DEV_TENANT_ID,
          connectionId: `conn-${storeId}`,
          storeId,
          id: storeId,
          contaAzulAccountId: `e2e-${storeId}`,
          name: storeId,
          status: 'ACTIVE',
          connectedAt: now,
          disconnectedAt: null,
          updatedAt: now,
        },
        { upsert: true }
      )
    }
  } finally {
    await client.close()
  }
}

function getMongoUrl(): string {
  const url = process.env.E2E_MONGO_URL
  if (!url) throw new Error('E2E_MONGO_URL not set')
  return url
}

function getRedisUrl(): string {
  const url = process.env.E2E_REDIS_URL
  if (!url) throw new Error('E2E_REDIS_URL not set')
  return url
}

type MonthTotals = { count: number; gross: number }

async function loadExpectedByMonth(options?: {
  storeIds?: readonly string[]
  byStore?: boolean
}): Promise<Map<string, MonthTotals | Map<string, MonthTotals>>> {
  const storeIds = options?.storeIds ?? STORE_IDS
  const client = new MongoClient(getMongoUrl())
  try {
    const db = client.db()
    const docs = await db
      .collection('sales')
      .find({
        tenantId: DEFAULT_DEV_TENANT_ID,
        storeId: { $in: [...storeIds] },
        totalFaturado: { $ne: null },
        tipo: 'VENDA',
        situacaoNome: { $nin: [...EXCLUDED_SITUACAO_NOMES] },
      })
      .toArray()

    if (options?.byStore) {
      const byStoreMonth = new Map<string, Map<string, MonthTotals>>()
      for (const doc of docs) {
        const storeId = String(doc.storeId)
        const month = String(doc.data).slice(0, 7)
        const storeMap = byStoreMonth.get(storeId) ?? new Map<string, MonthTotals>()
        const entry = storeMap.get(month) ?? { count: 0, gross: 0 }
        entry.count += 1
        entry.gross += Number(doc.totalFaturado)
        storeMap.set(month, entry)
        byStoreMonth.set(storeId, storeMap)
      }
      return byStoreMonth
    }

    const expected = new Map<string, MonthTotals>()
    for (const doc of docs) {
      const month = String(doc.data).slice(0, 7)
      const entry = expected.get(month) ?? { count: 0, gross: 0 }
      entry.count += 1
      entry.gross += Number(doc.totalFaturado)
      expected.set(month, entry)
    }
    return expected
  } finally {
    await client.close()
  }
}

describe('E2E: salesMonthlyReport - monthly aggregation across connected stores', () => {
  it('GivenSeededStores_WhenRollup_ThenReturnsOneRowPerMonthSummedAcrossStores', async () => {
    const expected = (await loadExpectedByMonth()) as Map<string, MonthTotals>
    expect(expected.size).toBeGreaterThan(0)

    const data = await gqlClient<{
      salesMonthlyReport: {
        rows: Array<{
          month: string
          storeId: string | null
          saleCount: number
          grossRevenue: number
          averageTicket: number
          contributingStoreCount: number
        }>
        totals: { saleCount: number; grossRevenue: number; averageTicket: number }
        storeIds: string[]
      }
    }>(
      `query {
        salesMonthlyReport(breakdown: ROLLUP) {
          rows { month storeId saleCount grossRevenue averageTicket contributingStoreCount }
          totals { saleCount grossRevenue averageTicket }
          storeIds
        }
      }`
    )

    expect(data.salesMonthlyReport.rows.length).toBe(expected.size)
    for (const row of data.salesMonthlyReport.rows) {
      const entry = expected.get(row.month)
      expect(entry).toBeDefined()
      expect(row.storeId).toBeNull()
      expect(row.saleCount).toBe(entry!.count)
      expect(row.grossRevenue).toBeCloseTo(entry!.gross, 2)
      expect(row.averageTicket).toBeCloseTo(entry!.gross / entry!.count, 2)
      expect(row.contributingStoreCount).toBeGreaterThan(0)
    }
    const totalCount = [...expected.values()].reduce((sum, entry) => sum + entry.count, 0)
    const totalGross = [...expected.values()].reduce((sum, entry) => sum + entry.gross, 0)
    expect(data.salesMonthlyReport.totals.saleCount).toBe(totalCount)
    expect(data.salesMonthlyReport.totals.grossRevenue).toBeCloseTo(totalGross, 2)
    expect([...data.salesMonthlyReport.storeIds].sort()).toEqual([...STORE_IDS].sort())
  })

  it('GivenByStoreBreakdown_WhenQueried_ThenReturnsOneRowPerStorePerMonth', async () => {
    const expectedByStore = (await loadExpectedByMonth({ byStore: true })) as Map<
      string,
      Map<string, MonthTotals>
    >

    const data = await gqlClient<{
      salesMonthlyReport: {
        rows: Array<{
          month: string
          storeId: string | null
          saleCount: number
          grossRevenue: number
          averageTicket: number
          contributingStoreCount: number
        }>
      }
    }>(
      `query {
        salesMonthlyReport(breakdown: BY_STORE) {
          rows { month storeId saleCount grossRevenue averageTicket contributingStoreCount }
        }
      }`
    )

    let expectedRowCount = 0
    for (const storeMap of expectedByStore.values()) {
      expectedRowCount += storeMap.size
    }
    expect(data.salesMonthlyReport.rows.length).toBe(expectedRowCount)

    for (const row of data.salesMonthlyReport.rows) {
      expect(row.storeId).toBeTruthy()
      const storeMap = expectedByStore.get(String(row.storeId))
      expect(storeMap).toBeDefined()
      const entry = storeMap!.get(row.month)
      expect(entry).toBeDefined()
      expect(row.saleCount).toBe(entry!.count)
      expect(row.grossRevenue).toBeCloseTo(entry!.gross, 2)
      expect(row.contributingStoreCount).toBe(1)
    }
  })

  it("GivenNoConnectedStores_WhenQueried_ThenReturnsEmptyRowsWithDiagnostics", async () => {
    await clearTenantConnections()

    try {
      const res = await gqlRaw(`
        query {
          salesMonthlyReport {
            rows { month }
            totals { saleCount grossRevenue averageTicket }
            storeIds
            diagnostics { code message hint storeId }
          }
        }
      `)

      expect(res.errors).toBeUndefined()
      const report = (
        res.data as {
          salesMonthlyReport: {
            rows: unknown[]
            totals: { saleCount: number }
            storeIds: string[]
            diagnostics: Array<{ code: string }>
          }
        }
      ).salesMonthlyReport
      expect(report.rows).toEqual([])
      expect(report.totals.saleCount).toBe(0)
      expect(report.storeIds).toEqual([])
      expect(report.diagnostics.some((d) => d.code === 'NO_CONNECTED_STORES')).toBe(true)
    } finally {
      await restoreTenantConnections()
    }
  })

  it('GivenLegacySaleTipo_WhenDefaultTipoIn_ThenIncludesSaleInReport', async () => {
    const saleId = 'e2e-sale-tipo-sale-legacy'
    const client = new MongoClient(getMongoUrl())
    try {
      const db = client.db()
      await db.collection('sales').deleteOne({ id: saleId })
      await db.collection('sales').insertOne({
        id: saleId,
        tenantId: DEFAULT_DEV_TENANT_ID,
        storeId: 'store-1',
        data: '2020-01-15',
        tipo: 'SALE',
        situacaoNome: 'APROVADA',
        totalFaturado: 250,
      })

      const data = await gqlClient<{
        salesMonthlyReport: {
          rows: Array<{
            month: string
            saleCount: number
            grossRevenue: number
          }>
        }
      }>(
        `query {
          salesMonthlyReport(
            startDate: "2020-01-01"
            endDate: "2020-01-31"
            storeIds: ["store-1"]
          ) {
            rows { month saleCount grossRevenue }
          }
        }`
      )

      const row = data.salesMonthlyReport.rows.find((entry) => entry.month === '2020-01')
      expect(row).toBeDefined()
      expect(row!.saleCount).toBeGreaterThanOrEqual(1)
      expect(row!.grossRevenue).toBeGreaterThanOrEqual(250)
    } finally {
      await client.db().collection('sales').deleteOne({ id: saleId })
      await client.close()
    }
  })
})
