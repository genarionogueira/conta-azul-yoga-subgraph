import { EventEmitter } from 'node:events'
import type { ConnectionEventRecord } from './types.js'

export const CONNECTION_EVENT_APPEND = 'append'

export class ConnectionEventBuffer extends EventEmitter {
  private readonly maxSize: number
  private readonly byTenant = new Map<string, ConnectionEventRecord[]>()

  constructor(maxSize: number) {
    super()
    this.maxSize = Math.max(1, maxSize)
  }

  append(tenantId: string, event: ConnectionEventRecord): void {
    const events = this.byTenant.get(tenantId) ?? []
    events.unshift(event)
    if (events.length > this.maxSize) {
      events.length = this.maxSize
    }
    this.byTenant.set(tenantId, events)
    this.emit(CONNECTION_EVENT_APPEND, tenantId, event)
  }

  list(tenantId: string, limit = 20): ConnectionEventRecord[] {
    const events = this.byTenant.get(tenantId) ?? []
    const resolvedLimit = limit < 1 ? 1 : limit
    return events.slice(0, resolvedLimit)
  }

  clear(): void {
    this.byTenant.clear()
  }
}
