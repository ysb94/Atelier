import { useState } from 'react'
import type { ChinaPurchaseBrand } from './china-purchase-model'

function BrandLogo({ logoUrl, fallback }: { logoUrl: string; fallback: string }) {
  const [failed, setFailed] = useState(false)
  if (failed) return fallback
  return <img className="china-po-logo" src={logoUrl} alt="" onError={() => setFailed(true)} />
}

export function ChinaPurchaseBrandFace({ code, logoUrl }: { code?: string; logoUrl?: string }) {
  const fallback = code || '—'
  return logoUrl ? <BrandLogo key={logoUrl} logoUrl={logoUrl} fallback={fallback} /> : fallback
}

export function ChinaPurchaseBrandMark({ brand, logoUrl }: { brand?: ChinaPurchaseBrand; logoUrl?: string }) {
  return <span className="china-po-mark" data-tone={brand?.tone ?? 'neutral'} title={brand?.name}
    role={brand ? 'img' : undefined} aria-label={brand?.name}>
    <ChinaPurchaseBrandFace code={brand?.code} logoUrl={logoUrl} />
  </span>
}
