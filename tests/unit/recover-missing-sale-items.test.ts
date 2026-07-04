import { describe, expect, it, vi, beforeEach } from 'vitest'

const findSalesMissingSaleItems = vi.fn()
const startRecoverMissingSaleItemsWorkflow = vi.fn()
const requireStoreAccess = vi.fn()
const requireTenant = vi.fn()
const isWorkerAuth = vi.fn()
const requireWorkerAuth = vi.fn()

vi.mock('../../src/lib/sale-sync/find-sales-missing-items.js', () => ({
  findSalesMissingSaleItems,
}))

vi.mock('../../src/lib/temporal/client.js', () => ({
  startRecoverMissingSaleItemsWorkflow,
}))

vi.mock('../../src/lib/auth/store-access.js', () => ({
  requireStoreAccess,
}))

vi.mock('../../src/lib/auth/worker-auth.js', () => ({
  isWorkerAuth,
  requireWorkerAuth,
}))

vi.mock('../../src/lib/auth/tenant-context.js', () => ({
  requireTenant,
}))

const { recoverMissingSaleItems } = await import(
  '../../src/schema/sync/resolvers/Mutation/recoveryMutations.js'
)

describe('recoverMissingSaleItems', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    isWorkerAuth.mockReturnValue(false)
    requireTenant.mockReturnValue('tenant-1')
    startRecoverMissingSaleItemsWorkflow.mockResolvedValue(
      'recover-missing-sale-items/tenant-1/store-a/job-1'
    )
  })

  it('returns missing sale ids count and starts recovery workflow', async () => {
    findSalesMissingSaleItems.mockResolvedValue(['sale-1', 'sale-2'])
    const context = { tenantId: 'tenant-1' } as never

    const result = await recoverMissingSaleItems(
      null,
      { input: { storeId: 'store-a' } },
      context
    )

    expect(requireStoreAccess).toHaveBeenCalledWith(context, 'store-a')
    expect(findSalesMissingSaleItems).toHaveBeenCalledWith('tenant-1', 'store-a', null)
    expect(startRecoverMissingSaleItemsWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-1',
        storeId: 'store-a',
        saleIds: ['sale-1', 'sale-2'],
      })
    )
    expect(result.missingSaleIdsCount).toBe(2)
    expect(result.startedWorkflowId).toContain('recover-missing-sale-items')
  })

  it('rejects inaccessible stores via store access guard', async () => {
    requireStoreAccess.mockRejectedValue(new Error('Forbidden: store not accessible'))
    const context = { tenantId: 'tenant-1' } as never

    await expect(
      recoverMissingSaleItems(null, { input: { storeId: 'store-b' } }, context)
    ).rejects.toThrow('Forbidden: store not accessible')
  })

  it('allows worker auth with explicit tenantId', async () => {
    isWorkerAuth.mockReturnValue(true)
    findSalesMissingSaleItems.mockResolvedValue(['sale-9'])
    const context = { authClaims: { sub: 'worker' } } as never

    const result = await recoverMissingSaleItems(
      null,
      { input: { storeId: 'store-a', tenantId: 'tenant-worker' } },
      context
    )

    expect(requireWorkerAuth).toHaveBeenCalledWith(context)
    expect(requireStoreAccess).not.toHaveBeenCalled()
    expect(findSalesMissingSaleItems).toHaveBeenCalledWith('tenant-worker', 'store-a', null)
    expect(result.missingSaleIdsCount).toBe(1)
  })
})
