import { useMemo } from 'react'
import { useOptionalCompanyBrandScope } from '@/components/layout/company-brand-scope'
import type { Brand } from '@/lib/types'

const previewAliases = [
  ['mas', ['mas', 'masmarulez', 'm']],
  ['nee', ['nee', 'neeoru', 'neeorn', 'n']],
  ['voy', ['voy', 'voyatton', 'v']],
  ['kb', ['kb', 'kinkblack']],
] as const

const normalizeBrand = (value?: string | null) => value?.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

function chinaPurchaseBrands(brands: readonly Brand[]): ReadonlyMap<string, Brand> {
  const byId = new Map(brands.map(brand => [brand.id, brand]))
  for (const [id, aliases] of previewAliases) {
    if (byId.has(id)) continue
    const keys = new Set<string>(aliases)
    const matches = brands.filter(brand => [brand.name, brand.slug, brand.styleNumberPrefix]
      .some(value => keys.has(normalizeBrand(value) ?? '')))
    if (matches.length === 1) byId.set(id, matches[0])
  }
  return byId
}

export function useChinaPurchaseBrands(): ReadonlyMap<string, Brand> {
  const brands = useOptionalCompanyBrandScope()?.brands
  return useMemo(() => chinaPurchaseBrands(brands ?? []), [brands])
}
