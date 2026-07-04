import { describe, expect, it } from 'vitest'
import { MongoClient } from 'mongodb'
import { Redis } from 'ioredis'
import { DEFAULT_DEV_TENANT_ID } from '../../src/lib/auth/tenant-context.js'
import { workerEventStreamKey } from '../../src/lib/worker-events/types.js'
import { gqlClient } from './helpers/gql-client.js'
import { seedStoreConnection } from './helpers/worker-sync.js'

const STORE_ID = 'observability-e2e-store'
const JOB_ID = 'observability-e2e-job'

const STORE_SYNC_PROCESS_QUERY = `
  query StoreSyncProcess($storeId: ID!) {
    storeSyncProcess(storeId: $storeId) {
      storeId
      tenantId
      state
      jobId
      phase
      status
      percentage
      errorMessage
      updatedAt
      months {
        monthKey
        sales
        saleItems
      }
    }
  }
`

const STORE_SYNC_PROCESSES_QUERY = `
  query StoreSyncProcesses {
    storeSyncProcesses {
      storeId
      state
      jobId
      percentage
    }
  }
`

const STORE_SYNC_EVENTS_QUERY = `
  query StoreSyncEvents($where: StoreSyncEvent_bool_exp!) {
    storeSyncEvents(where: $where, first: 20) {
      edges {
        node {
          id
          storeId
          eventType
          kind
          occurredAt
          occurredAtEpoch
        }
      }
    }
  }
`

const LEGACY_LOADING_STATUS_QUERY = `
  query LoadingStatus {
    loadingStatus {
      storeId
      jobId
      status
      overallPercentage
    }
  }
`

const LEGACY_ACTIVE_JOB_QUERY = `
  query ActiveStoreSyncJob($storeId: ID!) {
    activeStoreSyncJob(storeId: $storeId) {
      jobId
      status
      percentage
    }
  }
`

const PROCESS_KEYS = [
  'storeId',
  'tenantId',
  'state',
  'jobId',
  'phase',
  'status',
  'percentage',
  'months',
  'errorMessage',
  'updatedAt',
  'partialFailure',
  'deadLetterCount',
  'lastFailedJob',
] as const

function buildProgressPayload(percentage: number) {
  return {
    type: 'sync.progress.update',
    jobId: JOB_ID,
    tenantId: DEFAULT_DEV_TENANT_ID,
    storeId: STORE_ID,
    phase: 'BACKFILL',
    status: 'RUNNING',
    percentage,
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
          status: 'PENDING',
          percentage: 0,
          resources: [],
          months: [],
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

async function publishProgressEvent(redisUrl: string, percentage: number): Promise<void> {
  const redis = new Redis(redisUrl)
  try {
    const streamKey = workerEventStreamKey(DEFAULT_DEV_TENANT_ID)
    await redis.xadd(streamKey, '*', 'payload', JSON.stringify(buildProgressPayload(percentage)))
  } finally {
    await redis.quit()
  }
}

async function publishWorkerLogEvent(redisUrl: string, message: string): Promise<void> {
  const redis = new Redis(redisUrl)
  try {
    const streamKey = workerEventStreamKey(DEFAULT_DEV_TENANT_ID)
    await redis.xadd(
      streamKey,
      '*',
      'payload',
      JSON.stringify({
        type: 'worker.log',
        tenantId: DEFAULT_DEV_TENANT_ID,
        storeId: STORE_ID,
        message,
        at: new Date().toISOString(),
      })
    )
  } finally {
    await redis.quit()
  }
}

async function waitForSubscriber(ms = 3_000): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms))
}

describe('E2E: store sync observability API', () => {
  it('exposes storeSyncProcess query/subscription parity, storeSyncEvents, and legacy fields', async () => {
    const redisUrl = process.env.E2E_REDIS_URL
    const mongoUrl = process.env.E2E_MONGO_URL
    if (!redisUrl || !mongoUrl) {
      throw new Error('E2E_REDIS_URL and E2E_MONGO_URL must be set')
    }

    await seedStoreConnection(DEFAULT_DEV_TENANT_ID, STORE_ID)
    await seedStoreSyncJob(mongoUrl)

    await publishProgressEvent(redisUrl, 42)
    await publishWorkerLogEvent(redisUrl, `observability-e2e-setup-${Date.now()}`)
    await waitForSubscriber()

    const processResult = await gqlClient<{
      storeSyncProcess: {
        storeId: string
        tenantId: string
        state: string
        jobId: string | null
        percentage: number | null
        months: Array<{ monthKey: string; sales: number }>
      } | null
    }>(STORE_SYNC_PROCESS_QUERY, { storeId: STORE_ID })

    expect(processResult.storeSyncProcess).toBeDefined()
    expect(processResult.storeSyncProcess?.storeId).toBe(STORE_ID)
    expect(processResult.storeSyncProcess?.state).toBe('SYNCING')
    expect(processResult.storeSyncProcess?.percentage).toBeGreaterThan(0)
    expect(Object.keys(processResult.storeSyncProcess ?? {}).sort()).toEqual(
      [...PROCESS_KEYS].sort()
    )

    const processes = await gqlClient<{
      storeSyncProcesses: Array<{ storeId: string; state: string; percentage: number | null }>
    }>(STORE_SYNC_PROCESSES_QUERY)
    const row = processes.storeSyncProcesses.find((item) => item.storeId === STORE_ID)
    expect(row).toBeDefined()
    expect(row?.state).toBe('SYNCING')

    const legacyLoading = await gqlClient<{
      loadingStatus: Array<{ storeId: string; jobId: string | null; overallPercentage: number }>
    }>(LEGACY_LOADING_STATUS_QUERY)
    const legacyRow = legacyLoading.loadingStatus.find((item) => item.storeId === STORE_ID)
    expect(legacyRow).toBeDefined()
    expect(legacyRow?.overallPercentage).toBeGreaterThan(0)

    const legacyActive = await gqlClient<{
      activeStoreSyncJob: { jobId: string; status: string; percentage: number } | null
    }>(LEGACY_ACTIVE_JOB_QUERY, { storeId: STORE_ID })
    expect(legacyActive.activeStoreSyncJob?.jobId).toBe(JOB_ID)

    const eventsQuery = await gqlClient<{
      storeSyncEvents: {
        edges: Array<{
          node: { storeId: string; eventType: string; occurredAtEpoch: number }
        }>
      }
    }>(STORE_SYNC_EVENTS_QUERY, {
      where: { storeId: { _eq: STORE_ID } },
    })
    expect(eventsQuery.storeSyncEvents.edges.length).toBeGreaterThan(0)
    expect(eventsQuery.storeSyncEvents.edges[0]?.node.storeId).toBe(STORE_ID)

    const epoch = eventsQuery.storeSyncEvents.edges[0]?.node.occurredAtEpoch
    expect(typeof epoch).toBe('number')
    const rangedEvents = await gqlClient<{
      storeSyncEvents: { edges: Array<{ node: { id: string } }> }
    }>(STORE_SYNC_EVENTS_QUERY, {
      where: {
        storeId: { _eq: STORE_ID },
        occurredAtEpoch: { _gte: epoch! - 60_000, _lte: epoch! + 60_000 },
      },
    })
    expect(rangedEvents.storeSyncEvents.edges.length).toBeGreaterThan(0)
  })
})
