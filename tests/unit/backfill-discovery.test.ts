import { beforeEach, describe, expect, it, vi } from 'vitest'

const hasVendasInWindow = vi.fn()

vi.mock('../../src/lib/conta-azul-api/client-factory.js', () => ({
  createLimitedContaAzulClient: () => ({ hasVendasInWindow }),
}))

vi.mock('../../src/lib/credentials/tenant-token-store.js', () => ({
  TenantTokenStore: vi.fn(),
}))

import {
  discoverOldestSaleMonthStartWithMeta,
  invalidateBackfillStartCache,
  readCachedBackfillStartDate,
  resolveBackfillStartDate,
} from '../../src/lib/sync/backfill-discovery.js'
import { monthStart, monthStartIso } from '../../src/lib/sync/backfill-windows.js'

function createRedisMock() {
  const store = new Map<string, string>()
  return {
    get: vi.fn(async (key: string) => store.get(key) ?? null),
    setex: vi.fn(async (key: string, _ttl: number, value: string) => {
      store.set(key, value)
    }),
    del: vi.fn(async (key: string) => {
      const existed = store.delete(key)
      return existed ? 1 : 0
    }),
    _store: store,
  }
}

describe('discoverOldestSaleMonthStartWithMeta', () => {
  it('returns foundAny false when no sales exist in the ceiling', async () => {
    const now = new Date('2026-05-15T12:00:00.000Z')
    const result = await discoverOldestSaleMonthStartWithMeta(async () => false, now, 3)
    expect(result.foundAny).toBe(false)
    expect(monthStartIso(result.oldest)).toBe(monthStartIso(monthStart(now, 2)))
  })

  it('returns foundAny true with oldest month when sales exist', async () => {
    const now = new Date('2026-05-15T12:00:00.000Z')
    const result = await discoverOldestSaleMonthStartWithMeta(
      async ({ dataInicio }) => dataInicio === '2026-04-01',
      now,
      3
    )
    expect(result.foundAny).toBe(true)
    expect(monthStartIso(result.oldest)).toBe('2026-04-01')
  })
})

describe('resolveBackfillStartDate cache behavior', () => {
  const tokenStore = {
    ensureFreshToken: vi.fn(async () => ({ access_token: 'token' })),
  }

  beforeEach(() => {
    hasVendasInWindow.mockReset()
    tokenStore.ensureFreshToken.mockClear()
  })

  it('skips cache write when discovery finds no sales', async () => {
    const redis = createRedisMock()
    hasVendasInWindow.mockResolvedValue(false)
    const now = new Date('2026-05-15T12:00:00.000Z')

    await resolveBackfillStartDate(
      redis as never,
      'tenant-1',
      'store-1',
      tokenStore as never,
      now
    )

    expect(redis.setex).not.toHaveBeenCalled()
    expect(redis._store.size).toBe(0)
  })

  it('writes cache when discovery finds sales', async () => {
    const redis = createRedisMock()
    hasVendasInWindow.mockImplementation(async ({ dataInicio }: { dataInicio: string }) =>
      dataInicio === '2026-05-01'
    )
    const now = new Date('2026-05-15T12:00:00.000Z')

    const start = await resolveBackfillStartDate(
      redis as never,
      'tenant-1',
      'store-1',
      tokenStore as never,
      now
    )

    expect(redis.setex).toHaveBeenCalledOnce()
    expect(monthStartIso(start)).toBe('2026-05-01')
    expect(redis._store.get('conta_azul:backfill:start:tenant-1:store-1')).toBe('2026-05-01')
  })

  it('returns cached start without calling discovery', async () => {
    const redis = createRedisMock()
    redis._store.set('conta_azul:backfill:start:tenant-1:store-1', '2026-03-01')

    const start = await resolveBackfillStartDate(
      redis as never,
      'tenant-1',
      'store-1',
      tokenStore as never
    )

    expect(hasVendasInWindow).not.toHaveBeenCalled()
    expect(monthStartIso(start)).toBe('2026-03-01')
  })
})

describe('readCachedBackfillStartDate / invalidateBackfillStartCache', () => {
  it('reads and clears cached backfill start', async () => {
    const redis = createRedisMock()
    redis._store.set('conta_azul:backfill:start:tenant-1:store-1', '2026-04-01')

    const cached = await readCachedBackfillStartDate(redis as never, 'tenant-1', 'store-1')
    expect(cached).not.toBeNull()
    expect(monthStartIso(cached!)).toBe('2026-04-01')

    await invalidateBackfillStartCache(redis as never, 'tenant-1', 'store-1')
    expect(await readCachedBackfillStartDate(redis as never, 'tenant-1', 'store-1')).toBeNull()
  })
})
