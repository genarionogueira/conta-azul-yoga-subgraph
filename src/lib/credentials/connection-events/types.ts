import type { ConnectionListItem } from '../../connections/types.js'

export type ConnectionEventRecord = ConnectionListItem & {
  removed?: boolean
}

export function connectionEventsBufferSize(): number {
  const raw = process.env.CONNECTION_EVENTS_BUFFER_SIZE
  const parsed = raw ? Number.parseInt(raw, 10) : 100
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 100
}
