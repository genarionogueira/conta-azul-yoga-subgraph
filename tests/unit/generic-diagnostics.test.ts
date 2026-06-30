import { describe, it, expect, vi, beforeEach } from 'vitest'
import { diagnoseEntityQuery } from '../../src/lib/diagnostics/generic-query.js'
import { CategoryQueryDiagnosticCode } from '../../src/lib/diagnostics/types.js'
import type { EntityDef } from '../../src/lib/entity/types.js'
import type { ConnectionRepository } from '../../src/lib/connections/connection-repository.js'
import type { TenantTokenStore } from '../../src/lib/credentials/tenant-token-store.js'
import { TEST_TENANT_ID } from '../helpers/test-context.js'

const categoryEntity: EntityDef = {
  name: 'ContaAzulCategory',
  fields: [
    { name: 'id', type: 'ID', nullable: false },
    { name: 'storeId', type: 'ID', nullable: false },
  ],
  mongo: { collection: 'conta_azul_categories' },
  rest: null,
  tenant: { field: 'storeId' },
  cache: null,
  key: null,
}

function createTokenStoreMock(
  overrides: Partial<TenantTokenStore> = {}
): TenantTokenStore {
  return {
    ping: vi.fn().mockResolvedValue(undefined),
    getToken: vi.fn().mockResolvedValue(null),
    isStoreRegistered: vi.fn().mockResolvedValue(false),
    listRegisteredStoreIds: vi.fn().mockResolvedValue([]),
    listConnectedStoreIds: vi.fn().mockResolvedValue([]),
    ...overrides,
  } as unknown as TenantTokenStore
}

function createConnectionRepositoryMock(
  overrides: Partial<ConnectionRepository> = {}
): ConnectionRepository {
  return {
    listByTenant: vi.fn().mockResolvedValue([]),
    findActiveByStoreId: vi.fn().mockResolvedValue(null),
    ...overrides,
  } as unknown as ConnectionRepository
}

function extractFieldFromMongoFilter(
  filter: Record<string, unknown>,
  field: string
): string | undefined {
  const direct = filter[field]
  if (typeof direct === 'string') {
    return direct
  }
  if (direct && typeof direct === 'object' && '$eq' in direct) {
    const value = (direct as { $eq?: unknown }).$eq
    return typeof value === 'string' ? value : undefined
  }

  const andClause = filter.$and
  if (Array.isArray(andClause)) {
    for (const clause of andClause) {
      if (clause && typeof clause === 'object') {
        const nested = extractFieldFromMongoFilter(clause as Record<string, unknown>, field)
        if (nested) return nested
      }
    }
  }

  return undefined
}

function createDbMock(countForStore: Record<string, number>) {
  return {
    collection: () => ({
      find: () => ({
        sort: () => ({
          skip: () => ({
            limit: () => ({
              toArray: async () => [],
            }),
          }),
        }),
      }),
      countDocuments: async (filter: Record<string, unknown>) => {
        const storeId = extractFieldFromMongoFilter(filter, 'storeId')
        const tenantId = extractFieldFromMongoFilter(filter, 'tenantId')
        if (!storeId) return 0
        if (tenantId && tenantId !== TEST_TENANT_ID) return 0
        return countForStore[storeId] ?? 0
      },
      aggregate: () => ({ toArray: async () => [] }),
    }),
  }
}

describe('diagnoseEntityQuery', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('GivenNoConnectedStores_WhenDiagnosing_ThenReturnsNoConnectedStoresDiagnostic', async () => {
    const diagnostics = await diagnoseEntityQuery({
      entity: categoryEntity,
      tenantId: TEST_TENANT_ID,
      tokenStore: createTokenStoreMock(),
      connectionRepository: createConnectionRepositoryMock(),
      db: createDbMock({}) as never,
      syncMutationName: 'contaAzulWorkerSyncEvents',
    })
    expect(diagnostics).toHaveLength(1)
    expect(diagnostics[0].code).toBe(CategoryQueryDiagnosticCode.NO_CONNECTED_STORES)
  })

  it('GivenMongoActiveNoRedis_WhenDiagnosingUnscoped_ThenReturnsTokenMissing', async () => {
    const diagnostics = await diagnoseEntityQuery({
      entity: categoryEntity,
      tenantId: TEST_TENANT_ID,
      tokenStore: createTokenStoreMock(),
      connectionRepository: createConnectionRepositoryMock({
        listByTenant: vi.fn().mockResolvedValue([
          {
            tenantId: TEST_TENANT_ID,
            connectionId: 'conn-org-1',
            storeId: 'store-org-1',
            status: 'ACTIVE',
          },
        ]),
        findActiveByStoreId: vi.fn().mockResolvedValue({
          tenantId: TEST_TENANT_ID,
          connectionId: 'conn-org-1',
          storeId: 'store-org-1',
          status: 'ACTIVE',
        }),
      }),
      db: createDbMock({}) as never,
      syncMutationName: 'contaAzulWorkerSyncEvents',
    })
    expect(diagnostics).toHaveLength(1)
    expect(diagnostics[0].code).toBe(CategoryQueryDiagnosticCode.TOKEN_MISSING)
    expect(diagnostics[0].storeId).toBe('store-org-1')
  })

  it('GivenStoreWithToken_AndDataSynced_WhenDiagnosing_ThenReturnsEmptyDiagnostics', async () => {
    const diagnostics = await diagnoseEntityQuery({
      entity: categoryEntity,
      tenantId: TEST_TENANT_ID,
      where: { storeId: { _eq: 'store-1' } },
      tokenStore: createTokenStoreMock({
        getToken: vi.fn().mockResolvedValue({ access_token: 'tok' }),
      }),
      connectionRepository: createConnectionRepositoryMock(),
      db: createDbMock({ 'store-1': 3 }) as never,
      syncMutationName: 'contaAzulWorkerSyncEvents',
    })
    expect(diagnostics).toHaveLength(0)
  })

  it('GivenStoreWithToken_AndDataNotSynced_WhenDiagnosing_ThenReturnsDataNotSyncedDiagnostic', async () => {
    const diagnostics = await diagnoseEntityQuery({
      entity: categoryEntity,
      tenantId: TEST_TENANT_ID,
      where: { storeId: { _eq: 'store-1' } },
      tokenStore: createTokenStoreMock({
        getToken: vi.fn().mockResolvedValue({ access_token: 'tok' }),
      }),
      connectionRepository: createConnectionRepositoryMock(),
      db: createDbMock({}) as never,
      syncMutationName: 'contaAzulWorkerSyncEvents',
    })
    expect(diagnostics[0].code).toBe(CategoryQueryDiagnosticCode.DATA_NOT_SYNCED)
  })

  it('GivenRedisUnavailable_WhenDiagnosing_ThenReturnsRedisUnavailableDiagnostic', async () => {
    const diagnostics = await diagnoseEntityQuery({
      entity: categoryEntity,
      tenantId: TEST_TENANT_ID,
      tokenStore: createTokenStoreMock({
        ping: vi.fn().mockRejectedValue(new Error('redis down')),
      }),
      connectionRepository: createConnectionRepositoryMock(),
      db: createDbMock({}) as never,
      syncMutationName: 'contaAzulWorkerSyncEvents',
    })
    expect(diagnostics[0].code).toBe(CategoryQueryDiagnosticCode.REDIS_UNAVAILABLE)
  })

  it('GivenUnregisteredStore_WhenDiagnosing_ThenReturnsStoreNotConnectedDiagnostic', async () => {
    const diagnostics = await diagnoseEntityQuery({
      entity: categoryEntity,
      tenantId: TEST_TENANT_ID,
      where: { storeId: { _eq: 'unknown' } },
      tokenStore: createTokenStoreMock({
        getToken: vi.fn().mockResolvedValue(null),
        isStoreRegistered: vi.fn().mockResolvedValue(false),
      }),
      connectionRepository: createConnectionRepositoryMock({
        findActiveByStoreId: vi.fn().mockResolvedValue(null),
      }),
      db: createDbMock({}) as never,
      syncMutationName: 'contaAzulWorkerSyncEvents',
    })
    expect(diagnostics[0].code).toBe(CategoryQueryDiagnosticCode.STORE_NOT_CONNECTED)
  })
})
