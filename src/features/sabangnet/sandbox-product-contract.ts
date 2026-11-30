export const sandboxProductPath = '/__atelier-sabangnet-sandbox/product'
export const exampleProductCode = '12345678'

export type SandboxProduct = { productCode: string; productName: string }
export type SandboxProductError = 'not_configured' | 'authentication' | 'lookup' | 'response_format' | 'unavailable' | 'busy'
export type SandboxProductResult = { product: SandboxProduct } | { error: SandboxProductError }
