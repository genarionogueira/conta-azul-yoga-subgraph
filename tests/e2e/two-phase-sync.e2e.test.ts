import { describe, expect, it } from 'vitest'
import { Redis } from 'ioredis'
import { gqlClient } from './helpers/gql-client.js'
import { workerAuthHeaders } from './helpers/vendas-rest-persist.js'
import { DEFAULT_DEV_TENANT_ID } from '../../src/lib/auth/tenant-context.js'

const TENANT_ID = DEFAULT_DEV_TENANT_ID
const STORE_ID = 'store-two-phase'

/**
 * GraphQL-contract only — full backfill→incremental orchestration is owned by
 * avcd-worker/tests/e2e/test_two_phase_sync_e2e.py
 */
describe('E2E: Two-phase sync (GraphQL contract)', () => {
  it('enqueueReconcileStore accepts BACKFILL and INCREMENTAL modes', async () => {
    const redisUrl = process.env.E2E_REDIS_URL
    if (!redisUrl) {
      throw new Error('E2E env not configured')
    }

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

    const backfill = await gqlClient<{ enqueueReconcileStore: { enqueued: boolean; jobId: string } }>(
      `mutation($tenantId: String!, $storeId: String!, $mode: SyncMode) {
        enqueueReconcileStore(tenantId: $tenantId, storeId: $storeId, trigger: "e2e", mode: $mode) {
          enqueued
          jobId
        }
      }`,
      { tenantId: TENANT_ID, storeId: STORE_ID, mode: 'BACKFILL' },
      workerAuthHeaders()
    )
    expect(backfill.enqueueReconcileStore.enqueued).toBe(true)
    expect(backfill.enqueueReconcileStore.jobId).toBeTruthy()

    const watermark = await gqlClient<{ contaAzulSalesWatermark: string | null }>(
      `query($tenantId: String!, $storeId: String!) {
        contaAzulSalesWatermark(tenantId: $tenantId, storeId: $storeId)
      }`,
      { tenantId: TENANT_ID, storeId: STORE_ID },
      workerAuthHeaders()
    )
    expect(watermark).toHaveProperty('contaAzulSalesWatermark')

    const incremental = await gqlClient<{ enqueueReconcileStore: { enqueued: boolean; jobId: string } }>(
      `mutation($tenantId: String!, $storeId: String!) {
        enqueueReconcileStore(tenantId: $tenantId, storeId: $storeId, trigger: "e2e-incremental", mode: INCREMENTAL) {
          enqueued
          jobId
        }
      }`,
      { tenantId: TENANT_ID, storeId: STORE_ID },
      workerAuthHeaders()
    )
    expect(incremental.enqueueReconcileStore.enqueued).toBe(true)
    expect(incremental.enqueueReconcileStore.jobId).toBeTruthy()
  }, 60_000)
})
