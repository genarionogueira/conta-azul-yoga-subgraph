import { describe, expect, it } from 'vitest'
import { MongoClient } from 'mongodb'
import { Redis } from 'ioredis'
import { gqlClient } from './helpers/gql-client.js'
import { workerAuthHeaders } from './helpers/vendas-rest-persist.js'
import { DEFAULT_DEV_TENANT_ID } from '../../src/lib/auth/tenant-context.js'
import { registerParallelBackfillSalesStub, removePriorityStubs } from './helpers/wiremock-admin.js'

const TENANT_ID = DEFAULT_DEV_TENANT_ID
const STORE_ID = 'store-hybrid-incremental-yoga'

/**
 * GraphQL-contract only — orchestration (WireMock windows, completion timing)
 * is owned by avcd-worker/tests/e2e/test_hybrid_incremental_during_backfill_e2e.py
 */
describe('E2E: hybrid incremental during backfill (GraphQL contract)', () => {
  it('allows FAST incremental enqueue while BACKFILL is active', async () => {
    const redisUrl = process.env.E2E_REDIS_URL
    const mongoUrl = process.env.E2E_MONGO_URL
    if (!redisUrl || !mongoUrl) {
      throw new Error('E2E env not configured')
    }

    await registerParallelBackfillSalesStub(3)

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

    const backfill = await gqlClient<{
      enqueueReconcileStore: { enqueued: boolean; jobId: string }
    }>(
      `mutation($tenantId: String!, $storeId: String!) {
        enqueueReconcileStore(
          tenantId: $tenantId
          storeId: $storeId
          trigger: "e2e-hybrid-yoga"
          mode: BACKFILL
        ) {
          enqueued
          jobId
        }
      }`,
      { tenantId: TENANT_ID, storeId: STORE_ID },
      workerAuthHeaders()
    )
    expect(backfill.enqueueReconcileStore.enqueued).toBe(true)
    expect(backfill.enqueueReconcileStore.jobId).toBeTruthy()

    const client = new MongoClient(mongoUrl)
    await client.connect()
    const db = client.db()
    const deadline = Date.now() + 60_000
    let sawActive = false
    while (Date.now() < deadline) {
      const active = await gqlClient<{ contaAzulActiveBackfill: boolean }>(
        `query($tenantId: String!, $storeId: String!) {
          contaAzulActiveBackfill(tenantId: $tenantId, storeId: $storeId)
        }`,
        { tenantId: TENANT_ID, storeId: STORE_ID },
        workerAuthHeaders()
      )
      const doc = await db.collection('store_sync_jobs').findOne({
        jobId: backfill.enqueueReconcileStore.jobId,
      })
      if (
        active.contaAzulActiveBackfill &&
        doc &&
        doc.status !== 'COMPLETE' &&
        (doc.percentage ?? 0) < 100
      ) {
        sawActive = true
        break
      }
      await new Promise((resolve) => setTimeout(resolve, 300))
    }
    await client.close()
    await removePriorityStubs()

    expect(sawActive).toBe(true)

    const incremental = await gqlClient<{
      enqueueReconcileStore: { enqueued: boolean; jobId: string }
    }>(
      `mutation($tenantId: String!, $storeId: String!) {
        enqueueReconcileStore(
          tenantId: $tenantId
          storeId: $storeId
          trigger: "e2e-hybrid-yoga-fast"
          mode: INCREMENTAL
          incrementalDepth: FAST
        ) {
          enqueued
          jobId
        }
      }`,
      { tenantId: TENANT_ID, storeId: STORE_ID },
      workerAuthHeaders()
    )
    expect(incremental.enqueueReconcileStore.enqueued).toBe(true)
    expect(incremental.enqueueReconcileStore.jobId).toBeTruthy()
  }, 120_000)
})
