import type { ConnectionRepository } from '../../connections/connection-repository.js'
import { resolveStoreId } from '../../connections/types.js'
import type { TenantTokenStore } from '../tenant-token-store.js'
import {
  publishConnectionRemoved,
  publishConnectionUpdated,
} from './index.js'

export async function emitConnectionSnapshot(
  deps: {
    connectionRepository: ConnectionRepository
    tokenStore: TenantTokenStore
  },
  tenantId: string,
  storeId: string,
  removed = false
): Promise<void> {
  const doc = await deps.connectionRepository.findOne(tenantId, storeId)
  if (!doc) {
    if (removed) {
      publishConnectionRemoved(tenantId, {
        connectionId: storeId,
        storeId,
        name: '',
        status: 'DISCONNECTED',
        connectedAt: null,
        disconnectedAt: new Date().toISOString(),
        isConnected: false,
      })
    }
    return
  }

  const resolvedStoreId = resolveStoreId(doc)
  const token =
    doc.status === 'ACTIVE'
      ? await deps.tokenStore.getToken(tenantId, resolvedStoreId)
      : null

  const snapshot = {
    connectionId: doc.connectionId,
    storeId: resolvedStoreId,
    name: doc.name,
    status: doc.status,
    connectedAt: doc.connectedAt?.toISOString() ?? null,
    disconnectedAt: doc.disconnectedAt?.toISOString() ?? null,
    isConnected: doc.status === 'ACTIVE' && token !== null,
  }

  if (removed) {
    publishConnectionRemoved(tenantId, snapshot)
    return
  }

  publishConnectionUpdated(tenantId, snapshot)
}

export async function emitConnectionByConnectionId(
  deps: {
    connectionRepository: ConnectionRepository
    tokenStore: TenantTokenStore
  },
  tenantId: string,
  connectionId: string,
  removed = false
): Promise<void> {
  const doc = await deps.connectionRepository.findByConnectionId(tenantId, connectionId)
  if (!doc) {
    return
  }
  await emitConnectionSnapshot(deps, tenantId, resolveStoreId(doc), removed)
}
