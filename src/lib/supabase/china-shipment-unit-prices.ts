import { normalizeHeader } from '@/lib/import/fields'
import { getSupabase } from './client'
import { diagnosticQuery } from './diagnostic-query'

const priceLabel = '중국 단가'
const normalizedPriceLabel = normalizeHeader(priceLabel)
const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const decimalPrice = /^[+-]?(?:(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i

type Brand = { id: string }
type Field = { id: string; label: string }
type UnitPriceRow = { brand_id: string; style_no: string; unit_cost: string | number | null }

function parseUnitPrice(raw: UnitPriceRow['unit_cost']) {
  const text = typeof raw === 'string' ? raw.trim() : ''
  const price = typeof raw === 'number' ? raw : decimalPrice.test(text) ? Number(text.replace(/,/g, '')) : NaN
  return Number.isFinite(price) ? price : undefined
}

export async function listChinaShipmentUnitPrices(companyId: string, skus: readonly string[], signal: AbortSignal) {
  const prices = new Map<string, number>()
  if (!skus.length) return prices
  const supabase = getSupabase()
  const brand = await diagnosticQuery<Brand | null>('app', 'china_shipment_price_brand',
    supabase.from('brands').select('id').eq('company_id', companyId)
      .eq('slug', 'masmarulez').abortSignal(signal).maybeSingle())
  if (!brand) throw new Error('마스마룰즈 상품 데이터의 조회 범위를 확인할 수 없습니다.')

  const fields = await diagnosticQuery<Field[]>('app', 'china_shipment_price_field',
    supabase.from('brand_fields').select('id,label').eq('brand_id', brand.id)
      .is('system_key', null).eq('level', 'style').eq('type', 'number')
      .order('sort_order').order('id').abortSignal(signal))
  const field = fields.find(item => item.label === priceLabel)
    ?? fields.find(item => normalizeHeader(item.label) === normalizedPriceLabel)
  if (!field) return prices
  if (!uuidPattern.test(field.id)) throw new Error('중국 단가 항목을 확인할 수 없습니다.')

  const rows = await diagnosticQuery<UnitPriceRow[]>('app', 'china_shipment_prices',
    supabase.from('styles').select(`brand_id,style_no,unit_cost:values->>"${field.id}"`)
      .eq('brand_id', brand.id).in('style_no', skus).abortSignal(signal))
  const requestedSkus = new Set(skus)
  for (const row of rows) {
    if (row.brand_id !== brand.id || !requestedSkus.has(row.style_no)) continue
    const price = parseUnitPrice(row.unit_cost)
    if (price !== undefined) prices.set(row.style_no, price)
  }
  return prices
}
