import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Image, ImageOff } from 'lucide-react'
import { useWorkspaceTabActivity } from '@/components/layout/workspace-tab-activity'
import { LOGISTICS_IMAGE_KEY, PRODUCT_IMAGE_KEY, pickImageSources, ruleImageUrls } from '@/lib/products/product-image'
import { useAuth } from '@/lib/supabase/auth'
import { getSupabase } from '@/lib/supabase/client'
import { productRepresentativeImagePath, useProductRepresentativeImage } from '@/lib/supabase/product-representative-images'
import { cn } from '@/lib/utils'
import { brandQueryKey } from '@/lib/workspace/query-keys'

type ProductPhotoLookupKey = 'id' | 'style_no'
type ProductPhotoRow = {
  id: string
  brand_id: string
  style_no: string
  representative_path: string | null
  original_url: string | null
}

export type LogisticsProductPhotoMatch = {
  // Undefined marks an unmigrated row. Null marks a stored path that cannot be used in this scope.
  path?: string | null
  originalUrl?: string
}

const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i
const sku = /^[\p{L}\p{N}._-]{1,64}$/u
const lookupBatchSize = 50

function scopedPath(source: string | null, companyId: string, brandId: string, styleId: string) {
  const path = productRepresentativeImagePath(source)
  if (!path) return undefined
  const [company, kind, brandOrDraft, styleOrColor] = path.split('/')
  if (company === companyId && (kind === 'draft' || (brandOrDraft === brandId && styleOrColor === styleId))) return path
}

export function matchLogisticsProductPhotos(
  rows: ProductPhotoRow[],
  key: ProductPhotoLookupKey,
  keys: readonly string[],
  companyId: string,
  brandId: string,
) {
  const wanted = new Set(keys)
  const matches = new Map<string, LogisticsProductPhotoMatch>()
  const seen = new Set<string>()
  for (const row of rows) {
    const value = row[key]
    if (row.brand_id !== brandId || !uuid.test(row.id) || !wanted.has(value)) continue
    if (seen.has(value)) {
      matches.delete(value)
      continue
    }
    seen.add(value)
    matches.set(value, {
      path: row.representative_path?.trim() ? scopedPath(row.representative_path, companyId, brandId, row.id) ?? null : undefined,
      originalUrl: row.original_url ?? undefined,
    })
  }
  return matches
}

export function useLogisticsProductPhotos(
  brandId: string,
  key: ProductPhotoLookupKey,
  rawKeys: readonly (string | null)[],
  brandCompanyId?: string,
) {
  const active = useWorkspaceTabActivity()
  const { ready, session, profile } = useAuth()
  const userId = session?.user.id
  const companyId = profile?.companyId ?? ''
  const keys = useMemo(() => {
    const pattern = key === 'id' ? uuid : sku
    return [...new Set(rawKeys.map(value => value?.trim() ?? '').filter(value => pattern.test(value)))].sort()
  }, [key, rawKeys])
  const enabled = active && ready && Boolean(userId) && profile?.status === 'active'
    && uuid.test(companyId) && uuid.test(brandId) && (!brandCompanyId || brandCompanyId === companyId) && keys.length > 0
  const query = useQuery({
    queryKey: brandQueryKey('logistics-product-photos', brandId, companyId, userId, profile?.id, key, keys),
    enabled,
    staleTime: 60_000,
    retry: false,
    queryFn: async ({ signal }) => {
      const rows: ProductPhotoRow[] = []
      const client = getSupabase()
      for (let offset = 0; offset < keys.length; offset += lookupBatchSize) {
        const { data, error } = await client.from('styles')
          .select('id,brand_id,style_no,representative_path:values->>productImagePath,original_url:values->>imageUrl')
          .eq('brand_id', brandId)
          .in(key, keys.slice(offset, offset + lookupBatchSize))
          .abortSignal(signal)
        if (error) throw error
        rows.push(...(data as ProductPhotoRow[] ?? []))
      }
      return matchLogisticsProductPhotos(rows, key, keys, companyId, brandId)
    },
  })
  return { matches: enabled ? query.data : undefined, pending: enabled && query.isPending && query.isFetching }
}

type LogisticsProductPhotoProps = {
  styleNo: string
  logisticsPhoto?: string
  product?: LogisticsProductPhotoMatch
  productPending?: boolean
  alt: string
  size?: number
  loading?: 'lazy' | 'eager'
  fit?: 'contain' | 'cover'
  className?: string
}

const photoVisibility = new WeakMap<Element, () => void>()
let photoObserver: IntersectionObserver | undefined

function observeLogisticsPhoto(element: Element, onNearViewport: () => void) {
  const observer = photoObserver ??= new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (entry.isIntersecting) photoVisibility.get(entry.target)?.()
    }
  }, { rootMargin: '96px' })
  photoVisibility.set(element, onNearViewport)
  observer.observe(element)
  return () => {
    observer.unobserve(element)
    photoVisibility.delete(element)
  }
}

export function LogisticsProductPhoto(props: LogisticsProductPhotoProps) {
  return <PhotoSequence key={JSON.stringify([props.styleNo, props.logisticsPhoto])} {...props} />
}

function PhotoSequence({
  styleNo, logisticsPhoto, product, productPending, alt, size, loading, fit = 'cover', className,
}: LogisticsProductPhotoProps) {
  const active = useWorkspaceTabActivity()
  const [failed, setFailed] = useState<string[]>([])
  const [nearViewport, setNearViewport] = useState(false)
  const placeholderRef = useRef<HTMLDivElement>(null)
  // An empty SKU keeps this lookup limited to the URL attached to the row.
  const attached = pickImageSources(logisticsPhoto, '', LOGISTICS_IMAGE_KEY).find(source => !failed.includes(source))
  const deferSigning = loading === 'lazy' && !nearViewport && typeof IntersectionObserver !== 'undefined'
  const observe = active && deferSigning && !attached && Boolean(product?.path)
  useEffect(() => {
    const element = placeholderRef.current
    if (observe && element) return observeLogisticsPhoto(element, () => setNearViewport(true))
  }, [observe])
  const representative = useProductRepresentativeImage(active && !attached && !deferSigning ? product?.path : null)
  const signed = representative.url && !failed.includes(representative.url) ? representative.url : null
  const pending = active && !attached && Boolean(productPending || representative.pending)
  const original = pending || product?.path !== undefined ? null : [
    ...pickImageSources(product?.originalUrl, styleNo, PRODUCT_IMAGE_KEY),
    ...ruleImageUrls(styleNo, PRODUCT_IMAGE_KEY),
  ].find(source => !source.startsWith('storage://') && !failed.includes(source))
  const src = attached ?? signed ?? original
  const shell = cn(size ? 'shrink-0 overflow-hidden rounded border border-border bg-muted' : 'size-full', className)
  const style = size ? { width: size, height: size } : undefined
  const Placeholder = size ? ImageOff : Image

  return src && active ? (
    <img key={src} src={src} alt={alt} loading={loading} decoding={size ? 'async' : undefined}
      className={cn(shell, fit === 'contain' ? 'object-contain' : 'object-cover')}
      style={style} onError={() => setFailed(previous => [...previous, src])} />
  ) : (
    <div ref={placeholderRef} className={cn(shell, 'flex items-center justify-center text-muted-foreground')} style={style} aria-busy={pending || undefined}>
      {!pending && <Placeholder className={size ? 'size-3 opacity-60' : 'size-8'} aria-hidden />}
    </div>
  )
}
