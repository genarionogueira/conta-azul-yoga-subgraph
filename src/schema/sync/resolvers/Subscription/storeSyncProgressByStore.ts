import { GraphQLError } from 'graphql'
import type { AppContext } from '../../../../context.js'
import { requireTenant, WORKER_CONTEXT_TENANT_ID } from '../../../../lib/auth/tenant-context.js'
import { isWorkerAuth } from '../../../../lib/auth/worker-auth.js'
import { getDb } from '../../../../lib/mongo/connection.js'
import { subscribeStoreSyncProgressByStore } from '../../../../lib/sync/store-sync-job-buffer.js'
import { StoreSyncJobRepository } from '../../../../lib/sync/store-sync-job-repository.js'

export async function storeSyncProgressByStoreSubscription(
  _parent: unknown,
  args: { storeId: string },
  context: AppContext
) {
  if (isWorkerAuth(context.authClaims) || context.tenantId === WORKER_CONTEXT_TENANT_ID) {
    throw new GraphQLError('Forbidden: user authentication required for subscriptions')
  }
  const tenantId = requireTenant(context)
  const repo = new StoreSyncJobRepository(getDb)
  const activeJob = await repo.findActiveJob(tenantId, args.storeId)
  return filterStoreSyncProgressStream(
    subscribeStoreSyncProgressByStore(tenantId, args.storeId, activeJob?.jobId),
    tenantId,
    args.storeId
  )
}

export const storeSyncProgressByStoreSubscriptionResolve = (event: unknown) => event

async function* filterStoreSyncProgressStream(
  stream: AsyncIterable<Record<string, unknown>>,
  tenantId: string,
  storeId: string
): AsyncGenerator<Record<string, unknown>> {
  for await (const event of stream) {
    if (event.tenantId === tenantId && event.storeId === storeId) {
      yield event
    }
  }
}
