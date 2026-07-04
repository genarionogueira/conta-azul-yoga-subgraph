import { EventEmitter } from 'node:events'
import type { StoreSyncJobDoc } from './store-sync-job-repository.js'
import { toGraphqlStoreSyncJob } from './store-sync-job-repository.js'
import type { StoreSyncProgressEventPayload } from '../worker-events/types.js'
import { toGraphqlStoreSyncProgressEvent } from '../worker-events/types.js'

export const STORE_SYNC_JOB_APPEND = 'append'
export const STORE_SYNC_PROGRESS_APPEND = 'progress-append'

export type StoreSyncJobRecord = ReturnType<typeof toGraphqlStoreSyncJob>
export type StoreSyncProgressRecord = ReturnType<typeof toGraphqlStoreSyncProgressEvent>

export class StoreSyncProgressBuffer extends EventEmitter {
  private readonly maxSize: number
  private readonly byStoreKey = new Map<string, StoreSyncProgressRecord[]>()

  constructor(maxSize: number) {
    super()
    this.maxSize = Math.max(1, maxSize)
  }

  private storeKey(tenantId: string, storeId: string): string {
    return `${tenantId}:${storeId}`
  }

  append(tenantId: string, storeId: string, event: StoreSyncProgressEventPayload): void {
    const record = toGraphqlStoreSyncProgressEvent(event) as StoreSyncProgressRecord
    const key = this.storeKey(tenantId, storeId)
    const events = this.byStoreKey.get(key) ?? []
    events.unshift(record)
    if (events.length > this.maxSize) {
      events.length = this.maxSize
    }
    this.byStoreKey.set(key, events)
    this.emit(STORE_SYNC_PROGRESS_APPEND, tenantId, storeId, record)
  }

  latest(tenantId: string, storeId: string): StoreSyncProgressRecord | null {
    return this.byStoreKey.get(this.storeKey(tenantId, storeId))?.[0] ?? null
  }

  clear(): void {
    this.byStoreKey.clear()
  }

  clearStore(tenantId: string, storeId: string): void {
    this.byStoreKey.delete(this.storeKey(tenantId, storeId))
  }
}

export async function* subscribeStoreSyncProgressByStore(
  tenantId: string,
  storeId: string,
  activeJobId?: string | null
): AsyncGenerator<StoreSyncProgressRecord> {
  const buffer = getStoreSyncProgressBuffer()
  const queue: StoreSyncProgressRecord[] = []
  const wake = { fn: null as (() => void) | null }

  const initial = buffer.latest(tenantId, storeId)
  if (initial && (!activeJobId || initial.jobId === activeJobId)) {
    queue.push(initial)
  }

  const onAppend = (
    eventTenantId: string,
    eventStoreId: string,
    event: StoreSyncProgressRecord
  ) => {
    if (eventTenantId !== tenantId || eventStoreId !== storeId) return
    queue.push(event)
    if (wake.fn) {
      wake.fn()
      wake.fn = null
    }
  }

  buffer.on(STORE_SYNC_PROGRESS_APPEND, onAppend)

  try {
    while (true) {
      if (queue.length > 0) {
        yield queue.shift()!
        continue
      }
      await new Promise<void>((resolve) => {
        wake.fn = resolve
      })
    }
  } finally {
    buffer.off(STORE_SYNC_PROGRESS_APPEND, onAppend)
    if (wake.fn) {
      wake.fn()
    }
  }
}

export class StoreSyncJobBuffer extends EventEmitter {
  private readonly maxSize: number
  private readonly byJobId = new Map<string, StoreSyncJobRecord[]>()

  constructor(maxSize: number) {
    super()
    this.maxSize = Math.max(1, maxSize)
  }

  append(jobId: string, job: StoreSyncJobDoc): void {
    const event = toGraphqlStoreSyncJob(job)
    const events = this.byJobId.get(jobId) ?? []
    events.unshift(event)
    if (events.length > this.maxSize) {
      events.length = this.maxSize
    }
    this.byJobId.set(jobId, events)
    this.emit(STORE_SYNC_JOB_APPEND, jobId, event)
  }

  latest(jobId: string): StoreSyncJobRecord | null {
    return this.byJobId.get(jobId)?.[0] ?? null
  }

  clear(): void {
    this.byJobId.clear()
  }
}

let buffer: StoreSyncJobBuffer | null = null
let progressBuffer: StoreSyncProgressBuffer | null = null

export function getStoreSyncJobBuffer(): StoreSyncJobBuffer {
  if (!buffer) {
    buffer = new StoreSyncJobBuffer(100)
  }
  return buffer
}

export function getStoreSyncProgressBuffer(): StoreSyncProgressBuffer {
  if (!progressBuffer) {
    progressBuffer = new StoreSyncProgressBuffer(100)
  }
  return progressBuffer
}

export function resetStoreSyncJobBufferForTests(): void {
  buffer?.clear()
  buffer = null
  progressBuffer?.clear()
  progressBuffer = null
}
