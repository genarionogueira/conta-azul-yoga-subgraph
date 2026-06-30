import { GraphQLError } from 'graphql'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { makeConnectionResolver } from '../../src/lib/entity/resolvers.js'
import type { EntityDef } from '../../src/lib/entity/types.js'
import { createTestContext, TEST_TENANT_ID } from '../helpers/test-context.js'

const findActiveByStoreId = vi.fn()
const listByTenant = vi.fn()
const findMany = vi.fn()
const countDocuments = vi.fn()

vi.mock('../../src/lib/credentials/index.js', () => ({
  connectionRepository: {
    findActiveByStoreId: (...args: unknown[]) => findActiveByStoreId(...args),
    listByTenant: (...args: unknown[]) => listByTenant(...args),
  },
}))

vi.mock('../../src/lib/mongo/connection.js', () => ({
  getDb: () => ({
    collection: () => ({
      find: () => ({
        sort: () => ({
          skip: () => ({
            limit: () => ({
              toArray: () => findMany(),
            }),
          }),
        }),
      }),
      countDocuments: () => countDocuments(),
      aggregate: () => ({ toArray: () => Promise.resolve([]) }),
    }),
  }),
}))

const salesEntity: EntityDef = {
  name: 'sales',
  fields: [{ name: 'id', type: 'ID', nullable: false }],
  mongo: { collection: 'sales' },
  rest: null,
  tenant: null,
  cache: null,
  key: null,
}

describe('entity RBAC integration', () => {
  beforeEach(() => {
    findActiveByStoreId.mockReset()
    listByTenant.mockReset()
    findMany.mockReset()
    countDocuments.mockReset()
    findMany.mockResolvedValue([{ id: 'sale-1', storeId: 'store-a' }])
    countDocuments.mockResolvedValue(1)
  })

  it('GivenNonOwnedStoreInWhere_WhenConnectionResolverRuns_ThenForbidden', async () => {
    findActiveByStoreId.mockResolvedValue(null)
    const resolver = makeConnectionResolver(salesEntity)

    await expect(
      resolver(
        {},
        { where: { storeId: { _eq: 'store-b' } } },
        createTestContext({ tenantId: TEST_TENANT_ID })
      )
    ).rejects.toThrow(GraphQLError)
  })

  it('GivenNoWhere_WhenConnectionResolverRuns_ThenFloorsToOwnedStores', async () => {
    listByTenant.mockResolvedValue([
      { tenantId: TEST_TENANT_ID, storeId: 'store-a', status: 'ACTIVE' },
    ])

    const resolver = makeConnectionResolver(salesEntity)
    await resolver({}, {}, createTestContext({ tenantId: TEST_TENANT_ID }))

    expect(listByTenant).toHaveBeenCalledWith(TEST_TENANT_ID)
    expect(findMany).toHaveBeenCalled()
  })
})
