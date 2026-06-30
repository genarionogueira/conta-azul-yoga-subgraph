#!/usr/bin/env npx tsx
import { MongoClient } from 'mongodb'
import Redis from 'ioredis'
import {
  COLLECTIONS_WITH_TENANT_ID,
  isDryRun,
  rewriteRedisKey,
  validateMigrationTenants,
} from '../src/lib/migration/tenant-id.js'

async function migrateRedis(
  redis: Redis,
  sourceTenant: string,
  targetTenant: string,
  dryRun: boolean
): Promise<{ migrated: number; conflicts: string[] }> {
  const patterns = [
    `conta_azul:token:${sourceTenant}:*`,
    `conta_azul:store_link:${sourceTenant}:*`,
    `conta_azul:connected_stores:${sourceTenant}`,
  ]

  let migrated = 0
  const conflicts: string[] = []
  const keys = new Set<string>()

  for (const pattern of patterns) {
    const matched =
      pattern.endsWith('*') ? await redis.keys(pattern) : [pattern]
    for (const key of matched) {
      keys.add(key)
    }
  }

  for (const key of keys) {
    const targetKey = rewriteRedisKey(sourceTenant, targetTenant, key)
    if (!targetKey) continue

    const targetExists = await redis.exists(targetKey)
    if (targetExists) {
      conflicts.push(`${key} -> ${targetKey} (target exists)`)
      continue
    }

    if (!dryRun) {
      if (key.endsWith(`connected_stores:${sourceTenant}`)) {
        const members = await redis.zrange(key, 0, -1, 'WITHSCORES')
        if (members.length > 0) {
          const args: (string | number)[] = []
          for (let i = 0; i < members.length; i += 2) {
            args.push(Number(members[i + 1]), members[i])
          }
          await redis.zadd(targetKey, ...args)
        }
      } else {
        const value = await redis.dump(key)
        if (value) {
          const ttl = await redis.pttl(key)
          await redis.restore(targetKey, ttl > 0 ? ttl : 0, value, 'REPLACE')
        }
      }
      await redis.del(key)
    }
    migrated += 1
    console.log(`${dryRun ? '[dry-run] ' : ''}redis ${key} -> ${targetKey}`)
  }

  return { migrated, conflicts }
}

async function migrateMongo(
  mongoUrl: string,
  sourceTenant: string,
  targetTenant: string,
  dryRun: boolean
): Promise<number> {
  const client = new MongoClient(mongoUrl)
  await client.connect()
  let updated = 0

  try {
    const db = client.db()
    for (const collectionName of COLLECTIONS_WITH_TENANT_ID) {
      const collection = db.collection(collectionName)
      const count = await collection.countDocuments({ tenantId: sourceTenant })
      if (count === 0) continue

      console.log(
        `${dryRun ? '[dry-run] ' : ''}mongo ${collectionName}: ${count} docs tenantId ${sourceTenant} -> ${targetTenant}`
      )
      if (!dryRun) {
        const result = await collection.updateMany(
          { tenantId: sourceTenant },
          { $set: { tenantId: targetTenant } }
        )
        updated += result.modifiedCount
      } else {
        updated += count
      }
    }
  } finally {
    await client.close()
  }

  return updated
}

async function main(): Promise<number> {
  const validated = validateMigrationTenants(
    process.env.SOURCE_TENANT,
    process.env.TARGET_TENANT
  )
  if ('error' in validated) {
    console.error(validated.error)
    return 1
  }

  const { sourceTenant, targetTenant } = validated
  const dryRun = isDryRun(process.env.DRY_RUN)
  const redisUrl = process.env.REDIS_URL?.trim()
  const mongoUrl = process.env.MONGODB_URL?.trim()

  if (!redisUrl || !mongoUrl) {
    console.error('REDIS_URL and MONGODB_URL are required')
    return 1
  }

  console.log(
    `migrate-tenant-id source=${sourceTenant} target=${targetTenant} dryRun=${dryRun}`
  )

  const redis = new Redis(redisUrl)
  try {
    const { migrated, conflicts } = await migrateRedis(
      redis,
      sourceTenant,
      targetTenant,
      dryRun
    )
    if (conflicts.length > 0) {
      console.error('Conflicts (manual review required):')
      for (const conflict of conflicts) {
        console.error(`  - ${conflict}`)
      }
      return 2
    }
    console.log(`Redis keys migrated: ${migrated}`)
  } finally {
    await redis.quit()
  }

  const mongoUpdated = await migrateMongo(mongoUrl, sourceTenant, targetTenant, dryRun)
  console.log(`Mongo documents ${dryRun ? 'would migrate' : 'migrated'}: ${mongoUpdated}`)

  return 0
}

main()
  .then((code) => {
    process.exitCode = code
  })
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
