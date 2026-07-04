import { GraphQLError } from 'graphql'
import type { AppContext } from '../../../../context.js'
import { requireTenant, WORKER_CONTEXT_TENANT_ID } from '../../../../lib/auth/tenant-context.js'
import { isWorkerAuth } from '../../../../lib/auth/worker-auth.js'
import { listStoreSyncProcesses } from '../../../../lib/sync/resolve-store-sync-process.js'

export async function loadingStatus(
  _parent: unknown,
  _args: unknown,
  context: AppContext
) {
  if (isWorkerAuth(context.authClaims) || context.tenantId === WORKER_CONTEXT_TENANT_ID) {
    throw new GraphQLError('Forbidden: user authentication required for loadingStatus')
  }
  const tenantId = requireTenant(context)
  const processes = await listStoreSyncProcesses(tenantId, context)
  return processes.map((process) => ({
    storeId: process.storeId,
    jobId: process.jobId,
    phase: process.phase,
    status: process.status,
    overallPercentage: process.percentage ?? 0,
    months: process.months,
    updatedAt: process.updatedAt,
  }))
}
