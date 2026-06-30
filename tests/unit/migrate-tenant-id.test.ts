import { describe, expect, it } from 'vitest'
import {
  COLLECTIONS_WITH_TENANT_ID,
  isDryRun,
  rewriteRedisKey,
  validateMigrationTenants,
} from '../../src/lib/migration/tenant-id.js'

describe('rewriteRedisKey', () => {
  it('GivenDevTenantKeys_WhenRewriting_ThenTargetPrefix', () => {
    expect(
      rewriteRedisKey('dev-tenant', '378278744818778119', 'conta_azul:token:dev-tenant:conn-1')
    ).toBe('conta_azul:token:378278744818778119:conn-1')
    expect(
      rewriteRedisKey(
        'dev-tenant',
        '378278744818778119',
        'conta_azul:store_link:dev-tenant:store-2'
      )
    ).toBe('conta_azul:store_link:378278744818778119:store-2')
    expect(
      rewriteRedisKey('dev-tenant', '378278744818778119', 'conta_azul:connected_stores:dev-tenant')
    ).toBe('conta_azul:connected_stores:378278744818778119')
  })

  it('GivenUnrelatedKey_WhenRewriting_ThenReturnsNull', () => {
    expect(rewriteRedisKey('dev-tenant', 'org-1', 'other:key')).toBeNull()
  })

  it('GivenSameTenant_WhenRewriting_ThenReturnsNull', () => {
    expect(rewriteRedisKey('dev-tenant', 'dev-tenant', 'conta_azul:token:dev-tenant:x')).toBeNull()
  })
})

describe('validateMigrationTenants', () => {
  it('GivenMissingTarget_WhenValidating_ThenReturnsError', () => {
    expect(validateMigrationTenants('dev-tenant', undefined)).toEqual({
      error: 'SOURCE_TENANT and TARGET_TENANT are required',
    })
  })

  it('GivenSameSourceAndTarget_WhenValidating_ThenReturnsError', () => {
    expect(validateMigrationTenants('dev-tenant', 'dev-tenant')).toEqual({
      error: 'SOURCE_TENANT and TARGET_TENANT must differ',
    })
  })

  it('GivenValidTenants_WhenValidating_ThenReturnsParsedValues', () => {
    expect(validateMigrationTenants(' dev-tenant ', ' org-1 ')).toEqual({
      sourceTenant: 'dev-tenant',
      targetTenant: 'org-1',
    })
  })
})

describe('isDryRun', () => {
  it('GivenDryRunFalse_WhenChecking_ThenReturnsFalse', () => {
    expect(isDryRun('false')).toBe(false)
  })

  it('GivenUnsetDryRun_WhenChecking_ThenDefaultsTrue', () => {
    expect(isDryRun(undefined)).toBe(true)
  })
})

describe('collectionsToMigrate', () => {
  it('GivenCollectionsList_WhenChecking_ThenIncludesConnectionsAndSales', () => {
    expect(COLLECTIONS_WITH_TENANT_ID).toContain('conta_azul_connections')
    expect(COLLECTIONS_WITH_TENANT_ID).toContain('sales')
    expect(COLLECTIONS_WITH_TENANT_ID).toContain('conta_azul_categories')
  })
})
