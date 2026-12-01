export const sandboxProductPath = '/__atelier-sabangnet-sandbox/product'
export const sandboxExamplesPath = '/__atelier-sabangnet-sandbox/examples'
export const exampleProductCode = '12345678'

export type SandboxProduct = { productCode: string; productName: string }
export type SandboxProductError = 'not_configured' | 'authentication' | 'lookup' | 'response_format' | 'unavailable' | 'busy'
export type SandboxProductResult = { product: SandboxProduct } | { error: SandboxProductError }

const orderExamples = [
  { id: 'product', label: '상품 단건', method: 'GET', path: `/product?productCode=${exampleProductCode}` },
  { id: 'notice', label: '상품정보제공고시', method: 'GET', path: '/product-info-notice/WEAR' },
  { id: 'mall-chop', label: '쇼핑몰 · CHOP', method: 'GET', path: '/mall/CHOP' },
  { id: 'mall-shop', label: '쇼핑몰 · SHOP', method: 'GET', path: '/mall/SHOP' },
  { id: 'mall-global', label: '쇼핑몰 · GLOBAL', method: 'GET', path: '/mall/GLOBAL' },
  { id: 'category-list', label: '마이카테고리 전체', method: 'GET', path: '/category' },
  { id: 'category-one', label: '마이카테고리 · 01', method: 'GET', path: '/category/01' },
  { id: 'standard-list', label: '표준카테고리 목록', method: 'GET', path: '/standard-category?largeCategory=FASHION_CLOTHES&page=1&perPage=100' },
  { id: 'standard-one', label: '표준카테고리 · S001172', method: 'GET', path: '/standard-category/S001172' },
  { id: 'orders', label: '주문', method: 'POST', path: '/order' },
  { id: 'inquiries', label: '문의사항', method: 'POST', path: '/cs' },
  { id: 'claims', label: '클레임', method: 'POST', path: '/claim' },
  { id: 'sku', label: 'SKU 상품', method: 'GET', path: '/sku?skuCode=SKU-001' },
] as const

// Sample IDs and dates come from the public sandbox documentation and sample ZIP.
const warehouseExamples = [
  { id: 'warehouse-shipping-products', label: '출고상품 목록', path: '/product/shipping_products?member_id=70&page=1' },
  { id: 'warehouse-sales-products', label: '판매상품 목록', path: '/product/sales_products?member_id=70&page=1' },
  { id: 'warehouse-stock', label: '재고 단건', path: '/inventory/stock/10' },
  { id: 'warehouse-stocks', label: '재고 목록', path: '/inventory/stocks?member_id=70&shipping_product_ids=10&shipping_product_ids=20&page=1' },
  { id: 'warehouse-location-stock', label: '로케이션 재고', path: '/inventory/stock/locations?shipping_product_ids=1&shipping_product_ids=3&loc_type=2&location_id=2' },
  { id: 'warehouse-expiring-stock', label: '유통기한별 재고', path: '/inventory/stock_expire?shipping_product_ids=11&shipping_product_ids=10&page=1' },
  { id: 'warehouse-receiving-plans', label: '입고예정 목록', path: '/inventory/receiving_plans?member_id=70&page=1' },
  { id: 'warehouse-receiving-plan-result', label: '예정대비 입고현황', path: '/inventory/receiving_plan_result/16' },
  { id: 'warehouse-receiving-work', label: '입고작업내역', path: '/inventory/receiving_works?member_id=70&start_dt=20260506&end_dt=20260506&page=1' },
  { id: 'warehouse-orders', label: '발주 목록', path: '/request/orders?member_id=70&page=1' },
  { id: 'warehouse-releases', label: '출고 목록', path: '/releases?page=1' },
  { id: 'warehouse-release-items', label: '출고 대상상품', path: '/release/items?release_ids=18&page=1' },
  { id: 'warehouse-release-item-stock', label: '출고상품 재고할당', path: '/release/item_stocks?release_ids=20&page=1' },
  { id: 'warehouse-shipping-work', label: '출고회차', path: '/release/shipping_work?order_date=20260506&page=1' },
  { id: 'warehouse-shipping-codes', label: '운송장 목록', path: '/release/shipping_codes?member_id=70&request_shipping_dt=20260506&page=1' },
  { id: 'warehouse-returns', label: '반품 목록', path: '/release_return/searchs?member_id=70&start_request_dt=20260502&end_request_dt=20260530&page=1' },
  { id: 'warehouse-locations', label: '로케이션 목록', path: '/locations?page=1' },
] as const

export const sandboxExampleAreas = {
  order: { label: '주문관리', prefix: '/v3/sb' },
  warehouse: { label: '창고관리', prefix: '/v3/sbf' },
} as const

export const sandboxExamples = [
  ...orderExamples.map(example => ({ ...example, area: 'order' as const })),
  ...warehouseExamples.map(example => ({ ...example, area: 'warehouse' as const, method: 'GET' as const })),
]

export type SandboxExampleId = typeof sandboxExamples[number]['id']
export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue }
export type SandboxExampleResult = {
  id: SandboxExampleId
  status: number | null
  error?: 'lookup' | 'response_format'
  responseCode?: string
  reason?: string
  data?: JsonValue
}
export type SandboxExamplesResult = { results: SandboxExampleResult[] } | { error: SandboxProductError }
