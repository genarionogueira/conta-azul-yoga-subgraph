import { getDb } from '../mongo/connection.js'
import { getStoreSyncProgressBuffer, STORE_SYNC_PROGRESS_APPEND } from './store-sync-job-buffer.js'
import {
  resolveStoreSyncProcessSnapshot,
  type StoreSyncProcess,
} from './resolve-store-sync-process.js'

export async function* subscribeStoreSyncProcess(
  tenantId: string,
  storeId: string
): AsyncGenerator<StoreSyncProcess> {
  const buffer = getStoreSyncProgressBuffer()
  const queue: StoreSyncProcess[] = []
  const wake = { fn: null as (() => void) | null }
  let emitChain = Promise.resolve()

  const enqueueSnapshot = () => {
    emitChain = emitChain
      .then(async () => {
        queue.push(await resolveStoreSyncProcessSnapshot(tenantId, storeId))
        if (wake.fn) {
          wake.fn()
          wake.fn = null
        }
      })
      .catch((err) => {
        console.error('[store-sync-process] snapshot failed:', err)
      })
  }

  enqueueSnapshot()
  await emitChain

  const onAppend = (eventTenantId: string, eventStoreId: string) => {
    if (eventTenantId !== tenantId || eventStoreId !== storeId) return
    enqueueSnapshot()
  }

  buffer.on(STORE_SYNC_PROGRESS_APPEND, onAppend)

  try {
    while (true) {
      if (queue.length > 0) {
        yield queue.shift()!
        continue
      }
      await new Promise<void>((resolve) => {
        wake.fn = resolve
      })
    }
  } finally {
    buffer.off(STORE_SYNC_PROGRESS_APPEND, onAppend)
    if (wake.fn) {
      wake.fn()
    }
  }
}
