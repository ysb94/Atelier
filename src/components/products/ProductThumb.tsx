import { useEffect, useState } from 'react'
import { ImageOff } from 'lucide-react'
import { productRepresentativeImagePath, useProductRepresentativeImage } from '@/lib/supabase/product-representative-images'
import { cn } from '@/lib/utils'

/**
 * 대표 이미지 칸.
 * 규칙으로 만든 주소는 확장자가 다를 수 있어서 후보를 순서대로 시도하고,
 * 전부 실패하면 대체 표시로 넘어간다.
 */
type ProductThumbProps = {
  sources: string[]
  alt: string
  size?: number
  className?: string
  loading?: 'lazy' | 'eager'
  onCurrentSourceChange?: (url: string | null) => void
}

export function ProductThumb(props: ProductThumbProps) {
  const representative = props.sources.find(source => productRepresentativeImagePath(source))
  if (representative) return <RepresentativeThumb {...props} representative={representative} />
  const original = props.sources.filter(source => !source.startsWith('storage://'))
  return <ImageThumb {...props} sources={original} />
}

function RepresentativeThumb({ representative, ...props }: ProductThumbProps & { representative: string }) {
  const { url, pending } = useProductRepresentativeImage(representative)
  return <ImageThumb {...props} pending={pending} managed sources={url ? [url] : []} />
}

function ImageThumb({
  sources,
  alt,
  size = 24,
  className,
  loading = 'lazy',
  onCurrentSourceChange,
  pending = false,
  managed = false,
}: ProductThumbProps & { pending?: boolean; managed?: boolean }) {
  const notifyWhenLoaded = managed && Boolean(onCurrentSourceChange)
  const key = JSON.stringify(sources)
  const [failure, setFailure] = useState({ key, count: 0 })
  const [loaded, setLoaded] = useState<string | null>(null)
  const index = failure.key === key ? failure.count : 0
  const current = sources[index] ?? null
  const exposedUrl = !notifyWhenLoaded || loaded === current ? current : null

  useEffect(() => {
    onCurrentSourceChange?.(exposedUrl)
  }, [exposedUrl, onCurrentSourceChange])

  const shell = cn(
    'shrink-0 overflow-hidden rounded border border-border bg-muted object-cover',
    className,
  )
  const box = { width: size, height: size }

  if (pending) {
    return <div className={shell} style={box} aria-busy="true" title="대표 이미지를 불러오는 중입니다." />
  }

  if (!current) {
    return (
      <div
        className={cn(shell, 'flex items-center justify-center')}
        style={box}
        title={
          sources.length === 0 && !managed
            ? '대표 이미지가 없습니다.'
            : '이미지를 찾을 수 없습니다.'
        }
      >
        <ImageOff
          className={cn(
            'text-muted-foreground/60',
            size >= 80 ? 'size-8' : 'size-3',
          )}
        />
      </div>
    )
  }

  return (
    <img
      src={current}
      alt={alt}
      loading={loading}
      decoding="async"
      className={shell}
      style={box}
      onLoad={notifyWhenLoaded ? () => setLoaded(current) : undefined}
      onError={() => setFailure({ key, count: index + 1 })}
    />
  )
}
