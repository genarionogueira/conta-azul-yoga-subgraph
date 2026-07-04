import { describe, expect, it, vi, beforeEach } from 'vitest'

const workflowStart = vi.fn().mockResolvedValue(undefined)
const connectMock = vi.fn().mockResolvedValue({})

vi.mock('@temporalio/client', () => ({
  Connection: {
    connect: (...args: unknown[]) => connectMock(...args),
  },
  Client: vi.fn().mockImplementation(() => ({
    workflow: {
      start: workflowStart,
    },
  })),
}))

describe('temporal client', () => {
  beforeEach(() => {
    workflowStart.mockClear()
    connectMock.mockReset()
    connectMock.mockResolvedValue({})
    delete process.env.TEMPORAL_TASK_QUEUE_URGENT
    vi.resetModules()
  })

  it('starts StoreReconcileWorkflow with deterministic workflow id', async () => {
    const { startStoreReconcileWorkflow, reconcileWorkflowId } = await import(
      '../../src/lib/temporal/client.js'
    )

    const workflowId = await startStoreReconcileWorkflow({
      type: 'reconcile.store',
      tenantId: 'tenant-1',
      storeId: 'store-1',
      trigger: 'oauth-connect',
      mode: 'BACKFILL',
      jobId: 'job-123',
      attempt: 0,
      enqueuedAt: '2026-01-01T00:00:00Z',
    })

    expect(workflowId).toBe(reconcileWorkflowId('tenant-1', 'store-1', 'job-123'))
    expect(workflowStart).toHaveBeenCalledWith(
      'StoreReconcileWorkflow',
      expect.objectContaining({
        taskQueue: 'conta-azul-sync',
        workflowId: 'store-reconcile/tenant-1/store-1/job-123',
      })
    )
  })

  it('routes RECENT and INCREMENTAL to the urgent queue', async () => {
    const { startStoreReconcileWorkflow } = await import('../../src/lib/temporal/client.js')

    await startStoreReconcileWorkflow({
      type: 'reconcile.store',
      tenantId: 'tenant-1',
      storeId: 'store-1',
      trigger: 'connect',
      mode: 'RECENT',
      jobId: 'job-recent',
      attempt: 0,
      enqueuedAt: '2026-01-01T00:00:00Z',
    })

    expect(workflowStart).toHaveBeenLastCalledWith(
      'StoreReconcileWorkflow',
      expect.objectContaining({
        taskQueue: 'conta-azul-sync-urgent',
      })
    )

    await startStoreReconcileWorkflow({
      type: 'reconcile.store',
      tenantId: 'tenant-1',
      storeId: 'store-1',
      trigger: 'scheduled',
      mode: 'INCREMENTAL',
      jobId: 'job-inc',
      attempt: 0,
      enqueuedAt: '2026-01-01T00:00:00Z',
    })

    expect(workflowStart).toHaveBeenLastCalledWith(
      'StoreReconcileWorkflow',
      expect.objectContaining({
        taskQueue: 'conta-azul-sync-urgent',
      })
    )
  })

  it('respects TEMPORAL_TASK_QUEUE_URGENT override', async () => {
    process.env.TEMPORAL_TASK_QUEUE_URGENT = 'custom-urgent-queue'
    vi.resetModules()
    const { startStoreReconcileWorkflow } = await import('../../src/lib/temporal/client.js')

    await startStoreReconcileWorkflow({
      type: 'reconcile.store',
      tenantId: 'tenant-1',
      storeId: 'store-1',
      trigger: 'connect',
      mode: 'RECENT',
      jobId: 'job-recent-2',
      attempt: 0,
      enqueuedAt: '2026-01-01T00:00:00Z',
    })

    expect(workflowStart).toHaveBeenCalledWith(
      'StoreReconcileWorkflow',
      expect.objectContaining({
        taskQueue: 'custom-urgent-queue',
      })
    )
  })

  it('retries Connection.connect after a failed attempt', async () => {
    connectMock
      .mockRejectedValueOnce(new Error('Failed to connect before the deadline'))
      .mockResolvedValueOnce({})

    const { startStoreReconcileWorkflow } = await import('../../src/lib/temporal/client.js')

    await expect(
      startStoreReconcileWorkflow({
        type: 'reconcile.store',
        tenantId: 'tenant-1',
        storeId: 'store-1',
        trigger: 'connect',
        mode: 'RECENT',
        jobId: 'job-retry',
        attempt: 0,
        enqueuedAt: '2026-01-01T00:00:00Z',
      })
    ).rejects.toThrow('Failed to connect before the deadline')

    await startStoreReconcileWorkflow({
      type: 'reconcile.store',
      tenantId: 'tenant-1',
      storeId: 'store-1',
      trigger: 'connect',
      mode: 'RECENT',
      jobId: 'job-retry-2',
      attempt: 0,
      enqueuedAt: '2026-01-01T00:00:00Z',
    })

    expect(connectMock).toHaveBeenCalledTimes(2)
    expect(workflowStart).toHaveBeenCalledTimes(1)
  })
})
