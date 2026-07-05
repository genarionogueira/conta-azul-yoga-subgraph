import { MongoClient, type Db } from 'mongodb'

let client: MongoClient | undefined
let _db: Db | undefined

const MAX_CONNECT_ATTEMPTS = 12
const ATTEMPT_BACKOFF_MS = 5_000

const MONGO_CLIENT_OPTIONS = {
  serverSelectionTimeoutMS: 30_000,
  connectTimeoutMS: 30_000,
  retryWrites: true,
} as const

export function getDb(): Db {
  if (!_db) throw new Error('MongoDB not initialized. Call initMongo() first.')
  return _db
}

export async function initMongo(url?: string): Promise<void> {
  const u = url ?? process.env.MONGODB_URL ?? 'mongodb://localhost:27017/conta_azul'
  let lastErr: unknown

  for (let attempt = 1; attempt <= MAX_CONNECT_ATTEMPTS; attempt++) {
    try {
      client = new MongoClient(u, MONGO_CLIENT_OPTIONS)
      await client.connect()
      _db = client.db()
      return
    } catch (err) {
      lastErr = err
      console.error(
        `[mongo] connect attempt ${attempt}/${MAX_CONNECT_ATTEMPTS} failed: ${(err as Error).message}`
      )
      await client?.close().catch(() => {})
      client = undefined
      _db = undefined
      if (attempt < MAX_CONNECT_ATTEMPTS) {
        await new Promise((resolve) => setTimeout(resolve, ATTEMPT_BACKOFF_MS))
      }
    }
  }

  throw lastErr
}

export async function closeMongo(): Promise<void> {
  await client?.close()
  client = undefined
  _db = undefined
}
