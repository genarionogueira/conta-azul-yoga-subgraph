import { describe, expect, it } from 'vitest'
import { discoverOldestSaleMonthStart } from '../../src/lib/sync/backfill-discovery.js'
import {
  monthStart,
  monthStartIso,
  monthEndIso,
  planSalesWindows,
  planSalesWindowsFromDate,
} from '../../src/lib/sync/backfill-windows.js'

describe('planSalesWindowsFromDate', () => {
  it('plans monthly windows from discovered oldest month through today', () => {
    const now = new Date('2026-03-15T12:00:00.000Z')
    const oldest = monthStart(now, 2)
    const windows = planSalesWindowsFromDate(oldest, now)
    expect(windows).toHaveLength(3)
    expect(windows[0].dataInicio).toBe(monthStartIso(oldest))
    expect(windows.at(-1)?.dataFim).toBe(monthEndIso(now))
    expect(windows.every((window) => window.chunkTotal === windows.length)).toBe(true)
  })
})

describe('planSalesWindows fallback ceiling', () => {
  it('uses BACKFILL_MONTHS when planning without discovery', () => {
    const previous = process.env.BACKFILL_MONTHS
    process.env.BACKFILL_MONTHS = '2'
    const now = new Date('2026-03-15T12:00:00.000Z')
    const windows = planSalesWindows(now)
    expect(windows).toHaveLength(2)
    if (previous === undefined) {
      delete process.env.BACKFILL_MONTHS
    } else {
      process.env.BACKFILL_MONTHS = previous
    }
  })
})

describe('discoverOldestSaleMonthStart', () => {
  it('stops at BACKFILL_MONTHS when every month has sales', async () => {
    const now = new Date('2026-03-15T12:00:00.000Z')
    const oldest = await discoverOldestSaleMonthStart(
      async () => true,
      now,
      3
    )
    expect(monthStartIso(oldest)).toBe(monthStartIso(monthStart(now, 2)))
  })

  it('falls back to ceiling when no sales are found', async () => {
    const now = new Date('2026-03-15T12:00:00.000Z')
    const oldest = await discoverOldestSaleMonthStart(
      async () => false,
      now,
      4
    )
    expect(monthStartIso(oldest)).toBe(monthStartIso(monthStart(now, 3)))
  })

  it('walks past an empty month to find older sales (April gap regression)', async () => {
    // Scenario: now=2026-05-15. May has sales, April is EMPTY, March has sales.
    // Old behavior: stopped at April (first empty), returned May 1 => April gap.
    // New behavior: walks past April, returns March 1 (oldest with sales).
    const now = new Date('2026-05-15T12:00:00.000Z')
    const calls: string[] = []
    const hasVendas = async ({ dataInicio }: { dataInicio: string; dataFim: string }) => {
      calls.push(dataInicio)
      // May 2026 = sales, April 2026 = empty, March 2026 = sales, Feb 2026 = empty
      if (dataInicio === '2026-05-01') return true
      if (dataInicio === '2026-04-01') return false
      if (dataInicio === '2026-03-01') return true
      if (dataInicio === '2026-02-01') return false
      return false
    }
    const oldest = await discoverOldestSaleMonthStart(hasVendas, now, 4)
    expect(monthStartIso(oldest)).toBe('2026-03-01')
    // Must have probed past April into March
    expect(calls).toContain('2026-03-01')
  })

  it('stops after MAX_CONSECUTIVE_EMPTY_MONTHS consecutive empties', async () => {
    const now = new Date('2026-05-15T12:00:00.000Z')
    const calls: string[] = []
    const hasVendas = async ({ dataInicio }: { dataInicio: string; dataFim: string }) => {
      calls.push(dataInicio)
      return false // every month empty
    }
    const oldest = await discoverOldestSaleMonthStart(hasVendas, now, 6)
    // No sales anywhere -> falls back to ceiling month
    expect(monthStartIso(oldest)).toBe(monthStartIso(monthStart(now, 5)))
  })
})
