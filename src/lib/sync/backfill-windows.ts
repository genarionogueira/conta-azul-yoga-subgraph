export interface SalesWindow {
  dataInicio: string
  dataFim: string
  chunkIndex: number
  chunkTotal: number
}

export function backfillMonths(): number {
  const raw = process.env.BACKFILL_MONTHS?.trim()
  const parsed = raw ? Number.parseInt(raw, 10) : 24
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 24
}

export function monthStart(date: Date, monthsBack = 0): Date {
  const month = date.getUTCMonth() - monthsBack
  const year = date.getUTCFullYear() + Math.floor(month / 12)
  const normalizedMonth = ((month % 12) + 12) % 12
  return new Date(Date.UTC(year, normalizedMonth, 1))
}

export function monthEndIso(date: Date): string {
  const end = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0))
  return end.toISOString().slice(0, 10)
}

export function monthStartIso(date: Date): string {
  return monthStart(date).toISOString().slice(0, 10)
}

export function planSalesWindowsFromDate(
  oldestMonthStart: Date,
  now: Date = new Date()
): SalesWindow[] {
  const windows: SalesWindow[] = []
  let cursor = monthStart(oldestMonthStart)
  const endMonth = monthStart(now)

  while (cursor <= endMonth) {
    windows.push({
      dataInicio: monthStartIso(cursor),
      dataFim: monthEndIso(cursor),
      chunkIndex: windows.length,
      chunkTotal: 0,
    })
    if (cursor.getUTCMonth() === 11) {
      cursor = new Date(Date.UTC(cursor.getUTCFullYear() + 1, 0, 1))
    } else {
      cursor = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 1))
    }
  }

  const chunkTotal = windows.length
  return windows.map((window) => ({ ...window, chunkTotal }))
}

export function planSalesWindows(now: Date = new Date()): SalesWindow[] {
  const months = backfillMonths()
  const start = monthStart(now, months - 1)
  return planSalesWindowsFromDate(start, now)
}

export function backfillDoneKey(
  tenantId: string,
  storeId: string,
  jobId: string
): string {
  return `conta_azul:backfill:done:${tenantId}:${storeId}:${jobId}`
}
