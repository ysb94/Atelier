import type { LiveOrderMatrixResult } from './live-order-matrix-contract.ts'

export const liveOrderLinksPath = '/__atelier-sabangnet-live/order-links'
export const maxOrderLinkDays = 30

export type LiveOrderLinksQuery = { mallProductCode: string; startDate: string; endDate: string }
export type LiveOrderLink = {
  shopName: string
  shopAccount: string
  collectedOption: string
  productCode: string
  unitCode: string
  confirmedOption: string
  count: number
}
export type LiveOrderLinksResult =
  | { status: 'complete' | 'partial'; rows: LiveOrderLink[] }
  | Extract<LiveOrderMatrixResult, { error: string }>
  | { error: 'invalid_input' }

const seoulDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' })

export function orderLinkDateRange(now = Date.now()) {
  const endDate = seoulDate.format(now)
  const startDate = new Date(Date.parse(endDate) - (maxOrderLinkDays - 1) * 86_400_000).toISOString().slice(0, 10)
  return { startDate, endDate }
}

export function parseOrderLinksQuery(params: URLSearchParams, now = Date.now()): LiveOrderLinksQuery | undefined {
  const mallProductCode = params.get('mallProductCode')?.trim()
  const startDate = params.get('startDate')
  const endDate = params.get('endDate')
  const validDate = (value: string | null): value is string =>
    Boolean(value && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value))
      && new Date(value).toISOString().startsWith(value + 'T'))
  if (params.size !== 3 || !mallProductCode || mallProductCode.length > 100 || /[\u0000-\u001f\u007f]/.test(mallProductCode)
    || !validDate(startDate) || !validDate(endDate) || startDate > endDate || endDate > seoulDate.format(now)
    || Date.parse(endDate) - Date.parse(startDate) >= maxOrderLinkDays * 86_400_000) return
  return { mallProductCode, startDate, endDate }
}
