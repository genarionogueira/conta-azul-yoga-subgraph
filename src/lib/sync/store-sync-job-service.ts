import { randomUUID } from 'node:crypto'
import type { Redis } from 'ioredis'
import { type IncrementalDepth, type SyncMode } from '../jobs/job-stream.js'
import { getDb } from '../mongo/connection.js'
import { getStoreSyncProgressBuffer } from '../sync/store-sync-job-buffer.js'
import { invalidateBackfillStartCache } from './backfill-discovery.js'
import { StoreSyncJobRepository } from './store-sync-job-repository.js'
import {
  isReconcileWorkflowRunning,
  startDisconnectStoreWorkflow,
  startStoreReconcileWorkflow,
} from '../temporal/client.js'

function normalizeIncrementalDepth(
  value?: 'FAST' | 'DEEP' | 'FULL' | null
): IncrementalDepth {
  if (value === 'FAST') return 'fast'
  if (value === 'DEEP') return 'deep'
  return 'full'
}

export async function enqueueStoreReconcileJob(
  redis: Redis,
  input: {
    tenantId: string
    storeId: string
    trigger: string
    mode?: SyncMode
    connectionId?: string
    incrementalDepth?: 'FAST' | 'DEEP' | 'FULL' | null
  }
): Promise<{ jobId: string; workflowId: string; enqueued: boolean }> {
  const mode = input.mode ?? 'INCREMENTAL'
  const repo = new StoreSyncJobRepository(getDb)

  if (await isReconcileWorkflowRunning(input.tenantId, input.storeId)) {
    const backfillActive = await repo.findActiveBackfill(input.tenantId, input.storeId)
    const active = await repo.findActiveReconcile(input.tenantId, input.storeId)
    const activeMode = active?.mode as SyncMode | undefined
    const allowHybridIncremental = mode === 'INCREMENTAL' && backfillActive !== null
    const allowBackfillAfterRecent =
      mode === 'BACKFILL' && active !== null && activeMode === 'RECENT'
    if (!allowHybridIncremental && !allowBackfillAfterRecent) {
      return {
        jobId: active?.jobId ?? '',
        workflowId: '',
        enqueued: false,
      }
    }
  }

  const jobId = randomUUID()

  if (mode === 'BACKFILL') {
    await invalidateBackfillStartCache(redis, input.tenantId, input.storeId)
    await repo.createPending({
      jobId,
      tenantId: input.tenantId,
      storeId: input.storeId,
      phase: 'BACKFILL',
      salesChunkTotal: 0,
      mode,
    })
    getStoreSyncProgressBuffer().clearStore(input.tenantId, input.storeId)
  } else if (mode === 'RECENT') {
    await repo.supersedeActiveIncrementalJobs(
      input.tenantId,
      input.storeId,
      `superseded by ${jobId}`
    )
    await repo.createPending({
      jobId,
      tenantId: input.tenantId,
      storeId: input.storeId,
      phase: 'INCREMENTAL',
      salesChunkTotal: 1,
      mode: mode as 'BACKFILL' | 'INCREMENTAL',
    })
    getStoreSyncProgressBuffer().clearStore(input.tenantId, input.storeId)
  } else {
    await repo.supersedeActiveIncrementalJobs(
      input.tenantId,
      input.storeId,
      `superseded by ${jobId}`
    )
    await repo.createPending({
      jobId,
      tenantId: input.tenantId,
      storeId: input.storeId,
      phase: 'INCREMENTAL',
      mode: 'INCREMENTAL',
    })
    getStoreSyncProgressBuffer().clearStore(input.tenantId, input.storeId)
  }

  const workflowId = await startStoreReconcileWorkflow({
    type: 'reconcile.store',
    tenantId: input.tenantId,
    storeId: input.storeId,
    connectionId: input.connectionId,
    trigger: input.trigger,
    mode,
    jobId,
    attempt: 0,
    enqueuedAt: new Date().toISOString(),
    incrementalDepth: normalizeIncrementalDepth(input.incrementalDepth),
  }).catch(async (err) => {
    await repo.failPendingJob(
      jobId,
      err instanceof Error ? err.message : 'workflow start failed'
    )
    throw err
  })

  return { jobId, workflowId, enqueued: true }
}

export async function enqueueStoreDisconnectJob(
  _redis: Redis,
  input: {
    tenantId: string
    storeId: string
    connectionId?: string
  }
): Promise<{ jobId: string; workflowId: string }> {
  const jobId = randomUUID()
  const repo = new StoreSyncJobRepository(getDb)

  await repo.cancelActiveJobsForStore(
    input.tenantId,
    input.storeId,
    'Store disconnect requested'
  )
  await repo.createDisconnectPending({
    jobId,
    tenantId: input.tenantId,
    storeId: input.storeId,
  })
  getStoreSyncProgressBuffer().clearStore(input.tenantId, input.storeId)

  const workflowId = await startDisconnectStoreWorkflow({
    type: 'disconnect.store',
    tenantId: input.tenantId,
    storeId: input.storeId,
    connectionId: input.connectionId,
    trigger: 'disconnect',
    mode: 'INCREMENTAL',
    jobId,
    attempt: 0,
    enqueuedAt: new Date().toISOString(),
  }).catch(async (err) => {
    await repo.failPendingJob(
      jobId,
      err instanceof Error ? err.message : 'workflow start failed'
    )
    throw err
  })

  return { jobId, workflowId }
}

export async function isStoreDisconnectInProgress(
  tenantId: string,
  storeId: string
): Promise<boolean> {
  const repo = new StoreSyncJobRepository(getDb)
  const active = await repo.findActiveDisconnect(tenantId, storeId)
  return active !== null
}
