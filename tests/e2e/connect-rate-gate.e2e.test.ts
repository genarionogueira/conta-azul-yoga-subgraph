import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { MongoClient } from 'mongodb'
import { Redis } from 'ioredis'
import { DEFAULT_DEV_TENANT_ID } from '../../src/lib/auth/tenant-context.js'
import { gqlClient } from './helpers/gql-client.js'
import { workerAuthHeaders } from './helpers/vendas-rest-persist.js'
import {
  getWiremockRequests,
  registerParallelBackfillSalesStub,
  removePriorityStubs,
  resetWireMockRequests,
} from './helpers/wiremock-admin.js'
import { clearTenantRateLimits, disconnectStores } from './helpers/redis-e2e.js'
import { reseedDefaultE2eConnections } from './setup.js'

const TENANT_ID = DEFAULT_DEV_TENANT_ID
const STORE_ID = 'store-connect-rate-gate'
const ACTIVE_BACKFILL_STORE = 'store-parallel-backfill'
const SALE_COUNT = 20
const MAX_ELAPSED_MS = 180_000
const CONFIGURED_RPS = Number.parseInt(process.env.CONTA_AZUL_RPS ?? '9', 10)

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

async function seedStore(storeId: string): Promise<void> {
  const redis = new Redis(getRedisUrl())
  const tokenValue = `plain:${JSON.stringify({
    access_token: 'test-access-token',
    refresh_token: 'test-refresh-token',
    expires_at: Date.now() + 3_600_000,
    connected_at: Date.now(),
  })}`
  await redis.setex(`conta_azul:token:${TENANT_ID}:${storeId}`, 3600, tokenValue)
  await redis.zadd(`conta_azul:connected_stores:${TENANT_ID}`, Date.now(), storeId)
  await redis.quit()
}

function maxConcurrentInSlidingWindow(timestamps: number[], windowMs = 1000): number {
  if (timestamps.length === 0) return 0
  const sorted = [...timestamps].sort((a, b) => a - b)
  let max = 0
  let left = 0
  for (let right = 0; right < sorted.length; right += 1) {
    while (sorted[right] - sorted[left] > windowMs) {
      left += 1
    }
    max = Math.max(max, right - left + 1)
  }
  return max
}

async function cleanupStore(storeId: string): Promise<void> {
  const client = new MongoClient(getMongoUrl())
  await client.connect()
  try {
    const db = client.db()
    await db.collection('sales').deleteMany({ tenantId: TENANT_ID, storeId })
    await db.collection('sale_items').deleteMany({ tenantId: TENANT_ID, storeId })
    await db.collection('store_sync_jobs').deleteMany({ tenantId: TENANT_ID, storeId })
  } finally {
    await client.close()
  }
  const redis = new Redis(getRedisUrl())
  await redis.del(`conta_azul:token:${TENANT_ID}:${storeId}`)
  await redis.zrem(`conta_azul:connected_stores:${TENANT_ID}`, storeId)
  await redis.quit()
}

type EnqueueStoreReconcileJob = typeof import('../../src/lib/sync/store-sync-job-service.js').enqueueStoreReconcileJob

let enqueueStoreReconcileJob: EnqueueStoreReconcileJob

beforeAll(async () => {
  const mongoUrl = getMongoUrl()
  const redisUrl = getRedisUrl()
  const wiremockUrl = process.env.E2E_WIREMOCK_ADMIN_URL
  if (!wiremockUrl) {
    throw new Error('E2E_WIREMOCK_ADMIN_URL not set')
  }
  process.env.MONGODB_URL = mongoUrl
  process.env.REDIS_URL = redisUrl
  process.env.CONTA_AZUL_API_BASE_URL = wiremockUrl
  process.env.CONTA_AZUL_TOKEN_URL = `${wiremockUrl}/oauth2/token`
  vi.resetModules()
  const mongo = await import('../../src/lib/mongo/connection.js')
  await mongo.initMongo(mongoUrl)
  const service = await import('../../src/lib/sync/store-sync-job-service.js')
  enqueueStoreReconcileJob = service.enqueueStoreReconcileJob
})

afterAll(async () => {
  const mongo = await import('../../src/lib/mongo/connection.js')
  await mongo.closeMongo()
})

describe('E2E: OAuth connect under rate pressure', () => {
  it('GivenActiveBackfillWorkflow_WhenEnqueueConnectJobs_ThenRecentAndBackfillWithoutInlinePlanning', async () => {
    await cleanupStore(STORE_ID)
    await seedStore(STORE_ID)
    await resetWireMockRequests()
    await registerParallelBackfillSalesStub(SALE_COUNT)

    const redis = new Redis(getRedisUrl())
    const activeBackfill = await enqueueStoreReconcileJob(redis, {
      tenantId: TENANT_ID,
      storeId: ACTIVE_BACKFILL_STORE,
      trigger: 'connect-rate-gate-setup',
      mode: 'BACKFILL',
    })
    expect(activeBackfill.enqueued).toBe(true)

    const recent = await enqueueStoreReconcileJob(redis, {
      tenantId: TENANT_ID,
      storeId: STORE_ID,
      trigger: 'connect',
      mode: 'RECENT',
    })
    expect(recent.enqueued).toBe(true)

    const backfill = await enqueueStoreReconcileJob(redis, {
      tenantId: TENANT_ID,
      storeId: STORE_ID,
      trigger: 'connect',
      mode: 'BACKFILL',
    })
    expect(backfill.enqueued).toBe(true)

    const client = new MongoClient(getMongoUrl())
    await client.connect()
    try {
      const jobDoc = await client
        .db()
        .collection('store_sync_jobs')
        .findOne({ jobId: backfill.jobId })
      expect(jobDoc?.phase).toBe('BACKFILL')
      expect(jobDoc?.resources?.find((r: { resource: string }) => r.resource === 'sales')?.total).toBe(0)
    } finally {
      await client.close()
      await redis.quit()
      await removePriorityStubs()
      await cleanupStore(STORE_ID)
      await clearTenantRateLimits(getRedisUrl(), TENANT_ID)
      await reseedDefaultE2eConnections(getRedisUrl())
    }
  }, 240_000)

  it('GivenSaturatedRps_WhenSyncRuns_ThenStaysUnderLimitAndNo429', async () => {
    await cleanupStore(STORE_ID)
    await disconnectStores(getRedisUrl(), TENANT_ID, ['store-1', 'store-2'])
    await resetWireMockRequests()
    await registerParallelBackfillSalesStub(SALE_COUNT)
    await seedStore(STORE_ID)

    const startedAt = Date.now()
    const enqueue = await gqlClient<{ enqueueReconcileStore: { enqueued: boolean; jobId: string } }>(
      `mutation($tenantId: String!, $storeId: String!, $mode: SyncMode) {
        enqueueReconcileStore(tenantId: $tenantId, storeId: $storeId, trigger: "connect-rate-gate", mode: $mode) {
          enqueued
          jobId
        }
      }`,
      { tenantId: TENANT_ID, storeId: STORE_ID, mode: 'BACKFILL' },
      workerAuthHeaders()
    )
    expect(enqueue.enqueueReconcileStore.enqueued).toBe(true)
    const jobId = enqueue.enqueueReconcileStore.jobId

    const client = new MongoClient(getMongoUrl())
    await client.connect()
    const db = client.db()

    try {
      const deadline = Date.now() + MAX_ELAPSED_MS
      let jobDoc: { status?: string; percentage?: number; errorMessage?: string | null } | null =
        null
      while (Date.now() < deadline) {
        jobDoc = await db.collection('store_sync_jobs').findOne({ jobId })
        if (jobDoc?.status === 'COMPLETE' && jobDoc.percentage === 100) break
        await new Promise((resolve) => setTimeout(resolve, 200))
      }

      expect(jobDoc?.status).toBe('COMPLETE')
      expect(jobDoc?.percentage).toBe(100)
      expect(jobDoc?.errorMessage ?? '').not.toMatch(/rate limit exceeded/i)

      const requests = await getWiremockRequests()
      const itemTimestamps = requests
        .filter(
          (entry) =>
            (entry.request?.loggedDate ?? 0) >= startedAt &&
            entry.request?.url?.includes('/v1/venda/sale-pb-') &&
            entry.request.url.includes('/itens')
        )
        .map((entry) => entry.request?.loggedDate ?? 0)
        .filter((ts) => ts > 0)

      const http429Count = requests.filter(
        (entry) =>
          (entry.request?.loggedDate ?? 0) >= startedAt &&
          entry.response?.status === 429
      ).length
      expect(http429Count).toBe(0)

      const maxConcurrent = maxConcurrentInSlidingWindow(itemTimestamps, 1000)
      expect(maxConcurrent).toBeLessThanOrEqual(CONFIGURED_RPS + 1)
    } finally {
      await client.close()
      await removePriorityStubs()
      await cleanupStore(STORE_ID)
      await clearTenantRateLimits(getRedisUrl(), TENANT_ID)
      await reseedDefaultE2eConnections(getRedisUrl())
    }
  }, 240_000)
})
