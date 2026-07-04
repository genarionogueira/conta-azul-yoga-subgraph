import type { Redis } from 'ioredis'
import type { AppContext } from '../../context.js'
import { connectionService } from '../../schema/auth/oauth-services.js'
import { getDb } from '../mongo/connection.js'
import { createRedisClient } from '../redis/create-redis-client.js'
import { countDeadLetters } from './dead-letter-count.js'
import {
  StoreSyncJobRepository,
  toGraphqlMonthSyncProgress,
  type StoreSyncJobDoc,
  type SyncStatus,
} from './store-sync-job-repository.js'

export type StoreSyncProcessState = 'IDLE' | 'SYNCING' | 'COMPLETED' | 'FAILED'

export interface StoreSyncJobSummary {
  jobId: string
  phase: StoreSyncJobDoc['phase']
  status: SyncStatus
  percentage: number
  errorMessage: string | null
  updatedAt: string
}

export interface StoreSyncProcess {
  storeId: string
  tenantId: string
  state: StoreSyncProcessState
  jobId: string | null
  phase: StoreSyncJobDoc['phase'] | null
  status: SyncStatus | null
  percentage: number | null
  months: ReturnType<typeof toGraphqlMonthSyncProgress>[]
  errorMessage: string | null
  updatedAt: string
  partialFailure: boolean
  deadLetterCount: number
  lastFailedJob: StoreSyncJobSummary | null
}

export interface ResolvedPrimaryJob {
  job: StoreSyncJobDoc | null
  partialFailure: boolean
  lastFailedJob: StoreSyncJobDoc | null
}

function mapStatusToProcessState(status: SyncStatus | null | undefined): StoreSyncProcessState {
  if (!status) return 'IDLE'
  if (status === 'RUNNING' || status === 'PENDING') return 'SYNCING'
  if (status === 'COMPLETE') return 'COMPLETED'
  if (status === 'FAILED') return 'FAILED'
  return 'IDLE'
}

const STALE_PENDING_MS = 90_000

let sharedRedis: Redis | null = null

function getSharedRedis(): Redis {
  if (!sharedRedis) {
    sharedRedis = createRedisClient(process.env.REDIS_URL, 'command')
  }
  return sharedRedis
}

/** Active job docs that look stuck (dual-write race or orphan scheduler tick). */
export function isMisleadingActiveJob(job: StoreSyncJobDoc, nowMs = Date.now()): boolean {
  if (job.status !== 'PENDING' && job.status !== 'RUNNING') return false

  const resources = job.resources ?? []
  if (resources.length > 0) {
    const allComplete = resources.every((resource) => resource.status === 'COMPLETE')
    if (allComplete && job.status === 'PENDING') return true
  }

  if (job.status === 'PENDING' && job.percentage === 0) {
    return nowMs - job.startedAt.getTime() > STALE_PENDING_MS
  }

  return false
}

export function mapJobToSummary(job: StoreSyncJobDoc): StoreSyncJobSummary {
  return {
    jobId: job.jobId,
    phase: job.phase,
    status: job.status,
    percentage: job.percentage,
    errorMessage: job.errorMessage ?? null,
    updatedAt: job.updatedAt.toISOString(),
  }
}

export async function resolvePrimaryJob(
  repo: StoreSyncJobRepository,
  tenantId: string,
  storeId: string
): Promise<ResolvedPrimaryJob> {
  const active = await repo.findActiveJob(tenantId, storeId)
  if (active) {
    if (isMisleadingActiveJob(active)) {
      const latestComplete = await repo.findLatestCompleteJob(tenantId, storeId)
      if (latestComplete) {
        return { job: latestComplete, partialFailure: false, lastFailedJob: null }
      }
    }
    return { job: active, partialFailure: false, lastFailedJob: null }
  }

  const latestBackfill = await repo.findLatestBackfillJob(tenantId, storeId)
  if (latestBackfill?.phase === 'BACKFILL' && latestBackfill.status === 'FAILED') {
    const laterComplete = await repo.findLatestCompleteJob(tenantId, storeId, {
      sinceUpdatedAt: latestBackfill.updatedAt,
    })
    if (laterComplete) {
      return {
        job: laterComplete,
        partialFailure: true,
        lastFailedJob: latestBackfill,
      }
    }
    return { job: latestBackfill, partialFailure: false, lastFailedJob: null }
  }

  const latest = await repo.findLatestJobForStore(tenantId, storeId)
  if (latest && latest.phase === 'DISCONNECT' && latest.status === 'FAILED') {
    return { job: latest, partialFailure: false, lastFailedJob: null }
  }

  const latestComplete = await repo.findLatestCompleteJob(tenantId, storeId)
  if (latestComplete) {
    return { job: latestComplete, partialFailure: false, lastFailedJob: null }
  }
  return { job: latest, partialFailure: false, lastFailedJob: null }
}

export function mapJobToStoreSyncProcess(
  job: StoreSyncJobDoc | null,
  storeId: string,
  tenantId: string,
  meta: {
    partialFailure?: boolean
    lastFailedJob?: StoreSyncJobDoc | null
    deadLetterCount?: number
  } = {}
): StoreSyncProcess {
  if (!job) {
    return {
      storeId,
      tenantId,
      state: 'IDLE',
      jobId: null,
      phase: null,
      status: null,
      percentage: null,
      months: [],
      errorMessage: null,
      updatedAt: new Date().toISOString(),
      partialFailure: false,
      deadLetterCount: 0,
      lastFailedJob: null,
    }
  }

  return {
    storeId: job.storeId,
    tenantId: job.tenantId,
    state: mapStatusToProcessState(job.status),
    jobId: job.jobId,
    phase: job.phase,
    status: job.status,
    percentage: job.percentage,
    months: (job.months ?? []).map(toGraphqlMonthSyncProgress),
    errorMessage: job.errorMessage ?? null,
    updatedAt: job.updatedAt.toISOString(),
    partialFailure: meta.partialFailure ?? false,
    deadLetterCount: meta.deadLetterCount ?? 0,
    lastFailedJob: meta.lastFailedJob ? mapJobToSummary(meta.lastFailedJob) : null,
  }
}

async function buildStoreSyncProcess(
  tenantId: string,
  storeId: string,
  resolved: ResolvedPrimaryJob,
  redis?: Redis
): Promise<StoreSyncProcess> {
  const redisClient = redis ?? getSharedRedis()
  const deadLetterJobId =
    resolved.lastFailedJob?.jobId ??
    (resolved.job?.status === 'FAILED' ? resolved.job.jobId : null)
  const deadLetterCount =
    deadLetterJobId != null ? await countDeadLetters(redisClient, deadLetterJobId) : 0

  return mapJobToStoreSyncProcess(resolved.job, storeId, tenantId, {
    partialFailure: resolved.partialFailure,
    lastFailedJob: resolved.lastFailedJob,
    deadLetterCount,
  })
}

export async function resolveStoreSyncProcessSnapshot(
  tenantId: string,
  storeId: string
): Promise<StoreSyncProcess> {
  const repo = new StoreSyncJobRepository(getDb)
  const resolved = await resolvePrimaryJob(repo, tenantId, storeId)
  return buildStoreSyncProcess(tenantId, storeId, resolved)
}

export async function listStoreSyncProcesses(
  tenantId: string,
  _context?: AppContext
): Promise<StoreSyncProcess[]> {
  const storeIds = await connectionService.listConnectedStoreIds(tenantId)
  const repo = new StoreSyncJobRepository(getDb)
  const redis = getSharedRedis()
  return Promise.all(
    storeIds.map(async (storeId) => {
      const resolved = await resolvePrimaryJob(repo, tenantId, storeId)
      return buildStoreSyncProcess(tenantId, storeId, resolved, redis)
    })
  )
}

export async function resolveStoreSyncProcess(
  tenantId: string,
  storeId: string
): Promise<StoreSyncProcess> {
  return resolveStoreSyncProcessSnapshot(tenantId, storeId)
}
