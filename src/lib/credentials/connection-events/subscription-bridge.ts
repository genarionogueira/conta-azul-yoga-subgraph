import {
  CONNECTION_EVENT_APPEND,
  type ConnectionEventBuffer,
} from './buffer.js'
import type { ConnectionEventRecord } from './types.js'
import { getConnectionEventBuffer } from './index.js'

export async function* subscribeConnectionEvents(
  tenantId: string
): AsyncGenerator<ConnectionEventRecord> {
  const buffer: ConnectionEventBuffer = getConnectionEventBuffer()
  const queue: ConnectionEventRecord[] = []
  const wake = { fn: null as (() => void) | null }

  for (const event of buffer.list(tenantId, 100)) {
    queue.push(event)
  }

  const onAppend = (eventTenantId: string, event: ConnectionEventRecord) => {
    if (eventTenantId !== tenantId) {
      return
    }
    queue.push(event)
    if (wake.fn) {
      wake.fn()
      wake.fn = null
    }
  }

  buffer.on(CONNECTION_EVENT_APPEND, onAppend)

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
    buffer.off(CONNECTION_EVENT_APPEND, onAppend)
    if (wake.fn) {
      wake.fn()
    }
  }
}
