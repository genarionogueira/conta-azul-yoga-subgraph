import { MongoClient } from 'mongodb'
import { reconcileSalesToMongo } from '../src/lib/sale-sync/reconcile-mongo.js'

async function main(): Promise<void> {
  const url = process.env.MONGO_URL ?? 'mongodb://127.0.0.1:27018/conta_azul'
  const tenantId = 'verify-tenant'
  const storeId = 'loja-butanta'
  const sales = [
    { id: 'sale-gql-1', tipo: 'VENDA', numero: 2001, data: '2026-08-05' },
    { id: 'sale-gql-2', tipo: 'VENDA', numero: 2002, data: '2026-08-06' },
  ]

  const client = new MongoClient(url)
  await client.connect()
  try {
    await reconcileSalesToMongo(
      client.db(),
      'sales',
      tenantId,
      storeId,
      sales
    )
    console.log(JSON.stringify({ seeded: sales.length, tenantId, storeId }))
  } finally {
    await client.close()
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
})
