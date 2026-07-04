import type { ConnectionListItem } from '../../connections/types.js'
import { ConnectionEventBuffer } from './buffer.js'
import { connectionEventsBufferSize } from './types.js'

export type { ConnectionEventRecord } from './types.js'

let sharedBuffer: ConnectionEventBuffer | null = null

export function getConnectionEventBuffer(): ConnectionEventBuffer {
  if (!sharedBuffer) {
    sharedBuffer = new ConnectionEventBuffer(connectionEventsBufferSize())
  }
  return sharedBuffer
}

export function resetConnectionEventsForTests(): void {
  sharedBuffer?.clear()
  sharedBuffer = null
}

export function publishConnectionUpdated(
  tenantId: string,
  connection: ConnectionListItem
): void {
  getConnectionEventBuffer().append(tenantId, { ...connection, removed: false })
}

export function publishConnectionRemoved(
  tenantId: string,
  connection: ConnectionListItem
): void {
  getConnectionEventBuffer().append(tenantId, { ...connection, removed: true })
}
