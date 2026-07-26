import { describe, expect, it, vi } from 'vitest'
import { cleanupStoreDisconnectMetadata } from '../../src/lib/sync/disconnect-store-data.js'

function createRedisMock(scanKeys: string[] = []) {
  const del = vi.fn().mockResolvedValue(1)
  const scan = vi.fn().mockResolvedValue(['0', scanKeys])
  return { del, scan } as unknown as {
    del: ReturnType<typeof vi.fn>
    scan: ReturnType<typeof vi.fn>
  }
}

describe('cleanupStoreDisconnectMetadata', () => {
  it('GivenCleanup_WhenCalled_ThenDeletesMonthsDeadLetterFailedRecoveredDeepSync', async () => {
    const redis = createRedisMock()

    await cleanupStoreDisconnectMetadata(
      redis as never,
      'tenant-1',
      'store-1',
      'job-1'
    )

    expect(redis.del).toHaveBeenCalledWith(
      'conta_azul:watermark:sales:tenant-1:store-1',
      'conta_azul:sync:state:job-1',
      'conta_azul:sync:months:job-1',
      'conta_azul:backfill:dead_letter:job-1',
      'conta_azul:backfill:failed_months:job-1',
      'conta_azul:backfill:recovered_months:job-1',
      'conta_azul:last_deep_sync:tenant-1:store-1'
    )
  })

  it('GivenCleanup_WhenBackfillDoneKeysExist_ThenScanDeletesThem', async () => {
    const redis = createRedisMock([
      'conta_azul:backfill:done:tenant-1:store-1:job-a',
      'conta_azul:backfill:done:tenant-1:store-1:job-b',
    ])

    await cleanupStoreDisconnectMetadata(
      redis as never,
      'tenant-1',
      'store-1',
      'job-1'
    )

    expect(redis.scan).toHaveBeenCalledWith(
      '0',
      'MATCH',
      'conta_azul:backfill:done:tenant-1:store-1:*',
      'COUNT',
      100
    )
    expect(redis.del).toHaveBeenCalledWith(
      'conta_azul:backfill:done:tenant-1:store-1:job-a',
      'conta_azul:backfill:done:tenant-1:store-1:job-b'
    )
  })

  it('GivenCleanup_WhenCalled_ThenDoesNotDeleteWorkerEventsStream', async () => {
    const redis = createRedisMock()

    await cleanupStoreDisconnectMetadata(
      redis as never,
      'tenant-1',
      'store-1',
      'job-1'
    )

    const allArgs = redis.del.mock.calls.flat().join(' ')
    expect(allArgs).not.toContain('conta_azul:worker:events:')
  })
})
