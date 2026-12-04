import type { ChinaPurchaseBrand, ChinaPurchaseData } from './china-purchase-model'

const itemKey = (brandId: string, sku: string) => JSON.stringify([brandId, sku.trim().toUpperCase()])

export function purchaseProductsByFactory(
  orders: ChinaPurchaseData,
  catalog: ChinaPurchaseData | undefined,
  preview: boolean,
) {
  const byFactory = new Map<string, Set<string>>()
  if (!catalog) return byFactory

  const catalogBrandIds = new Set(catalog.brands.map(brand => brand.id))
  const previewBrandIds = new Map<ChinaPurchaseBrand['tone'], string | null>()
  if (preview) {
    for (const brand of catalog.brands) {
      if (brand.tone !== 'neutral') previewBrandIds.set(brand.tone, previewBrandIds.has(brand.tone) ? null : brand.id)
    }
  }
  const orderBrands = new Map(orders.brands.map(brand => [brand.id, brand]))
  const factoryIdsByItem = new Map<string, Set<string>>()
  for (const product of catalog.products) {
    if (!product.factoryIds?.length) continue
    const key = itemKey(product.brandId, product.sku)
    const factoryIds = factoryIdsByItem.get(key) ?? new Set<string>()
    for (const factoryId of product.factoryIds) factoryIds.add(factoryId)
    factoryIdsByItem.set(key, factoryIds)
  }

  for (const product of orders.products) {
    const tone = orderBrands.get(product.brandId)?.tone
    const brandId = catalogBrandIds.has(product.brandId) ? product.brandId : preview && tone ? previewBrandIds.get(tone) : undefined
    if (!brandId) continue
    for (const factoryId of factoryIdsByItem.get(itemKey(brandId, product.sku)) ?? []) {
      const products = byFactory.get(factoryId) ?? new Set<string>()
      products.add(product.id)
      byFactory.set(factoryId, products)
    }
  }
  return byFactory
}
