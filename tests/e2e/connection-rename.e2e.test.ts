import { describe, expect, it } from 'vitest'
import { gqlRaw } from './helpers/gql-client.js'
import { disconnectStoreFully, waitForStoreSyncJobComplete } from './helpers/worker-sync.js'

const CONNECTIONS_QUERY = `
  query Connections {
    connections {
      connectionId
      storeId
      name
      status
      isConnected
    }
  }
`

async function connectStore(
  storeId: string,
  name: string
): Promise<{ state: string }> {
  const authRes = await gqlRaw(`{ authorizationUrl(storeId: "${storeId}") { state } }`)
  expect(authRes.errors).toBeUndefined()
  const { state } = (authRes.data as { authorizationUrl: { state: string } }).authorizationUrl

  const setupRes = await gqlRaw(
    `mutation {
      setupConnection(
        storeId: "${storeId}"
        code: "e2e-auth-code"
        state: "${state}"
        name: "${name}"
      ) {
        success
        error
      }
    }`
  )
  expect(setupRes.errors).toBeUndefined()
  const setup = (
    setupRes.data as { setupConnection: { success: boolean; error: string | null } }
  ).setupConnection
  expect(setup.success).toBe(true)
  expect(setup.error).toBeNull()
  return { state }
}

async function fetchConnection(storeId: string) {
  const listRes = await gqlRaw(CONNECTIONS_QUERY)
  expect(listRes.errors).toBeUndefined()
  const connections = (
    listRes.data as {
      connections: Array<{
        connectionId: string
        storeId: string
        name: string
        status: string
        isConnected: boolean
      }>
    }
  ).connections
  return connections.find((row) => row.storeId === storeId)
}

describe('E2E: Connection rename by connectionId', () => {
  it('GivenActiveConnection_WhenRenameByConnectionId_ThenNameUpdatesAndStoreIdUnchanged', async () => {
    const STORE_ID = 'store-rename-by-conn-id'
    await disconnectStoreFully(STORE_ID)
    await connectStore(STORE_ID, 'Original Name')

    const before = await fetchConnection(STORE_ID)
    expect(before).toBeDefined()
    const connectionId = before!.connectionId

    const renameRes = await gqlRaw(
      `mutation {
        updateConnection(connectionId: "${connectionId}", name: "Loja Matriz") {
          success
          connectionId
          name
          error
        }
      }`
    )
    expect(renameRes.errors).toBeUndefined()
    const rename = (
      renameRes.data as {
        updateConnection: {
          success: boolean
          connectionId: string
          name: string | null
          error: string | null
        }
      }
    ).updateConnection
    expect(rename.success).toBe(true)
    expect(rename.connectionId).toBe(connectionId)
    expect(rename.name).toBe('Loja Matriz')
    expect(rename.error).toBeNull()

    const after = await fetchConnection(STORE_ID)
    expect(after?.name).toBe('Loja Matriz')
    expect(after?.storeId).toBe(STORE_ID)
    expect(after?.connectionId).toBe(connectionId)
  })

  it('GivenDisconnectedConnection_WhenRename_ThenSuccessFalseWithClearError', async () => {
    const STORE_ID = 'store-rename-disconnected'
    await disconnectStoreFully(STORE_ID)
    await connectStore(STORE_ID, 'Temp Store')

    const connected = await fetchConnection(STORE_ID)
    expect(connected).toBeDefined()
    const connectionId = connected!.connectionId

    const disconnectRes = await gqlRaw(
      `mutation {
        disconnectStore(storeId: "${STORE_ID}") {
          success
          jobId
        }
      }`
    )
    expect(disconnectRes.errors).toBeUndefined()
    const disconnect = (
      disconnectRes.data as { disconnectStore: { success: boolean; jobId: string } }
    ).disconnectStore
    expect(disconnect.success).toBe(true)
    await waitForStoreSyncJobComplete(disconnect.jobId)

    const renameRes = await gqlRaw(
      `mutation {
        updateConnection(connectionId: "${connectionId}", name: "Should Fail") {
          success
          connectionId
          name
          error
        }
      }`
    )
    expect(renameRes.errors).toBeUndefined()
    const rename = (
      renameRes.data as {
        updateConnection: {
          success: boolean
          connectionId: string
          name: string | null
          error: string | null
        }
      }
    ).updateConnection
    expect(rename.success).toBe(false)
    expect(rename.name).toBeNull()
    expect(rename.error?.toLowerCase()).toMatch(/not active|disconnected/)
  })

  it('GivenStoreIdRenamed_WhenRenameByConnectionId_ThenSucceeds', async () => {
    const OLD_STORE_ID = 'store-rename-slug-old'
    const NEW_STORE_ID = 'store-rename-slug-new'
    await disconnectStoreFully(OLD_STORE_ID)
    await disconnectStoreFully(NEW_STORE_ID)
    await connectStore(OLD_STORE_ID, 'Slug Test')

    const connected = await fetchConnection(OLD_STORE_ID)
    expect(connected).toBeDefined()
    const connectionId = connected!.connectionId

    const migrateRes = await gqlRaw(
      `mutation {
        updateStoreId(connectionId: "${connectionId}", storeId: "${NEW_STORE_ID}") {
          success
          connectionId
          storeId
          error
        }
      }`
    )
    expect(migrateRes.errors).toBeUndefined()
    const migrate = (
      migrateRes.data as {
        updateStoreId: {
          success: boolean
          connectionId: string
          storeId: string | null
          error: string | null
        }
      }
    ).updateStoreId
    expect(migrate.success).toBe(true)
    expect(migrate.storeId).toBe(NEW_STORE_ID)

    const renameRes = await gqlRaw(
      `mutation {
        updateConnection(connectionId: "${connectionId}", name: "After Slug Change") {
          success
          connectionId
          name
          error
        }
      }`
    )
    expect(renameRes.errors).toBeUndefined()
    const rename = (
      renameRes.data as {
        updateConnection: {
          success: boolean
          connectionId: string
          name: string | null
          error: string | null
        }
      }
    ).updateConnection
    expect(rename.success).toBe(true)
    expect(rename.connectionId).toBe(connectionId)
    expect(rename.name).toBe('After Slug Change')

    const after = await fetchConnection(NEW_STORE_ID)
    expect(after?.name).toBe('After Slug Change')
    expect(after?.storeId).toBe(NEW_STORE_ID)
    expect(after?.connectionId).toBe(connectionId)
  })
})
