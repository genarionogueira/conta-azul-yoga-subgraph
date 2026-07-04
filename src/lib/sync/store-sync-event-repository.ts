import { ObjectId, type Db, type Filter, type Sort } from 'mongodb'
import { EventEmitter } from 'node:events'

export const STORE_SYNC_EVENT_INSERTED = 'store-sync-event-inserted'

export interface StoreSyncEventDoc {
  id: string
  tenantId: string
  storeId: string
  kind: string
  eventType: string
  jobId?: string | null
  phase?: string | null
  status?: string | null
  percentage?: number | null
  message?: string | null
  occurredAt: string
  occurredAtEpoch: number
}

function collectionName(): string {
  return process.env.STORE_SYNC_EVENTS_COLLECTION?.trim() || 'store_sync_events'
}

const insertEmitter = new EventEmitter()

export function onStoreSyncEventInserted(
  listener: (event: StoreSyncEventDoc) => void
): () => void {
  insertEmitter.on(STORE_SYNC_EVENT_INSERTED, listener)
  return () => insertEmitter.off(STORE_SYNC_EVENT_INSERTED, listener)
}

export class StoreSyncEventRepository {
  constructor(private readonly getDb: () => Db) {}

  private collection() {
    return this.getDb().collection<StoreSyncEventDoc>(collectionName())
  }

  async insert(event: Omit<StoreSyncEventDoc, 'id'> & { id?: string }): Promise<StoreSyncEventDoc> {
    const doc: StoreSyncEventDoc = {
      ...event,
      id: event.id ?? new ObjectId().toHexString(),
    }
    await this.collection().insertOne(doc)
    insertEmitter.emit(STORE_SYNC_EVENT_INSERTED, doc)
    return doc
  }

  async findMany(
    filter: Filter<StoreSyncEventDoc>,
    sort: Sort = { occurredAtEpoch: -1 },
    limit = 100
  ): Promise<StoreSyncEventDoc[]> {
    return this.collection().find(filter).sort(sort).limit(limit).toArray()
  }
}

export function resetStoreSyncEventRepositoryForTests(): void {
  insertEmitter.removeAllListeners(STORE_SYNC_EVENT_INSERTED)
}
