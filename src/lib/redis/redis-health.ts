import { Redis } from 'ioredis'

export type RedisHealthResult =
  | { ok: true }
  | { ok: false; reason: string }

export async function checkRedisReachability(
  url: string = process.env.REDIS_URL ?? 'redis://localhost:6379'
): Promise<RedisHealthResult> {
  const client = new Redis(url, {
    connectTimeout: 5_000,
    commandTimeout: 5_000,
    maxRetriesPerRequest: 1,
    lazyConnect: true,
  })

  try {
    await client.connect()
    const pong = await client.ping()
    if (pong !== 'PONG') {
      return { ok: false, reason: `unexpected ping response: ${pong}` }
    }
    return { ok: true }
  } catch (error) {
    return {
      ok: false,
      reason: error instanceof Error ? error.message : 'Redis ping failed',
    }
  } finally {
    client.disconnect()
  }
}
