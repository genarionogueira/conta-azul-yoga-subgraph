export type JobType =
  | 'reconcile.store'
  | 'disconnect.store'
  | 'sync.categories'
  | 'sync.sales'
  | 'sync.sale_items'

export type SyncMode = 'BACKFILL' | 'INCREMENTAL' | 'RECENT'

export type IncrementalDepth = 'fast' | 'deep' | 'full'

export interface SyncJobPayload {
  type: JobType
  tenantId: string
  storeId: string
  connectionId?: string
  saleId?: string
  trigger: string
  attempt: number
  enqueuedAt: string
  mode?: SyncMode
  jobId?: string
  windowStart?: string
  windowEnd?: string
  chunkIndex?: number
  chunkTotal?: number
  incrementalDepth?: IncrementalDepth
}

export function serializeJobPayload(payload: SyncJobPayload): string {
  return JSON.stringify(payload)
}

export function parseJobPayload(raw: string): SyncJobPayload {
  const parsed = JSON.parse(raw) as SyncJobPayload
  if (!parsed.type || !parsed.tenantId || !parsed.storeId) {
    throw new Error('Invalid job payload')
  }
  if (!parsed.mode) {
    parsed.mode = 'INCREMENTAL'
  }
  if (!parsed.incrementalDepth) {
    parsed.incrementalDepth = 'full'
  }
  return parsed
}
