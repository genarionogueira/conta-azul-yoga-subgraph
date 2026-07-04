import type { StoreSyncProgressEventPayload, WorkerSyncEventPayload } from '../worker-events/types.js'
import { toGraphqlWorkerSyncEventType } from '../worker-events/types.js'
import type { StoreSyncEventDoc } from './store-sync-event-repository.js'
import { buildMongoFilter } from '../filter/translator.js'
import type { BoolExp } from '../filter/types.js'

function baseEventFields(at: Date): Pick<StoreSyncEventDoc, 'occurredAt' | 'occurredAtEpoch'> {
  return {
    occurredAt: at.toISOString(),
    occurredAtEpoch: at.getTime(),
  }
}

export function mapWorkerEventToStoreSyncEvent(
  payload: WorkerSyncEventPayload,
  streamId = ''
): Omit<StoreSyncEventDoc, 'id'> {
  const at = payload.at ? new Date(payload.at) : new Date()
  const eventType = toGraphqlWorkerSyncEventType(String(payload.type))
  const kind =
    eventType === 'WORKER_LOG' ? 'WORKER_LOG' : 'WORKER_RECONCILE'

  return {
    tenantId: payload.tenantId,
    storeId: payload.storeId ?? '',
    kind,
    eventType,
    jobId: null,
    phase: null,
    status: payload.status ?? null,
    percentage: null,
    message: payload.message ?? payload.errorMessage ?? payload.error ?? null,
    ...baseEventFields(at),
  }
}

export function mapProgressLifecycleToStoreSyncEvent(
  payload: StoreSyncProgressEventPayload
): Omit<StoreSyncEventDoc, 'id'> {
  const at = payload.at ? new Date(payload.at) : new Date()
  let eventType = 'sync.progress.updated'
  if (payload.type === 'SYNC_JOB_STARTED') {
    eventType = 'sync.progress.started'
  } else if (payload.type === 'SYNC_JOB_COMPLETED') {
    eventType = 'sync.progress.completed'
  } else if (payload.type === 'SYNC_JOB_FAILED') {
    eventType = 'sync.progress.failed'
  }

  return {
    tenantId: payload.tenantId,
    storeId: payload.storeId,
    kind: 'SYNC_PROGRESS_LIFECYCLE',
    eventType,
    jobId: payload.jobId,
    phase: payload.phase,
    status: payload.status,
    percentage: payload.percentage,
    message: payload.errorMessage ?? null,
    ...baseEventFields(at),
  }
}

export function shouldPersistProgressLifecycle(
  payload: StoreSyncProgressEventPayload,
  previousStatus: string | null
): boolean {
  if (payload.type === 'SYNC_JOB_STARTED') {
    return true
  }
  if (payload.type === 'SYNC_JOB_COMPLETED' || payload.type === 'SYNC_JOB_FAILED') {
    return true
  }
  if (payload.status === 'RUNNING' && previousStatus !== 'RUNNING') {
    return true
  }
  if (payload.status === 'COMPLETE' && previousStatus !== 'COMPLETE') {
    return true
  }
  if (payload.status === 'FAILED' && previousStatus !== 'FAILED') {
    return true
  }
  return false
}

function matchesFilterValue(value: unknown, filter: Record<string, unknown>): boolean {
  for (const [op, expected] of Object.entries(filter)) {
    if (op === '$eq') {
      if (value !== expected) return false
    } else if (op === '$ne') {
      if (value === expected) return false
    } else if (op === '$in') {
      if (!Array.isArray(expected) || !expected.includes(value)) return false
    } else if (op === '$nin') {
      if (Array.isArray(expected) && expected.includes(value)) return false
    } else if (op === '$gt') {
      if (typeof value !== 'number' || typeof expected !== 'number' || !(value > expected)) {
        return false
      }
    } else if (op === '$gte') {
      if (typeof value !== 'number' || typeof expected !== 'number' || !(value >= expected)) {
        return false
      }
    } else if (op === '$lt') {
      if (typeof value !== 'number' || typeof expected !== 'number' || !(value < expected)) {
        return false
      }
    } else if (op === '$lte') {
      if (typeof value !== 'number' || typeof expected !== 'number' || !(value <= expected)) {
        return false
      }
    } else if (op === '$regex') {
      const regex = new RegExp(String(expected), String(filter.$options ?? ''))
      if (typeof value !== 'string' || !regex.test(value)) return false
    }
  }
  return true
}

function matchesMongoFilter(doc: Record<string, unknown>, filter: Record<string, unknown>): boolean {
  if (filter.$and) {
    return (filter.$and as Record<string, unknown>[]).every((item) =>
      matchesMongoFilter(doc, item)
    )
  }
  if (filter.$or) {
    return (filter.$or as Record<string, unknown>[]).some((item) =>
      matchesMongoFilter(doc, item)
    )
  }
  if (filter.$not) {
    return !matchesMongoFilter(doc, filter.$not as Record<string, unknown>)
  }

  for (const [field, condition] of Object.entries(filter)) {
    if (field.startsWith('$')) continue
    const value = doc[field]
    if (condition && typeof condition === 'object' && !Array.isArray(condition)) {
      if (!matchesFilterValue(value, condition as Record<string, unknown>)) {
        return false
      }
    } else if (value !== condition) {
      return false
    }
  }
  return true
}

export function matchesStoreSyncEventWhere(
  event: StoreSyncEventDoc,
  where: BoolExp | null | undefined
): boolean {
  if (!where || Object.keys(where).length === 0) {
    return true
  }
  const mongoFilter = buildMongoFilter(where)
  return matchesMongoFilter(event as unknown as Record<string, unknown>, mongoFilter)
}
