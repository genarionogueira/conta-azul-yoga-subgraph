import { describe, expect, it } from 'vitest'
import { MongoClient } from 'mongodb'
import { DEFAULT_DEV_TENANT_ID } from '../../src/lib/auth/tenant-context.js'
import { gqlClient } from './helpers/gql-client.js'
import { mapCaSaleToPersistDocument, workerAuthHeaders } from './helpers/vendas-rest-persist.js'

const TENANT_ID = DEFAULT_DEV_TENANT_ID
const STORE_ID = 'store-total-faturado-e2e'

function getMongoUrl(): string {
  const url = process.env.E2E_MONGO_URL
  if (!url) throw new Error('E2E_MONGO_URL not set')
  return url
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

async function persistSales(documents: ReturnType<typeof mapCaSaleToPersistDocument>[]): Promise<void> {
  await gqlClient(
    `mutation($tenantId: ID!, $storeId: ID!, $documents: [PersistDocumentInput!]!) {
      persistSales(tenantId: $tenantId, storeId: $storeId, documents: $documents, mode: UPSERT) {
        synced
        deleted
      }
    }`,
    { tenantId: TENANT_ID, storeId: STORE_ID, documents },
    workerAuthHeaders()
  )
}

describe('E2E: totalFaturado persisted from API total and distinct from valorTotal', () => {
  it('persists the API header total as totalFaturado and keeps valorTotal as line-item sum', async () => {
    await cleanupStore()

    // Sale where API total (1675) differs from line-item sum (1850) due to discount.
    await persistSales([
      mapCaSaleToPersistDocument({
        id: 'sale-tf-1',
        tipo: 'VENDA',
        numero: 2001,
        data: '2026-06-15',
        dataAlteracao: '2026-06-15T10:00:00Z',
        total: 1675, // API invoice total AFTER discount
      }),
    ])

    // Persist line items that sum to 1850 (different from totalFaturado).
    await gqlClient(
      `mutation($tenantId: ID!, $storeId: ID!, $saleId: ID!, $documents: [PersistDocumentInput!]!) {
        persistSaleItems(tenantId: $tenantId, storeId: $storeId, saleId: $saleId, documents: $documents, mode: UPSERT) {
          synced
        }
      }`,
      {
        tenantId: TENANT_ID,
        storeId: STORE_ID,
        saleId: 'sale-tf-1',
        documents: [
          { id: 'li-1', data: { produtoId: 'p1', quantidade: 1, valor: 1850 } },
        ],
      },
      workerAuthHeaders()
    )

    const data = await gqlClient<{
      sales: {
        nodes: Array<{ id: string; totalFaturado: number | null; valorTotal: number | null }>
      }
    }>(
      `
      query TotalFaturadoRoundtrip($where: Sale_bool_exp!) {
        sales(where: $where, first: 10) {
          nodes { id totalFaturado valorTotal }
        }
      }
      `,
      {
        where: {
          storeId: { _eq: STORE_ID },
          id: { _eq: 'sale-tf-1' },
        },
      }
    )

    expect(data.sales.nodes).toEqual([
      { id: 'sale-tf-1', totalFaturado: 1675, valorTotal: 1850 },
    ])

    await cleanupStore()
  })

  it('returns null totalFaturado when API total was not provided', async () => {
    await cleanupStore()

    await persistSales([
      mapCaSaleToPersistDocument({
        id: 'sale-tf-2',
        tipo: 'VENDA',
        numero: 2002,
        data: '2026-06-16',
        // no `total` field
      }),
    ])

    const data = await gqlClient<{
      sales: {
        nodes: Array<{ id: string; totalFaturado: number | null }>
      }
    }>(
      `
      query TotalFaturadoNull($where: Sale_bool_exp!) {
        sales(where: $where, first: 10) {
          nodes { id totalFaturado }
        }
      }
      `,
      {
        where: {
          storeId: { _eq: STORE_ID },
          id: { _eq: 'sale-tf-2' },
        },
      }
    )

    expect(data.sales.nodes).toEqual([{ id: 'sale-tf-2', totalFaturado: null }])

    await cleanupStore()
  })
})
