#!/usr/bin/env node
import { MongoClient } from 'mongodb'
import {
  ENTITY_ID_COLLECTIONS,
  dedupeEntityIds,
} from '../src/lib/mongo/dedupe-entity-ids.js'
import {
  ensureCategoriesIndexes,
  ensureSaleItemIndexes,
  ensureSalesIndexes,
  ensureVendedoresIndexes,
} from '../src/lib/mongo/indexes.js'

async function main(): Promise<void> {
  const mongoUrl = process.env.MONGO_URL
  if (!mongoUrl) {
    throw new Error('MONGO_URL is required')
  }

  const dbName = process.env.DB_NAME ?? 'conta_azul'
  const dryRun = process.env.DRY_RUN !== '0'
  const client = new MongoClient(mongoUrl)

  await client.connect()
  try {
    const db = client.db(dbName)
    let groups = 0
    let deleted = 0

    for (const collectionName of ENTITY_ID_COLLECTIONS) {
      const result = await dedupeEntityIds(
        db.collection(collectionName),
        { dryRun }
      )
      groups += result.groups
      deleted += result.deleted
      console.log(JSON.stringify({ collectionName, dryRun, ...result }))
    }

    if (!dryRun) {
      await ensureSalesIndexes(db)
      await ensureSaleItemIndexes(db)
      await ensureCategoriesIndexes(db)
      await ensureVendedoresIndexes(db)
    }

    console.log(
      JSON.stringify({
        dbName,
        dryRun,
        groups,
        deleted,
        indexesEnsured: !dryRun,
      })
    )
  } finally {
    await client.close()
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
})
