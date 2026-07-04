export const WORKER_EVENT_STREAM_PREFIX = 'conta_azul:worker:events:'

export type WorkerSyncEventType =
  | 'reconcile.started'
  | 'reconcile.completed'
  | 'reconcile.failed'
  | 'reconcile.sales.started'
  | 'reconcile.sales.completed'
  | 'reconcile.sales.failed'
  | 'reconcile.sale_items.started'
  | 'reconcile.sale_items.completed'
  | 'reconcile.sale_items.failed'
  | 'reconcile.vendedores.started'
  | 'reconcile.vendedores.completed'
  | 'reconcile.vendedores.failed'
  | 'store.data_deleted'
  | 'reconcile.cycle.completed'
  | 'worker.log'

export interface WorkerSyncEventPayload {
  type: WorkerSyncEventType | string
  tenantId: string
  storeId?: string | null
  trigger?: string | null
  status?: string | null
  inserted?: number | null
  updated?: number | null
  deleted?: number | null
  skipped?: number | null
  durationMs?: number | null
  error?: string | null
  errorMessage?: string | null
  deletedCount?: number | null
  storesProcessed?: number | null
  successCount?: number | null
  errorCount?: number | null
  message?: string | null
  level?: string | null
  at: string
}

export interface WorkerSyncEventRecord extends WorkerSyncEventPayload {
  streamId: string
}

export function workerEventStreamKey(tenantId: string): string {
  return `${WORKER_EVENT_STREAM_PREFIX}${tenantId}`
}

export function parseWorkerSyncEvent(
  payload: string,
  streamId = ''
): WorkerSyncEventPayload | null {
  try {
    const data = JSON.parse(payload) as Record<string, unknown>
    const type = data.type
    const tenantId = data.tenantId
    if (typeof type !== 'string' || typeof tenantId !== 'string') {
      return null
    }
    return {
      type,
      tenantId,
      storeId: optionalString(data.storeId),
      trigger: optionalString(data.trigger),
      status: optionalString(data.status),
      inserted: optionalNumber(data.inserted),
      updated: optionalNumber(data.updated),
      deleted: optionalNumber(data.deleted),
      skipped: optionalNumber(data.skipped),
      durationMs: optionalNumber(data.durationMs),
      error: optionalString(data.error ?? data.errorMessage),
      errorMessage: optionalString(data.errorMessage ?? data.error),
      deletedCount: optionalNumber(data.deletedCount),
      storesProcessed: optionalNumber(data.storesProcessed),
      successCount: optionalNumber(data.successCount),
      errorCount: optionalNumber(data.errorCount),
      message: optionalString(data.message),
      level: optionalString(data.level),
      at: typeof data.at === 'string' ? data.at : '',
    }
  } catch {
    return null
  }
}

export function toGraphqlWorkerSyncEventType(type: string): string {
  switch (type) {
    case 'reconcile.started':
      return 'RECONCILE_STARTED'
    case 'reconcile.completed':
      return 'RECONCILE_COMPLETED'
    case 'reconcile.failed':
      return 'RECONCILE_FAILED'
    case 'reconcile.sales.started':
      return 'SALES_RECONCILE_STARTED'
    case 'reconcile.sales.completed':
      return 'SALES_RECONCILE_COMPLETED'
    case 'reconcile.sales.failed':
      return 'SALES_RECONCILE_FAILED'
    case 'reconcile.sale_items.started':
      return 'SALE_ITEMS_RECONCILE_STARTED'
    case 'reconcile.sale_items.completed':
      return 'SALE_ITEMS_RECONCILE_COMPLETED'
    case 'reconcile.sale_items.failed':
      return 'SALE_ITEMS_RECONCILE_FAILED'
    case 'reconcile.vendedores.started':
      return 'VENDEDORES_RECONCILE_STARTED'
    case 'reconcile.vendedores.completed':
      return 'VENDEDORES_RECONCILE_COMPLETED'
    case 'reconcile.vendedores.failed':
      return 'VENDEDORES_RECONCILE_FAILED'
    case 'store.data_deleted':
      return 'STORE_DATA_DELETED'
    case 'reconcile.cycle.completed':
      return 'RECONCILE_CYCLE_COMPLETED'
    case 'worker.log':
      return 'WORKER_LOG'
    default:
      return 'WORKER_LOG'
  }
}

function optionalString(value: unknown): string | null | undefined {
  if (value == null) return undefined
  return typeof value === 'string' ? value : undefined
}

function optionalNumber(value: unknown): number | null | undefined {
  if (value == null) return undefined
  const num = Number(value)
  return Number.isFinite(num) ? num : undefined
}

export function workerEventsEnabled(): boolean {
  const raw = process.env.WORKER_EVENTS_ENABLED?.trim().toLowerCase()
  return raw !== 'false'
}

export function workerEventsBufferSize(): number {
  const raw = process.env.WORKER_EVENTS_BUFFER_SIZE?.trim()
  const parsed = raw ? Number.parseInt(raw, 10) : 100
  if (!Number.isFinite(parsed) || parsed < 1) return 100
  return Math.min(parsed, 500)
}

export type SyncProgressEventType =
  | 'SYNC_JOB_STARTED'
  | 'SYNC_JOB_PROGRESS'
  | 'SYNC_JOB_COMPLETED'
  | 'SYNC_JOB_FAILED'

export interface MonthSyncProgressPayload {
  monthKey: string
  label: string
  dataInicio: string
  dataFim: string
  sales: number
  saleItems: number
  saleItemsCompleted: number
  saleItemsTotal: number
  status: string
}

export interface StoreSyncProgressEventPayload {
  jobId: string
  tenantId: string
  storeId: string
  type: SyncProgressEventType
  phase: string
  status: string
  percentage: number
  categories?: number | null
  vendedores?: number | null
  months: MonthSyncProgressPayload[]
  errorMessage?: string | null
  at: string
}

export function isSyncProgressStreamType(type: string): boolean {
  return type.startsWith('sync.progress.')
}

export function parseStoreSyncProgressEvent(payload: string): StoreSyncProgressEventPayload | null {
  try {
    const data = JSON.parse(payload) as Record<string, unknown>
    const typeRaw = data.type
    const tenantId = data.tenantId
    const jobId = data.jobId
    const storeId = data.storeId
    if (
      typeof typeRaw !== 'string' ||
      !isSyncProgressStreamType(typeRaw) ||
      typeof tenantId !== 'string' ||
      typeof jobId !== 'string' ||
      typeof storeId !== 'string'
    ) {
      return null
    }

    const monthsRaw = data.months
    const months: MonthSyncProgressPayload[] = []
    if (Array.isArray(monthsRaw)) {
      for (const entry of monthsRaw) {
        if (!entry || typeof entry !== 'object') continue
        const month = entry as Record<string, unknown>
        const monthKey = month.monthKey
        if (typeof monthKey !== 'string') continue
        months.push({
          monthKey,
          label: typeof month.label === 'string' ? month.label : monthKey,
          dataInicio: typeof month.dataInicio === 'string' ? month.dataInicio : '',
          dataFim: typeof month.dataFim === 'string' ? month.dataFim : '',
          sales: optionalNumber(month.sales) ?? 0,
          saleItems: optionalNumber(month.saleItems) ?? 0,
          saleItemsCompleted: optionalNumber(month.saleItemsCompleted) ?? 0,
          saleItemsTotal: optionalNumber(month.saleItemsTotal) ?? 0,
          status: typeof month.status === 'string' ? month.status : 'RUNNING',
        })
      }
    }

    return {
      jobId,
      tenantId,
      storeId,
      type: toGraphqlSyncProgressEventType(typeRaw),
      phase: typeof data.phase === 'string' ? data.phase : 'BACKFILL',
      status: typeof data.status === 'string' ? data.status : 'RUNNING',
      percentage: Math.min(100, Math.max(0, Math.round(optionalNumber(data.percentage) ?? 0))),
      categories: optionalNumber(data.categories),
      vendedores: optionalNumber(data.vendedores),
      months,
      errorMessage: optionalString(data.errorMessage),
      at: typeof data.at === 'string' ? data.at : new Date().toISOString(),
    }
  } catch {
    return null
  }
}

export function toGraphqlSyncProgressEventType(type: string): SyncProgressEventType {
  switch (type) {
    case 'sync.progress.started':
      return 'SYNC_JOB_STARTED'
    case 'sync.progress.completed':
      return 'SYNC_JOB_COMPLETED'
    case 'sync.progress.failed':
      return 'SYNC_JOB_FAILED'
    default:
      return 'SYNC_JOB_PROGRESS'
  }
}

export function toGraphqlStoreSyncProgressEvent(
  event: StoreSyncProgressEventPayload
): Record<string, unknown> {
  return {
    jobId: event.jobId,
    tenantId: event.tenantId,
    storeId: event.storeId,
    type: event.type,
    phase: event.phase,
    status: event.status,
    percentage: event.percentage,
    categories: event.categories ?? null,
    vendedores: event.vendedores ?? null,
    months: event.months.map((month) => ({
      monthKey: month.monthKey,
      label: month.label,
      dataInicio: month.dataInicio,
      dataFim: month.dataFim,
      sales: month.sales,
      saleItems: month.saleItems,
      saleItemsCompleted: month.saleItemsCompleted,
      saleItemsTotal: month.saleItemsTotal,
      status: month.status,
    })),
    errorMessage: event.errorMessage ?? null,
    at: event.at,
  }
}
