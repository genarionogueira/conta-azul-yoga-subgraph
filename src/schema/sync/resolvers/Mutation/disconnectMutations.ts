import type { AppContext } from '../../../../context.js'
import { requireWorkerAuth } from '../../../../lib/auth/worker-auth.js'
import {
  connectionRepository,
  tenantTokenStore,
} from '../../../../lib/credentials/index.js'
import { emitConnectionByConnectionId } from '../../../../lib/credentials/connection-events/emit.js'
import { createRedisClient } from '../../../../lib/redis/create-redis-client.js'
import { cleanupStoreDisconnectMetadata } from '../../../../lib/sync/disconnect-store-data.js'

const sharedRedis = createRedisClient(process.env.REDIS_URL, 'command')

export async function cleanupStoreDisconnectMetadataMutation(
  _parent: unknown,
  args: { tenantId: string; storeId: string; jobId: string },
  context: AppContext
) {
  requireWorkerAuth(context)
  await cleanupStoreDisconnectMetadata(
    sharedRedis,
    args.tenantId,
    args.storeId,
    args.jobId
  )
  return { ok: true }
}

export async function finalizeStoreDisconnect(
  _parent: unknown,
  args: { tenantId: string; storeId: string; connectionId?: string },
  context: AppContext
) {
  requireWorkerAuth(context)
  const conn =
    args.connectionId != null
      ? await connectionRepository.findByConnectionId(args.tenantId, args.connectionId)
      : await connectionRepository.findActiveByStoreId(args.tenantId, args.storeId)

  if (!conn) {
    return { success: false }
  }

  const storeId = conn.storeId || args.storeId
  await tenantTokenStore.deleteConnection(args.tenantId, conn.connectionId, storeId)
  await connectionRepository.softDisconnect(args.tenantId, conn.connectionId)
  await emitConnectionByConnectionId(
    { connectionRepository, tokenStore: tenantTokenStore },
    args.tenantId,
    conn.connectionId
  )
  return { success: true }
}
