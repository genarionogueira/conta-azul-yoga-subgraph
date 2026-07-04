import { GraphQLError } from 'graphql'
import type { AppContext } from '../../../../context.js'
import { requireTenant, WORKER_CONTEXT_TENANT_ID } from '../../../../lib/auth/tenant-context.js'
import { isWorkerAuth } from '../../../../lib/auth/worker-auth.js'
import { resolveStoreSyncProcess } from '../../../../lib/sync/resolve-store-sync-process.js'

export async function storeSyncProcess(
  _parent: unknown,
  args: { storeId: string },
  context: AppContext
) {
  if (isWorkerAuth(context.authClaims) || context.tenantId === WORKER_CONTEXT_TENANT_ID) {
    throw new GraphQLError('Forbidden: user authentication required for storeSyncProcess')
  }
  const tenantId = requireTenant(context)
  return resolveStoreSyncProcess(tenantId, args.storeId)
}
