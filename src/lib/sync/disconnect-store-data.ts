import type { Redis } from 'ioredis'

const SALES_WATERMARK_PREFIX = 'conta_azul:watermark:sales:'
const PROGRESS_STATE_PREFIX = 'conta_azul:sync:state:'
const MONTHS_STATE_PREFIX = 'conta_azul:sync:months:'
const BACKFILL_DONE_PREFIX = 'conta_azul:backfill:done:'
const DEAD_LETTER_PREFIX = 'conta_azul:backfill:dead_letter:'
const FAILED_MONTHS_PREFIX = 'conta_azul:backfill:failed_months:'
const RECOVERED_MONTHS_PREFIX = 'conta_azul:backfill:recovered_months:'
const LAST_DEEP_SYNC_PREFIX = 'conta_azul:last_deep_sync:'

export async function cleanupStoreDisconnectMetadata(
  redis: Redis,
  tenantId: string,
  storeId: string,
  jobId: string
): Promise<void> {
  await redis.del(
    `${SALES_WATERMARK_PREFIX}${tenantId}:${storeId}`,
    `${PROGRESS_STATE_PREFIX}${jobId}`,
    `${MONTHS_STATE_PREFIX}${jobId}`,
    `${DEAD_LETTER_PREFIX}${jobId}`,
    `${FAILED_MONTHS_PREFIX}${jobId}`,
    `${RECOVERED_MONTHS_PREFIX}${jobId}`,
    `${LAST_DEEP_SYNC_PREFIX}${tenantId}:${storeId}`
  )

  const pattern = `${BACKFILL_DONE_PREFIX}${tenantId}:${storeId}:*`
  let cursor = '0'
  do {
    const [nextCursor, keys] = await redis.scan(cursor, 'MATCH', pattern, 'COUNT', 100)
    cursor = nextCursor
    if (keys.length > 0) {
      await redis.del(...keys)
    }
  } while (cursor !== '0')
}
