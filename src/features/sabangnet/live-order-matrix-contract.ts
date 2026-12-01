export const liveOrderMatrixPath = '/__atelier-sabangnet-live/order-matrix'

export type LiveOrderMatrixRow = { productCode: string; shopName: string; mallProductCode: string }

export type LiveOrderMatrixResult =
  | { status: 'complete' | 'partial'; startDate: string; endDate: string; rows: LiveOrderMatrixRow[] }
  | { error: 'not_configured' | 'authentication' | 'permission' | 'lookup' | 'unavailable' | 'busy' }
