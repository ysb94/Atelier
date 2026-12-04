import { useMemo } from 'react'
import { useOptionalCompanyBrandScope } from '@/components/layout/company-brand-scope'
import type { Brand } from '@/lib/types'

const previewAliases = [
  ['mas', ['mas', 'masmarulez', 'm']],
  ['nee', ['nee', 'neeoru', 'n']],
  ['voy', ['voy', 'voyatton', 'v']],
  ['kb', ['kb', 'kinkblack']],
] as const

const normalizeBrand = (value?: string | null) => value?.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

function chinaPurchaseBrandLogos(brands: readonly Brand[]): ReadonlyMap<string, string> {
  const logos = new Map<string, string>()
  for (const brand of brands) {
    if (brand.logoUrl?.trim()) logos.set(brand.id, brand.logoUrl)
  }
  for (const [id, aliases] of previewAliases) {
    const keys = new Set<string>(aliases)
    const matches = brands.filter(brand => [brand.name, brand.slug, brand.styleNumberPrefix]
      .some(value => keys.has(normalizeBrand(value) ?? '')))
    if (matches.length === 1 && matches[0].logoUrl?.trim()) logos.set(id, matches[0].logoUrl)
  }
  return logos
}

export function useChinaPurchaseBrandLogos(): ReadonlyMap<string, string> {
  const brands = useOptionalCompanyBrandScope()?.brands
  return useMemo(() => chinaPurchaseBrandLogos(brands ?? []), [brands])
}
