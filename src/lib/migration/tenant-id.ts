export const COLLECTIONS_WITH_TENANT_ID = [
  'conta_azul_connections',
  'sales',
  'conta_azul_categories',
  'sale_items',
  'vendedores',
  'store_sync_jobs',
] as const

export type TenantCollection = (typeof COLLECTIONS_WITH_TENANT_ID)[number]

const REDIS_KEY_PREFIX = 'conta_azul:'

export function rewriteRedisKey(
  sourceTenant: string,
  targetTenant: string,
  key: string
): string | null {
  if (sourceTenant === targetTenant) {
    return null
  }

  const tokenPrefix = `${REDIS_KEY_PREFIX}token:${sourceTenant}:`
  if (key.startsWith(tokenPrefix)) {
    return key.replace(tokenPrefix, `${REDIS_KEY_PREFIX}token:${targetTenant}:`)
  }

  const storeLinkPrefix = `${REDIS_KEY_PREFIX}store_link:${sourceTenant}:`
  if (key.startsWith(storeLinkPrefix)) {
    return key.replace(storeLinkPrefix, `${REDIS_KEY_PREFIX}store_link:${targetTenant}:`)
  }

  const connectedStoresKey = `${REDIS_KEY_PREFIX}connected_stores:${sourceTenant}`
  if (key === connectedStoresKey) {
    return `${REDIS_KEY_PREFIX}connected_stores:${targetTenant}`
  }

  return null
}

export function validateMigrationTenants(
  sourceTenant: string | undefined,
  targetTenant: string | undefined
): { sourceTenant: string; targetTenant: string } | { error: string } {
  const source = sourceTenant?.trim()
  const target = targetTenant?.trim()

  if (!source || !target) {
    return { error: 'SOURCE_TENANT and TARGET_TENANT are required' }
  }
  if (source === target) {
    return { error: 'SOURCE_TENANT and TARGET_TENANT must differ' }
  }

  return { sourceTenant: source, targetTenant: target }
}

export function isDryRun(envValue: string | undefined): boolean {
  return envValue?.trim().toLowerCase() !== 'false'
}
