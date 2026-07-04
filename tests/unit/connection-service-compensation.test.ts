import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthConfig } from '../../src/lib/auth-config.js'
import { ConnectionService } from '../../src/lib/credentials/connection-service.js'
import type { OAuthStateStore } from '../../src/lib/oauth-state.js'
import type { TenantTokenStore } from '../../src/lib/credentials/tenant-token-store.js'
import type { ConnectionRepository } from '../../src/lib/connections/connection-repository.js'
import { TEST_TENANT_ID } from '../helpers/test-context.js'

function mockOAuthAndAccountFetch() {
  vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL) => {
    const href = typeof input === 'string' ? input : input.toString()
    if (href.includes('conta-conectada')) {
      return new Response(
        JSON.stringify({ documento: '12.345.678/0001-90', nome: 'Empresa Teste' }),
        { status: 200 }
      )
    }
    return new Response(
      JSON.stringify({
        access_token: 'access',
        refresh_token: 'refresh',
        expires_in: 3600,
      }),
      { status: 200 }
    )
  })
}

function createConnectionDoc(overrides: Record<string, unknown> = {}) {
  return {
    tenantId: TEST_TENANT_ID,
    connectionId: 'conn-new',
    storeId: 'store-new',
    contaAzulAccountId: '12345678000190',
    name: 'store-new',
    status: 'ACTIVE' as const,
    connectedAt: new Date('2026-06-27T19:00:00.000Z'),
    disconnectedAt: null,
    updatedAt: new Date('2026-06-27T19:00:00.000Z'),
    ...overrides,
  }
}

const mockEnqueueStoreReconcileJob = vi.hoisted(() =>
  vi.fn().mockResolvedValue({ jobId: 'job-test', workflowId: '1-0' })
)

vi.mock('../../src/lib/redis/create-redis-client.js', () => ({
  createRedisClient: () => ({ quit: vi.fn().mockResolvedValue('OK') }),
}))

vi.mock('../../src/lib/sync/store-sync-job-service.js', () => ({
  enqueueStoreReconcileJob: (...args: unknown[]) => mockEnqueueStoreReconcileJob(...args),
  enqueueStoreDisconnectJob: vi.fn(),
}))

describe('ConnectionService compensation', () => {
  const env = process.env
  let authConfig: AuthConfig
  let oauthStateStore: OAuthStateStore
  let tokenStore: TenantTokenStore
  let connectionRepository: ConnectionRepository
  let service: ConnectionService

  beforeEach(() => {
    process.env = {
      ...env,
      CONTA_AZUL_CLIENT_ID: 'test-client-id',
      CONTA_AZUL_CLIENT_SECRET: 'test-client-secret',
      CONTA_AZUL_REDIRECT_URI: 'http://localhost:4000/callback',
      CONTA_AZUL_AUTH_URL: 'https://auth.example.com/login',
      CONTA_AZUL_TOKEN_URL: 'https://auth.example.com/oauth2/token',
    }
    authConfig = new AuthConfig()
    oauthStateStore = {
      createState: vi.fn(),
      consumeState: vi.fn(),
      markCompleted: vi.fn().mockResolvedValue(undefined),
      peekCompleted: vi.fn().mockResolvedValue(null),
    } as unknown as OAuthStateStore
    tokenStore = {
      saveConnection: vi.fn(),
      deleteConnection: vi.fn(),
      getToken: vi.fn(),
      listConnectedStoreIds: vi.fn(),
      listConnectedStores: vi.fn(),
      ensureFreshToken: vi.fn(),
    } as unknown as TenantTokenStore
    connectionRepository = {
      upsert: vi.fn(),
      upsertActiveName: vi.fn(),
      delete: vi.fn().mockResolvedValue(undefined),
      create: vi.fn().mockImplementation(async (_tenantId, storeId) =>
        createConnectionDoc({ storeId, connectionId: 'conn-new' })
      ),
      findByContaAzulAccountId: vi.fn().mockResolvedValue(null),
      findActiveByStoreId: vi.fn(),
      findByConnectionId: vi.fn(),
      hasSyncedData: vi.fn().mockResolvedValue(false),
      listByTenant: vi.fn().mockResolvedValue([]),
      findOne: vi.fn(),
      reactivate: vi.fn().mockResolvedValue(undefined),
      softDisconnect: vi.fn().mockResolvedValue(undefined),
      migrateStoreId: vi.fn(),
      backfillConnectionIdOnSyncedData: vi.fn(),
    } as unknown as ConnectionRepository
    service = new ConnectionService({
      authConfig,
      oauthStateStore,
      tokenStore,
      connectionRepository,
    })
    vi.stubGlobal('fetch', vi.fn())
    mockEnqueueStoreReconcileJob.mockResolvedValue({ jobId: 'job-test', workflowId: '1-0' })
  })

  afterEach(() => {
    process.env = env
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('GivenNewConnection_WhenSaveConnectionThrows_ThenMongoCreateIsRolledBack', async () => {
    vi.mocked(oauthStateStore.consumeState).mockResolvedValue({
      tenantId: TEST_TENANT_ID,
      storeId: 'store-new',
    })
    vi.mocked(tokenStore.saveConnection).mockRejectedValue(new Error('redis down'))
    mockOAuthAndAccountFetch()

    const result = await service.completeConnect(
      TEST_TENANT_ID,
      'store-new',
      'auth-code',
      'valid-state'
    )

    expect(result.success).toBe(false)
    expect(connectionRepository.create).toHaveBeenCalled()
    expect(connectionRepository.delete).toHaveBeenCalledWith(TEST_TENANT_ID, 'conn-new')
    expect(connectionRepository.softDisconnect).not.toHaveBeenCalled()
    expect(mockEnqueueStoreReconcileJob).not.toHaveBeenCalled()
  })

  it('GivenReactivatedConnection_WhenSaveConnectionThrows_ThenMongoSoftDisconnects', async () => {
    vi.mocked(oauthStateStore.consumeState).mockResolvedValue({
      tenantId: TEST_TENANT_ID,
      storeId: 'store-reactivated',
    })
    vi.mocked(connectionRepository.findByContaAzulAccountId).mockResolvedValue(
      createConnectionDoc({
        status: 'DISCONNECTED',
        connectionId: 'conn-reactivated',
        storeId: 'store-reactivated',
        disconnectedAt: new Date(),
      })
    )
    vi.mocked(tokenStore.saveConnection).mockRejectedValue(new Error('redis down'))
    mockOAuthAndAccountFetch()

    const result = await service.completeConnect(
      TEST_TENANT_ID,
      'store-reactivated',
      'auth-code',
      'valid-state'
    )

    expect(result.success).toBe(false)
    expect(connectionRepository.reactivate).toHaveBeenCalled()
    expect(connectionRepository.softDisconnect).toHaveBeenCalledWith(
      TEST_TENANT_ID,
      'conn-reactivated'
    )
    expect(connectionRepository.delete).not.toHaveBeenCalled()
  })

  it('GivenExistingActiveUpdate_WhenSaveConnectionThrows_ThenMongoUnchanged', async () => {
    vi.mocked(oauthStateStore.consumeState).mockResolvedValue({
      tenantId: TEST_TENANT_ID,
      storeId: 'store-1',
    })
    vi.mocked(connectionRepository.findByContaAzulAccountId).mockResolvedValue(
      createConnectionDoc({
        connectionId: 'conn-1',
        storeId: 'store-1',
        status: 'ACTIVE',
      })
    )
    vi.mocked(tokenStore.saveConnection).mockRejectedValue(new Error('redis down'))
    mockOAuthAndAccountFetch()

    const result = await service.completeConnect(
      TEST_TENANT_ID,
      'store-1',
      'auth-code',
      'valid-state'
    )

    expect(result.success).toBe(false)
    expect(connectionRepository.upsertActiveName).toHaveBeenCalled()
    expect(connectionRepository.delete).not.toHaveBeenCalled()
    expect(connectionRepository.softDisconnect).not.toHaveBeenCalled()
  })

  it('GivenNewConnection_WhenSaveConnectionThrows_ThenCompensationIsReliable', async () => {
    for (let attempt = 0; attempt < 10; attempt += 1) {
      vi.clearAllMocks()
      vi.mocked(oauthStateStore.consumeState).mockResolvedValue({
        tenantId: TEST_TENANT_ID,
        storeId: 'store-new',
      })
      vi.mocked(connectionRepository.findByContaAzulAccountId).mockResolvedValue(null)
      vi.mocked(tokenStore.saveConnection).mockRejectedValue(new Error('redis down'))
      mockOAuthAndAccountFetch()

      const result = await service.completeConnect(
        TEST_TENANT_ID,
        'store-new',
        'auth-code',
        'valid-state'
      )

      expect(result.success).toBe(false)
      expect(connectionRepository.delete).toHaveBeenCalledWith(TEST_TENANT_ID, 'conn-new')
    }
  })
})
