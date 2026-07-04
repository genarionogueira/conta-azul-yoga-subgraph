export type ConnectionStatus = 'ACTIVE' | 'DISCONNECTED'

export interface ConnectionDocument {
  tenantId: string
  connectionId: string
  storeId: string
  contaAzulAccountId: string
  name: string
  status: ConnectionStatus
  connectedAt: Date
  disconnectedAt?: Date | null
  updatedAt: Date
}

export interface ConnectionListItem {
  connectionId: string
  storeId: string
  name: string
  status: ConnectionStatus
  connectedAt: string | null
  disconnectedAt: string | null
  isConnected: boolean
}

export function resolveStoreId(doc: Pick<ConnectionDocument, 'storeId'>): string {
  return doc.storeId ?? ''
}

export function normalizeConnectionDocument(doc: ConnectionDocument): ConnectionDocument {
  return {
    ...doc,
    storeId: doc.storeId ?? '',
    connectionId: doc.connectionId ?? doc.storeId,
    contaAzulAccountId: doc.contaAzulAccountId ?? '',
    status: doc.status ?? 'ACTIVE',
    disconnectedAt: doc.disconnectedAt ?? null,
  }
}
