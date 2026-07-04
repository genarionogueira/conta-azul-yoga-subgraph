import { GraphQLError } from 'graphql'
import type { AppContext } from '../../../../context.js'
import { requireTenant, WORKER_CONTEXT_TENANT_ID } from '../../../../lib/auth/tenant-context.js'
import { isWorkerAuth } from '../../../../lib/auth/worker-auth.js'
import { subscribeStoreSyncProcess } from '../../../../lib/sync/store-sync-process-subscription-bridge.js'

export async function storeSyncProcessSubscription(
  _parent: unknown,
  args: { storeId: string },
  context: AppContext
) {
  if (isWorkerAuth(context.authClaims) || context.tenantId === WORKER_CONTEXT_TENANT_ID) {
    throw new GraphQLError('Forbidden: user authentication required for subscriptions')
  }
  const tenantId = requireTenant(context)
  return subscribeStoreSyncProcess(tenantId, args.storeId)
}

export const storeSyncProcessSubscriptionResolve = (event: unknown) => event
