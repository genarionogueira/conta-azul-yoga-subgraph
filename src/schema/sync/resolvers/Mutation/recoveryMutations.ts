import { randomUUID } from 'node:crypto'
import type { AppContext } from '../../../../context.js'
import { requireStoreAccess } from '../../../../lib/auth/store-access.js'
import { requireTenant } from '../../../../lib/auth/tenant-context.js'
import { isWorkerAuth, requireWorkerAuth } from '../../../../lib/auth/worker-auth.js'
import { createRedisClient } from '../../../../lib/redis/create-redis-client.js'
import { findSalesMissingSaleItems } from '../../../../lib/sale-sync/find-sales-missing-items.js'
import { readFailedMonthWindows } from '../../../../lib/sync/failed-months.js'
import {
  startRecoverFailedMonthsWorkflow,
  startRecoverMissingSaleItemsWorkflow,
} from '../../../../lib/temporal/client.js'

let sharedRedis: ReturnType<typeof createRedisClient> | null = null

function getSharedRedis() {
  if (!sharedRedis) {
    sharedRedis = createRedisClient()
  }
  return sharedRedis
}

export async function recoverMissingSaleItems(
  _parent: unknown,
  args: { input: { storeId: string; tenantId?: string | null; monthKey?: string | null } },
  context: AppContext
) {
  const storeId = args.input.storeId
  let tenantId: string

  if (isWorkerAuth(context.authClaims)) {
    requireWorkerAuth(context)
    if (!args.input.tenantId) {
      throw new Error('tenantId is required for worker recoverMissingSaleItems')
    }
    tenantId = args.input.tenantId
  } else {
    await requireStoreAccess(context, storeId)
    tenantId = requireTenant(context)
  }

  const saleIds = await findSalesMissingSaleItems(
    tenantId,
    storeId,
    args.input.monthKey ?? null
  )
  const jobId = randomUUID()
  const startedWorkflowId = await startRecoverMissingSaleItemsWorkflow({
    tenantId,
    storeId,
    jobId,
    saleIds,
    trigger: 'recover-missing-sale-items',
  })
  return {
    startedWorkflowId,
    missingSaleIdsCount: saleIds.length,
  }
}

export async function recoverFailedMonths(
  _parent: unknown,
  args: { input: { storeId: string; tenantId: string; jobId: string } },
  context: AppContext
) {
  requireWorkerAuth(context)
  const { storeId, tenantId, jobId } = args.input
  if (!tenantId) {
    throw new Error('tenantId is required for worker recoverFailedMonths')
  }
  if (!jobId) {
    throw new Error('jobId is required for worker recoverFailedMonths')
  }

  const failedWindows = await readFailedMonthWindows(getSharedRedis(), jobId)
  const startedWorkflowId = await startRecoverFailedMonthsWorkflow({
    tenantId,
    storeId,
    jobId,
    failedWindows,
    trigger: 'recover-failed-months',
  })
  return {
    startedWorkflowId,
    failedMonthsCount: failedWindows.length,
  }
}
