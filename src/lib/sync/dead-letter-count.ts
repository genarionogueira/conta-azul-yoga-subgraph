import type { Redis } from 'ioredis'

const DEAD_LETTER_PREFIX = 'conta_azul:backfill:dead_letter'

export function deadLetterRedisKey(jobId: string): string {
  return `${DEAD_LETTER_PREFIX}:${jobId}`
}

export async function countDeadLetters(redis: Redis, jobId: string): Promise<number> {
  if (!jobId) return 0
  return redis.scard(deadLetterRedisKey(jobId))
}
