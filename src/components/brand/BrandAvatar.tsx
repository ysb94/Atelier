import { useState } from 'react'
import { cn } from '@/lib/utils'
import type { Brand } from '@/lib/types'

type BrandAvatarProps = {
  brand: Pick<Brand, 'name' | 'color' | 'logoUrl'>
  className?: string
  textClassName?: string
  label?: string
}

export function BrandAvatar({
  brand,
  className,
  textClassName,
  label,
}: BrandAvatarProps) {
  const [failedLogoUrl, setFailedLogoUrl] = useState<string>()
  const initials = brand.name.trim().slice(0, 2).toUpperCase() || 'BR'
  const logoUrl = brand.logoUrl
  const accessibility = label ? { role: 'img', 'aria-label': label, title: label } : undefined

  if (logoUrl && logoUrl !== failedLogoUrl) {
    return (
      <div
        {...accessibility}
        className={cn(
          'shrink-0 overflow-hidden rounded-xl bg-muted',
          className,
        )}
      >
        <img
          src={logoUrl}
          alt={label ? '' : `${brand.name} 로고`}
          className="size-full object-cover"
          onError={() => setFailedLogoUrl(logoUrl)}
        />
      </div>
    )
  }

  return (
    <div
      {...accessibility}
      className={cn(
        'flex shrink-0 items-center justify-center rounded-xl text-sm font-bold text-white',
        className,
      )}
      style={{ backgroundColor: brand.color }}
    >
      <span className={textClassName}>{initials}</span>
    </div>
  )
}
