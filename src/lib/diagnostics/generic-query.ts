import type { Db } from 'mongodb'
import type { ConnectionRepository } from '../connections/connection-repository.js'
import type { BoolExp } from '../filter/types.js'
import type { EntityDef } from '../entity/types.js'
import { MongoRepository } from '../mongo/repository.js'
import type { TenantTokenStore } from '../credentials/tenant-token-store.js'
import { resolveConnectionCandidates } from './connection-candidates.js'
import { extractStoreIdsFromWhere } from './extract-store-ids.js'
import {
  CategoryQueryDiagnosticCode,
  type CategoryQueryDiagnostic,
} from './types.js'

function redisUnavailableDiagnostic(): CategoryQueryDiagnostic {
  return {
    code: CategoryQueryDiagnosticCode.REDIS_UNAVAILABLE,
    message: 'Cannot reach the OAuth token store (Redis).',
    hint: 'Verify REDIS_URL points to the yoga subgraph Redis instance.',
    storeId: null,
  }
}

function noConnectedStoresDiagnostic(syncMutationName: string): CategoryQueryDiagnostic {
  return {
    code: CategoryQueryDiagnosticCode.NO_CONNECTED_STORES,
    message: 'No Conta Azul stores are connected.',
    hint: `Run setupConnection OAuth flow for a store, then ${syncMutationName}.`,
    storeId: null,
  }
}

function tokenMissingDiagnostic(
  storeId: string,
  syncMutationName: string
): CategoryQueryDiagnostic {
  return {
    code: CategoryQueryDiagnosticCode.TOKEN_MISSING,
    message: `Store "${storeId}" is registered but has no OAuth token.`,
    hint: `Re-authorize store "${storeId}" via setupConnection, then run: mutation { ${syncMutationName}(storeId: "${storeId}") { syncedCount status errorMessage } }`,
    storeId,
  }
}

function storeNotConnectedDiagnostic(storeId: string): CategoryQueryDiagnostic {
  return {
    code: CategoryQueryDiagnosticCode.STORE_NOT_CONNECTED,
    message: `Store "${storeId}" is not connected to Conta Azul.`,
    hint: `Connect store "${storeId}" via authorizationUrl + setupConnection, then sync data.`,
    storeId,
  }
}

function dataNotSyncedDiagnostic(
  storeId: string,
  syncMutationName: string
): CategoryQueryDiagnostic {
  return {
    code: CategoryQueryDiagnosticCode.DATA_NOT_SYNCED,
    message: `Store "${storeId}" has a token but no data in the local cache.`,
    hint: `mutation { ${syncMutationName}(storeId: "${storeId}") { syncedCount status errorMessage } }`,
    storeId,
  }
}

async function diagnoseSingleStore(
  tenantId: string,
  storeId: string,
  tokenStore: TenantTokenStore,
  connectionRepository: ConnectionRepository,
  repo: MongoRepository<{ storeId: string; tenantId?: string }>,
  syncMutationName: string
): Promise<CategoryQueryDiagnostic | null> {
  const token = await tokenStore.getToken(tenantId, storeId)
  const mongoActive = await connectionRepository.findActiveByStoreId(tenantId, storeId)
  const registered =
    (await tokenStore.isStoreRegistered(tenantId, storeId)) || mongoActive !== null

  if (!token) {
    if (registered) {
      return tokenMissingDiagnostic(storeId, syncMutationName)
    }
    return storeNotConnectedDiagnostic(storeId)
  }

  const mongoCount = await repo.count({
    _and: [{ storeId: { _eq: storeId } }, { tenantId: { _eq: tenantId } }],
  })
  if (mongoCount === 0) {
    return dataNotSyncedDiagnostic(storeId, syncMutationName)
  }

  return null
}

async function listActiveMongoStoreIds(
  connectionRepository: ConnectionRepository,
  tenantId: string
): Promise<string[]> {
  const connections = await connectionRepository.listByTenant(tenantId)
  return connections
    .filter((connection) => connection.status === 'ACTIVE')
    .map((connection) => connection.storeId)
    .sort()
}

export async function diagnoseEntityQuery(args: {
  entity: EntityDef
  tenantId: string
  where?: BoolExp | null
  tokenStore: TenantTokenStore
  connectionRepository: ConnectionRepository
  db: Db
  syncMutationName: string
}): Promise<CategoryQueryDiagnostic[]> {
  const { entity, tenantId, where, tokenStore, connectionRepository, db, syncMutationName } = args

  try {
    await tokenStore.ping()
  } catch {
    return [redisUnavailableDiagnostic()]
  }

  const repo = new MongoRepository<{ storeId: string; tenantId?: string }>(
    db.collection(entity.mongo.collection)
  )
  const storeIds = extractStoreIdsFromWhere(where)

  if (storeIds.length === 0) {
    const mongoStoreIds = await listActiveMongoStoreIds(connectionRepository, tenantId)
    const redisStoreIds = await tokenStore.listRegisteredStoreIds(tenantId)
    const candidates = resolveConnectionCandidates(mongoStoreIds, redisStoreIds)

    if (candidates.length === 0) {
      return [noConnectedStoresDiagnostic(syncMutationName)]
    }

    const diagnostics: CategoryQueryDiagnostic[] = []
    for (const storeId of candidates) {
      const diagnostic = await diagnoseSingleStore(
        tenantId,
        storeId,
        tokenStore,
        connectionRepository,
        repo,
        syncMutationName
      )
      if (diagnostic) diagnostics.push(diagnostic)
    }
    return diagnostics
  }

  const diagnostics: CategoryQueryDiagnostic[] = []
  for (const storeId of storeIds) {
    const diagnostic = await diagnoseSingleStore(
      tenantId,
      storeId,
      tokenStore,
      connectionRepository,
      repo,
      syncMutationName
    )
    if (diagnostic) diagnostics.push(diagnostic)
  }
  return diagnostics
}
