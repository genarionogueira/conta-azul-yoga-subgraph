import { describe, expect, it, vi, beforeEach } from 'vitest'

const workflowStart = vi.fn().mockResolvedValue(undefined)

vi.mock('@temporalio/client', () => ({
  Connection: {
    connect: vi.fn().mockResolvedValue({}),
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
    delete process.env.TEMPORAL_TASK_QUEUE_URGENT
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
})
