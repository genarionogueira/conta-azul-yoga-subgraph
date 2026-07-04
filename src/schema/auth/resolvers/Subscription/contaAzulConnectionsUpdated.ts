import { GraphQLError } from 'graphql'
import type { AppContext } from '../../../../context.js'
import { requireTenant, WORKER_CONTEXT_TENANT_ID } from '../../../../lib/auth/tenant-context.js'
import { isWorkerAuth } from '../../../../lib/auth/worker-auth.js'
import { subscribeConnectionEvents } from '../../../../lib/credentials/connection-events/subscription-bridge.js'
import type { ConnectionEventRecord } from '../../../../lib/credentials/connection-events/types.js'

function mapConnectionEvent(event: ConnectionEventRecord) {
  return {
    connectionId: event.connectionId,
    storeId: event.storeId,
    name: event.name,
    status: event.status,
    isConnected: event.isConnected,
    connectedAt: event.connectedAt,
    disconnectedAt: event.disconnectedAt,
  }
}

export function contaAzulConnectionsUpdatedSubscription(
  _parent: unknown,
  _args: unknown,
  context: AppContext
) {
  if (isWorkerAuth(context.authClaims) || context.tenantId === WORKER_CONTEXT_TENANT_ID) {
    throw new GraphQLError('Forbidden: user authentication required for subscriptions')
  }
  const tenantId = requireTenant(context)
  return subscribeConnectionEvents(tenantId)
}

export const contaAzulConnectionsUpdatedSubscriptionResolve = mapConnectionEvent
