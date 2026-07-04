import { describe, expect, it } from 'vitest'
import {
  isSyncProgressStreamType,
  parseStoreSyncProgressEvent,
  toGraphqlSyncProgressEventType,
} from '../../src/lib/worker-events/types.js'

const VALID_PAYLOAD = JSON.stringify({
  type: 'sync.progress.update',
  jobId: 'job-1',
  tenantId: 'tenant-1',
  storeId: 'store-1',
  phase: 'BACKFILL',
  status: 'RUNNING',
  percentage: 42,
  categories: 1,
  vendedores: 0.5,
  months: [
    {
      monthKey: '2026-07',
      label: 'Jul 2026',
      dataInicio: '2026-07-01',
      dataFim: '2026-07-31',
      sales: 0.7,
      saleItems: 0.5,
      saleItemsCompleted: 5,
      saleItemsTotal: 10,
      status: 'RUNNING',
    },
  ],
  at: '2026-07-01T00:00:00.000Z',
})

describe('parseStoreSyncProgressEvent', () => {
  it('GivenValidProgressPayload_WhenParse_ThenReturnsEvent', () => {
    const event = parseStoreSyncProgressEvent(VALID_PAYLOAD)
    expect(event).toMatchObject({
      jobId: 'job-1',
      tenantId: 'tenant-1',
      storeId: 'store-1',
      type: 'SYNC_JOB_PROGRESS',
      percentage: 42,
    })
    expect(event?.months[0]).toMatchObject({
      monthKey: '2026-07',
      sales: 0.7,
      saleItems: 0.5,
    })
  })

  it('GivenMissingTenantId_WhenParse_ThenReturnsNull', () => {
    const payload = JSON.stringify({
      type: 'sync.progress.update',
      jobId: 'job-1',
      storeId: 'store-1',
    })
    expect(parseStoreSyncProgressEvent(payload)).toBeNull()
  })

  it('GivenInvalidJson_WhenParse_ThenReturnsNull', () => {
    expect(parseStoreSyncProgressEvent('{not-json')).toBeNull()
  })

  it('GivenNonProgressType_WhenParse_ThenReturnsNull', () => {
    const payload = JSON.stringify({
      type: 'worker.log',
      tenantId: 'tenant-1',
      jobId: 'job-1',
      storeId: 'store-1',
      at: '2026-07-01T00:00:00.000Z',
    })
    expect(parseStoreSyncProgressEvent(payload)).toBeNull()
  })

  it('maps stream types to GraphQL enum values', () => {
    expect(toGraphqlSyncProgressEventType('sync.progress.started')).toBe('SYNC_JOB_STARTED')
    expect(toGraphqlSyncProgressEventType('sync.progress.completed')).toBe('SYNC_JOB_COMPLETED')
    expect(toGraphqlSyncProgressEventType('sync.progress.failed')).toBe('SYNC_JOB_FAILED')
    expect(isSyncProgressStreamType('sync.progress.update')).toBe(true)
    expect(isSyncProgressStreamType('worker.log')).toBe(false)
  })
})
