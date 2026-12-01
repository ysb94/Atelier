import { sandboxExamples, type JsonValue, type SandboxExampleId } from './sandbox-product-contract.ts'

export const liveReadsPath = '/__atelier-sabangnet-live/reads'
export type LiveReadId = SandboxExampleId

const unpaged = new Set<LiveReadId>([
  'product', 'sku', 'notice', 'mall-chop', 'mall-shop', 'mall-global', 'category-list', 'category-one', 'standard-one',
  'warehouse-stock', 'warehouse-location-stock', 'warehouse-receiving-plan-result',
])

export const liveReadOperations = sandboxExamples.map(({ id, area, label }) => ({ id, area, label, paged: !unpaged.has(id) }))

export type LiveReadRequest = {
  operation: 'all' | LiveReadId
  page?: number
  startDate?: string
  endDate?: string
  productCode?: string
  customProductCode?: string
  skuCode?: string
  noticeType?: string
  categoryCode?: string
  standardLargeCategory?: string
  standardCategoryCode?: string
  shippingProductId?: string
  shippingProductIds?: string
  receivingPlanId?: string
  releaseIds?: string
  shippingOrderInfoId?: string
  releaseCodes?: string
  memberId?: string
  warehouseDate?: string
}

export type LiveReadInputKey = Exclude<keyof LiveReadRequest, 'operation'>

export type LiveReadItem = {
  id: LiveReadId
  state: 'ok' | 'failed' | 'skipped'
  status?: number
  responseCode?: string
  reason?: string
  missing?: LiveReadInputKey[]
  data?: JsonValue
  page?: number
  hasNextPage?: boolean
  totalPages?: number
  totalCount?: number
}

export type LiveReadsResult = { results: LiveReadItem[] } | {
  error: 'invalid_input' | 'not_configured' | 'authentication' | 'unavailable' | 'busy' | 'lookup'
  reason?: string
}
