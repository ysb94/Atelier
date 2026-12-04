import { BrandAvatar } from '@/components/brand/BrandAvatar'
import type { Brand } from '@/lib/types'
import type { ChinaPurchaseBrand } from './china-purchase-model'

export function ChinaPurchaseBrandFace({ code, companyBrand }: { code?: string; companyBrand?: Brand }) {
  return companyBrand
    ? <BrandAvatar brand={companyBrand} className="china-po-brand-face" />
    : code || '—'
}

export function ChinaPurchaseBrandMark({ brand, companyBrand }: {
  brand?: ChinaPurchaseBrand
  companyBrand?: Brand
}) {
  if (companyBrand) return <BrandAvatar brand={companyBrand} className="china-po-mark" label={companyBrand.name} />
  return <span className="china-po-mark" data-tone={brand?.tone ?? 'neutral'} title={brand?.name}
    role={brand ? 'img' : undefined} aria-label={brand?.name}>{brand?.code || '—'}</span>
}
