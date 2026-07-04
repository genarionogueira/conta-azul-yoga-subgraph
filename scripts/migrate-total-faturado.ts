#!/usr/bin/env node
/**
 * One-time migration: backfill `totalFaturado` from the legacy dark `valorTotal`
 * field on existing `sales` documents.
 *
 * Background: before the production-readiness change, the worker persisted the
 * Conta Azul API `total` into a `valorTotal` field on the sales doc, but the
 * GraphQL resolver ignored it and recomputed `valorTotal` from line items.
 * After the change, the API `total` lives in `totalFaturado` (persisted) and
 * `valorTotal` is purely computed. This migration copies any existing dark
 * `valorTotal` into `totalFaturado` so historical docs have a value until the
 * next BACKFILL re-syncs them.
 *
 * Usage:
 *   MONGO_URL="mongodb://..." node --import tsx scripts/migrate-total-faturado.ts
 *   DRY_RUN=1 node --import tsx scripts/migrate-total-faturado.ts
 */
import { MongoClient } from 'mongodb'

async function main() {
  const mongoUrl = process.env.MONGO_URL
  if (!mongoUrl) {
    console.error('MONGO_URL is required')
    process.exit(1)
  }
  const dbName = process.env.DB_NAME ?? 'conta_azul'
  const dryRun = process.env.DRY_RUN === '1'

  const client = new MongoClient(mongoUrl)
  await client.connect()
  try {
    const db = client.db(dbName)
    const filter = {
      totalFaturado: { $exists: false },
      valorTotal: { $exists: true, $ne: null },
    }
    const matchCount = await db.collection('sales').countDocuments(filter)
    console.log(
      JSON.stringify({
        dryRun,
        matched: matchCount,
        action: dryRun ? 'preview' : 'migrate totalFaturado from valorTotal',
      })
    )

    if (dryRun || matchCount === 0) {
      return
    }

    const result = await db.collection('sales').updateMany(filter, [
      { $set: { totalFaturado: '$valorTotal' } },
    ])
    console.log(
      JSON.stringify({
        matched: result.matchedCount,
        modified: result.modifiedCount,
      })
    )
  } finally {
    await client.close()
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
