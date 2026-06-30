#!/usr/bin/env npx tsx
import Redis from 'ioredis'
import { ConnectionRepository } from '../src/lib/connections/connection-repository.js'
import { TenantTokenStore } from '../src/lib/credentials/tenant-token-store.js'
import { AuthConfig } from '../src/lib/auth-config.js'
import { closeMongo, getDb, initMongo } from '../src/lib/mongo/connection.js'

type ReportRow = {
  tenantId: string
  storeId: string
  connectionId: string
  hasToken: boolean
  inZset: boolean
  action: 'OK' | 'FIXED_ZSET' | 'NEEDS_REAUTH'
}

function parseArgs(argv: string[]): { fixZset: boolean; reportOnly: boolean; tenantId?: string } {
  const fixZset = argv.includes('--fix-zset')
  const reportOnly = !fixZset
  const tenantFlag = argv.find((arg) => arg.startsWith('--tenant='))
  const tenantId = tenantFlag?.slice('--tenant='.length).trim() || undefined
  return { fixZset, reportOnly, tenantId }
}

async function listTenants(db: ReturnType<typeof getDb>, tenantFilter?: string): Promise<string[]> {
  if (tenantFilter) return [tenantFilter]
  const rows = await db
    .collection('conta_azul_connections')
    .distinct('tenantId', { status: 'ACTIVE' })
  return (rows as string[]).filter(Boolean).sort()
}

async function main(): Promise<number> {
  const { fixZset, tenantId } = parseArgs(process.argv.slice(2))
  const redisUrl = process.env.REDIS_URL?.trim()
  const mongoUrl = process.env.MONGODB_URL?.trim()

  if (!redisUrl || !mongoUrl) {
    console.error('REDIS_URL and MONGODB_URL are required')
    return 1
  }

  await initMongo(mongoUrl)
  const db = getDb()
  const connectionRepository = new ConnectionRepository(() => db)
  const authConfig = new AuthConfig()
  const redis = new Redis(redisUrl)
  const tenantTokenStore = new TenantTokenStore(
    redis,
    authConfig.getClientId(),
    authConfig.getClientSecret(),
    authConfig.getTokenUrl()
  )
  const tenants = await listTenants(db, tenantId)
  const report: ReportRow[] = []

  try {
    for (const tenant of tenants) {
      const connections = await connectionRepository.listByTenant(tenant)
      const active = connections.filter((connection) => connection.status === 'ACTIVE')

      for (const connection of active) {
        const storeId = connection.storeId
        const token = await tenantTokenStore.getToken(tenant, storeId)
        const zsetKey = `conta_azul:connected_stores:${tenant}`
        const zsetScore = await redis.zscore(zsetKey, storeId)
        const inZset = zsetScore !== null
        const hasToken = token !== null

        let action: ReportRow['action'] = 'OK'
        if (!hasToken) {
          action = 'NEEDS_REAUTH'
        } else if (!inZset && fixZset) {
          const connectedAt = token.connected_at ?? Date.now()
          await redis.zadd(zsetKey, connectedAt, storeId)
          action = 'FIXED_ZSET'
        } else if (!inZset) {
          action = 'NEEDS_REAUTH'
        }

        report.push({
          tenantId: tenant,
          storeId,
          connectionId: connection.connectionId,
          hasToken,
          inZset,
          action,
        })
      }
    }
  } finally {
    await redis.quit()
    await closeMongo()
  }

  for (const row of report) {
    console.log(
      `${row.tenantId}/${row.storeId} connectionId=${row.connectionId} token=${row.hasToken} zset=${row.inZset} -> ${row.action}`
    )
  }

  const needsReauth = report.filter((row) => row.action === 'NEEDS_REAUTH').length
  const fixed = report.filter((row) => row.action === 'FIXED_ZSET').length
  console.log(`Summary: ok=${report.length - needsReauth - fixed} fixed_zset=${fixed} needs_reauth=${needsReauth}`)

  return needsReauth > 0 && !fixZset ? 0 : 0
}

main()
  .then((code) => {
    process.exitCode = code
  })
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
