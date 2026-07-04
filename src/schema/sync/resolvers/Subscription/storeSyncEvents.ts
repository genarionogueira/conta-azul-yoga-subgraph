import { GraphQLError } from 'graphql'
import type { AppContext } from '../../../../context.js'
import { applyStoreAccessFloor } from '../../../../lib/auth/store-access.js'
import { requireTenant, WORKER_CONTEXT_TENANT_ID } from '../../../../lib/auth/tenant-context.js'
import { isWorkerAuth } from '../../../../lib/auth/worker-auth.js'
import type { BoolExp } from '../../../../lib/filter/types.js'
import { subscribeStoreSyncEvents } from '../../../../lib/sync/store-sync-event-subscription-bridge.js'

export async function storeSyncEventsSubscription(
  _parent: unknown,
  args: { where?: BoolExp | null },
  context: AppContext
) {
  if (isWorkerAuth(context.authClaims) || context.tenantId === WORKER_CONTEXT_TENANT_ID) {
    throw new GraphQLError('Forbidden: user authentication required for subscriptions')
  }
  const tenantId = requireTenant(context)
  const where = await applyStoreAccessFloor(context, args.where ?? null)
  return subscribeStoreSyncEvents(tenantId, where)
}

export const storeSyncEventsSubscriptionResolve = (event: unknown) => event
