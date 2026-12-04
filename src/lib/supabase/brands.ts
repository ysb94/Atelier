import type { Brand, BrandInput } from '@/lib/types'
import { createDefaultBrandLogo, isDefaultBrandLogo } from '@/lib/brand-logo'
import { getSupabase } from '@/lib/supabase/client'

/**
 * 브랜드 저장소. 원본은 Supabase다.
 * styleCount는 여기서 채우지 않는다. api 계층이 styles COUNT로 붙인다.
 */

const BRANDS_TABLE = 'brands'

/** 브랜드 4개 seed와 같은 값. 상위 소유자가 하나뿐이라 조회 없이 쓴다. */
export const DEFAULT_COMPANY_ID = 'e0000000-0000-4000-8000-000000000001'

type BrandRow = {
  id: string
  company_id: string
  slug: string
  name: string
  name_ko: string
  description: string
  color: string
  founded_year: number
  logo_url: string | null
  style_number_prefix?: string | null
  display_order?: number | null
  created_at: string
  updated_at: string
}

export class BrandStoreError extends Error {
  readonly code: 'slug_taken' | 'not_found' | 'invalid' | 'unknown'

  constructor(
    message: string,
    code: 'slug_taken' | 'not_found' | 'invalid' | 'unknown',
  ) {
    super(message)
    this.name = 'BrandStoreError'
    this.code = code
  }
}

/** styleCount는 상위 계층이 채운다. */
function toBrand(row: BrandRow): Omit<Brand, 'styleCount'> {
  return {
    id: row.id,
    companyId: row.company_id,
    slug: row.slug,
    name: row.name,
    nameKo: row.name_ko,
    description: row.description,
    color: row.color,
    foundedYear: row.founded_year,
    logoUrl: row.logo_url,
    styleNumberPrefix: row.style_number_prefix,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function normalizeSlug(slug: string) {
  return slug.trim().toLowerCase()
}

function clampFoundedYear(year: number) {
  const current = new Date().getFullYear()
  if (!Number.isFinite(year)) return current
  return Math.min(Math.max(Math.trunc(year), 1800), current + 1)
}

function normalizeLogoUrl(logoUrl?: string | null) {
  if (!logoUrl) return null
  return logoUrl.trim() || null
}

function toRowInput(input: BrandInput) {
  return {
    slug: normalizeSlug(input.slug),
    name: input.name.trim(),
    name_ko: input.nameKo.trim(),
    description: input.description.trim(),
    color: input.color.trim().toUpperCase() || '#1A1A1A',
    founded_year: clampFoundedYear(input.foundedYear),
    ...(input.styleNumberPrefix === undefined ? {} : {
      style_number_prefix: input.styleNumberPrefix?.trim().toUpperCase() || null,
    }),
  }
}

function logoForSave(logoUrl: string | null | undefined, name: string, color: string) {
  const logo = normalizeLogoUrl(logoUrl)
  return !logo || isDefaultBrandLogo(logo) ? createDefaultBrandLogo(name, color) : logo
}

/** Postgres 오류를 화면에서 쓸 수 있는 메시지로 바꾼다. */
function toStoreError(error: { code?: string; message: string }) {
  if (error.code === '23505' && error.message.includes('brands_company_style_number_prefix')) {
    return new BrandStoreError('같은 회사의 다른 브랜드에서 사용 중인 품번 접두어입니다.', 'invalid')
  }
  if (['PGRST204', '42703'].includes(error.code ?? '') && error.message.includes('style_number_prefix')) {
    return new BrandStoreError('공유 DB 적용 후 품번 접두어를 저장할 수 있습니다.', 'invalid')
  }
  if (error.code === '23505' || error.code === '23000') {
    return new BrandStoreError('이미 사용 중인 slug입니다.', 'slug_taken')
  }
  if (error.code === '23514') {
    return new BrandStoreError(
      'slug, 색상 또는 연도 형식이 올바르지 않습니다.',
      'invalid',
    )
  }
  if (error.code === '42501' || error.code === 'PGRST301') {
    return new BrandStoreError(
      '권한이 없습니다. 다시 로그인해 주세요.',
      'unknown',
    )
  }
  return new BrandStoreError(error.message, 'unknown')
}

export async function listBrands(): Promise<Omit<Brand, 'styleCount'>[]> {
  const { data, error } = await getSupabase()
    .from(BRANDS_TABLE)
    .select()
    .order('name', { ascending: true })
    .order('id', { ascending: true })

  if (error) throw toStoreError(error)
  return ((data ?? []) as BrandRow[])
    .sort((left, right) => (left.display_order ?? Number.MAX_SAFE_INTEGER) - (right.display_order ?? Number.MAX_SAFE_INTEGER))
    .map(toBrand)
}

export async function saveBrandDisplayOrder(expected: readonly string[], order: readonly string[]) {
  const { error } = await getSupabase().rpc('save_brand_display_order', { p_expected: expected, p_order: order })
  if (!error) return
  if (error.code === 'PT409') {
    throw new Error('브랜드 목록이나 순서가 변경되었습니다. 최신 목록에서 다시 정해 주세요.', { cause: error })
  }
  if (error.code === 'PGRST202' || error.code === '42883') {
    throw new Error('DB 업데이트 후 브랜드 순서를 저장할 수 있습니다.', { cause: error })
  }
  throw toStoreError(error)
}

export async function getBrandBySlug(
  slug: string,
): Promise<Omit<Brand, 'styleCount'> | undefined> {
  const { data, error } = await getSupabase()
    .from(BRANDS_TABLE)
    .select()
    .eq('slug', normalizeSlug(slug))
    .maybeSingle()

  if (error) throw toStoreError(error)
  return data ? toBrand(data) : undefined
}

export async function createBrand(
  input: BrandInput,
): Promise<Omit<Brand, 'styleCount'>> {
  const row = toRowInput(input)
  if (!row.slug) {
    throw new BrandStoreError('slug는 필수입니다.', 'invalid')
  }

  const { data, error } = await getSupabase()
    .from(BRANDS_TABLE)
    .insert({ ...row, logo_url: logoForSave(input.logoUrl, row.name, row.color), company_id: DEFAULT_COMPANY_ID })
    .select()
    .single()

  if (error) throw toStoreError(error)
  return toBrand(data)
}

export async function updateBrand(
  id: string,
  input: BrandInput,
): Promise<Omit<Brand, 'styleCount'>> {
  const row = toRowInput(input)
  if (!row.slug) {
    throw new BrandStoreError('slug는 필수입니다.', 'invalid')
  }

  const { data, error } = await getSupabase()
    .from(BRANDS_TABLE)
    .update(input.logoUrl === undefined ? row : { ...row, logo_url: logoForSave(input.logoUrl, row.name, row.color) })
    .eq('id', id)
    .select()
    .maybeSingle()

  if (error) throw toStoreError(error)
  if (!data) {
    throw new BrandStoreError('브랜드를 찾을 수 없습니다.', 'not_found')
  }
  return toBrand(data)
}

export async function deleteBrand(id: string): Promise<void> {
  const { data, error } = await getSupabase()
    .from(BRANDS_TABLE)
    .delete()
    .eq('id', id)
    .select('id')
    .maybeSingle()

  if (error) throw toStoreError(error)
  if (!data) {
    throw new BrandStoreError('브랜드를 찾을 수 없습니다.', 'not_found')
  }
}
