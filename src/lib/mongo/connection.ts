import { MongoClient, type Db } from 'mongodb'

let client: MongoClient | undefined
let _db: Db | undefined

const ATTEMPT_BACKOFF_MS = 5_000

const MONGO_CLIENT_OPTIONS = {
  serverSelectionTimeoutMS: 30_000,
  connectTimeoutMS: 30_000,
  retryWrites: true,
} as const

export function isMongoReady(): boolean {
  return _db !== undefined
}

export function getDb(): Db {
  if (!_db) throw new Error('MongoDB not initialized. Call initMongo() first.')
  return _db
}

export async function initMongo(url?: string): Promise<void> {
  const u = url ?? process.env.MONGODB_URL ?? 'mongodb://localhost:27017/conta_azul'
  let attempt = 0

  while (true) {
    attempt += 1
    try {
      client = new MongoClient(u, MONGO_CLIENT_OPTIONS)
      await client.connect()
      _db = client.db()
      console.info(`[mongo] connected on attempt ${attempt}`)
      return
    } catch (err) {
      console.error(
        `[mongo] connect attempt ${attempt} failed: ${(err as Error).message}`
      )
      await client?.close().catch(() => {})
      client = undefined
      _db = undefined
      await new Promise((resolve) => setTimeout(resolve, ATTEMPT_BACKOFF_MS))
    }
  }
}

export async function closeMongo(): Promise<void> {
  await client?.close()
  client = undefined
  _db = undefined
}
