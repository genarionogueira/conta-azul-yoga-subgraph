import { MongoClient } from 'mongodb'
import { dedupeEntityIds } from '../src/lib/mongo/dedupe-entity-ids.js'
import { reconcileSalesToMongo } from '../src/lib/sale-sync/reconcile-mongo.js'

async function main(): Promise<void> {
  const url = process.env.MONGO_URL ?? 'mongodb://127.0.0.1:27018/conta_azul'
  const tenantId = 'verify-tenant'
  const storeId = 'loja-butanta'
  const sale = {
    id: 'sale-verify-1',
    tipo: 'VENDA',
    numero: 1001,
    data: '2026-08-07',
  }

  const client = new MongoClient(url)
  await client.connect()
  const db = client.db()
  const col = db.collection('sales')

  try {
    await col.deleteMany({ tenantId, storeId })

    await reconcileSalesToMongo(db, 'sales', tenantId, storeId, [sale])
    await reconcileSalesToMongo(db, 'sales', tenantId, storeId, [sale])
    const afterReconcileTwice = await col.countDocuments({
      tenantId,
      storeId,
      id: sale.id,
    })

    const duplicateInsert = await col
      .insertOne({ ...sale, tenantId, storeId, _syncedAt: new Date() })
      .then(() => ({ blocked: false as const }))
      .catch((error: { code?: number }) => ({
        blocked: true as const,
        code: error.code,
      }))

    console.log(
      JSON.stringify(
        {
          afterReconcileTwice,
          duplicateInsert,
          pass: afterReconcileTwice === 1 && duplicateInsert.blocked === true,
        },
        null,
        2
      )
    )
  } finally {
    await col.deleteMany({ tenantId, storeId })
    await client.close()
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
})
