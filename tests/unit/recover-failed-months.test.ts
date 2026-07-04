import { describe, expect, it, vi, beforeEach } from 'vitest'

const readFailedMonthWindows = vi.fn()
const startRecoverFailedMonthsWorkflow = vi.fn()
const requireWorkerAuth = vi.fn()

vi.mock('../../src/lib/sync/failed-months.js', () => ({
  readFailedMonthWindows,
}))

vi.mock('../../src/lib/temporal/client.js', () => ({
  startRecoverFailedMonthsWorkflow,
}))

vi.mock('../../src/lib/redis/create-redis-client.js', () => ({
  createRedisClient: vi.fn(() => ({})),
}))

vi.mock('../../src/lib/auth/worker-auth.js', () => ({
  isWorkerAuth: vi.fn(),
  requireWorkerAuth,
}))

const { recoverFailedMonths } = await import(
  '../../src/schema/sync/resolvers/Mutation/recoveryMutations.js'
)

describe('recoverFailedMonths', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    readFailedMonthWindows.mockResolvedValue([
      {
        dataInicio: '2026-01-01',
        dataFim: '2026-01-31',
        chunkIndex: 0,
        chunkTotal: 1,
      },
    ])
    startRecoverFailedMonthsWorkflow.mockResolvedValue(
      'recover-failed-months/tenant-1/store-a/job-1/attempt'
    )
  })

  it('GivenWorkerAuthAndJobId_WhenRecoverFailedMonths_ThenReadsFailedMonthsAndStartsWorkflow', async () => {
    const context = { authClaims: { sub: 'worker' } } as never

    const result = await recoverFailedMonths(
      null,
      {
        input: {
          storeId: 'store-a',
          tenantId: 'tenant-1',
          jobId: 'job-1',
        },
      },
      context
    )

    expect(requireWorkerAuth).toHaveBeenCalledWith(context)
    expect(readFailedMonthWindows).toHaveBeenCalled()
    expect(startRecoverFailedMonthsWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-1',
        storeId: 'store-a',
        jobId: 'job-1',
        failedWindows: [
          expect.objectContaining({
            dataInicio: '2026-01-01',
            chunkIndex: 0,
          }),
        ],
      })
    )
    expect(result.failedMonthsCount).toBe(1)
    expect(result.startedWorkflowId).toContain('recover-failed-months')
  })

  it('GivenMissingTenantId_WhenRecoverFailedMonths_ThenThrowsUnauthorized', async () => {
    const context = { authClaims: { sub: 'worker' } } as never

    await expect(
      recoverFailedMonths(
        null,
        { input: { storeId: 'store-a', tenantId: '', jobId: 'job-1' } },
        context
      )
    ).rejects.toThrow('tenantId is required for worker recoverFailedMonths')
  })

  it('GivenNoFailedMonths_WhenRecoverFailedMonths_ThenReturnsCountZero', async () => {
    readFailedMonthWindows.mockResolvedValue([])
    const context = { authClaims: { sub: 'worker' } } as never

    const result = await recoverFailedMonths(
      null,
      {
        input: {
          storeId: 'store-a',
          tenantId: 'tenant-1',
          jobId: 'job-empty',
        },
      },
      context
    )

    expect(result.failedMonthsCount).toBe(0)
    expect(startRecoverFailedMonthsWorkflow).toHaveBeenCalled()
  })
})
