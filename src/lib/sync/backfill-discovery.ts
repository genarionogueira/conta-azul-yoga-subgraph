import type { Redis } from 'ioredis'
import { createLimitedContaAzulClient } from '../conta-azul-api/client-factory.js'
import type { TenantTokenStore } from '../credentials/tenant-token-store.js'
import {
  backfillMonths,
  monthEndIso,
  monthStart,
  monthStartIso,
  planSalesWindowsFromDate,
  type SalesWindow,
} from './backfill-windows.js'

const BACKFILL_START_CACHE_PREFIX = 'conta_azul:backfill:start'
const BACKFILL_START_CACHE_TTL_SECONDS = 60 * 60 // 1 hour

const MAX_CONSECUTIVE_EMPTY_MONTHS = 2

function backfillStartCacheKey(tenantId: string, storeId: string): string {
  return `${BACKFILL_START_CACHE_PREFIX}:${tenantId}:${storeId}`
}

export interface DiscoverOldestSaleMonthResult {
  oldest: Date
  foundAny: boolean
}

export async function discoverOldestSaleMonthStartWithMeta(
  hasVendasInWindow: (options: {
    dataInicio: string
    dataFim: string
  }) => Promise<boolean>,
  now: Date = new Date(),
  maxMonths: number = backfillMonths()
): Promise<DiscoverOldestSaleMonthResult> {
  const ceiling = maxMonths > 0 ? maxMonths : backfillMonths()
  let cursor = monthStart(now)
  let oldestWithSales = cursor
  let foundAny = false
  let consecutiveEmpty = 0

  for (let index = 0; index < ceiling; index += 1) {
    const dataInicio = monthStartIso(cursor)
    const dataFim = monthEndIso(cursor)
    const hasSales = await hasVendasInWindow({ dataInicio, dataFim })
    if (hasSales) {
      oldestWithSales = cursor
      foundAny = true
      consecutiveEmpty = 0
      cursor = previousMonthStart(cursor)
      continue
    }

    consecutiveEmpty += 1
    if (consecutiveEmpty >= MAX_CONSECUTIVE_EMPTY_MONTHS) {
      break
    }
    cursor = previousMonthStart(cursor)
  }

  if (!foundAny) {
    return { oldest: monthStart(now, ceiling - 1), foundAny: false }
  }

  return { oldest: oldestWithSales, foundAny: true }
}

export async function discoverOldestSaleMonthStart(
  hasVendasInWindow: (options: {
    dataInicio: string
    dataFim: string
  }) => Promise<boolean>,
  now: Date = new Date(),
  maxMonths: number = backfillMonths()
): Promise<Date> {
  const { oldest } = await discoverOldestSaleMonthStartWithMeta(
    hasVendasInWindow,
    now,
    maxMonths
  )
  return oldest
}

function previousMonthStart(cursor: Date): Date {
  if (cursor.getUTCMonth() === 0) {
    return new Date(Date.UTC(cursor.getUTCFullYear() - 1, 11, 1))
  }
  return new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() - 1, 1))
}

export async function resolveBackfillStartDate(
  redis: Redis,
  tenantId: string,
  storeId: string,
  tokenStore: TenantTokenStore,
  now: Date = new Date()
): Promise<Date> {
  const cacheKey = backfillStartCacheKey(tenantId, storeId)
  const cached = await redis.get(cacheKey)
  if (cached) {
    const parsed = new Date(`${cached}T00:00:00.000Z`)
    if (!Number.isNaN(parsed.getTime())) {
      return monthStart(parsed)
    }
  }

  const token = await tokenStore.ensureFreshToken(tenantId, storeId)
  const client = createLimitedContaAzulClient(
    redis,
    token.access_token,
    tenantId,
    storeId
  )
  const { oldest, foundAny } = await discoverOldestSaleMonthStartWithMeta(
    (window) => client.hasVendasInWindow(window),
    now
  )
  if (foundAny) {
    await redis.setex(
      cacheKey,
      BACKFILL_START_CACHE_TTL_SECONDS,
      monthStartIso(oldest)
    )
  }
  return oldest
}

export async function readCachedBackfillStartDate(
  redis: Redis,
  tenantId: string,
  storeId: string
): Promise<Date | null> {
  const cached = await redis.get(backfillStartCacheKey(tenantId, storeId))
  if (!cached) return null
  const parsed = new Date(`${cached}T00:00:00.000Z`)
  if (Number.isNaN(parsed.getTime())) return null
  return monthStart(parsed)
}

export async function invalidateBackfillStartCache(
  redis: Redis,
  tenantId: string,
  storeId: string
): Promise<void> {
  await redis.del(backfillStartCacheKey(tenantId, storeId))
}

export async function planBackfillWindowsForStore(
  redis: Redis,
  tenantId: string,
  storeId: string,
  tokenStore: TenantTokenStore,
  now: Date = new Date()
): Promise<SalesWindow[]> {
  const startDate = await resolveBackfillStartDate(
    redis,
    tenantId,
    storeId,
    tokenStore,
    now
  )
  return planSalesWindowsFromDate(startDate, now)
}
