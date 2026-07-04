import { describe, expect, it } from 'vitest'
import { MongoClient } from 'mongodb'
import { DEFAULT_DEV_TENANT_ID } from '../../src/lib/auth/tenant-context.js'
import { gqlClient } from './helpers/gql-client.js'
import { mapCaSaleToPersistDocument, workerAuthHeaders } from './helpers/vendas-rest-persist.js'

const TENANT_ID = DEFAULT_DEV_TENANT_ID
const STORE_ID = 'store-multi-month'

function getMongoUrl(): string {
  const url = process.env.E2E_MONGO_URL
  if (!url) throw new Error('E2E_MONGO_URL not set')
  return url
}

function monthSaleDocs(month: string, count: number) {
  return Array.from({ length: count }, (_, index) =>
    mapCaSaleToPersistDocument({
      id: `sale-mm-${month}-${index + 1}`,
      tipo: 'VENDA',
      numero: 1000 + index,
      data: `${month}-15`,
      dataAlteracao: `${month}-15T10:00:00Z`,
    })
  )
}

async function cleanupStore(): Promise<void> {
  const client = new MongoClient(getMongoUrl())
  await client.connect()
  try {
    const db = client.db()
    await db.collection('sales').deleteMany({ tenantId: TENANT_ID, storeId: STORE_ID })
    await db.collection('sale_items').deleteMany({ tenantId: TENANT_ID, storeId: STORE_ID })
    await db.collection('store_sync_jobs').deleteMany({ tenantId: TENANT_ID, storeId: STORE_ID })
  } finally {
    await client.close()
  }
}

async function persistSalesWindow(documents: ReturnType<typeof monthSaleDocs>): Promise<void> {
  await gqlClient(
    `mutation($tenantId: ID!, $storeId: ID!, $documents: [PersistDocumentInput!]!) {
      persistSales(tenantId: $tenantId, storeId: $storeId, documents: $documents, mode: RECONCILE) {
        synced
        deleted
      }
    }`,
    { tenantId: TENANT_ID, storeId: STORE_ID, documents },
    workerAuthHeaders()
  )
}

describe('E2E: Multi-month backfill does not delete other months sales', () => {
  it('should keep month-1 sales after month-2 window persists (UPSERT, not unscoped RECONCILE)', async () => {
    await cleanupStore()

    const janDocs = monthSaleDocs('2024-01', 5)
    const febDocs = monthSaleDocs('2024-02', 5)
    const todayDocs = monthSaleDocs('2026-07', 1)

    await persistSalesWindow(janDocs)
    await persistSalesWindow(febDocs)
    await persistSalesWindow(todayDocs)

    const client = new MongoClient(getMongoUrl())
    await client.connect()
    try {
      const db = client.db()
      const total = await db.collection('sales').countDocuments({
        tenantId: TENANT_ID,
        storeId: STORE_ID,
      })
      expect(total).toBe(11)

      const janRemaining = await db.collection('sales').countDocuments({
        tenantId: TENANT_ID,
        storeId: STORE_ID,
        id: { $regex: '^sale-mm-2024-01-' },
      })
      expect(janRemaining).toBe(5)

      const febRemaining = await db.collection('sales').countDocuments({
        tenantId: TENANT_ID,
        storeId: STORE_ID,
        id: { $regex: '^sale-mm-2024-02-' },
      })
      expect(febRemaining).toBe(5)
    } finally {
      await client.close()
      await cleanupStore()
    }
  })
})
