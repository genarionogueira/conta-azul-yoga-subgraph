import { describe, expect, it } from 'vitest'
import { getSchema } from '../../src/schema/index.js'

describe('assembled schema subscription wiring', () => {
  it('attaches subscribe and resolve for contaAzulWorkerSyncEvents', async () => {
    const schema = await getSchema()
    const field = schema.getSubscriptionType()?.getFields().contaAzulWorkerSyncEvents

    expect(field).toBeDefined()
    expect(field?.subscribe).toBeTypeOf('function')
    expect(field?.resolve).toBeTypeOf('function')
  })

  it('attaches subscribe and resolve for storeSyncProgress', async () => {
    const schema = await getSchema()
    const field = schema.getSubscriptionType()?.getFields().storeSyncProgress

    expect(field).toBeDefined()
    expect(field?.subscribe).toBeTypeOf('function')
    expect(field?.resolve).toBeTypeOf('function')
  })

  it('attaches subscribe and resolve for contaAzulConnectionsUpdated', async () => {
    const schema = await getSchema()
    const field = schema.getSubscriptionType()?.getFields().contaAzulConnectionsUpdated

    expect(field).toBeDefined()
    expect(field?.subscribe).toBeTypeOf('function')
    expect(field?.resolve).toBeTypeOf('function')
  })

  it('exposes loadingStatus query and typed storeSyncProgressByStore subscription', async () => {
    const schema = await getSchema()
    const loadingStatusField = schema.getQueryType()?.getFields().loadingStatus
    const progressField = schema.getSubscriptionType()?.getFields().storeSyncProgressByStore

    expect(loadingStatusField).toBeDefined()
    expect(progressField).toBeDefined()
    expect(progressField?.subscribe).toBeTypeOf('function')
    expect(progressField?.resolve).toBeTypeOf('function')

    const progressReturn = progressField?.type.toString()
    expect(progressReturn).toContain('StoreSyncProgressEvent')
  })
})
