import type { AppContext } from '../../../../context.js'
import { requireWorkerAuth } from '../../../../lib/auth/worker-auth.js'
import { categorySyncService } from '../../../../lib/category-sync/index.js'
import { mapRateLimitError } from '../../../../lib/conta-azul-api/map-rate-limit-error.js'
import { createRedisClient } from '../../../../lib/redis/create-redis-client.js'
import { enqueueStoreReconcileJob, isStoreDisconnectInProgress } from '../../../../lib/sync/store-sync-job-service.js'
import { saleSyncService } from '../../../../lib/sale-sync/index.js'
import { saleItemSyncService } from '../../../../lib/sale-item-sync/index.js'
import {
  listConnectedStoreIdsForTenant,
  listTenantIds,
} from '../../../../lib/category-sync/tenant-discovery.js'

const sharedRedis = createRedisClient(process.env.REDIS_URL, 'command')

function tenantDiscoveryMode(): string {
  return process.env.TENANT_DISCOVERY_MODE?.trim() || 'scan'
}

function defaultDevTenantId(): string {
  return process.env.DEFAULT_DEV_TENANT_ID?.trim() || 'dev-tenant'
}

export async function syncConnectedStores(
  _parent: unknown,
  _args: unknown,
  context: AppContext
) {
  requireWorkerAuth(context)
  const tenantIds = await listTenantIds(
    sharedRedis,
    tenantDiscoveryMode(),
    defaultDevTenantId()
  )
  const stores: Array<{ tenantId: string; storeId: string }> = []
  for (const tenantId of tenantIds) {
    const storeIds = await listConnectedStoreIdsForTenant(
      sharedRedis,
      tenantId,
      defaultDevTenantId()
    )
    for (const storeId of storeIds) {
      if (await isStoreDisconnectInProgress(tenantId, storeId)) {
        continue
      }
      stores.push({ tenantId, storeId })
    }
  }
  return stores
}

export async function syncCategories(
  _parent: unknown,
  args: { tenantId: string; storeId: string; trigger?: string | null },
  context: AppContext
) {
  requireWorkerAuth(context)
  try {
    const result = await categorySyncService.syncStore(
      args.tenantId,
      args.storeId,
      args.trigger ?? 'worker'
    )
    return {
      storeId: result.storeId,
      synced: result.synced,
      deleted: result.deleted,
      errors: result.errors,
    }
  } catch (err) {
    mapRateLimitError(err)
  }
}

export async function syncSales(
  _parent: unknown,
  args: {
    tenantId: string
    storeId: string
    trigger?: string | null
    salesDepth?: 'TODAY' | 'DEEP' | 'WINDOW' | null
    dataInicio?: string | null
    dataFim?: string | null
  },
  context: AppContext
) {
  requireWorkerAuth(context)
  try {
    const result = await saleSyncService.syncSales(
      args.tenantId,
      args.storeId,
      args.trigger ?? 'worker',
      {
        salesDepth: args.salesDepth ?? 'DEEP',
        dataInicio: args.dataInicio,
        dataFim: args.dataFim,
      }
    )
    return {
      storeId: result.storeId,
      synced: result.synced,
      deleted: result.deleted,
      errors: result.errors,
      changedSaleIds: result.changedSaleIds,
    }
  } catch (err) {
    mapRateLimitError(err)
  }
}

export async function syncSaleItems(
  _parent: unknown,
  args: {
    tenantId: string
    storeId: string
    saleId: string
    trigger?: string | null
  },
  context: AppContext
) {
  requireWorkerAuth(context)
  try {
    const result = await saleItemSyncService.syncSaleItemsForSale(
      args.tenantId,
      args.storeId,
      args.saleId,
      args.trigger ?? 'worker'
    )
    return {
      storeId: result.storeId,
      saleId: result.saleId,
      synced: result.synced,
      deleted: result.deleted,
      errors: result.errors,
    }
  } catch (err) {
    mapRateLimitError(err)
  }
}

export async function enqueueReconcileStore(
  _parent: unknown,
  args: {
    tenantId: string
    storeId: string
    trigger?: string | null
    mode?: 'BACKFILL' | 'INCREMENTAL' | null
    incrementalDepth?: 'FAST' | 'DEEP' | 'FULL' | null
  },
  context: AppContext
) {
  requireWorkerAuth(context)
  const result = await enqueueStoreReconcileJob(sharedRedis, {
    tenantId: args.tenantId,
    storeId: args.storeId,
    trigger: args.trigger ?? 'manual',
    mode: args.mode ?? 'INCREMENTAL',
    incrementalDepth: args.incrementalDepth,
  })
  return { enqueued: result.enqueued, jobId: result.jobId }
}
