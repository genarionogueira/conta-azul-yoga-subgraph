import type { Db } from 'mongodb'
import {
  computePercentage,
  initialBackfillResources,
  initialDisconnectResources,
  mergeStreamProgressPercentage,
  mergeStreamProgressStatus,
  type ResourceProgressLike,
} from './progress.js'

export type SyncPhase = 'BACKFILL' | 'INCREMENTAL' | 'DISCONNECT'
export type SyncStatus = 'PENDING' | 'RUNNING' | 'COMPLETE' | 'FAILED'

export interface ResourceProgressDoc {
  resource: string
  total?: number | null
  completed: number
  status: SyncStatus
  errorMessage?: string | null
}

export interface MonthSyncProgressDoc {
  monthKey: string
  label: string
  dataInicio: string
  dataFim: string
  sales: number
  saleItems: number
  saleItemsCompleted: number
  saleItemsTotal: number
  status: SyncStatus
}

export interface StoreSyncJobDoc {
  jobId: string
  tenantId: string
  storeId: string
  phase: SyncPhase
  status: SyncStatus
  percentage: number
  resources: ResourceProgressDoc[]
  months?: MonthSyncProgressDoc[]
  startedAt: Date
  updatedAt: Date
  errorMessage?: string | null
  mode?: 'BACKFILL' | 'INCREMENTAL'
}

function collectionName(): string {
  return process.env.STORE_SYNC_JOBS_COLLECTION?.trim() || 'store_sync_jobs'
}

export class StoreSyncJobRepository {
  constructor(private readonly getDb: () => Db) {}

  private collection() {
    return this.getDb().collection<StoreSyncJobDoc>(collectionName())
  }

  async createPending(input: {
    jobId: string
    tenantId: string
    storeId: string
    phase: SyncPhase
    salesChunkTotal?: number
    mode?: 'BACKFILL' | 'INCREMENTAL'
  }): Promise<StoreSyncJobDoc> {
    const now = new Date()
    const resources =
      input.phase === 'BACKFILL'
        ? initialBackfillResources(input.salesChunkTotal ?? 1).map((resource) => ({
            resource: resource.resource,
            total: resource.total ?? 1,
            completed: 0,
            status: 'PENDING' as SyncStatus,
          }))
        : []
    const doc: StoreSyncJobDoc = {
      jobId: input.jobId,
      tenantId: input.tenantId,
      storeId: input.storeId,
      phase: input.phase,
      status: 'PENDING',
      percentage: 0,
      resources,
      startedAt: now,
      updatedAt: now,
      mode: input.mode,
    }
    await this.collection().insertOne(doc)
    return doc
  }

  async findByJobId(jobId: string): Promise<StoreSyncJobDoc | null> {
    return this.collection().findOne({ jobId })
  }

  async failPendingJob(jobId: string, reason: string): Promise<void> {
    await this.collection().updateOne(
      { jobId, status: 'PENDING' },
      { $set: { status: 'FAILED', errorMessage: reason, updatedAt: new Date() } }
    )
  }

  async findActiveBackfill(
    tenantId: string,
    storeId: string
  ): Promise<StoreSyncJobDoc | null> {
    return this.collection().findOne(
      {
        tenantId,
        storeId,
        phase: 'BACKFILL',
        status: { $in: ['PENDING', 'RUNNING'] },
      },
      { sort: { startedAt: -1 } }
    )
  }

  async findActiveDisconnect(
    tenantId: string,
    storeId: string
  ): Promise<StoreSyncJobDoc | null> {
    return this.collection().findOne(
      {
        tenantId,
        storeId,
        phase: 'DISCONNECT',
        status: { $in: ['PENDING', 'RUNNING'] },
      },
      { sort: { startedAt: -1 } }
    )
  }

  async findActiveJob(
    tenantId: string,
    storeId: string
  ): Promise<StoreSyncJobDoc | null> {
    const disconnect = await this.findActiveDisconnect(tenantId, storeId)
    if (disconnect) {
      return disconnect
    }
    return this.findActiveReconcile(tenantId, storeId)
  }

  async findActiveReconcile(
    tenantId: string,
    storeId: string
  ): Promise<StoreSyncJobDoc | null> {
    const backfill = await this.findActiveBackfill(tenantId, storeId)
    if (backfill) {
      return backfill
    }
    return this.collection().findOne(
      {
        tenantId,
        storeId,
        phase: 'INCREMENTAL',
        status: { $in: ['PENDING', 'RUNNING'] },
      },
      { sort: { startedAt: -1 } }
    )
  }

  async createDisconnectPending(input: {
    jobId: string
    tenantId: string
    storeId: string
  }): Promise<StoreSyncJobDoc> {
    const now = new Date()
    const resources = initialDisconnectResources().map((resource) => ({
      resource: resource.resource,
      total: resource.total ?? 1,
      completed: 0,
      status: 'PENDING' as SyncStatus,
    }))
    const doc: StoreSyncJobDoc = {
      jobId: input.jobId,
      tenantId: input.tenantId,
      storeId: input.storeId,
      phase: 'DISCONNECT',
      status: 'PENDING',
      percentage: 0,
      resources,
      startedAt: now,
      updatedAt: now,
    }
    await this.collection().insertOne(doc)
    return doc
  }

  async cancelActiveJobsForStore(
    tenantId: string,
    storeId: string,
    reason: string
  ): Promise<void> {
    await this.collection().updateMany(
      {
        tenantId,
        storeId,
        status: { $in: ['PENDING', 'RUNNING'] },
      },
      {
        $set: {
          status: 'FAILED',
          errorMessage: reason,
          updatedAt: new Date(),
        },
      }
    )
  }

  async supersedeActiveIncrementalJobs(
    tenantId: string,
    storeId: string,
    reason: string
  ): Promise<void> {
    await this.collection().updateMany(
      {
        tenantId,
        storeId,
        phase: 'INCREMENTAL',
        status: { $in: ['PENDING', 'RUNNING'] },
      },
      {
        $set: {
          status: 'FAILED',
          errorMessage: reason,
          updatedAt: new Date(),
        },
      }
    )
  }

  async findLatestFailedJob(
    tenantId: string,
    storeId: string
  ): Promise<StoreSyncJobDoc | null> {
    return this.collection().findOne(
      {
        tenantId,
        storeId,
        phase: { $in: ['BACKFILL', 'DISCONNECT'] },
        status: 'FAILED',
      },
      { sort: { updatedAt: -1 } }
    )
  }

  async findLatestBackfillJob(
    tenantId: string,
    storeId: string
  ): Promise<StoreSyncJobDoc | null> {
    return this.collection().findOne(
      {
        tenantId,
        storeId,
        phase: 'BACKFILL',
      },
      { sort: { updatedAt: -1 } }
    )
  }

  async findLatestJobForStore(
    tenantId: string,
    storeId: string
  ): Promise<StoreSyncJobDoc | null> {
    return this.collection().findOne(
      { tenantId, storeId },
      { sort: { updatedAt: -1 } }
    )
  }

  async findLatestCompleteJob(
    tenantId: string,
    storeId: string,
    options?: { sinceUpdatedAt?: Date }
  ): Promise<StoreSyncJobDoc | null> {
    const filter: Record<string, unknown> = { tenantId, storeId, status: 'COMPLETE' }
    if (options?.sinceUpdatedAt) {
      filter.updatedAt = { $gt: options.sinceUpdatedAt }
    }
    return this.collection().findOne(filter, { sort: { updatedAt: -1 } })
  }

  async upsertProgress(input: {
    jobId: string
    tenantId: string
    storeId: string
    phase: SyncPhase
    status: SyncStatus
    resources: ResourceProgressDoc[]
    months?: MonthSyncProgressDoc[]
    percentageOverride?: number
    errorMessage?: string | null
  }): Promise<StoreSyncJobDoc> {
    const percentage =
      input.percentageOverride !== undefined
        ? input.percentageOverride
        : computePercentage(input.resources, input.phase)
    const now = new Date()
    const setFields: Record<string, unknown> = {
      tenantId: input.tenantId,
      storeId: input.storeId,
      phase: input.phase,
      status: input.status,
      percentage,
      resources: input.resources,
      updatedAt: now,
      errorMessage: input.errorMessage ?? null,
    }
    if (input.months !== undefined) {
      setFields.months = input.months
    }
    const result = await this.collection().findOneAndUpdate(
      { jobId: input.jobId },
      {
        $set: setFields,
        $setOnInsert: {
          jobId: input.jobId,
          startedAt: now,
        },
      },
      { upsert: true, returnDocument: 'after' }
    )
    if (!result) {
      throw new Error(`Failed to upsert StoreSyncJob ${input.jobId}`)
    }
    return result
  }

  async upsertFromProgressEvent(input: {
    jobId: string
    tenantId: string
    storeId: string
    phase: SyncPhase
    status: SyncStatus
    percentage: number
    months: MonthSyncProgressDoc[]
    errorMessage?: string | null
  }): Promise<StoreSyncJobDoc> {
    const existing = await this.findByJobId(input.jobId)
    const resources = existing?.resources ?? []
    const status = mergeStreamProgressStatus(existing?.status, input.status)
    const percentage = mergeStreamProgressPercentage(
      existing?.percentage,
      input.percentage,
      status
    )
    return this.upsertProgress({
      jobId: input.jobId,
      tenantId: input.tenantId,
      storeId: input.storeId,
      phase: input.phase,
      status,
      resources,
      months: input.months,
      percentageOverride: percentage,
      errorMessage: input.errorMessage,
    })
  }
}

export function toGraphqlStoreSyncJob(doc: StoreSyncJobDoc) {
  return {
    jobId: doc.jobId,
    tenantId: doc.tenantId,
    storeId: doc.storeId,
    phase: doc.phase,
    status: doc.status,
    percentage: doc.percentage,
    resources: doc.resources.map((resource) => ({
      resource: resource.resource,
      total: resource.total ?? null,
      completed: resource.completed,
      status: resource.status,
      errorMessage: resource.errorMessage ?? null,
    })),
    startedAt: doc.startedAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
    errorMessage: doc.errorMessage ?? null,
  }
}

export function toGraphqlMonthSyncProgress(month: MonthSyncProgressDoc) {
  return {
    monthKey: month.monthKey,
    label: month.label,
    dataInicio: month.dataInicio,
    dataFim: month.dataFim,
    sales: month.sales,
    saleItems: month.saleItems,
    saleItemsCompleted: month.saleItemsCompleted,
    saleItemsTotal: month.saleItemsTotal,
    status: month.status,
  }
}

export function toGraphqlStoreLoadingStatus(doc: StoreSyncJobDoc | null, storeId: string) {
  if (!doc) {
    return {
      storeId,
      jobId: null,
      phase: null,
      status: null,
      overallPercentage: 0,
      months: [],
      updatedAt: new Date().toISOString(),
    }
  }
  return {
    storeId: doc.storeId,
    jobId: doc.jobId,
    phase: doc.phase,
    status: doc.status,
    overallPercentage: doc.percentage,
    months: (doc.months ?? []).map(toGraphqlMonthSyncProgress),
    updatedAt: doc.updatedAt.toISOString(),
  }
}

export function monthPayloadToDoc(
  month: {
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
): MonthSyncProgressDoc {
  return {
    monthKey: month.monthKey,
    label: month.label,
    dataInicio: month.dataInicio,
    dataFim: month.dataFim,
    sales: month.sales,
    saleItems: month.saleItems,
    saleItemsCompleted: month.saleItemsCompleted,
    saleItemsTotal: month.saleItemsTotal,
    status: month.status as SyncStatus,
  }
}

export function mergeResourceProgress(
  existing: ResourceProgressDoc[],
  updates: ResourceProgressLike[]
): ResourceProgressDoc[] {
  const byName = new Map(existing.map((resource) => [resource.resource, { ...resource }]))
  for (const update of updates) {
    const current = byName.get(update.resource) ?? {
      resource: update.resource,
      total: update.total ?? 1,
      completed: 0,
      status: 'PENDING' as SyncStatus,
    }
    if (update.total !== undefined && update.total !== null) {
      current.total = update.total
    }
    if (update.completed !== undefined) {
      current.completed = update.completed
    }
    byName.set(update.resource, current)
  }
  return Array.from(byName.values())
}
