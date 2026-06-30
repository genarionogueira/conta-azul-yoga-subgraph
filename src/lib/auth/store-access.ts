import { GraphQLError } from 'graphql'
import type { AppContext } from '../../context.js'
import { connectionRepository } from '../credentials/index.js'
import { extractStoreIdsFromWhere } from '../diagnostics/extract-store-ids.js'
import type { BoolExp } from '../filter/types.js'
import { isWorkerAuth } from './worker-auth.js'
import { requireTenant } from './tenant-context.js'

export async function requireStoreAccess(
  context: AppContext | undefined,
  storeId: string
): Promise<void> {
  if (isWorkerAuth(context?.authClaims)) return

  const tenantId = requireTenant(context)
  const connection = await connectionRepository.findActiveByStoreId(tenantId, storeId)
  if (!connection) {
    throw new GraphQLError('Forbidden: store not accessible')
  }
}

export async function listOwnedStoreIds(context: AppContext | undefined): Promise<string[]> {
  const tenantId = requireTenant(context)
  const connections = await connectionRepository.listByTenant(tenantId)
  return connections
    .filter((connection) => connection.status === 'ACTIVE')
    .map((connection) => connection.storeId)
    .sort()
}

export async function applyStoreAccessFloor(
  context: AppContext | undefined,
  where: BoolExp | null | undefined
): Promise<BoolExp | null | undefined> {
  if (isWorkerAuth(context?.authClaims)) return where

  const requestedStoreIds = extractStoreIdsFromWhere(where ?? null)
  for (const storeId of requestedStoreIds) {
    await requireStoreAccess(context, storeId)
  }

  if (requestedStoreIds.length > 0) {
    return where
  }

  const ownedStoreIds = await listOwnedStoreIds(context)
  const floor: BoolExp =
    ownedStoreIds.length > 0
      ? { storeId: { _in: ownedStoreIds } }
      : { storeId: { _in: [] } }

  if (!where || Object.keys(where).length === 0) {
    return floor
  }

  return { _and: [where, floor] }
}
