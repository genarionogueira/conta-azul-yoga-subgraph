import type { BoolExp } from '../filter/types.js'
import { matchesStoreSyncEventWhere } from './map-to-store-sync-event.js'
import {
  onStoreSyncEventInserted,
  type StoreSyncEventDoc,
} from './store-sync-event-repository.js'

export async function* subscribeStoreSyncEvents(
  tenantId: string,
  where: BoolExp | null | undefined
): AsyncGenerator<StoreSyncEventDoc> {
  const queue: StoreSyncEventDoc[] = []
  const wake = { fn: null as (() => void) | null }

  const onInserted = (event: StoreSyncEventDoc) => {
    if (event.tenantId !== tenantId) {
      return
    }
    if (!matchesStoreSyncEventWhere(event, where)) {
      return
    }
    queue.push(event)
    if (wake.fn) {
      wake.fn()
      wake.fn = null
    }
  }

  const unsubscribe = onStoreSyncEventInserted(onInserted)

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
    unsubscribe()
    if (wake.fn) {
      wake.fn()
    }
  }
}
