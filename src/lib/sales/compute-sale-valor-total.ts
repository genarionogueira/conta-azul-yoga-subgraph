import type { Db } from 'mongodb'

export interface SaleLineForTotal {
  quantidade?: number | null
  valor?: number | null
}

export function computeSaleValorTotalFromLines(
  lines: SaleLineForTotal[]
): number | null {
  let total = 0
  let hasUsableLine = false

  for (const line of lines) {
    const { quantidade, valor } = line
    if (quantidade == null || valor == null) {
      continue
    }
    hasUsableLine = true
    total += quantidade * valor
  }

  return hasUsableLine ? total : null
}

export async function batchLoadSaleValorTotals(
  db: Db,
  tenantId: string,
  storeId: string,
  saleIds: string[]
): Promise<Map<string, number | null>> {
  const result = new Map<string, number | null>()
  if (saleIds.length === 0) {
    return result
  }

  const uniqueSaleIds = [...new Set(saleIds)]
  const linesBySaleId = new Map<string, SaleLineForTotal[]>()

  for (const saleId of uniqueSaleIds) {
    linesBySaleId.set(saleId, [])
  }

  const docs = await db
    .collection('sale_items')
    .find({
      tenantId,
      storeId,
      saleId: { $in: uniqueSaleIds },
    })
    .toArray()

  for (const doc of docs) {
    const saleId = doc.saleId != null ? String(doc.saleId) : null
    if (!saleId || !linesBySaleId.has(saleId)) {
      continue
    }
    linesBySaleId.get(saleId)!.push({
      quantidade: doc.quantidade as number | null | undefined,
      valor: doc.valor as number | null | undefined,
    })
  }

  for (const saleId of uniqueSaleIds) {
    result.set(saleId, computeSaleValorTotalFromLines(linesBySaleId.get(saleId) ?? []))
  }

  return result
}
