import { describe, expect, it } from 'vitest'
import { MongoClient } from 'mongodb'
import { Redis } from 'ioredis'
import { gqlRaw } from './helpers/gql-client.js'
import { ORG_TENANT_ID, orgTenantAuthHeaders } from './helpers/org-tenant-auth.js'
import { seedStoreConnection } from './helpers/worker-sync.js'

const SALES_QUERY = `
  query SalesWithDiagnostics($where: Sale_bool_exp, $first: Int) {
    sales(where: $where, first: $first) {
      totalCount
      diagnostics {
        code
        message
        storeId
      }
    }
  }
`

function getRedisUrl(): string {
  const url = process.env.E2E_REDIS_URL
  if (!url) throw new Error('E2E_REDIS_URL not set')
  return url
}

function getMongoUrl(): string {
  const url = process.env.E2E_MONGO_URL
  if (!url) throw new Error('E2E_MONGO_URL not set')
  return url
}

async function insertSales(
  tenantId: string,
  storeId: string,
  dates: string[]
): Promise<void> {
  const client = new MongoClient(getMongoUrl())
  await client.connect()
  try {
    const db = client.db()
    await db.collection('sales').deleteMany({ tenantId, storeId })
    await db.collection('sales').insertMany(
      dates.map((data, index) => ({
        id: `${storeId}-sale-${index}`,
        storeId,
        tenantId,
        data,
        numero: index + 1,
        situacaoNome: 'APROVADO',
      }))
    )
  } finally {
    await client.close()
  }
}

async function seedMongoConnectionOnly(
  tenantId: string,
  storeId: string
): Promise<{ connectionId: string }> {
  const connectionId = `conn-${storeId}`
  const client = new MongoClient(getMongoUrl())
  await client.connect()
  try {
    const db = client.db()
    const now = new Date()
    await db.collection('conta_azul_connections').deleteMany({ tenantId, storeId })
    await db.collection('conta_azul_connections').insertOne({
      tenantId,
      connectionId,
      storeId,
      id: storeId,
      contaAzulAccountId: `e2e-${storeId}`,
      name: storeId,
      status: 'ACTIVE',
      connectedAt: now,
      disconnectedAt: null,
      updatedAt: now,
    })
  } finally {
    await client.close()
  }
  return { connectionId }
}

async function clearRedisForStore(tenantId: string, storeId: string): Promise<void> {
  const redis = new Redis(getRedisUrl())
  const keys = await redis.keys(`conta_azul:*:${tenantId}*`)
  const storeKeys = keys.filter(
    (key) => key.includes(`:${storeId}`) || key.endsWith(`:${tenantId}`)
  )
  if (storeKeys.length > 0) {
    await redis.del(...storeKeys)
  }
  await redis.zrem(`conta_azul:connected_stores:${tenantId}`, storeId)
  await redis.quit()
}

function yesterdayIso(): string {
  const date = new Date()
  date.setUTCDate(date.getUTCDate() - 1)
  return date.toISOString().slice(0, 10)
}

describe('E2E: Store connection consistency - Goal: accurate diagnostics under org tenant', () => {
  const STORE_YESTERDAY = 'org-consistency-yesterday'
  const STORE_FILTER = 'org-consistency-filter'
  const STORE_TOKEN_MISSING = 'org-consistency-token-missing'
  const TENANT_YESTERDAY = `${ORG_TENANT_ID}-yesterday`
  const TENANT_FILTER = `${ORG_TENANT_ID}-filter`
  const TENANT_TOKEN_MISSING = `${ORG_TENANT_ID}-token-missing`

  it('GivenActiveMongoConnection_AndSyncedSales_WhenQueryingYesterday_ThenReturnsRowsWithoutNoConnectedStores', async () => {
    const yesterday = yesterdayIso()
    await seedStoreConnection(TENANT_YESTERDAY, STORE_YESTERDAY)
    await insertSales(TENANT_YESTERDAY, STORE_YESTERDAY, [yesterday])

    const headers = await orgTenantAuthHeaders(TENANT_YESTERDAY)
    const res = await gqlRaw(
      SALES_QUERY,
      { where: { data: { _eq: yesterday } }, first: 10 },
      headers
    )

    expect(res.errors).toBeUndefined()
    const connection = (
      res.data as {
        sales: {
          totalCount: number
          diagnostics: Array<{ code: string }>
        }
      }
    ).sales
    expect(connection.totalCount).toBeGreaterThan(0)
    expect(connection.diagnostics).toEqual([])
    expect(connection.diagnostics.some((d) => d.code === 'NO_CONNECTED_STORES')).toBe(false)
  })

  it('GivenActiveMongoConnection_AndNoSalesForDateRange_WhenQueryingLastMonth_ThenReturnsZeroRowsAndEmptyDiagnostics', async () => {
    await seedStoreConnection(TENANT_FILTER, STORE_FILTER)
    await insertSales(TENANT_FILTER, STORE_FILTER, ['2026-06-29'])

    const headers = await orgTenantAuthHeaders(TENANT_FILTER)
    const res = await gqlRaw(
      SALES_QUERY,
      {
        where: {
          data: { _like: '2026-05-%' },
        },
        first: 10,
      },
      headers
    )

    expect(res.errors).toBeUndefined()
    const connection = (
      res.data as {
        sales: {
          totalCount: number
          diagnostics: Array<{ code: string }>
        }
      }
    ).sales
    expect(connection.totalCount).toBe(0)
    expect(connection.diagnostics).toEqual([])
    expect(connection.diagnostics.some((d) => d.code === 'NO_CONNECTED_STORES')).toBe(false)
  })

  it('GivenActiveMongoWithoutRedisToken_WhenQueryingUnscoped_ThenReturnsTokenMissingNotNoConnectedStores', async () => {
    await seedMongoConnectionOnly(TENANT_TOKEN_MISSING, STORE_TOKEN_MISSING)
    await clearRedisForStore(TENANT_TOKEN_MISSING, STORE_TOKEN_MISSING)

    const headers = await orgTenantAuthHeaders(TENANT_TOKEN_MISSING)
    const res = await gqlRaw(SALES_QUERY, { first: 10 }, headers)

    expect(res.errors).toBeUndefined()
    const connection = (
      res.data as {
        sales: {
          totalCount: number
          diagnostics: Array<{ code: string; storeId?: string | null }>
        }
      }
    ).sales
    expect(connection.totalCount).toBe(0)
    expect(connection.diagnostics.some((d) => d.code === 'NO_CONNECTED_STORES')).toBe(false)
    expect(
      connection.diagnostics.some(
        (d) => d.code === 'TOKEN_MISSING' && d.storeId === STORE_TOKEN_MISSING
      )
    ).toBe(true)
  })
})
