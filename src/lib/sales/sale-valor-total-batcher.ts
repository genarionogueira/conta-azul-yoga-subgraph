import type { Db } from 'mongodb'
import { batchLoadSaleValorTotals } from './compute-sale-valor-total.js'

function batchKey(tenantId: string, storeId: string): string {
  return `${tenantId}\0${storeId}`
}

function cacheKey(tenantId: string, storeId: string, saleId: string): string {
  return `${tenantId}\0${storeId}\0${saleId}`
}

export interface SaleValorTotalBatcher {
  load(tenantId: string, storeId: string, saleId: string): Promise<number | null>
}

export function createSaleValorTotalBatcher(getDb: () => Db): SaleValorTotalBatcher {
  const cache = new Map<string, number | null>()
  const pendingByKey = new Map<string, Set<string>>()
  let scheduled = false
  let flushPromise: Promise<void> | null = null

  async function flush(): Promise<void> {
    scheduled = false
    flushPromise = null
    const snapshot = new Map(pendingByKey)
    pendingByKey.clear()

    for (const [key, saleIds] of snapshot) {
      const separator = key.indexOf('\0')
      const tenantId = key.slice(0, separator)
      const storeId = key.slice(separator + 1)
      const totals = await batchLoadSaleValorTotals(getDb(), tenantId, storeId, [...saleIds])
      for (const [saleId, total] of totals) {
        cache.set(cacheKey(tenantId, storeId, saleId), total)
      }
    }
  }

  function scheduleFlush(): Promise<void> {
    if (!scheduled) {
      scheduled = true
      flushPromise = new Promise((resolve) => {
        queueMicrotask(async () => {
          await flush()
          resolve()
        })
      })
    }
    return flushPromise!
  }

  return {
    async load(tenantId: string, storeId: string, saleId: string): Promise<number | null> {
      const hit = cache.get(cacheKey(tenantId, storeId, saleId))
      if (hit !== undefined) {
        return hit
      }

      const key = batchKey(tenantId, storeId)
      let pending = pendingByKey.get(key)
      if (!pending) {
        pending = new Set()
        pendingByKey.set(key, pending)
      }
      pending.add(saleId)
      await scheduleFlush()
      return cache.get(cacheKey(tenantId, storeId, saleId)) ?? null
    },
  }
}
