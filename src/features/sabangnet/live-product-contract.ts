import type { JsonValue } from './sandbox-product-contract.ts'

export const liveProductPath = '/__atelier-sabangnet-live/product'

export function isLiveProductCode(value: string) {
  return value.length > 0 && !/[^0-9]/.test(value)
}

export type LiveProductError = 'invalid_code' | 'not_configured' | 'authentication' | 'permission'
  | 'not_found' | 'product_failed' | 'code_mismatch' | 'response_format' | 'lookup' | 'unavailable' | 'busy'
export type LiveProduct = { [key: string]: JsonValue }
export type LiveOrderChannels = {
  status: 'complete' | 'partial' | 'unavailable'
  startDate: string
  endDate: string
  rows: { shopName: string; mallProductCode: string }[]
}
export type LiveProductResult = { product: LiveProduct; orderChannels?: LiveOrderChannels } | { error: LiveProductError }
