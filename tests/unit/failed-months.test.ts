import { describe, expect, it, vi, beforeEach } from 'vitest'
import type { Redis } from 'ioredis'

import {
  clearFailedMonths,
  failedMonthsRedisKey,
  persistFailedMonths,
  persistRecoveredMonths,
  readFailedMonthKeys,
  readFailedMonthWindows,
  recoveredMonthsRedisKey,
} from '../../src/lib/sync/failed-months.js'

describe('failed-months redis helpers', () => {
  const redis = {
    sadd: vi.fn().mockResolvedValue(1),
    expire: vi.fn().mockResolvedValue(1),
    smembers: vi.fn(),
    del: vi.fn().mockResolvedValue(1),
  } as unknown as Redis

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('GivenFailedWindows_WhenPersistFailedMonths_ThenSaddsJsonAndSetsTtl', async () => {
    await persistFailedMonths(redis, 'job-1', [
      {
        dataInicio: '2026-01-01',
        dataFim: '2026-01-31',
        chunkIndex: 0,
        chunkTotal: 1,
      },
    ])

    expect(redis.sadd).toHaveBeenCalledWith(
      failedMonthsRedisKey('job-1'),
      JSON.stringify({
        dataInicio: '2026-01-01',
        dataFim: '2026-01-31',
        chunkIndex: 0,
        chunkTotal: 1,
      })
    )
    expect(redis.expire).toHaveBeenCalledWith(failedMonthsRedisKey('job-1'), 7 * 24 * 60 * 60)
  })

  it('GivenStoredWindows_WhenReadFailedMonthWindows_ThenParsesMembers', async () => {
    redis.smembers = vi.fn().mockResolvedValue([
      JSON.stringify({
        dataInicio: '2026-03-01',
        dataFim: '2026-03-31',
        chunkIndex: 2,
      }),
    ])

    const windows = await readFailedMonthWindows(redis, 'job-2')
    expect(windows).toEqual([
      {
        dataInicio: '2026-03-01',
        dataFim: '2026-03-31',
        chunkIndex: 2,
      },
    ])
    expect(await readFailedMonthKeys(redis, 'job-2')).toEqual(['2026-03'])
  })

  it('GivenRecoveredMonthKeys_WhenPersistRecoveredMonths_ThenSaddsEachKey', async () => {
    await persistRecoveredMonths(redis, 'job-3', ['2026-01', '2026-04'])

    expect(redis.sadd).toHaveBeenCalledWith(recoveredMonthsRedisKey('job-3'), '2026-01')
    expect(redis.sadd).toHaveBeenCalledWith(recoveredMonthsRedisKey('job-3'), '2026-04')
  })

  it('GivenJobId_WhenClearFailedMonths_ThenDeletesKey', async () => {
    await clearFailedMonths(redis, 'job-4')
    expect(redis.del).toHaveBeenCalledWith(failedMonthsRedisKey('job-4'))
  })
})
