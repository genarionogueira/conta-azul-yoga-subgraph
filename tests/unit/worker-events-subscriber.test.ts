import { afterEach, describe, expect, it, vi } from 'vitest'
import { getStoreSyncProgressBuffer, resetStoreSyncJobBufferForTests } from '../../src/lib/sync/store-sync-job-buffer.js'
import { WorkerSyncEventBuffer } from '../../src/lib/worker-events/buffer.js'
import { WorkerSyncEventSubscriber } from '../../src/lib/worker-events/subscriber.js'

const mockUpsertFromProgressEvent = vi.fn()
const mockFindByJobId = vi.fn()

vi.mock('../../src/lib/mongo/connection.js', () => ({
  getDb: () => ({}),
}))

vi.mock('../../src/lib/sync/store-sync-job-repository.js', () => ({
  StoreSyncJobRepository: class {
    findByJobId = mockFindByJobId
    upsertFromProgressEvent = mockUpsertFromProgressEvent
  },
  monthPayloadToDoc: (month: Record<string, unknown>) => month,
}))

vi.mock('../../src/lib/sync/store-sync-event-repository.js', () => ({
  StoreSyncEventRepository: class {
    insert = vi.fn(async (event: Record<string, unknown>) => ({
      ...event,
      id: event.id ?? 'evt-1',
    }))
  },
}))

function createRedisMock(options: {
  scanSequences?: string[][] 
  streamEntries?: Record<string, Array<[string, string[]]>>
  xreadEntries?: unknown[]
}) {
  const scanSequences = [...(options.scanSequences ?? [])]
  const streamEntries = options.streamEntries ?? {}
  let xreadCall = 0

  return {
    scan: vi.fn(async () => {
      const keys = scanSequences.shift() ?? []
      return ['0', keys] as [string, string[]]
    }),
    xrevrange: vi.fn(async (key: string) => streamEntries[key] ?? []),
    xread: vi.fn(async () => {
      if (options.xreadEntries && xreadCall < options.xreadEntries.length) {
        const entry = options.xreadEntries[xreadCall]
        xreadCall += 1
        return entry
      }
      await new Promise((resolve) => setTimeout(resolve, 5))
      return null
    }),
  }
}

describe('WorkerSyncEventSubscriber', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    resetStoreSyncJobBufferForTests()
    mockUpsertFromProgressEvent.mockReset()
    mockFindByJobId.mockReset()
    delete process.env.DEFAULT_DEV_TENANT_ID
  })

  it('discovers new tenants after startup and seeds their buffer', async () => {
    process.env.DEFAULT_DEV_TENANT_ID = 'dev-tenant'
    const buffer = new WorkerSyncEventBuffer(100)
    const redis = createRedisMock({
      scanSequences: [
        ['conta_azul:worker:events:dev-tenant'],
        [],
        ['conta_azul:worker:events:dev-tenant', 'conta_azul:worker:events:tenant-new'],
        [],
      ],
      streamEntries: {
        'conta_azul:worker:events:tenant-new': [
          [
            '1-0',
            [
              'payload',
              JSON.stringify({
                type: 'worker.log',
                tenantId: 'tenant-new',
                message: 'hello',
                at: '2026-06-28T00:00:00.000Z',
                storeId: 'store-1',
              }),
            ],
          ],
        ],
      },
    })

    const subscriber = new WorkerSyncEventSubscriber(redis as never, buffer, 10)
    await subscriber.start()

    await vi.waitFor(
      () => {
        expect(buffer.list('tenant-new', { limit: 10 })).toEqual([
          expect.objectContaining({
            tenantId: 'tenant-new',
            message: 'hello',
            storeId: 'store-1',
          }),
        ])
      },
      { timeout: 5000 }
    )

    await subscriber.stop()
  })

  it('GivenProgressTypedEntry_WhenXRead_ThenPersistsAndBuffersProgress', async () => {
    process.env.DEFAULT_DEV_TENANT_ID = 'dev-tenant'
    mockFindByJobId.mockResolvedValue(null)
    mockUpsertFromProgressEvent.mockResolvedValue({ jobId: 'job-1' })
    const logBuffer = new WorkerSyncEventBuffer(100)
    const progressPayload = JSON.stringify({
      type: 'sync.progress.update',
      jobId: 'job-1',
      tenantId: 'dev-tenant',
      storeId: 'store-1',
      phase: 'BACKFILL',
      status: 'RUNNING',
      percentage: 42,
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
    const redis = createRedisMock({
      scanSequences: [['conta_azul:worker:events:dev-tenant'], []],
      xreadEntries: [
        [
          [
            'conta_azul:worker:events:dev-tenant',
            [['2-0', ['payload', progressPayload]]],
          ],
        ],
        null,
      ],
    })

    const subscriber = new WorkerSyncEventSubscriber(redis as never, logBuffer, 10)
    await subscriber.start()

    await vi.waitFor(
      () => {
        expect(mockUpsertFromProgressEvent).toHaveBeenCalled()
        expect(getStoreSyncProgressBuffer().latest('dev-tenant', 'store-1')?.percentage).toBe(42)
      },
      { timeout: 5000 }
    )

    expect(logBuffer.list('dev-tenant', { limit: 10 })).toHaveLength(0)
    await subscriber.stop()
  })
})
