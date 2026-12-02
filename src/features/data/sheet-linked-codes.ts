import { codeFieldValue } from '@/lib/codes/barcode-fields'
import { PARTNER_COMPONENT_HEADER } from '@/lib/codes/partner-code-import'
import { outboundPartnerDisplayName } from '@/lib/codes/outbound-partner'
import { fieldValueKey } from '@/lib/products/style-fields'
import type {
  BarcodeField, Brand, BrandField, CodeUsageTarget, ProductCode, SabangnetField, SabangnetProduct,
} from '@/lib/types'
import type { PartnerBarcodeField } from '@/lib/supabase/partner-barcode-fields'

type Group = { id: string; label: string }
export type SheetColumn = BrandField & { group?: Group }

type Partner = {
  target: CodeUsageTarget
  fields: PartnerBarcodeField[]
  codes: ProductCode[]
}

export function sheetStyleKey(brandId: string, styleId: string) {
  return brandId + ':' + styleId
}

export function singleCodeStyleId(code: ProductCode) {
  const component = code.components[0]
  return code.components.length === 1 && component.qty === 1 ? component.styleId : undefined
}

interface CodeDefinition<T> {
  brandId: string
  label: string
  key: string
  type: 'text' | 'number'
  value: (code: T) => string
}

type SourceCode = { id: string; brandId: string; code: string }

function codeGroup<T extends SourceCode>(
  group: Group,
  definitions: CodeDefinition<T>[],
  codes: T[],
  styleId: (code: T) => string | undefined,
) {
  const fields = new Map<string, { column: SheetColumn; byBrand: Map<string, (code: T) => string> }>()
  for (const definition of definitions) {
    const { key, type, label, brandId, value } = definition
    const fieldId = JSON.stringify([group.id, key, label, type])
    let field = fields.get(fieldId)
    if (!field) {
      field = {
        column: { id: fieldId, brandId: '', label, type, systemKey: null, owner: 'common', required: false, order: fields.size, level: 'style', options: [], group },
        byBrand: new Map(),
      }
      fields.set(fieldId, field)
    }
    field.byBrand.set(brandId, value)
  }
  const byStyle = new Map<string, T[]>()
  for (const code of codes) {
    const id = styleId(code)
    if (!id) continue
    const key = sheetStyleKey(code.brandId, id)
    const matching = byStyle.get(key) ?? []
    matching.push(code)
    byStyle.set(key, matching)
  }
  for (const matching of byStyle.values()) {
    matching.sort((left, right) => left.code.localeCompare(right.code, 'ko', { numeric: true }) || left.id.localeCompare(right.id))
  }
  const displayFields = [...fields.values()]
  return {
    columns: displayFields.map(({ column }) => column),
    append(brandId: string, key: string, values: Record<string, string>, linked: Record<string, string[]>) {
      const matching = byStyle.get(key)
      if (!matching) return
      for (const { column, byBrand } of displayFields) {
        const getter = byBrand.get(brandId)
        if (!getter) continue
        const entries = matching.map(getter)
        const columnKey = fieldValueKey(column)
        linked[columnKey] = entries
        values[columnKey] = entries.filter((entry) => entry.trim()).join(', ')
      }
    },
  }
}

function sabangnetValue(product: SabangnetProduct, field: SabangnetField) {
  if (field.systemKey === 'code') return product.code
  if (field.systemKey === 'name') return product.name
  if (field.systemKey === 'styles') return product.styles[0]?.styleNo ?? ''
  return product.values[field.id] ?? ''
}

export function buildSheetLinkedCodes(input: {
  brands: Brand[]
  ownCodes: ProductCode[]
  ownFields: BarcodeField[]
  sabangnetProducts: SabangnetProduct[]
  sabangnetFields: SabangnetField[]
  partners: Partner[]
}) {
  const { brands, ownCodes, ownFields, sabangnetProducts, sabangnetFields, partners } = input
  const brandById = new Map(brands.map((brand) => [brand.id, brand]))
  const own = codeGroup(
    { id: 'own', label: '88코드 관리' },
    ownFields.map((field) => ({
      brandId: field.brandId, label: field.label, key: field.systemKey ?? 'custom', type: field.type,
      value: (code: ProductCode) => codeFieldValue(code, field),
    })),
    ownCodes.filter((code) => code.kind === 'own'),
    singleCodeStyleId,
  )
  const sabangnet = codeGroup(
    { id: 'sabangnet', label: '사방넷코드 관리' },
    sabangnetFields.map((field) => ({
      brandId: field.brandId, label: field.label, key: field.systemKey ?? 'custom', type: field.type,
      value: (product: SabangnetProduct) => sabangnetValue(product, field),
    })),
    sabangnetProducts,
    (product) => product.styles.length === 1 ? product.styles[0].styleId : undefined,
  )
  const partnerGroups = partners.map(({ target, fields, codes }) => {
    const { brandId, id } = target
    const name = outboundPartnerDisplayName(target)
    const brandSuffix = brands.length > 1 ? ' (' + (brandById.get(brandId)?.name ?? '') + ')' : ''
    return codeGroup(
      { id: 'partner:' + sheetStyleKey(brandId, id), label: '거래처 · ' + name + brandSuffix },
      [
        { brandId, label: name + ' 바코드', key: 'barcode', type: 'text', value: (code: ProductCode) => code.code },
        ...fields.map((field) => ({
          brandId, label: field.label, key: field.id, type: field.type,
          value: (code: ProductCode) => code.values[field.id] ?? '',
        })),
        { brandId, label: PARTNER_COMPONENT_HEADER, key: 'components', type: 'text', value: (code) => code.components[0]?.styleNo ?? '' },
      ],
      codes.filter((code) => code.brandId === brandId && code.kind === 'partner' && code.usageTargetId === id),
      singleCodeStyleId,
    )
  })
  const groups = [own, sabangnet, ...partnerGroups]
  return {
    columns: groups.flatMap((group) => group.columns),
    append(brandId: string, styleId: string, values: Record<string, string>) {
      const linked: Record<string, string[]> = {}
      const key = sheetStyleKey(brandId, styleId)
      for (const group of groups) group.append(brandId, key, values, linked)
      return linked
    },
  }
}
