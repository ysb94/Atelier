import type { LiveProduct } from './live-product-contract.ts'

export const editableLiveProductCode = '101982'
export const liveProductEditPath = '/__atelier-sabangnet-live/product-edit'

export type LiveProductEditField = { previous: string | null; next: string }

export type LiveProductEditRequest = {
  productCode: string
  printProductName?: LiveProductEditField
  detailHtml?: LiveProductEditField
  optionAliases?: (LiveProductEditField & { optionDetailName: string })[]
}

export type LiveProductEditCheck = {
  field: 'printProductName' | 'detailHtml' | 'optionAlias'
  optionDetailName?: string
  requested: string
  actual: string | null
  applied: boolean
}

export type LiveProductEditResult =
  | { status: 'verified' | 'unverified'; product?: LiveProduct; checks: LiveProductEditCheck[]; reason?: string }
  | {
      error: 'invalid_input' | 'not_configured' | 'authentication' | 'permission' | 'unavailable'
        | 'busy' | 'not_found' | 'conflict' | 'vendor_rejected' | 'lookup'
      reason?: string
      product?: LiveProduct
    }
