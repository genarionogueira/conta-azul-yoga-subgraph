import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ConnectionService } from '../../src/lib/credentials/connection-service.js'
import { createLimitedContaAzulClient } from '../../src/lib/conta-azul-api/client-factory.js'
import { AuthConfig } from '../../src/lib/auth-config.js'
import type { OAuthStateStore } from '../../src/lib/oauth-state.js'
import type { TenantTokenStore } from '../../src/lib/credentials/tenant-token-store.js'
import type { ConnectionRepository } from '../../src/lib/connections/connection-repository.js'
import { TEST_TENANT_ID } from '../helpers/test-context.js'

const mockEnqueueStoreReconcileJob = vi.fn()
const mockRedisQuit = vi.fn()

vi.mock('../../src/lib/redis/create-redis-client.js', () => ({
  createRedisClient: () => ({ quit: mockRedisQuit }),
}))

vi.mock('../../src/lib/sync/store-sync-job-service.js', () => ({
  enqueueStoreReconcileJob: (...args: unknown[]) => mockEnqueueStoreReconcileJob(...args),
}))

vi.mock('../../src/lib/conta-azul-api/client-factory.js', () => ({
  createLimitedContaAzulClient: vi.fn(() => ({
    listCategorias: vi.fn(),
  })),
}))

vi.mock('../../src/lib/conta-azul-oauth.js', () => ({
  exchangeAuthorizationCode: vi.fn().mockResolvedValue({
    access_token: 'token',
    refresh_token: 'refresh',
    expires_in: 3600,
  }),
}))

vi.stubGlobal('fetch', vi.fn())

describe('connect enqueues BACKFILL', () => {
  const env = process.env

  beforeEach(() => {
    process.env = {
      ...env,
      REDIS_URL: 'redis://localhost:6379',
      CONTA_AZUL_CLIENT_ID: 'test-client-id',
      CONTA_AZUL_CLIENT_SECRET: 'test-client-secret',
      CONTA_AZUL_REDIRECT_URI: 'http://localhost:4000/callback',
      CONTA_AZUL_AUTH_URL: 'https://auth.example.com/login',
      CONTA_AZUL_TOKEN_URL: 'https://auth.example.com/oauth2/token',
    }
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ documento: '12.345.678/0001-90', nome: 'Empresa' }), {
          status: 200,
        })
      )
    )
    mockEnqueueStoreReconcileJob
      .mockResolvedValueOnce({ jobId: 'job-recent', workflowId: 'wf-recent', enqueued: true })
      .mockResolvedValueOnce({ jobId: 'job-backfill', workflowId: 'wf-backfill', enqueued: true })
    mockRedisQuit.mockResolvedValue('OK')
  })

  afterEach(() => {
    process.env = env
    vi.unstubAllGlobals()
    vi.clearAllMocks()
  })

  it('returns recent jobId and enqueues RECENT then BACKFILL on successful connect', async () => {
    const oauthStateStore = {
      consumeState: vi.fn().mockResolvedValue({
        tenantId: TEST_TENANT_ID,
        storeId: 'store-1',
        returnUrl: undefined,
      }),
      markCompleted: vi.fn().mockResolvedValue(undefined),
      peekCompleted: vi.fn().mockResolvedValue(null),
    } as unknown as OAuthStateStore

    const service = new ConnectionService({
      authConfig: new AuthConfig(),
      oauthStateStore,
      tokenStore: {
        saveConnection: vi.fn(),
        getToken: vi.fn().mockResolvedValue({ access_token: 'token' }),
      } as unknown as TenantTokenStore,
      connectionRepository: {
        findByContaAzulAccountId: vi.fn().mockResolvedValue(null),
        findOne: vi.fn().mockResolvedValue({
          connectionId: 'conn-1',
          storeId: 'store-1',
          status: 'ACTIVE',
          name: 'Empresa',
          connectedAt: new Date('2026-01-01T00:00:00.000Z'),
          disconnectedAt: null,
        }),
        create: vi.fn().mockResolvedValue({
          connectionId: 'conn-1',
          storeId: 'store-1',
          status: 'ACTIVE',
        }),
        hasSyncedData: vi.fn().mockResolvedValue(false),
      } as unknown as ConnectionRepository,
    })

    const result = await service.completeConnectForTenant(
      TEST_TENANT_ID,
      'code-123',
      'state-abc'
    )
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.jobId).toBe('job-recent')
    }
    expect(mockEnqueueStoreReconcileJob).toHaveBeenNthCalledWith(
      1,
      expect.anything(),
      expect.objectContaining({ mode: 'RECENT', trigger: 'connect' })
    )
    expect(mockEnqueueStoreReconcileJob).toHaveBeenNthCalledWith(
      2,
      expect.anything(),
      expect.objectContaining({ mode: 'BACKFILL', trigger: 'connect' })
    )
  })

  it('GivenTokenSaved_WhenBackfillEnqueueSkipped_ThenConnectStillSucceeds', async () => {
    mockEnqueueStoreReconcileJob.mockImplementation(async (_redis, input) => {
      if (input.mode === 'RECENT') {
        return { jobId: 'job-recent', workflowId: 'wf-recent', enqueued: true }
      }
      return { jobId: 'job-backfill', workflowId: '', enqueued: false }
    })

    const oauthStateStore = {
      consumeState: vi.fn().mockResolvedValue({
        tenantId: TEST_TENANT_ID,
        storeId: 'store-1',
        returnUrl: undefined,
      }),
      markCompleted: vi.fn().mockResolvedValue(undefined),
      peekCompleted: vi.fn().mockResolvedValue(null),
    } as unknown as OAuthStateStore

    const service = new ConnectionService({
      authConfig: new AuthConfig(),
      oauthStateStore,
      tokenStore: {
        saveConnection: vi.fn(),
        getToken: vi.fn().mockResolvedValue({ access_token: 'token' }),
      } as unknown as TenantTokenStore,
      connectionRepository: {
        findByContaAzulAccountId: vi.fn().mockResolvedValue(null),
        findOne: vi.fn().mockResolvedValue({
          connectionId: 'conn-1',
          storeId: 'store-1',
          status: 'ACTIVE',
          name: 'Empresa',
          connectedAt: new Date('2026-01-01T00:00:00.000Z'),
          disconnectedAt: null,
        }),
        create: vi.fn().mockResolvedValue({
          connectionId: 'conn-1',
          storeId: 'store-1',
          status: 'ACTIVE',
        }),
        hasSyncedData: vi.fn().mockResolvedValue(false),
      } as unknown as ConnectionRepository,
    })

    const result = await service.completeConnectForTenant(
      TEST_TENANT_ID,
      'code-123',
      'state-abc'
    )
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.jobId).toBe('job-recent')
    }
  })

  it('GivenConnectedStore_WhenGetClientForStore_ThenUsesLimitedClient', async () => {
    const service = new ConnectionService({
      authConfig: new AuthConfig(),
      oauthStateStore: {} as never,
      tokenStore: {
        ensureFreshToken: vi.fn().mockResolvedValue({ access_token: 'token' }),
      } as never,
      connectionRepository: {} as never,
    })

    const client = await service.getClientForStore(TEST_TENANT_ID, 'store-1')
    expect(client).toBeDefined()
    expect(createLimitedContaAzulClient).toHaveBeenCalledWith(
      expect.anything(),
      'token',
      TEST_TENANT_ID,
      'store-1'
    )
  })
})
