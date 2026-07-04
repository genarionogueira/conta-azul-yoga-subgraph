import type { JWTPayload } from 'jose'
import type { YogaInitialContext } from 'graphql-yoga'
import { createContaAzulClient, type ContaAzulClient } from './lib/conta-azul-client.js'
import { getRequestAuthClaims } from './lib/auth/request-auth-store.js'
import { resolveTenantId } from './lib/auth/tenant-context.js'
import { loadAuthSettings } from './lib/auth/settings.js'
import { connectionService, tenantTokenStore } from './lib/credentials/index.js'
import { extractStoreId } from './lib/extract-store-id.js'
import { extractUserContext } from './lib/auth/user-context.js'
import { TenantTokenStore, type ContaAzulToken } from './lib/token-resolver.js'
import type { SaleValorTotalBatcher } from './lib/sales/sale-valor-total-batcher.js'

export interface AppContext {
  tenantId: string
  authClaims?: JWTPayload
  userId?: string
  roles: string[]
  storeId: string | undefined
  contaAzulClient: ContaAzulClient | undefined
  saleValorTotalBatcher?: SaleValorTotalBatcher
}

export function getTokenStore(): TenantTokenStore {
  return tenantTokenStore
}

/** @deprecated Use getTokenStore() */
export function getTokenResolver(): TenantTokenStore {
  return tenantTokenStore
}

export async function listConnectedStoreIds(tenantId: string): Promise<string[]> {
  return connectionService.listConnectedStoreIds(tenantId)
}

export async function getContaAzulClientForStore(
  tenantId: string,
  storeId: string
): Promise<ContaAzulClient | undefined> {
  return connectionService.getClientForStore(tenantId, storeId)
}

export async function buildContext(_initial: YogaInitialContext): Promise<AppContext> {
  const authClaims = getRequestAuthClaims()
  const authSettings = loadAuthSettings()
  const tenantId = resolveTenantId(authClaims, authSettings.jwtRequired)
  const storeId = extractStoreId(_initial.request)
  const userContext = extractUserContext(authClaims)

  const contaAzulClient =
    storeId !== undefined
      ? await getContaAzulClientForStore(tenantId, storeId)
      : undefined

  return {
    tenantId,
    authClaims,
    userId: userContext.userId,
    roles: userContext.roles,
    storeId,
    contaAzulClient,
  }
}

export type { ContaAzulToken }
