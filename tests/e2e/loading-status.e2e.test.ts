import { describe, expect, it } from 'vitest'
import { MongoClient } from 'mongodb'
import { Redis } from 'ioredis'
import { createClient } from 'graphql-ws'
import WebSocket from 'ws'
import { DEFAULT_DEV_TENANT_ID } from '../../src/lib/auth/tenant-context.js'
import { workerEventStreamKey } from '../../src/lib/worker-events/types.js'
import { gqlClient } from './helpers/gql-client.js'

const STORE_ID = 'loading-status-e2e-store'
const JOB_ID = 'loading-status-e2e-job'

const LOADING_STATUS_QUERY = `
  query LoadingStatus {
    loadingStatus {
      storeId
      jobId
      phase
      status
      overallPercentage
      updatedAt
      months {
        monthKey
        label
        sales
        saleItems
        saleItemsCompleted
        saleItemsTotal
        status
      }
    }
  }
`

const PROGRESS_SUBSCRIPTION = `
  subscription StoreSyncProgressByStore($storeId: ID!) {
    storeSyncProgressByStore(storeId: $storeId) {
      jobId
      tenantId
      storeId
      type
      phase
      status
      percentage
      categories
      vendedores
      at
      months {
        monthKey
        sales
        saleItems
        saleItemsCompleted
        saleItemsTotal
        status
      }
    }
  }
`

type StoreSyncProgressEventPayload = {
  jobId: string
  tenantId: string
  storeId: string
  type: string
  phase: string
  status: string
  percentage: number
  categories?: number | null
  vendedores?: number | null
  at: string
  months: Array<{
    monthKey: string
    sales: number
    saleItems: number
    saleItemsCompleted: number
    saleItemsTotal: number
    status: string
  }>
}

function getWsUrl(): string {
  const base = process.env.E2E_BASE_URL
  if (!base) throw new Error('E2E_BASE_URL not set')
  const url = new URL(base)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  url.pathname = '/graphql'
  return url.toString()
}

function buildProgressPayload() {
  return {
    type: 'sync.progress.update',
    jobId: JOB_ID,
    tenantId: DEFAULT_DEV_TENANT_ID,
    storeId: STORE_ID,
    phase: 'BACKFILL',
    status: 'RUNNING',
    percentage: 42,
    categories: 1,
    vendedores: 0,
    months: [
      {
        monthKey: '2026-07',
        label: 'Jul 2026',
        dataInicio: '2026-07-01',
        dataFim: '2026-07-31',
        sales: 0.7,
        saleItems: 0.5,
        saleItemsCompleted: 5,
        saleItemsTotal: 10,
        status: 'RUNNING',
      },
    ],
    at: new Date().toISOString(),
  }
}

async function seedStoreSyncJob(mongoUrl: string): Promise<void> {
  const client = new MongoClient(mongoUrl)
  try {
    const db = client.db()
    await db.collection('store_sync_jobs').updateOne(
      { jobId: JOB_ID },
      {
        $set: {
          jobId: JOB_ID,
          tenantId: DEFAULT_DEV_TENANT_ID,
          storeId: STORE_ID,
          phase: 'BACKFILL',
          status: 'RUNNING',
          percentage: 0,
          resources: [],
          startedAt: new Date(),
          updatedAt: new Date(),
        },
      },
      { upsert: true }
    )
  } finally {
    await client.close()
  }
}

async function publishProgressEvent(redisUrl: string): Promise<void> {
  const redis = new Redis(redisUrl)
  try {
    const streamKey = workerEventStreamKey(DEFAULT_DEV_TENANT_ID)
    await redis.xadd(streamKey, '*', 'payload', JSON.stringify(buildProgressPayload()))
  } finally {
    await redis.quit()
  }
}

async function collectProgressEvent(
  storeId: string,
  action: () => Promise<void>
): Promise<StoreSyncProgressEventPayload> {
  const client = createClient({ url: getWsUrl(), webSocketImpl: WebSocket })

  return new Promise((resolve, reject) => {
    let settled = false
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true
        client.terminate()
        reject(new Error('timeout waiting for storeSyncProgressByStore event'))
      }
    }, 15_000)

    const unsubscribe = client.subscribe(
      { query: PROGRESS_SUBSCRIPTION, variables: { storeId } },
      {
        next: (result) => {
          const event = result.data?.storeSyncProgressByStore as
            | StoreSyncProgressEventPayload
            | undefined
          if (!event || settled) return
          settled = true
          clearTimeout(timer)
          unsubscribe()
          client.terminate()
          resolve(event)
        },
        error: (err) => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          reject(err)
        },
        complete: () => {},
      }
    )

    void action().catch((err) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      unsubscribe()
      client.terminate()
      reject(err)
    })
  })
}

describe('E2E: loadingStatus — typed per-month progress over Redis stream', () => {
  it('should expose per-store per-month progress after worker publishes a StoreSyncProgressEvent', async () => {
    const redisUrl = process.env.E2E_REDIS_URL
    const mongoUrl = process.env.E2E_MONGO_URL
    if (!redisUrl || !mongoUrl) {
      throw new Error('E2E_REDIS_URL and E2E_MONGO_URL must be set')
    }

    await seedStoreSyncJob(mongoUrl)

    const redis = new Redis(redisUrl)
    const tokenKey = `conta_azul:token:${DEFAULT_DEV_TENANT_ID}:${STORE_ID}`
    const indexKey = `conta_azul:connected_stores:${DEFAULT_DEV_TENANT_ID}`
    await redis.setex(
      tokenKey,
      3600,
      `plain:${JSON.stringify({ access_token: 'test', refresh_token: 'test', expires_at: Date.now() + 3600000, connected_at: Date.now() })}`
    )
    await redis.zadd(indexKey, Date.now(), STORE_ID)
    await redis.quit()

    const event = await collectProgressEvent(STORE_ID, async () => {
      await publishProgressEvent(redisUrl)
      await new Promise((resolve) => setTimeout(resolve, 3_000))
    })

    expect(event.months[0]?.sales).toBe(0.7)
    expect(event.months[0]?.saleItems).toBe(0.5)
    expect(event.percentage).toBeGreaterThan(0)

    const data = await gqlClient<{ loadingStatus: Array<{
      storeId: string
      months: Array<{ monthKey: string; sales: number; saleItems: number }>
    }> }>(LOADING_STATUS_QUERY)

    const row = data.loadingStatus.find((status) => status.storeId === STORE_ID)
    expect(row).toBeDefined()
    expect(row?.months[0]?.monthKey).toBe('2026-07')
    expect(row?.months[0]?.sales).toBe(0.7)
    expect(row?.months[0]?.saleItems).toBe(0.5)
  })
})
