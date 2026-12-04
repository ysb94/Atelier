import type { ChinaPurchaseBrand, ChinaPurchaseData, ChinaPurchaseProduct } from './china-purchase-model'

const itemKey = (brandId: string, sku: string) => JSON.stringify([brandId, sku.trim().toUpperCase()])

export function purchaseCatalogMatches<Product extends ChinaPurchaseProduct>(
  orders: ChinaPurchaseData,
  catalog: (Pick<ChinaPurchaseData, 'brands'> & { products: readonly Product[] }) | undefined,
  preview: boolean,
) {
  const matches = new Map<string, readonly Product[]>()
  if (!catalog) return matches

  const catalogBrandIds = new Set(catalog.brands.map(brand => brand.id))
  const previewBrandIds = new Map<ChinaPurchaseBrand['tone'], string | null>()
  if (preview) {
    for (const brand of catalog.brands) {
      if (brand.tone !== 'neutral') previewBrandIds.set(brand.tone, previewBrandIds.has(brand.tone) ? null : brand.id)
    }
  }
  const orderBrands = new Map(orders.brands.map(brand => [brand.id, brand]))
  const productsByItem = new Map<string, Product[]>()
  for (const product of catalog.products) {
    const key = itemKey(product.brandId, product.sku)
    const products = productsByItem.get(key)
    if (products) products.push(product)
    else productsByItem.set(key, [product])
  }

  for (const product of orders.products) {
    const tone = orderBrands.get(product.brandId)?.tone
    const brandId = catalogBrandIds.has(product.brandId) ? product.brandId : preview && tone ? previewBrandIds.get(tone) : undefined
    if (!brandId) continue
    const matchingProducts = productsByItem.get(itemKey(brandId, product.sku))
    if (matchingProducts) matches.set(product.id, matchingProducts)
  }
  return matches
}

export function purchaseProductsByFactory(orders: ChinaPurchaseData, catalog: ChinaPurchaseData | undefined, preview: boolean) {
  const byFactory = new Map<string, Set<string>>()
  for (const [productId, matches] of purchaseCatalogMatches(orders, catalog, preview)) {
    for (const match of matches) {
      for (const factoryId of match.factoryIds ?? []) {
        const products = byFactory.get(factoryId) ?? new Set<string>()
        products.add(productId)
        byFactory.set(factoryId, products)
      }
    }
  }
  return byFactory
}
