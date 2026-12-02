import { useEffect, useMemo } from 'react'
import { useQueries, useQueryClient } from '@tanstack/react-query'
import { getCodeUsageTargets, getPartnerBarcodeFields, getProductCodes, getSabangnetProducts } from '@/lib/api'
import { BARCODE_SYSTEM_FIELDS } from '@/lib/codes/barcode-fields'
import { SABANGNET_SYSTEM_FIELDS } from '@/lib/codes/sabangnet-fields'
import { combineListQueries, flattenListQueries } from '@/lib/query/list-queries'
import { getSupabase } from '@/lib/supabase/client'
import type { PartnerBarcodeField } from '@/lib/supabase/partner-barcode-fields'
import type { BarcodeField, Brand, CodeUsageTarget, ProductCode, SabangnetField, SabangnetProduct } from '@/lib/types'
import { buildSheetLinkedCodes, sheetStyleKey, singleCodeStyleId } from './sheet-linked-codes'

type CodeField = BarcodeField | SabangnetField
type FieldRow<T extends CodeField> = {
  id: string
  label: string
  system_key: T['systemKey']
  type: T['type']
  sort_order: number
}

async function readSheetCodeFields<T extends CodeField>(
  table: 'barcode_fields' | 'sabangnet_fields',
  brandId: string,
  defaults: ReadonlyArray<Pick<T, 'label' | 'systemKey' | 'type'>>,
): Promise<T[]> {
  // The management screen can create default headers. The data sheet only reads.
  const { data, error } = await getSupabase()
    .from(table)
    .select('id, label, system_key, type, sort_order')
    .eq('brand_id', brandId)
    .order('sort_order', { ascending: true })
  if (error) throw error
  const rows = (data ?? []) as FieldRow<T>[]
  return (rows.length > 0
    ? rows.map((row) => ({ id: row.id, brandId, label: row.label, systemKey: row.system_key, type: row.type, order: row.sort_order }))
    : defaults.map((field, order) => ({ ...field, brandId, id: field.systemKey ?? '', order }))) as T[]
}

export function useSheetLinkedCodes(brands: Brand[], ownCodes: ProductCode[], wholeSheet: boolean, active: boolean) {
  const client = useQueryClient()
  const queryBrands = wholeSheet ? brands : []
  const ownFields = useQueries({
    queries: queryBrands.map(({ id }) => ({
      queryKey: ['barcodeFields', id, 'data-sheet'],
      queryFn: () => readSheetCodeFields<BarcodeField>('barcode_fields', id, BARCODE_SYSTEM_FIELDS),
      enabled: active,
    })),
    combine: combineListQueries<BarcodeField>,
  })
  const sabangnetFields = useQueries({
    queries: queryBrands.map(({ id }) => ({
      queryKey: ['sabangnetFields', id, 'data-sheet'],
      queryFn: () => readSheetCodeFields<SabangnetField>('sabangnet_fields', id, SABANGNET_SYSTEM_FIELDS),
      enabled: active,
    })),
    combine: combineListQueries<SabangnetField>,
  })
  const sabangnetProducts = useQueries({
    queries: queryBrands.map(({ id }) => ({
      queryKey: ['sabangnetProducts', id],
      queryFn: () => getSabangnetProducts(id),
      enabled: active,
    })),
    combine: combineListQueries<SabangnetProduct>,
  })
  const targets = useQueries({
    queries: queryBrands.map(({ id }) => ({
      queryKey: ['codeUsageTargets', id],
      queryFn: () => getCodeUsageTargets(id),
      enabled: active,
    })),
    combine: combineListQueries<CodeUsageTarget>,
  })
  const partnerCodes = useQueries({
    queries: queryBrands.map(({ id }) => ({
      queryKey: ['productCodes', id, 'partner'],
      queryFn: () => getProductCodes(id, 'partner'),
      enabled: active,
      staleTime: 0,
    })),
    combine: combineListQueries<ProductCode>,
  })

  useEffect(() => {
    if (!wholeSheet) return
    // Partner editors invalidate the individual target key. Relay that to the brand-wide read.
    return client.getQueryCache().subscribe((event) => {
      if (event.type !== 'updated' || event.action.type !== 'invalidate') return
      const [root, brandId, kind, targetId] = event.query.queryKey
      if (root !== 'productCodes' || kind !== 'partner' || !targetId || !brands.some((brand) => brand.id === brandId)) return
      void client.invalidateQueries({ queryKey: ['productCodes', brandId, 'partner'], exact: true })
    })
  }, [brands, client, wholeSheet])

  const partners = useMemo(() => {
    const codesByTarget = new Map<string, ProductCode[]>()
    for (const code of flattenListQueries(partnerCodes)) {
      if (code.kind !== 'partner' || !code.usageTargetId || !singleCodeStyleId(code)) continue
      const key = sheetStyleKey(code.brandId, code.usageTargetId)
      const codes = codesByTarget.get(key) ?? []
      codes.push(code)
      codesByTarget.set(key, codes)
    }
    return flattenListQueries(targets).flatMap((target) => {
      const codes = codesByTarget.get(sheetStyleKey(target.brandId, target.id))
      return codes ? [{ target, codes }] : []
    })
  }, [targets, partnerCodes])

  const partnerFields = useQueries({
    queries: partners.map(({ target }) => ({
      queryKey: ['partnerBarcodeFields', target.brandId, target.id],
      queryFn: () => getPartnerBarcodeFields(target.brandId, target.id),
      enabled: active,
    })),
    combine: combineListQueries<PartnerBarcodeField>,
  })

  const display = useMemo(() => buildSheetLinkedCodes({
    brands,
    ownCodes,
    ownFields: flattenListQueries(ownFields),
    sabangnetFields: flattenListQueries(sabangnetFields),
    sabangnetProducts: flattenListQueries(sabangnetProducts),
    partners: partners.map((partner, index) => ({ ...partner, fields: partnerFields.data[index] ?? [] })),
  }), [brands, ownCodes, ownFields, sabangnetFields, sabangnetProducts, partners, partnerFields.data])

  const queries = [ownFields, sabangnetFields, sabangnetProducts, targets, partnerCodes, partnerFields]
  return {
    display,
    loading: queries.some((query) => query.loading),
    incomplete: queries.some((query) => query.errorIndexes.some((index) => query.data[index] === undefined)),
  }
}
