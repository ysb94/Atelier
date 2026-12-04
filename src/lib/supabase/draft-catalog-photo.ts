import { DRAFT_CATALOG_PHOTO_PREFIX, isDraftCatalogPhoto } from '@/lib/drafts/color-photo'
import { shrinkImageDataUrl } from '@/lib/images'
import { getSupabase } from './client'

export const draftCatalogPhotoWritesEnabled = import.meta.env.VITE_ATELIER_DRAFT_VISUAL_STORAGE === 'true'

export async function saveDraftCatalogPhoto(
  companyId: string,
  draftId: string,
  colorId: string,
  photo: string,
): Promise<string> {
  if (isDraftCatalogPhoto(photo)) return photo

  const webp = await shrinkImageDataUrl(photo, 640, 0.82, { format: 'image/webp', forceFormat: true })
  const webpPrefix = 'data:image/webp;base64,'
  if (!webp.startsWith(webpPrefix)) throw new Error('WebP 이미지를 만들지 못했습니다.')
  const bytes = Uint8Array.from(atob(webp.slice(webpPrefix.length)), char => char.charCodeAt(0))
  const file = new Blob([bytes], { type: 'image/webp' })
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
  const path = `${companyId}/draft/${draftId}/${colorId}/${hash}.webp`
  const reference = DRAFT_CATALOG_PHOTO_PREFIX + path
  if (!isDraftCatalogPhoto(reference)) throw new Error('기획안 사진의 저장 경로를 확인해 주세요.')

  const { error } = await getSupabase().storage.from('product-representative-images')
    .upload(path, file, { contentType: 'image/webp', cacheControl: '3600', upsert: false })
  // Reusing the immutable path makes a retry safe when the upload already completed.
  if (error && error.statusCode !== '409') throw error
  return reference
}
