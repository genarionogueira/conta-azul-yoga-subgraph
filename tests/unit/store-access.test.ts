import { GraphQLError } from 'graphql'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { applyStoreAccessFloor, requireStoreAccess } from '../../src/lib/auth/store-access.js'
import { WORKER_JWT_SUBJECT } from '../../src/lib/auth/worker-auth.js'
import { createTestContext, TEST_TENANT_ID } from '../helpers/test-context.js'

const findActiveByStoreId = vi.fn()
const listByTenant = vi.fn()

vi.mock('../../src/lib/credentials/index.js', () => ({
  connectionRepository: {
    findActiveByStoreId: (...args: unknown[]) => findActiveByStoreId(...args),
    listByTenant: (...args: unknown[]) => listByTenant(...args),
  },
}))

describe('store-access', () => {
  beforeEach(() => {
    findActiveByStoreId.mockReset()
    listByTenant.mockReset()
  })

  it('GivenOwnedStore_WhenRequireStoreAccess_ThenDoesNotThrow', async () => {
    findActiveByStoreId.mockResolvedValue({
      tenantId: TEST_TENANT_ID,
      storeId: 'store-a',
      status: 'ACTIVE',
    })

    await expect(
      requireStoreAccess(createTestContext(), 'store-a')
    ).resolves.toBeUndefined()
    expect(findActiveByStoreId).toHaveBeenCalledWith(TEST_TENANT_ID, 'store-a')
  })

  it('GivenNonOwnedStore_WhenRequireStoreAccess_ThenThrowsForbidden', async () => {
    findActiveByStoreId.mockResolvedValue(null)

    await expect(requireStoreAccess(createTestContext(), 'store-b')).rejects.toThrow(
      GraphQLError
    )
    await expect(requireStoreAccess(createTestContext(), 'store-b')).rejects.toThrow(
      'Forbidden: store not accessible'
    )
  })

  it('GivenWorkerAuth_WhenRequireStoreAccess_ThenBypassesLookup', async () => {
    await expect(
      requireStoreAccess(
        createTestContext({ authClaims: { sub: WORKER_JWT_SUBJECT } }),
        'store-b'
      )
    ).resolves.toBeUndefined()
    expect(findActiveByStoreId).not.toHaveBeenCalled()
  })

  it('GivenNoWhere_WhenApplyStoreAccessFloor_ThenRestrictsToOwnedStores', async () => {
    listByTenant.mockResolvedValue([
      { tenantId: TEST_TENANT_ID, storeId: 'store-a', status: 'ACTIVE' },
      { tenantId: TEST_TENANT_ID, storeId: 'store-b', status: 'DISCONNECTED' },
    ])

    await expect(applyStoreAccessFloor(createTestContext(), null)).resolves.toEqual({
      storeId: { _in: ['store-a'] },
    })
  })

  it('GivenExplicitOwnedStoreInWhere_WhenApplyStoreAccessFloor_ThenKeepsWhere', async () => {
    findActiveByStoreId.mockResolvedValue({
      tenantId: TEST_TENANT_ID,
      storeId: 'store-a',
      status: 'ACTIVE',
    })

    const where = { storeId: { _eq: 'store-a' } }
    await expect(applyStoreAccessFloor(createTestContext(), where)).resolves.toEqual(where)
  })

  it('GivenExplicitNonOwnedStoreInWhere_WhenApplyStoreAccessFloor_ThenThrowsForbidden', async () => {
    findActiveByStoreId.mockResolvedValue(null)

    await expect(
      applyStoreAccessFloor(createTestContext(), { storeId: { _eq: 'store-b' } })
    ).rejects.toThrow('Forbidden: store not accessible')
  })
})
