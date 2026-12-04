import { normalizeHeader } from '@/lib/import/fields'
import { getSupabase } from './client'
import { diagnosticQuery } from './diagnostic-query'

const priceLabel = '중국 단가'
const normalizedPriceLabel = normalizeHeader(priceLabel)
const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const decimalPrice = /^[+-]?(?:(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i

const previewSlugs = new Map<string, string>([
  ['mas', 'masmarulez'], ['nee', 'neeoru'], ['voy', 'voyatton'], ['kb', 'kinkblack'],
])
const styleBatchSize = 100

export type ChinaShipmentPriceItem = { brandId: string; sku: string }
type Brand = { id: string; slug: string }
type Field = { id: string; label: string; brand_id: string }
type UnitPriceRow = { brand_id: string; style_no: string; unit_cost: string | number | null }
export const chinaShipmentPriceKey = (brandId: string, sku: string) => JSON.stringify([brandId, sku])

function parseUnitPrice(raw: UnitPriceRow['unit_cost']) {
  const text = typeof raw === 'string' ? raw.trim() : ''
  const price = typeof raw === 'number' ? raw : decimalPrice.test(text) ? Number(text.replace(/,/g, '')) : NaN
  return Number.isFinite(price) ? price : undefined
}

export async function listChinaShipmentUnitPrices(companyId: string, items: readonly ChinaShipmentPriceItem[], signal: AbortSignal) {
  const prices = new Map<string, number>()
  const unavailableBrands = new Set<string>()
  const result = { prices, unavailableBrands }
  if (!items.length) return result
  const supabase = getSupabase()
  const brands = await diagnosticQuery<Brand[]>('app', 'china_shipment_price_brand',
    supabase.from('brands').select('id,slug').eq('company_id', companyId).abortSignal(signal))
  const brandById = new Map(brands.map(brand => [brand.id, brand]))
  const matchesById = new Map<string, Brand | undefined>()
  const requestKeysByBrand = new Map<string, Map<string, Set<string>>>()
  for (const item of items) {
    if (!matchesById.has(item.brandId)) {
      const previewSlug = previewSlugs.get(item.brandId)
      const matches = previewSlug ? brands.filter(brand => brand.slug.toLowerCase().replace(/-/g, '') === previewSlug) : []
      matchesById.set(item.brandId, brandById.get(item.brandId) ?? (matches.length === 1 ? matches[0] : undefined))
    }
    const brand = matchesById.get(item.brandId)
    if (!brand || !uuidPattern.test(brand.id)) {
      unavailableBrands.add(item.brandId)
      continue
    }
    const requestKeys = requestKeysByBrand.get(brand.id) ?? new Map<string, Set<string>>()
    const keys = requestKeys.get(item.sku) ?? new Set<string>()
    keys.add(chinaShipmentPriceKey(item.brandId, item.sku))
    requestKeys.set(item.sku, keys)
    requestKeysByBrand.set(brand.id, requestKeys)
  }
  if (!requestKeysByBrand.size) return result

  const fields = await diagnosticQuery<Field[]>('app', 'china_shipment_price_field',
    supabase.from('brand_fields').select('id,label,brand_id').in('brand_id', [...requestKeysByBrand.keys()])
      .is('system_key', null).eq('level', 'style').eq('type', 'number')
      .order('sort_order').order('id').abortSignal(signal))
  await Promise.all([...requestKeysByBrand].map(async ([brandId, requestKeys]) => {
    const brandFields = fields.filter(field => field.brand_id === brandId)
    const field = brandFields.find(item => item.label === priceLabel)
      ?? brandFields.find(item => normalizeHeader(item.label) === normalizedPriceLabel)
    if (!field) return
    if (!uuidPattern.test(field.id)) throw new Error('중국 단가 항목을 확인할 수 없습니다.')

    const skus = [...requestKeys.keys()]
    for (let start = 0; start < skus.length; start += styleBatchSize) {
      const rows = await diagnosticQuery<UnitPriceRow[]>('app', 'china_shipment_prices',
        supabase.from('styles').select(`brand_id,style_no,unit_cost:values->>"${field.id}"`)
          .eq('brand_id', brandId).in('style_no', skus.slice(start, start + styleBatchSize)).abortSignal(signal))
      for (const row of rows) {
        if (row.brand_id !== brandId) continue
        const price = parseUnitPrice(row.unit_cost)
        if (price === undefined) continue
        for (const key of requestKeys.get(row.style_no) ?? []) prices.set(key, price)
      }
    }
  }))
  return result
}
