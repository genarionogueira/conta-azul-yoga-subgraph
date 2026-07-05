import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const connectMock = vi.fn()
const closeMock = vi.fn().mockResolvedValue(undefined)
const dbMock = vi.fn().mockReturnValue({ name: 'test-db' })

vi.mock('mongodb', () => ({
  MongoClient: vi.fn().mockImplementation(() => ({
    connect: connectMock,
    close: closeMock,
    db: dbMock,
  })),
}))

describe('initMongo', () => {
  beforeEach(async () => {
    vi.resetModules()
    connectMock.mockReset()
    closeMock.mockReset().mockResolvedValue(undefined)
    dbMock.mockReset().mockReturnValue({ name: 'test-db' })
    vi.useFakeTimers()
  })

  afterEach(async () => {
    vi.useRealTimers()
    const mod = await import('../../src/lib/mongo/connection.js')
    await mod.closeMongo()
  })

  async function loadConnection() {
    return import('../../src/lib/mongo/connection.js')
  }

  it('connects on first attempt', async () => {
    connectMock.mockResolvedValue(undefined)
    const { initMongo, getDb } = await loadConnection()

    await initMongo('mongodb://localhost:27017/test')

    expect(connectMock).toHaveBeenCalledTimes(1)
    expect(getDb()).toEqual({ name: 'test-db' })
  })

  it('retries transient failures then succeeds', async () => {
    connectMock
      .mockRejectedValueOnce(new Error('getaddrinfo EAI_AGAIN'))
      .mockRejectedValueOnce(new Error('getaddrinfo EAI_AGAIN'))
      .mockResolvedValueOnce(undefined)

    const { initMongo, getDb } = await loadConnection()
    const pending = initMongo('mongodb://localhost:27017/test')

    await vi.advanceTimersByTimeAsync(5_000)
    await vi.advanceTimersByTimeAsync(5_000)
    await pending

    expect(connectMock).toHaveBeenCalledTimes(3)
    expect(getDb()).toEqual({ name: 'test-db' })
  })

  it('throws after max connect attempts', async () => {
    connectMock.mockRejectedValue(new Error('persistent failure'))

    const { initMongo } = await loadConnection()
    const pending = initMongo('mongodb://localhost:27017/test')

    const rejection = expect(pending).rejects.toThrow('persistent failure')

    for (let i = 0; i < MAX_CONNECT_ATTEMPTS - 1; i++) {
      await vi.advanceTimersByTimeAsync(5_000)
    }

    await rejection
    expect(connectMock).toHaveBeenCalledTimes(12)
  })
})

const MAX_CONNECT_ATTEMPTS = 12
