import type { Redis } from 'ioredis'

const FAILED_MONTHS_PREFIX = 'conta_azul:backfill:failed_months'
const RECOVERED_MONTHS_PREFIX = 'conta_azul:backfill:recovered_months'
const FAILED_MONTHS_TTL_SECONDS = 7 * 24 * 60 * 60

export type FailedMonthWindow = {
  dataInicio: string
  dataFim: string
  chunkIndex: number
  chunkTotal?: number
}

export function failedMonthsRedisKey(jobId: string): string {
  return `${FAILED_MONTHS_PREFIX}:${jobId}`
}

export function recoveredMonthsRedisKey(jobId: string): string {
  return `${RECOVERED_MONTHS_PREFIX}:${jobId}`
}

export async function persistFailedMonths(
  redis: Redis,
  jobId: string,
  windows: FailedMonthWindow[]
): Promise<void> {
  if (!jobId || windows.length === 0) return
  const key = failedMonthsRedisKey(jobId)
  for (const window of windows) {
    await redis.sadd(key, JSON.stringify(window))
  }
  await redis.expire(key, FAILED_MONTHS_TTL_SECONDS)
}

export async function readFailedMonthWindows(
  redis: Redis,
  jobId: string
): Promise<FailedMonthWindow[]> {
  if (!jobId) return []
  const members = await redis.smembers(failedMonthsRedisKey(jobId))
  return members
    .map((member) => {
      try {
        return JSON.parse(member) as FailedMonthWindow
      } catch {
        return null
      }
    })
    .filter((window): window is FailedMonthWindow => window != null)
}

export async function readFailedMonthKeys(redis: Redis, jobId: string): Promise<string[]> {
  const windows = await readFailedMonthWindows(redis, jobId)
  return [...new Set(windows.map((window) => window.dataInicio.slice(0, 7)))].sort()
}

export async function persistRecoveredMonths(
  redis: Redis,
  jobId: string,
  monthKeys: string[]
): Promise<void> {
  if (!jobId || monthKeys.length === 0) return
  const key = recoveredMonthsRedisKey(jobId)
  for (const monthKey of monthKeys) {
    await redis.sadd(key, monthKey)
  }
  await redis.expire(key, FAILED_MONTHS_TTL_SECONDS)
}

export async function clearFailedMonths(redis: Redis, jobId: string): Promise<void> {
  if (!jobId) return
  await redis.del(failedMonthsRedisKey(jobId))
}
