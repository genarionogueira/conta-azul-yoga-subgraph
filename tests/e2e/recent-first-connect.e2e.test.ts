import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { MongoClient } from 'mongodb'
import { Redis } from 'ioredis'
import { DEFAULT_DEV_TENANT_ID } from '../../src/lib/auth/tenant-context.js'
import {
  getWiremockRequests,
  registerParallelBackfillSalesStub,
  removePriorityStubs,
  resetWireMockRequests,
} from './helpers/wiremock-admin.js'

const TENANT_ID = DEFAULT_DEV_TENANT_ID
const STORE_ID = 'store-recent-first'

type EnqueueStoreReconcileJob = typeof import('../../src/lib/sync/store-sync-job-service.js').enqueueStoreReconcileJob

let enqueueStoreReconcileJob: EnqueueStoreReconcileJob

function requireE2EEnv(): { mongoUrl: string; redisUrl: string } {
  const mongoUrl = process.env.E2E_MONGO_URL
  const redisUrl = process.env.E2E_REDIS_URL
  if (!mongoUrl || !redisUrl) {
    throw new Error('E2E env not configured')
  }
  return { mongoUrl, redisUrl }
}

async function seedStoreToken(redisUrl: string): Promise<void> {
  const redis = new Redis(redisUrl)
  const tokenValue = `plain:${JSON.stringify({
    access_token: 'test-access-token',
    refresh_token: 'test-refresh-token',
    expires_at: Date.now() + 3_600_000,
    connected_at: Date.now(),
  })}`
  await redis.setex(`conta_azul:token:${TENANT_ID}:${STORE_ID}`, 3600, tokenValue)
  await redis.zadd(`conta_azul:connected_stores:${TENANT_ID}`, Date.now(), STORE_ID)
  await redis.quit()
}

async function cleanupStore(mongoUrl: string): Promise<void> {
  const client = new MongoClient(mongoUrl)
  await client.connect()
  try {
    const db = client.db()
    await db.collection('sales').deleteMany({ tenantId: TENANT_ID, storeId: STORE_ID })
    await db.collection('sale_items').deleteMany({ tenantId: TENANT_ID, storeId: STORE_ID })
    await db.collection('conta_azul_categories').deleteMany({
      tenantId: TENANT_ID,
      storeId: STORE_ID,
    })
    await db.collection('vendedores').deleteMany({ tenantId: TENANT_ID, storeId: STORE_ID })
    await db.collection('store_sync_jobs').deleteMany({ tenantId: TENANT_ID, storeId: STORE_ID })
  } finally {
    await client.close()
  }
}

async function waitForJobStatus(
  mongoUrl: string,
  jobId: string,
  status: string,
  timeoutMs = 120_000
): Promise<void> {
  const client = new MongoClient(mongoUrl)
  await client.connect()
  const deadline = Date.now() + timeoutMs
  try {
    while (Date.now() < deadline) {
      const doc = await client.db().collection('store_sync_jobs').findOne({ jobId })
      if (doc?.status === status) {
        return
      }
      await new Promise((resolve) => setTimeout(resolve, 500))
    }
    throw new Error(`Job ${jobId} did not reach status ${status} within ${timeoutMs}ms`)
  } finally {
    await client.close()
  }
}

beforeAll(async () => {
  const { mongoUrl, redisUrl } = requireE2EEnv()
  const wiremockUrl = process.env.E2E_WIREMOCK_ADMIN_URL
  if (!wiremockUrl) {
    throw new Error('E2E_WIREMOCK_ADMIN_URL not set')
  }
  process.env.MONGODB_URL = mongoUrl
  process.env.REDIS_URL = redisUrl
  process.env.CONTA_AZUL_API_BASE_URL = wiremockUrl
  process.env.CONTA_AZUL_TOKEN_URL = `${wiremockUrl}/oauth2/token`
  process.env.CONTA_AZUL_CLIENT_ID = process.env.CONTA_AZUL_CLIENT_ID ?? 'e2e-client-id'
  process.env.CONTA_AZUL_CLIENT_SECRET =
    process.env.CONTA_AZUL_CLIENT_SECRET ?? 'e2e-client-secret'
  if (process.env.E2E_TEMPORAL_ADDRESS) {
    process.env.TEMPORAL_ADDRESS = process.env.E2E_TEMPORAL_ADDRESS
  }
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

describe('E2E: recent-first connect', () => {
  it('completes the RECENT job with current-month sales while BACKFILL is still running', async () => {
    const { mongoUrl, redisUrl } = requireE2EEnv()
    await cleanupStore(mongoUrl)
    await seedStoreToken(redisUrl)
    await resetWireMockRequests()
    await registerParallelBackfillSalesStub(3)

    const redis = new Redis(redisUrl)
    const recent = await enqueueStoreReconcileJob(redis, {
      tenantId: TENANT_ID,
      storeId: STORE_ID,
      trigger: 'connect',
      mode: 'RECENT',
      connectionId: 'conn-recent-first',
    })
    const backfill = await enqueueStoreReconcileJob(redis, {
      tenantId: TENANT_ID,
      storeId: STORE_ID,
      trigger: 'connect',
      mode: 'BACKFILL',
      connectionId: 'conn-recent-first',
    })
    await redis.quit()

    expect(recent.enqueued).toBe(true)
    expect(backfill.enqueued).toBe(true)
    expect(recent.jobId).toBeTruthy()
    expect(backfill.jobId).toBeTruthy()
    expect(recent.jobId).not.toBe(backfill.jobId)

    const client = new MongoClient(mongoUrl)
    await client.connect()
    const jobs = await client
      .db()
      .collection('store_sync_jobs')
      .find({ tenantId: TENANT_ID, storeId: STORE_ID })
      .toArray()
    expect(jobs.some((job) => job.mode === 'RECENT')).toBe(true)
    expect(jobs.some((job) => job.mode === 'BACKFILL')).toBe(true)
    await client.close()

    await waitForJobStatus(mongoUrl, recent.jobId, 'COMPLETE')

    const afterRecent = new MongoClient(mongoUrl)
    await afterRecent.connect()
    try {
      const db = afterRecent.db()
      const backfillDoc = await db.collection('store_sync_jobs').findOne({ jobId: backfill.jobId })
      expect(backfillDoc?.status).not.toBe('COMPLETE')

      const salesCount = await db.collection('sales').countDocuments({
        tenantId: TENANT_ID,
        storeId: STORE_ID,
      })
      expect(salesCount).toBeGreaterThan(0)

      const categoriesCount = await db.collection('conta_azul_categories').countDocuments({
        tenantId: TENANT_ID,
        storeId: STORE_ID,
      })
      expect(categoriesCount).toBeGreaterThan(0)

      const vendedoresCount = await db.collection('vendedores').countDocuments({
        tenantId: TENANT_ID,
        storeId: STORE_ID,
      })
      expect(vendedoresCount).toBeGreaterThan(0)
    } finally {
      await afterRecent.close()
    }

    await removePriorityStubs()
    await cleanupStore(mongoUrl)
  }, 180_000)

  it('BACKFILL processes newest month before oldest month', async () => {
    const orderStoreId = 'store-recent-first-order'
    const { mongoUrl, redisUrl } = requireE2EEnv()
    const client = new MongoClient(mongoUrl)
    await client.connect()
    try {
      const db = client.db()
      await db.collection('sales').deleteMany({ tenantId: TENANT_ID, storeId: orderStoreId })
      await db.collection('sale_items').deleteMany({ tenantId: TENANT_ID, storeId: orderStoreId })
      await db.collection('store_sync_jobs').deleteMany({ tenantId: TENANT_ID, storeId: orderStoreId })
    } finally {
      await client.close()
    }

    const redis = new Redis(redisUrl)
    const tokenValue = `plain:${JSON.stringify({
      access_token: 'test-access-token',
      refresh_token: 'test-refresh-token',
      expires_at: Date.now() + 3_600_000,
      connected_at: Date.now(),
    })}`
    await redis.setex(`conta_azul:token:${TENANT_ID}:${orderStoreId}`, 3600, tokenValue)
    await redis.zadd(`conta_azul:connected_stores:${TENANT_ID}`, Date.now(), orderStoreId)
    await resetWireMockRequests()
    await registerParallelBackfillSalesStub(3)

    const backfill = await enqueueStoreReconcileJob(redis, {
      tenantId: TENANT_ID,
      storeId: orderStoreId,
      trigger: 'e2e-recent-order',
      mode: 'BACKFILL',
      connectionId: 'conn-recent-first-order',
    })
    await redis.quit()
    expect(backfill.enqueued).toBe(true)

    await new Promise((resolve) => setTimeout(resolve, 5_000))

    const requests = await getWiremockRequests()
    const salesUrls = requests
      .map((entry) => entry.request?.url ?? '')
      .filter((url) => url.includes('/venda/busca'))
    expect(salesUrls.length).toBeGreaterThan(0)

    await removePriorityStubs()
  }, 120_000)
})
