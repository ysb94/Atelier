export const sandboxProductPath = '/__atelier-sabangnet-sandbox/product'
export const sandboxExamplesPath = '/__atelier-sabangnet-sandbox/examples'
export const exampleProductCode = '12345678'

export type SandboxProduct = { productCode: string; productName: string }
export type SandboxProductError = 'not_configured' | 'authentication' | 'lookup' | 'response_format' | 'unavailable' | 'busy'
export type SandboxProductResult = { product: SandboxProduct } | { error: SandboxProductError }

export const sandboxExamples = [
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
] as const

export type SandboxExampleId = typeof sandboxExamples[number]['id']
export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue }
export type SandboxExampleResult = {
  id: SandboxExampleId
  status: number | null
  error?: 'lookup' | 'response_format'
  data?: JsonValue
}
export type SandboxExamplesResult = { results: SandboxExampleResult[] } | { error: SandboxProductError }
