import { Client, Connection } from '@temporalio/client'
import type { SyncJobPayload } from '../jobs/job-stream.js'

const TEMPORAL_ADDRESS = process.env.TEMPORAL_ADDRESS?.trim() || 'temporal:7233'
const TEMPORAL_NAMESPACE = process.env.TEMPORAL_NAMESPACE?.trim() || 'default'
const TEMPORAL_TASK_QUEUE =
  process.env.TEMPORAL_TASK_QUEUE?.trim() || 'conta-azul-sync'
const TEMPORAL_TASK_QUEUE_URGENT =
  process.env.TEMPORAL_TASK_QUEUE_URGENT?.trim() || 'conta-azul-sync-urgent'

function reconcileTaskQueue(mode?: SyncJobPayload['mode']): string {
  if (mode === 'BACKFILL') {
    return TEMPORAL_TASK_QUEUE
  }
  return TEMPORAL_TASK_QUEUE_URGENT
}

let clientPromise: Promise<Client> | null = null

async function getTemporalClient(): Promise<Client> {
  if (!clientPromise) {
    clientPromise = (async () => {
      try {
        const connection = await Connection.connect({ address: TEMPORAL_ADDRESS })
        return new Client({ connection, namespace: TEMPORAL_NAMESPACE })
      } catch (err) {
        clientPromise = null
        throw err
      }
    })()
  }
  return clientPromise
}

export function reconcileWorkflowId(
  tenantId: string,
  storeId: string,
  jobId: string
): string {
  return `store-reconcile/${tenantId}/${storeId}/${jobId}`
}

export function disconnectWorkflowId(
  tenantId: string,
  storeId: string,
  jobId: string
): string {
  return `disconnect/${tenantId}/${storeId}/${jobId}`
}

export function recoverMissingSaleItemsWorkflowId(
  tenantId: string,
  storeId: string,
  jobId: string
): string {
  return `recover-missing-sale-items/${tenantId}/${storeId}/${jobId}`
}

export function recoverFailedMonthsWorkflowId(
  tenantId: string,
  storeId: string,
  jobId: string,
  recoverJobId: string
): string {
  return `recover-failed-months/${tenantId}/${storeId}/${jobId}/${recoverJobId}`
}

export function toWorkflowInput(payload: SyncJobPayload): Record<string, unknown> {
  return {
    type: payload.type,
    tenant_id: payload.tenantId,
    store_id: payload.storeId,
    job_id: payload.jobId ?? '',
    trigger: payload.trigger,
    mode: payload.mode ?? 'INCREMENTAL',
    incremental_depth: payload.incrementalDepth ?? 'full',
    connection_id: payload.connectionId ?? null,
  }
}

export async function startStoreReconcileWorkflow(
  payload: SyncJobPayload
): Promise<string> {
  if (!payload.jobId) {
    throw new Error('startStoreReconcileWorkflow requires jobId')
  }
  const client = await getTemporalClient()
  const workflowId = reconcileWorkflowId(
    payload.tenantId,
    payload.storeId,
    payload.jobId
  )
  await client.workflow.start('StoreReconcileWorkflow', {
    taskQueue: reconcileTaskQueue(payload.mode),
    workflowId,
    args: [toWorkflowInput(payload)],
    workflowIdConflictPolicy: 'FAIL',
  })
  return workflowId
}

export async function startDisconnectStoreWorkflow(
  payload: SyncJobPayload
): Promise<string> {
  if (!payload.jobId) {
    throw new Error('startDisconnectStoreWorkflow requires jobId')
  }
  const client = await getTemporalClient()
  const workflowId = disconnectWorkflowId(
    payload.tenantId,
    payload.storeId,
    payload.jobId
  )
  await client.workflow.start('DisconnectStoreWorkflow', {
    taskQueue: TEMPORAL_TASK_QUEUE,
    workflowId,
    args: [
      {
        tenant_id: payload.tenantId,
        store_id: payload.storeId,
        job_id: payload.jobId,
        connection_id: payload.connectionId ?? null,
        trigger: payload.trigger,
      },
    ],
    workflowIdConflictPolicy: 'FAIL',
  })
  return workflowId
}

export async function startRecoverMissingSaleItemsWorkflow(payload: {
  tenantId: string
  storeId: string
  jobId: string
  saleIds: string[]
  trigger?: string
}): Promise<string> {
  const client = await getTemporalClient()
  const workflowId = recoverMissingSaleItemsWorkflowId(
    payload.tenantId,
    payload.storeId,
    payload.jobId
  )
  await client.workflow.start('RecoverMissingSaleItemsWorkflow', {
    taskQueue: TEMPORAL_TASK_QUEUE,
    workflowId,
    args: [
      {
        tenant_id: payload.tenantId,
        store_id: payload.storeId,
        job_id: payload.jobId,
        sale_ids: payload.saleIds,
        trigger: payload.trigger ?? 'recover-missing-sale-items',
        batch_size: 50,
      },
    ],
    workflowIdConflictPolicy: 'FAIL',
  })
  return workflowId
}

export async function startRecoverFailedMonthsWorkflow(payload: {
  tenantId: string
  storeId: string
  jobId: string
  failedWindows: Array<Record<string, string | number>>
  trigger?: string
}): Promise<string> {
  const recoverJobId = `${payload.jobId}-recover-manual-${Date.now()}`
  const client = await getTemporalClient()
  const workflowId = recoverFailedMonthsWorkflowId(
    payload.tenantId,
    payload.storeId,
    payload.jobId,
    recoverJobId
  )
  await client.workflow.start('RecoverFailedMonthsWorkflow', {
    taskQueue: TEMPORAL_TASK_QUEUE,
    workflowId,
    args: [
      {
        tenant_id: payload.tenantId,
        store_id: payload.storeId,
        job_id: payload.jobId,
        trigger: payload.trigger ?? 'recover-failed-months',
        failed_windows: payload.failedWindows,
        recover_job_id: recoverJobId,
      },
    ],
    workflowIdConflictPolicy: 'FAIL',
  })
  return workflowId
}

export async function isReconcileWorkflowRunning(
  tenantId: string,
  storeId: string
): Promise<boolean> {
  const client = await getTemporalClient()
  const prefix = `store-reconcile/${tenantId}/${storeId}/`
  for await (const workflow of client.workflow.list({
    query: `WorkflowId STARTS_WITH "${prefix}" AND ExecutionStatus = "Running"`,
  })) {
    if (workflow.workflowId.startsWith(prefix)) {
      return true
    }
  }
  return false
}

export const temporalConfig = {
  address: TEMPORAL_ADDRESS,
  namespace: TEMPORAL_NAMESPACE,
  taskQueue: TEMPORAL_TASK_QUEUE,
  taskQueueUrgent: TEMPORAL_TASK_QUEUE_URGENT,
}
