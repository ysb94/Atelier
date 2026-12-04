import { useBasicWorkAccess, canWriteProductField } from '@/lib/supabase/basic-work-access'
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  createColumnHelper,
  flexRender,
  getCoreRowModel,
  useReactTable,
} from '@tanstack/react-table'
import {
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  LayoutGrid,
  List,
  Plus,
  RotateCcw,
  X,
} from 'lucide-react'
import {
  Link,
  Navigate,
  Outlet,
  useNavigate,
  useParams,
  useSearchParams,
} from 'react-router-dom'
import { useOptionalBrand } from '@/components/layout/brand-context'
import { useCompanyBrandScope } from '@/components/layout/company-brand-scope'
import { WorkspaceFeedback, workspaceReadError } from '@/components/layout/WorkspaceFeedback'
import { BrandAvatar } from '@/components/brand/BrandAvatar'
import { useAuth } from '@/lib/supabase/auth'
import { DepartmentProductLoadDialog } from '@/features/products/DepartmentProductLoadDialog'
import { ProductCategoryBrowse } from '@/features/products/ProductCategoryBrowse'
import { useDepartmentWorkSet } from '@/features/products/useDepartmentWorkSet'
import { MdProductsPage } from '@/features/products/MdProductsPage'
import { PageHeader } from '@/components/layout/PageHeader'
import { useWorkspaceTabActivity } from '@/components/layout/workspace-tab-activity'
import { ProductThumb } from '@/components/products/ProductThumb'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { FilterBar } from '@/components/ui/filter-bar'
import { FilterTabs } from '@/components/ui/filter-tabs'
import { SegmentProgress } from '@/components/ui/segment-progress'
import { StatusPill } from '@/components/ui/status-pill'
import { SelectFieldInput } from '@/components/fields/SelectFieldInput'
import { Input, Select } from '@/components/ui/input'
import {
  getActiveWarehouseInventorySet,
  getBrandFields,
  getSeasonsByBrand,
  getStylesByBrand,
  getWarehouseStockSummary,
  UNASSIGNED_SEASON_CODE,
  UNASSIGNED_SEASON_NAME,
  updateStyleFields,
} from '@/lib/api'
import { OWNER_LABEL } from '@/lib/import/fields'
import { normalizeStyleNo } from '@/lib/import/transform'
import {
  LOGISTICS_IMAGE_KEY,
  PRODUCT_IMAGE_PATH_KEY,
  isImageField,
  pickImageSources,
  resolveProductImageSources,
} from '@/lib/products/product-image'
import { productRepresentativeImagePath } from '@/lib/supabase/product-representative-images'
import {
  fieldValueKey,
  getStyleFieldDisplay,
  getStyleFieldRaw,
  isFieldFilled,
  ownerCompleteness,
} from '@/lib/products/style-fields'
import {
  UNCATEGORIZED_FILTER,
  categoryPathLabel,
  createStyleCategoryFilter,
  hasCategoryTree,
  listCategoryFilterOptions,
  styleCategoryFieldLabel,
  styleCategoryIds,
  type StyleCategoryIndex,
} from '@/lib/products/product-categories'
import { useStyleCategoryIndexes } from '@/lib/products/use-style-category-index'
import {
  SEASON_STATUS_LABEL,
  STYLE_STATUS_LABEL,
  formatSeasonLabel,
  type Brand,
  type BrandField,
  type FieldOwner,
  type Season,
  type Style,
  type StyleStatus,
} from '@/lib/types'
import {
  resolveBrandSelection,
  serializeBrandSelection,
} from '@/lib/products/company-brand-filter'
import {
  dataUploadHref,
  productDetailPath,
  productWorkDetailPath,
} from '@/lib/workspace/company-paths'
import { useRenderWatch } from '@/lib/diagnostics'
import { releaseHref } from '@/lib/company/release-access'
import { combineListQueries } from '@/lib/query/list-queries'
import { cn, emptyList, formatNumber } from '@/lib/utils'

const columnHelper = createColumnHelper<Style>()

type ColumnPreset = 'all' | 'planning' | 'design' | 'md' | 'logistics'

const OWNER_PRESETS: Exclude<ColumnPreset, 'all'>[] = [
  'planning',
  'design',
  'md',
  'logistics',
]

const PAGE_SIZE_OPTIONS = [20, 50, 100] as const
const DEFAULT_PAGE_SIZE = 50

function statusVariant(
  status: StyleStatus,
): 'default' | 'success' | 'warning' | 'muted' | 'outline' {
  switch (status) {
    case 'confirmed':
    case 'received':
      return 'success'
    case 'sampling':
    case 'ordered':
      return 'warning'
    case 'draft':
      return 'muted'
    default:
      return 'outline'
  }
}

function ProductCompleteness({
  style,
  fields,
  categoryLabel,
}: {
  style: Style
  fields: BrandField[]
  categoryLabel?: string
}) {
  const segments = OWNER_PRESETS.map((owner) => ({
    label: OWNER_LABEL[owner],
    ratio: ownerCompleteness(style, fields, owner, { categoryLabel }).ratio,
  }))
  return <SegmentProgress segments={segments} />
}

function seasonListLabel(season: Season | undefined): string {
  if (!season) return '—'
  if (
    season.code === UNASSIGNED_SEASON_CODE ||
    season.name.trim() === UNASSIGNED_SEASON_NAME
  ) {
    return '-'
  }
  return formatSeasonLabel(season)
}

function isSeasonField(field: BrandField) {
  return (
    field.type === 'season' ||
    field.systemKey === 'seasonCode' ||
    field.systemKey === 'seasonId'
  )
}

function isGenderField(field: BrandField) {
  return field.type === 'gender' || field.systemKey === 'gender'
}

function isSelectField(field: BrandField) {
  return field.type === 'select'
}

function isDerivedLogisticsField(field: BrandField) {
  return field.systemKey === 'warehouse' || field.systemKey === 'onHand'
}

/**
 * M번호에 연결된 카테고리. 대표 경로와 추가 분류 수만 보이고 전체는 툴팁으로 본다.
 * 트리가 없는 브랜드는 예전 카테고리 글자를 그대로 보인다.
 */
function StyleCategoryCell({
  style,
  index,
  pending,
}: {
  style: Style
  index: StyleCategoryIndex | undefined
  pending: boolean
}) {
  if (!hasCategoryTree(index)) {
    if (pending) return <span className="text-muted-foreground">…</span>
    return <span>{style.category || '—'}</span>
  }
  const ids = styleCategoryIds(index, style.id)
  if (ids.length === 0) return <Badge variant="muted">미분류</Badge>
  const paths = ids.map(
    (id) => categoryPathLabel(index.tree, id) || '삭제된 카테고리',
  )
  return (
    <span
      className="flex max-w-72 items-center gap-1.5"
      title={paths.join('\n')}
    >
      <span className="truncate">{paths[0]}</span>
      {paths.length > 1 ? (
        <Badge variant="outline" className="shrink-0">
          +{paths.length - 1}
        </Badge>
      ) : null}
    </span>
  )
}

function DerivedStockCell({
  pending,
  align = 'left',
  children,
}: {
  pending: boolean
  align?: 'left' | 'right'
  children: ReactNode
}) {
  return (
    <span
      className={cn(
        'block',
        align === 'right' && 'text-right tabular-nums',
        pending && 'text-muted-foreground',
      )}
    >
      {pending ? '…' : children}
    </span>
  )
}

/**
 * 부서 보기에서 표 안에서 바로 고칠 수 있는 칸.
 * 편집 상태를 칸이 직접 들고 있어서 다른 칸을 건드리지 않는다.
 */
function EditableFieldCell({
  style,
  field,
  seasonCode,
  seasons,
  disabled,
  onSave,
}: {
  style: Style
  field: BrandField
  seasonCode?: string
  seasons: Season[]
  disabled: boolean
  onSave: (styleId: string, key: string, value: string) => void
}) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')

  const key = fieldValueKey(field)
  const seasonValue = seasonCode ?? ''
  const raw = isSeasonField(field)
    ? seasonValue
    : getStyleFieldRaw(style, field, { seasonCode })
  const filled = isFieldFilled(style, field)
  const display = getStyleFieldDisplay(style, field, { seasonCode })
  const imageSources = isImageField(field) ? pickImageSources(raw, style.styleNo, key, style.values?.[PRODUCT_IMAGE_PATH_KEY]) : []
  if (productRepresentativeImagePath(imageSources[0])) {
    return <div className="px-2 py-1"><ProductThumb sources={imageSources} alt={style.styleNo} size={28} /></div>
  }

  function begin() {
    setDraft(raw)
    setEditing(true)
  }

  function commit(value: string) {
    setEditing(false)
    if (value === raw) return
    onSave(style.id, key, value)
  }

  if (!editing) {
    return (
      <button
        type="button"
        className={cn(
          'block w-full rounded px-2 py-1 text-left transition-colors hover:bg-muted',
          !filled && 'text-muted-foreground',
        )}
        onClick={(e) => {
          e.stopPropagation()
          begin()
        }}
      >
        {isImageField(field) ? (
          <span className="flex items-center gap-2">
            <ProductThumb
              sources={imageSources}
              alt={style.styleNo}
              size={28}
            />
            <span className="truncate text-xs text-muted-foreground">
              {display}
            </span>
          </span>
        ) : filled ? (
          display
        ) : (
          <Badge variant="muted">{OWNER_LABEL[field.owner]}</Badge>
        )}
      </button>
    )
  }

  if (isSeasonField(field)) {
    return (
      <Select
        className="h-8 w-full"
        autoFocus
        value={draft}
        disabled={disabled}
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => {
          setDraft(e.target.value)
          if (!e.target.value) {
            setEditing(false)
            return
          }
          commit(e.target.value)
        }}
        onBlur={() => setEditing(false)}
      >
        <option value="">선택</option>
        {seasons.map((season) => (
          <option key={season.id} value={season.code}>
            {formatSeasonLabel(season)}
          </option>
        ))}
      </Select>
    )
  }

  if (isGenderField(field)) {
    return (
      <Select
        className="h-8 w-full"
        autoFocus
        value={draft}
        disabled={disabled}
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => {
          setDraft(e.target.value)
          commit(e.target.value)
        }}
        onBlur={() => setEditing(false)}
      >
        <option value="W">W · 여성</option>
        <option value="M">M · 남성</option>
        <option value="U">U · 공용</option>
      </Select>
    )
  }

  if (isSelectField(field)) {
    return (
      <SelectFieldInput
        className="h-8 w-full"
        autoFocus
        field={field}
        value={draft}
        disabled={disabled}
        onClick={(e) => e.stopPropagation()}
        onChange={(next) => {
          setDraft(next)
          commit(next)
        }}
        onBlur={() => setEditing(false)}
      />
    )
  }

  return (
    <Input
      className="h-8"
      autoFocus
      value={draft}
      disabled={disabled}
      inputMode={field.type === 'number' ? 'decimal' : undefined}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => commit(draft)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          commit(draft)
        }
        if (e.key === 'Escape') {
          e.preventDefault()
          setEditing(false)
        }
      }}
    />
  )
}

function parsePageSize(raw: string | null): number {
  const value = Number(raw)
  if (PAGE_SIZE_OPTIONS.includes(value as (typeof PAGE_SIZE_OPTIONS)[number])) {
    return value
  }
  return DEFAULT_PAGE_SIZE
}

function parsePage(raw: string | null): number {
  const value = Number(raw)
  if (!Number.isFinite(value) || value < 1) return 1
  return Math.trunc(value)
}

function parseColumnPreset(raw: string | null): ColumnPreset {
  if (
    raw === 'planning' ||
    raw === 'design' ||
    raw === 'md' ||
    raw === 'logistics'
  ) {
    return raw
  }
  return 'all'
}

function styleMatchesSearch(
  style: Style,
  keyword: string,
  seasonCode?: string,
  categoryLabel?: string,
): boolean {
  if (!keyword) return true

  const haystack = [
    style.styleNo,
    style.name,
    categoryLabel ?? style.category,
    style.gender,
    style.status,
    STYLE_STATUS_LABEL[style.status],
    style.planner,
    style.designer,
    style.description,
    style.colors.join(' '),
    seasonCode,
    style.weightG != null ? String(style.weightG) : '',
    ...Object.entries(style.values ?? {}).filter(([key]) => key !== LOGISTICS_IMAGE_KEY).map(([, value]) => value),
    ...Object.values(style.customFields ?? {}),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()

  return haystack.includes(keyword)
}

function buildPageItems(
  current: number,
  total: number,
): Array<number | 'ellipsis'> {
  if (total <= 7) {
    return Array.from({ length: total }, (_, i) => i + 1)
  }

  const items: Array<number | 'ellipsis'> = [1]
  const start = Math.max(2, current - 1)
  const end = Math.min(total - 1, current + 1)

  if (start > 2) items.push('ellipsis')
  for (let page = start; page <= end; page += 1) items.push(page)
  if (end < total - 1) items.push('ellipsis')
  items.push(total)
  return items
}

export function ProductsPage({
  lockedOwner,
  persistQueryKeys = [],
  companyBrands,
  headerAddon,
  contentOverride,
}: {
  lockedOwner?: FieldOwner
  persistQueryKeys?: string[]
  companyBrands?: Brand[]
  headerAddon?: ReactNode
  contentOverride?: ReactNode
} = {}) {
  useRenderWatch('ProductsPage')
  const brandContext = useOptionalBrand()
  const scopedBrand = brandContext?.brand
  const isCompany = Boolean(companyBrands)
  const showProductList = !contentOverride
  const { profile } = useAuth()
  const workAccess = useBasicWorkAccess()
  const navigate = useNavigate()
  const { brandSlug: activeBrandSlug, styleNo: activeStyleNoParam } = useParams()
  const [searchParams, setSearchParams] = useSearchParams()
  const activeStyleNo = activeStyleNoParam
    ? decodeURIComponent(activeStyleNoParam)
    : null

  const brandList = companyBrands ?? emptyList<Brand>()
  const availableSlugs = useMemo(
    () => brandList.map((item) => item.slug),
    [brandList],
  )
  const brandsParam = searchParams.get('brands')
  const brandSelection = useMemo(
    () => resolveBrandSelection(brandsParam, availableSlugs),
    [availableSlugs, brandsParam],
  )
  const selectedBrands = useMemo(
    () => brandList.filter((item) => brandSelection.slugs.includes(item.slug)),
    [brandList, brandSelection.slugs],
  )
  const singleCompanyBrand = brandSelection.canEdit
    ? selectedBrands[0]
    : undefined
  const brandFilterValue =
    !isCompany || brandSelection.isAll || selectedBrands.length !== 1
      ? 'all'
      : selectedBrands[0].slug

  const search = searchParams.get('q') ?? ''
  const seasonId = searchParams.get('season') ?? 'all'
  const statusFilter = searchParams.get('status') ?? 'all'
  const categoryFilter = searchParams.get('category') ?? 'all'
  const categoryView = !lockedOwner && searchParams.get('view') === 'categories'
  const requestedPreset = lockedOwner ?? parseColumnPreset(searchParams.get('cols'))
  const columnPreset =
    isCompany && !singleCompanyBrand ? 'all' : requestedPreset
  const requestedEmptyFilterKey = searchParams.get('empty')
  const emptyFilterKey = requestedEmptyFilterKey === LOGISTICS_IMAGE_KEY ? null : requestedEmptyFilterKey
  const pageSize =
    categoryView && !searchParams.has('size')
      ? 20
      : parsePageSize(searchParams.get('size'))
  const page = parsePage(searchParams.get('page'))
  const queryClient = useQueryClient()
  const [saveError, setSaveError] = useState<string | null>(null)
  const [searchDraft, setSearchDraft] = useState(search)
  const [isSearchComposing, setIsSearchComposing] = useState(false)
  const [loadOpen, setLoadOpen] = useState(false)
  const workBrandIds = isCompany
    ? selectedBrands.map((item) => item.id)
    : scopedBrand
      ? [scopedBrand.id]
      : []
  const workSet = useDepartmentWorkSet(profile?.id, workBrandIds, lockedOwner)
  const { indexes: categoryIndexes, loading: categoryLoading, failed: categoryFailed } =
    useStyleCategoryIndexes(showProductList ? workBrandIds : [])
  const catalogBrands = showProductList ? selectedBrands : []

  const fieldsQuery = useQuery({
    queryKey: ['brand-fields', scopedBrand?.id],
    queryFn: () => getBrandFields(scopedBrand!.id),
    enabled: showProductList && !isCompany && Boolean(scopedBrand?.id),
  })

  const seasonsQuery = useQuery({
    queryKey: ['seasons', scopedBrand?.id],
    queryFn: () => getSeasonsByBrand(scopedBrand!.id),
    enabled: showProductList && !isCompany && Boolean(scopedBrand?.id),
  })

  const stylesQuery = useQuery({
    queryKey: ['styles', scopedBrand?.id, 'products'],
    queryFn: () => getStylesByBrand(scopedBrand!.id),
    enabled: showProductList && !isCompany && Boolean(scopedBrand?.id),
  })

  const companyFieldQueries = useQueries({
    queries: catalogBrands.map((item) => ({
      queryKey: ['brand-fields', item.id] as const,
      queryFn: () => getBrandFields(item.id),
    })),
    // 기본 반환 배열은 매 렌더 새 참조라 무한 재계산을 부른다. list-queries.ts 참고.
    combine: combineListQueries<BrandField>,
  })
  const companySeasonQueries = useQueries({
    queries: catalogBrands.map((item) => ({
      queryKey: ['seasons', item.id] as const,
      queryFn: () => getSeasonsByBrand(item.id),
    })),
    combine: combineListQueries<Season>,
  })
  const companyStyleQueries = useQueries({
    queries: catalogBrands.map((item) => ({
      queryKey: ['styles', item.id, 'products'] as const,
      queryFn: () => getStylesByBrand(item.id),
    })),
    combine: combineListQueries<Style>,
  })

  const stockBrandId = isCompany
    ? (singleCompanyBrand?.id ?? '')
    : (scopedBrand?.id ?? '')
  const needsWarehouseStock = showProductList && columnPreset === 'logistics' && Boolean(stockBrandId)
  const warehouseSetQuery = useQuery({
    queryKey: ['warehouse-inventory-set', stockBrandId],
    queryFn: () => getActiveWarehouseInventorySet(stockBrandId),
    enabled: needsWarehouseStock,
  })
  const warehousePositionsQuery = useQuery({
    queryKey: [
      'warehouse-stock-positions',
      stockBrandId,
      warehouseSetQuery.data?.id,
      'product-summary',
    ],
    queryFn: () =>
      getWarehouseStockSummary(stockBrandId, warehouseSetQuery.data!.id),
    enabled: needsWarehouseStock && Boolean(warehouseSetQuery.data?.id),
  })
  const stockByStyle = useMemo(
    () =>
      warehousePositionsQuery.data ?? new Map(),
    [warehousePositionsQuery.data],
  )
  const stockPending =
    needsWarehouseStock &&
    (warehouseSetQuery.isPending ||
      (Boolean(warehouseSetQuery.data?.id) &&
        warehousePositionsQuery.isPending))

  const brandMap = useMemo(
    () =>
      new Map(
        (companyBrands ?? (scopedBrand ? [scopedBrand] : [])).map((item) => [
          item.id,
          item,
        ]),
      ),
    [companyBrands, scopedBrand],
  )
  const fieldsByBrand = useMemo(() => {
    const map = new Map<string, BrandField[]>()
    if (isCompany) {
      selectedBrands.forEach((item, index) => {
        map.set(item.id, companyFieldQueries.data[index]?.filter(field => field.systemKey !== LOGISTICS_IMAGE_KEY) ?? [])
      })
    } else if (scopedBrand) {
      map.set(scopedBrand.id, fieldsQuery.data?.filter(field => field.systemKey !== LOGISTICS_IMAGE_KEY) ?? [])
    }
    return map
  }, [
    companyFieldQueries.data,
    fieldsQuery.data,
    isCompany,
    scopedBrand,
    selectedBrands,
  ])
  const fields = useMemo(() => {
    if (singleCompanyBrand) {
      return fieldsByBrand.get(singleCompanyBrand.id) ?? emptyList<BrandField>()
    }
    if (!isCompany && scopedBrand) {
      return fieldsByBrand.get(scopedBrand.id) ?? emptyList<BrandField>()
    }
    return emptyList<BrandField>()
  }, [fieldsByBrand, isCompany, scopedBrand, singleCompanyBrand])
  const seasons = useMemo(() => {
    if (isCompany) {
      return companySeasonQueries.data.flatMap((data) => data ?? [])
    }
    return seasonsQuery.data ?? emptyList<Season>()
  }, [companySeasonQueries.data, isCompany, seasonsQuery.data])
  const catalogStyles = useMemo(() => {
    if (isCompany) {
      return companyStyleQueries.data
        .flatMap((data) => data ?? [])
        .sort((left, right) => left.styleNo.localeCompare(right.styleNo, 'ko'))
    }
    return stylesQuery.data ?? emptyList<Style>()
  }, [companyStyleQueries.data, isCompany, stylesQuery.data])
  const failedBrandNames = isCompany
    ? selectedBrands
        .filter((_, index) => companyStyleQueries.errorIndexes.includes(index))
        .map((item) => item.name)
    : []
  const allStyles = useMemo(() => {
    if (!lockedOwner) return catalogStyles
    return catalogStyles.filter((style) => workSet.idSet.has(style.id))
  }, [catalogStyles, lockedOwner, workSet.idSet])
  const workSetEmpty = Boolean(lockedOwner && workSet.ids.length === 0)
  const listLoading =
    !workSetEmpty &&
    (isCompany
      ? companyStyleQueries.loading ||
        companyFieldQueries.loading ||
        companySeasonQueries.loading
      : stylesQuery.isLoading ||
        fieldsQuery.isLoading ||
        seasonsQuery.isLoading)
  const companyReadFailed = isCompany && [companyStyleQueries, companyFieldQueries, companySeasonQueries]
    .some(query => query.errorIndexes.some(index => query.data[index] === undefined))
  const brandReadFailed = !isCompany && [stylesQuery, fieldsQuery, seasonsQuery]
    .find(query => query.isLoadingError && !query.isFetching)

  const seasonMap = useMemo(
    () => new Map(seasons.map((s) => [s.id, s])),
    [seasons],
  )

  /** 트리가 있는 브랜드의 M번호만 담는다. 없는 M번호는 예전 카테고리 글자를 쓴다. */
  const categoryLabels = useMemo(() => {
    const labels = new Map<string, string>()
    for (const style of catalogStyles) {
      const label = styleCategoryFieldLabel(
        categoryIndexes.get(style.brandId),
        style.id,
      )
      if (label !== undefined) labels.set(style.id, label)
    }
    return labels
  }, [catalogStyles, categoryIndexes])

  const categoryFilterGroups = useMemo(
    () =>
      Array.from(categoryIndexes, ([brandId, index]) => ({
        brandId,
        brandName: brandMap.get(brandId)?.name ?? scopedBrand?.name ?? '',
        options: listCategoryFilterOptions(index.tree),
      })).filter((group) => group.options.length > 0),
    [brandMap, categoryIndexes, scopedBrand?.name],
  )

  /** 고른 카테고리의 하위까지 포함한다. 어느 트리에도 없는 값(예전 주소)은 거르지 않는다. */
  const categoryMatcher = useMemo(() => {
    if (categoryFilter === 'all') return null
    const byBrand = new Map<string, (styleId: string) => boolean>()
    for (const [brandId, index] of categoryIndexes) {
      const matches = createStyleCategoryFilter(index, categoryFilter)
      if (matches) byBrand.set(brandId, matches)
    }
    if (byBrand.size === 0) return null
    return (style: Style) => byBrand.get(style.brandId)?.(style.id) ?? false
  }, [categoryFilter, categoryIndexes])

  const ownerFields = useMemo(() => {
    if (columnPreset === 'all') return [] as BrandField[]
    return fields
      .filter(
        (f) =>
          f.owner === columnPreset &&
          f.systemKey !== 'styleNo' &&
          f.level !== 'sku',
      )
      .sort((a, b) => a.order - b.order)
  }, [fields, columnPreset])

  /** 상태를 뺀 나머지 조건만 적용한 목록. 상태 탭의 건수를 여기서 센다. */
  const scopedStyles = useMemo(() => {
    const keyword = search.trim().toLowerCase()
    return allStyles.filter((style) => {
      if (seasonId !== 'all' && style.seasonId !== seasonId) return false
      if (categoryMatcher && !categoryMatcher(style)) return false
      const season = seasonMap.get(style.seasonId)
      return styleMatchesSearch(
        style,
        keyword,
        season ? formatSeasonLabel(season) : undefined,
        categoryLabels.get(style.id),
      )
    })
  }, [allStyles, search, seasonId, categoryMatcher, categoryLabels, seasonMap])

  const baseStyles = useMemo(
    () =>
      statusFilter === 'all'
        ? scopedStyles
        : scopedStyles.filter((style) => style.status === statusFilter),
    [scopedStyles, statusFilter],
  )

  const statusCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const style of scopedStyles) {
      counts.set(style.status, (counts.get(style.status) ?? 0) + 1)
    }
    return counts
  }, [scopedStyles])

  const statusTabs = useMemo(
    () => [
      { value: 'all', label: '전체', count: scopedStyles.length },
      ...(Object.keys(STYLE_STATUS_LABEL) as StyleStatus[]).map((status) => ({
        value: status as string,
        label: STYLE_STATUS_LABEL[status],
        count: statusCounts.get(status) ?? 0,
      })),
    ],
    [scopedStyles.length, statusCounts],
  )

  /** 지금 보고 있는 범위에서 부서 항목별 미입력 건수 */
  const emptyCounts = useMemo(() => {
    return ownerFields
      .filter((field) => !isDerivedLogisticsField(field))
      .map((field) => ({
        field,
        count: baseStyles.filter(
          (style) =>
            !isFieldFilled(style, field, {
              categoryLabel: categoryLabels.get(style.id),
            }),
        ).length,
      }))
  }, [baseStyles, categoryLabels, ownerFields])

  const activeEmptyField = useMemo(() => {
    if (!emptyFilterKey) return undefined
    return ownerFields.find(
      (field) =>
        fieldValueKey(field) === emptyFilterKey &&
        !isDerivedLogisticsField(field),
    )
  }, [ownerFields, emptyFilterKey])

  const filteredStyles = useMemo(() => {
    if (!activeEmptyField) return baseStyles
    return baseStyles.filter(
      (style) =>
        !isFieldFilled(style, activeEmptyField, {
          categoryLabel: categoryLabels.get(style.id),
        }),
    )
  }, [baseStyles, activeEmptyField, categoryLabels])

  const totalCount = filteredStyles.length
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize) || 1)
  const safePage = Math.min(page, totalPages)

  const pageStyles = useMemo(() => {
    const start = (safePage - 1) * pageSize
    return filteredStyles.slice(start, start + pageSize)
  }, [filteredStyles, safePage, pageSize])

  const rangeStart = totalCount === 0 ? 0 : (safePage - 1) * pageSize + 1
  const rangeEnd = Math.min(safePage * pageSize, totalCount)
  const pageItems = buildPageItems(safePage, totalPages)

  const hasActiveFilters =
    Boolean(search.trim()) ||
    seasonId !== 'all' ||
    statusFilter !== 'all' ||
    categoryFilter !== 'all' ||
    (!lockedOwner && columnPreset !== 'all') ||
    Boolean(emptyFilterKey) ||
    pageSize !== (categoryView ? 20 : DEFAULT_PAGE_SIZE) ||
    page !== 1 ||
    (isCompany && !brandSelection.isAll)

  // 숨겨진 KeepAlive 탭이 주소를 고치면 보고 있던 탭이 바뀐다. 보이는 탭만 주소를 고친다.
  const tabActive = useWorkspaceTabActivity()
  useEffect(() => {
    if (!showProductList || !tabActive || listLoading || page === safePage) return
    const next = new URLSearchParams(searchParams)
    if (safePage <= 1) next.delete('page')
    else next.set('page', String(safePage))
    setSearchParams(next, { replace: true })
  }, [listLoading, page, safePage, searchParams, setSearchParams, showProductList, tabActive])

  const patchParams = useCallback(
    (
      patch: Record<string, string | null>,
      options?: { resetPage?: boolean },
    ) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          for (const [key, value] of Object.entries(patch)) {
            // 기본값은 주소에서 빼서 링크를 짧게 유지한다.
            const isDefault =
              value == null ||
              value === '' ||
              value === 'all' ||
              (key === 'size' && Number(value) === DEFAULT_PAGE_SIZE) ||
              (key === 'page' && value === '1')
            if (isDefault) next.delete(key)
            else next.set(key, value)
          }
          if (options?.resetPage !== false && patch.page === undefined) {
            next.delete('page')
          }
          return next
        },
        { replace: true },
      )
    },
    [setSearchParams],
  )

  // 뒤로가기·탭 복원으로 URL 검색어가 바뀌면 입력 초안도 맞춘다.
  useEffect(() => {
    setSearchDraft((current) => (current === search ? current : search))
  }, [search])

  // IME 조합 중에는 URL/라우팅 갱신을 멈춘 뒤 조합 완료 후 검색한다.
  useEffect(() => {
    if (!showProductList || isSearchComposing || searchDraft === search) return
    const timer = window.setTimeout(() => {
      patchParams({ q: searchDraft || null })
    }, 250)
    return () => window.clearTimeout(timer)
  }, [isSearchComposing, patchParams, search, searchDraft, showProductList])

  function resetFilters() {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams()
        for (const key of persistQueryKeys) {
          const value = prev.get(key)
          if (value != null) next.set(key, value)
        }
        if (categoryView) next.set('view', 'categories')
        return next
      },
      { replace: true },
    )
  }

  function patchBrandFilter(slug: string) {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        const serialized =
          slug === 'all'
            ? serializeBrandSelection(availableSlugs, availableSlugs)
            : serializeBrandSelection([slug], availableSlugs)
        if (serialized == null) next.delete('brands')
        else next.set('brands', serialized)
        next.delete('page')
        next.delete('season')
        next.delete('cols')
        next.delete('empty')
        return next
      },
      { replace: true },
    )
  }

  const saveMutation = useMutation({
    mutationFn: ({
      styleId,
      patch,
    }: {
      styleId: string
      patch: Record<string, string>
    }) => updateStyleFields(styleId, patch),
    onSuccess: async () => {
      setSaveError(null)
      const ids = isCompany
        ? selectedBrands.map((item) => item.id)
        : scopedBrand
          ? [scopedBrand.id]
          : []
      await Promise.all(
        ids.map((id) =>
          queryClient.invalidateQueries({ queryKey: ['styles', id] }),
        ),
      )
    },
    onError: (error) => {
      setSaveError(
        error instanceof Error ? error.message : '저장 중 오류가 발생했습니다.',
      )
    },
  })

  const handleSaveField = useCallback(
    (styleId: string, key: string, value: string) => {
      setSaveError(null)
      saveMutation.mutate({ styleId, patch: { [key]: value } })
    },
    [saveMutation],
  )

  const styleNoLabel = isCompany
    ? 'M번호'
    : fields.find((field) => field.systemKey === 'styleNo')?.label || '품번'
  const nameLabel = isCompany
    ? '상품명'
    : fields.find((field) => field.systemKey === 'name')?.label || '상품명'

  const hasImageField = isCompany
    ? Array.from(fieldsByBrand.values()).some((list) => list.some(isImageField))
    : fields.some(isImageField)
  const registerSlug = singleCompanyBrand?.slug ?? scopedBrand?.slug
  const registrationReleased = releaseHref(profile, '/data/upload') !== null
  const showDepartmentViews = Boolean(
    lockedOwner || !isCompany || singleCompanyBrand,
  )

  const columns = useMemo(() => {
    const brandColumn = isCompany
      ? [
          columnHelper.display({
            id: 'brand',
            header: '브랜드',
            cell: ({ row }) => {
              const item = brandMap.get(row.original.brandId)
              if (!item) return '—'
              return (
                <span className="flex items-center gap-2">
                  <BrandAvatar brand={item} className="size-6" />
                  <span>{item.name}</span>
                </span>
              )
            },
          }),
        ]
      : []

    const base = [
      ...brandColumn,
      ...(hasImageField
        ? [
            columnHelper.display({
              id: 'thumb',
              header: '',
              cell: ({ row }) => (
                <ProductThumb
                  sources={resolveProductImageSources(row.original)}
                  alt={row.original.styleNo}
                  size={36}
                />
              ),
            }),
          ]
        : []),
      columnHelper.accessor('styleNo', {
        header: styleNoLabel,
        cell: (info) => (
          <span className="font-medium tabular-nums">{info.getValue()}</span>
        ),
      }),
      columnHelper.accessor('name', {
        header: nameLabel,
      }),
    ]

    const unloadColumn = lockedOwner
      ? [
          columnHelper.display({
            id: 'unload',
            header: '',
            cell: ({ row }) => (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={(event) => {
                  event.stopPropagation()
                  workSet.remove(row.original.id, row.original.brandId)
                }}
              >
                <X className="size-3.5" />
                빼기
              </Button>
            ),
          }),
        ]
      : []

    if (columnPreset === 'all') {
      return [
        columnHelper.display({
          id: 'product',
          header: `${nameLabel} · ${styleNoLabel}`,
          cell: ({ row }) => (
            <div className="flex items-center gap-3">
              {hasImageField ? (
                <ProductThumb
                  sources={resolveProductImageSources(row.original)}
                  alt={row.original.styleNo}
                  size={56}
                  className="rounded-lg"
                />
              ) : null}
              <div className="min-w-0">
                <p className="font-medium leading-snug">{row.original.name}</p>
                <span className="mt-1 inline-flex rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-muted-foreground">
                  {row.original.styleNo}
                </span>
              </div>
            </div>
          ),
        }),
        ...brandColumn,
        columnHelper.accessor('seasonId', {
          header: '출시 기획',
          cell: (info) => seasonListLabel(seasonMap.get(info.getValue())),
        }),
        columnHelper.display({
          id: 'category',
          header: '카테고리',
          cell: ({ row }) => (
            <StyleCategoryCell
              style={row.original}
              index={categoryIndexes.get(row.original.brandId)}
              pending={categoryLoading}
            />
          ),
        }),
        columnHelper.accessor('status', {
          header: '상태',
          cell: (info) => (
            <StatusPill tone={statusVariant(info.getValue())}>
              {STYLE_STATUS_LABEL[info.getValue()]}
            </StatusPill>
          ),
        }),
        columnHelper.display({
          id: 'completeness',
          header: '완성도',
          cell: ({ row }) => (
            <ProductCompleteness
              style={row.original}
              fields={fieldsByBrand.get(row.original.brandId) ?? fields}
              categoryLabel={categoryLabels.get(row.original.id)}
            />
          ),
        }),
        columnHelper.display({
          id: 'open',
          header: '',
          cell: () => (
            <ChevronRight
              className="size-4 text-muted-foreground"
              aria-hidden
            />
          ),
        }),
        ...unloadColumn,
      ]
    }

    const editableFields = ownerFields.filter(
      (field) => !isDerivedLogisticsField(field),
    )
    const derivedColumns =
      columnPreset === 'logistics'
        ? [
            columnHelper.display({
              id: 'derived-box-location',
              header: '박스창고',
              cell: ({ row }) => {
                const stock = stockByStyle.get(
                  normalizeStyleNo(row.original.styleNo),
                )
                return (
                  <DerivedStockCell pending={stockPending}>
                    {stock?.boxLocation || '—'}
                  </DerivedStockCell>
                )
              },
            }),
            columnHelper.display({
              id: 'derived-picking-location',
              header: '출고지창고',
              cell: ({ row }) => {
                const stock = stockByStyle.get(
                  normalizeStyleNo(row.original.styleNo),
                )
                return (
                  <DerivedStockCell pending={stockPending}>
                    {stock?.pickingLocation || '—'}
                  </DerivedStockCell>
                )
              },
            }),
            columnHelper.display({
              id: 'derived-total-qty',
              header: '총재고',
              cell: ({ row }) => {
                const stock = stockByStyle.get(
                  normalizeStyleNo(row.original.styleNo),
                )
                return (
                  <DerivedStockCell pending={stockPending} align="right">
                    {formatNumber(stock?.totalQty ?? 0)}
                  </DerivedStockCell>
                )
              },
            }),
            columnHelper.display({
              id: 'derived-box-qty',
              header: '박스재고',
              cell: ({ row }) => {
                const stock = stockByStyle.get(
                  normalizeStyleNo(row.original.styleNo),
                )
                return (
                  <DerivedStockCell pending={stockPending} align="right">
                    {formatNumber(stock?.boxQty ?? 0)}
                  </DerivedStockCell>
                )
              },
            }),
            columnHelper.display({
              id: 'derived-picking-qty',
              header: '출고지재고',
              cell: ({ row }) => {
                const stock = stockByStyle.get(
                  normalizeStyleNo(row.original.styleNo),
                )
                return (
                  <DerivedStockCell pending={stockPending} align="right">
                    {formatNumber(stock?.pickingQty ?? 0)}
                  </DerivedStockCell>
                )
              },
            }),
          ]
        : []

    return [
      ...base,
      ...derivedColumns,
      ...editableFields.map((field) =>
        columnHelper.display({
          id: `field:${field.id}`,
          header: field.label,
          cell: ({ row }) => {
            // 트리가 있는 브랜드의 카테고리는 여러 분류를 고를 수 있어 상품 상세에서만 고친다.
            const categoryIndex =
              field.systemKey === 'category'
                ? categoryIndexes.get(row.original.brandId)
                : undefined
            if (
              field.systemKey === 'category' &&
              (hasCategoryTree(categoryIndex) || categoryLoading)
            ) {
              return (
                <span
                  className="block px-2 py-1"
                  title="상품을 눌러 상세에서 카테고리를 고칩니다"
                >
                  <StyleCategoryCell
                    style={row.original}
                    index={categoryIndex}
                    pending={categoryLoading}
                  />
                </span>
              )
            }
            return (
              <EditableFieldCell
                style={row.original}
                field={field}
                seasonCode={seasonMap.get(row.original.seasonId)?.code}
                seasons={seasons}
                disabled={!canWriteProductField(workAccess.access,field) || saveMutation.isPending}
                onSave={handleSaveField}
              />
            )
          },
        }),
      ),
      ...unloadColumn,
    ]
  }, [
    brandMap,
    categoryIndexes,
    categoryLabels,
    categoryLoading,
    columnPreset,
    fields,
    fieldsByBrand,
    hasImageField,
    isCompany,
    lockedOwner,
    ownerFields,
    seasonMap,
    seasons,
    saveMutation.isPending,
    workAccess.access,
    handleSaveField,
    styleNoLabel,
    nameLabel,
    stockByStyle,
    stockPending,
    workSet.remove,
  ])

  const table = useReactTable({
    data: pageStyles,
    columns,
    getCoreRowModel: getCoreRowModel(),
    getRowId: (row) => `${row.brandId}:${row.id}`,
  })

  const querySuffix = searchParams.toString()
  const detailQuery = querySuffix ? `?${querySuffix}` : ''

  const header = (
      <PageHeader
        title={
          lockedOwner ? `${OWNER_LABEL[lockedOwner]} · 상품 정보` : '전체 상품'
        }
        description={
          contentOverride
            ? '등록한 업체별 상품과 쇼핑몰 링크를 확인하고, 내 계정에 표시할 업체를 설정합니다.'
            : lockedOwner
            ? `${OWNER_LABEL[lockedOwner]} 화면은 지금 필요한 상품만 불러 채웁니다. 처음에는 비어 있고, 표에서 칸을 눌러 바로 입력할 수 있습니다.`
            : isCompany
              ? 'E&J 회사 상품을 한 목록에서 봅니다. 브랜드는 필터와 열로만 구분합니다.'
              : `${scopedBrand?.name} 브랜드의 상품 마스터입니다. 보기를 부서로 바꾸면 그 부서 항목만 열로 보이고 표에서 바로 입력할 수 있습니다.`
        }
        actions={
          contentOverride ? null : lockedOwner ? (
            <Button type="button" onClick={() => setLoadOpen(true)}>
              <Plus className="size-4" />
              상품 불러오기
            </Button>
          ) : registerSlug && registrationReleased ? (
            <Link to={dataUploadHref(registerSlug, { mode: 'single' })}>
              <Button type="button">+ 상품 등록</Button>
            </Link>
          ) : (
            <Button
              type="button"
              disabled
              title="등록할 브랜드를 하나만 고르세요"
            >
              + 상품 등록
            </Button>
          )
        }
      />
  )

  if (contentOverride) return <div>{header}{headerAddon}{contentOverride}<Outlet /></div>

  return (
    <div>
      <WorkspaceFeedback
        loading={(listLoading || (loadOpen && stylesQuery.isLoading)) && '상품 목록을 불러오는 중…'}
        error={saveError || (brandReadFailed
          ? workspaceReadError(brandReadFailed.error, '상품 목록을 불러오지 못했습니다.')
          : companyReadFailed ? '일부 브랜드의 상품 정보를 불러오지 못했습니다.' : false)}
        onRetry={!saveError && brandReadFailed ? () => { void brandReadFailed.refetch() } : undefined}
      />
      {header}
      {headerAddon}

      {!lockedOwner ? (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
          <div className="inline-flex rounded-lg border border-border bg-muted/40 p-1" role="group" aria-label="상품 보기 방식">
            <Button
              type="button"
              variant={categoryView ? 'ghost' : 'secondary'}
              size="sm"
              aria-pressed={!categoryView}
              onClick={() => patchParams({ view: null, size: null })}
            >
              <List className="size-4" /> 목록 보기
            </Button>
            <Button
              type="button"
              variant={categoryView ? 'secondary' : 'ghost'}
              size="sm"
              aria-pressed={categoryView}
              onClick={() => patchParams({ view: 'categories', cols: null, empty: null, size: '20' })}
            >
              <LayoutGrid className="size-4" /> 카테고리 보기
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">카테고리로 찾고, 상품 카드를 눌러 상세 정보를 확인하세요.</p>
        </div>
      ) : null}

      {workSetEmpty ? null : (
      <>
      {!lockedOwner ? (
        <div className="mb-3">
          <FilterTabs
            ariaLabel="상품 상태"
            tabs={statusTabs}
            value={statusFilter}
            onChange={(value) => patchParams({ status: value })}
          />
        </div>
      ) : null}
      <FilterBar>
        <Input
          className="sm:max-w-xs"
          placeholder="품번, 상품명, 담당, 항목값 검색..."
          value={searchDraft}
          onChange={(event) => setSearchDraft(event.target.value)}
          onCompositionStart={() => setIsSearchComposing(true)}
          onCompositionEnd={(event) => {
            setSearchDraft(event.currentTarget.value)
            setIsSearchComposing(false)
          }}
            />
        {isCompany && (companyBrands?.length ?? 0) > 0 ? (
          <Select
            value={brandFilterValue}
            onChange={(e) => patchBrandFilter(e.target.value)}
          >
            <option value="all">전체 브랜드</option>
            {companyBrands?.map((item) => (
              <option key={item.id} value={item.slug}>
                {item.name}
              </option>
            ))}
          </Select>
        ) : null}
        <Select
          value={seasonId}
          onChange={(e) => patchParams({ season: e.target.value })}
        >
          <option value="all">전체 출시 기획</option>
          {seasons.map((s) => {
            const seasonBrand = brandMap.get(s.brandId)
            const label = formatSeasonLabel(s)
            return (
              <option key={s.id} value={s.id}>
                {isCompany && selectedBrands.length > 1 && seasonBrand
                  ? `${seasonBrand.name} · ${label}`
                  : label}
                {s.status === 'archived'
                  ? ` · ${SEASON_STATUS_LABEL[s.status]}`
                  : ''}
              </option>
            )
          })}
        </Select>
        {lockedOwner ? (
          <Select
            value={statusFilter}
            onChange={(e) => patchParams({ status: e.target.value })}
          >
            <option value="all">전체 상태</option>
            {(Object.keys(STYLE_STATUS_LABEL) as StyleStatus[]).map((status) => (
              <option key={status} value={status}>
                {STYLE_STATUS_LABEL[status]}
              </option>
            ))}
          </Select>
        ) : null}
        <Select
          value={categoryMatcher ? categoryFilter : 'all'}
          aria-label="카테고리 필터"
          className={categoryView ? 'lg:hidden' : undefined}
          onChange={(e) => patchParams({ category: e.target.value })}
        >
          <option value="all">
            {categoryLoading ? '카테고리 불러오는 중...' : '전체 카테고리'}
          </option>
          <option value={UNCATEGORIZED_FILTER}>미분류</option>
          {categoryFilterGroups.length > 1
            ? categoryFilterGroups.map((group) => (
                <optgroup key={group.brandId} label={group.brandName}>
                  {group.options.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.label}
                    </option>
                  ))}
                </optgroup>
              ))
            : categoryFilterGroups[0]?.options.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
        </Select>
        {showDepartmentViews && !lockedOwner && !categoryView ? (
          <Select
            value={columnPreset}
            onChange={(e) =>
              // 보기를 바꾸면 이전 보기의 미입력 필터는 의미가 없다.
              patchParams({ cols: e.target.value as ColumnPreset, empty: null })
            }
          >
            <option value="all">보기: 전체</option>
            {OWNER_PRESETS.map((owner) => (
              <option key={owner} value={owner}>
                보기: {OWNER_LABEL[owner]} 항목
              </option>
            ))}
          </Select>
        ) : null}
        <Select
          value={String(pageSize)}
          onChange={(e) => patchParams({ size: e.target.value })}
        >
          {PAGE_SIZE_OPTIONS.map((size) => (
            <option key={size} value={size}>
              {size}건씩
            </option>
          ))}
        </Select>
        {hasActiveFilters ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={resetFilters}
          >
            <RotateCcw className="size-3.5" />
            필터 초기화
          </Button>
        ) : null}
        <div className="text-sm text-muted-foreground sm:ml-auto">
          {totalCount === 0
            ? '0건'
            : `전체 ${formatNumber(totalCount)}건 중 ${formatNumber(rangeStart)}–${formatNumber(rangeEnd)}건`}
        </div>
      </FilterBar>
      </>
      )}

      {columnPreset !== 'all' && emptyCounts.length > 0 && !workSetEmpty ? (
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <span className="text-xs text-muted-foreground">
            {OWNER_LABEL[columnPreset]} 미입력
          </span>
          {emptyCounts.map(({ field, count }) => {
            const key = fieldValueKey(field)
            const active = emptyFilterKey === key
            return (
              <button
                key={field.id}
                type="button"
                onClick={() =>
                  patchParams({ empty: active ? null : key })
                }
                className={cn(
                  'rounded-md border px-2.5 py-1 text-sm transition-colors',
                  active
                    ? 'border-foreground/30 bg-primary text-primary-foreground'
                    : 'border-border hover:bg-muted',
                  count === 0 && !active && 'opacity-50',
                )}
              >
                {field.label}{' '}
                <span className="tabular-nums">{formatNumber(count)}</span>
              </button>
            )
          })}
          <span className="text-xs text-muted-foreground">
            {columnPreset === 'logistics'
              ? '· 창고·재고는 연습 세트에서 자동으로 채웁니다'
              : '· 표에서 칸을 눌러 바로 입력할 수 있습니다'}
          </span>
        </div>
      ) : null}

      {failedBrandNames.length > 0 ? (
        <p className="mb-4 rounded-md bg-danger/10 px-3 py-2 text-sm text-danger">
          {failedBrandNames.join(', ')} 상품을 불러오지 못했습니다. 나머지
          브랜드는 표시합니다.
        </p>
      ) : null}

      {categoryFailed ? (
        <p className="mb-4 rounded-md bg-danger/10 px-3 py-2 text-sm text-danger">
          카테고리를 불러오지 못했습니다. 잠시 뒤 새로고침해 주세요.
        </p>
      ) : null}

      {saveError ? (
        <p className="mb-4 rounded-md bg-danger/10 px-3 py-2 text-sm text-danger">
          {saveError}
        </p>
      ) : null}

      {categoryView ? (
        <ProductCategoryBrowse
          styles={pageStyles}
          allStyles={allStyles}
          indexes={categoryIndexes}
          brands={brandMap}
          selectedCategory={categoryMatcher ? categoryFilter : 'all'}
          loading={listLoading}
          categoryLoading={categoryLoading}
          page={safePage}
          totalPages={totalPages}
          totalCount={totalCount}
          onSelectCategory={(categoryId) => patchParams({ category: categoryId })}
          onOpenStyle={(style) => {
            const slug = brandMap.get(style.brandId)?.slug ?? scopedBrand?.slug
            if (!slug) return
            const path = lockedOwner ? productWorkDetailPath(lockedOwner, slug, style.styleNo) : productDetailPath(slug, style.styleNo)
            navigate(`${path}${detailQuery}`)
          }}
          onPage={(nextPage) => patchParams({ page: String(nextPage) }, { resetPage: false })}
        />
      ) : (
      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="border-b border-border bg-primary text-xs text-primary-foreground">
              {table.getHeaderGroups().map((hg) => (
                <tr key={hg.id}>
                  {hg.headers.map((header) => (
                    <th key={header.id} className="px-4 py-3 font-medium">
                      {header.isPlaceholder
                        ? null
                        : flexRender(
                            header.column.columnDef.header,
                            header.getContext(),
                          )}
                    </th>
                  ))}
                </tr>
              ))}
            </thead>
            <tbody>
              {listLoading ? (
                <tr>
                  <td
                    colSpan={columns.length}
                    className="px-4 py-10 text-center text-muted-foreground"
                  >
                    불러오는 중...
                  </td>
                </tr>
              ) : workSetEmpty && !hasActiveFilters ? (
                <tr>
                  <td colSpan={columns.length} className="px-4 py-12">
                    <div className="mx-auto max-w-md space-y-3 text-center">
                      <p className="text-sm font-medium">
                        불러온 상품이 없습니다
                      </p>
                      <p className="text-sm text-muted-foreground">
                        이 화면은 처음부터 비어 있습니다. 지금 필요한 상품만
                        불러오세요. 다른 부서 목록과는 섞이지 않습니다.
                      </p>
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => setLoadOpen(true)}
                      >
                        <Plus className="size-4" />
                        상품 불러오기
                      </Button>
                    </div>
                  </td>
                </tr>
              ) : allStyles.length === 0 && !hasActiveFilters ? (
                <tr>
                  <td colSpan={columns.length} className="px-4 py-12">
                    <div className="mx-auto max-w-md space-y-3 text-center">
                      <p className="text-sm font-medium">
                        등록된 상품이 없습니다
                      </p>
                      <p className="text-sm text-muted-foreground">
                        가져오기에서 양식으로 일괄 등록하거나, 한건 등록으로
                        첫 상품을 추가하세요. 기획안에서 확정한 뒤 상품으로
                        올리는 흐름도 사용할 수 있습니다.
                      </p>
                      {registerSlug && registrationReleased ? (
                        <div className="flex flex-wrap items-center justify-center gap-2">
                          <Link to={dataUploadHref(registerSlug, { mode: 'single' })}>
                            <Button type="button" size="sm">
                              한건 등록
                            </Button>
                          </Link>
                          <Link to={dataUploadHref(registerSlug)}>
                            <Button type="button" size="sm" variant="outline">
                              일괄 가져오기
                            </Button>
                          </Link>
                        </div>
                      ) : (
                        <p className="text-sm text-muted-foreground">
                          등록할 브랜드를 필터에서 하나만 고르세요.
                        </p>
                      )}
                    </div>
                  </td>
                </tr>
              ) : pageStyles.length === 0 ? (
                <tr>
                  <td
                    colSpan={columns.length}
                    className="px-4 py-10 text-center text-muted-foreground"
                  >
                    조건에 맞는 상품이 없습니다.
                  </td>
                </tr>
              ) : (
                table.getRowModel().rows.map((row) => {
                  const rowBrand = brandMap.get(row.original.brandId)
                  const rowBrandSlug = rowBrand?.slug ?? scopedBrand?.slug ?? ''
                  const isActive =
                    (activeBrandSlug
                      ? activeBrandSlug === rowBrandSlug
                      : !isCompany) &&
                    activeStyleNo === row.original.styleNo
                  const detailPath = lockedOwner
                    ? productWorkDetailPath(
                        lockedOwner,
                        rowBrandSlug,
                        row.original.styleNo,
                      )
                    : productDetailPath(rowBrandSlug, row.original.styleNo)
                  return (
                    <tr
                      key={row.id}
                      onClick={() => {
                        if (isCompany && !rowBrand) return
                        navigate(`${detailPath}${detailQuery}`)
                      }}
                      className={cn(
                        'cursor-pointer border-b border-border last:border-0 transition-colors',
                        isActive ? 'bg-primary/10' : 'hover:bg-primary/5',
                      )}
                    >
                      {row.getVisibleCells().map((cell) => (
                        <td
                          key={cell.id}
                          className={cn(
                            'px-4',
                            columnPreset === 'all' ? 'py-3.5' : 'py-3',
                          )}
                        >
                          {flexRender(
                            cell.column.columnDef.cell,
                            cell.getContext(),
                          )}
                        </td>
                      ))}
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>

        {totalCount > 0 ? (
          <div className="flex flex-col gap-3 border-t border-border px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="text-xs text-muted-foreground">
              {safePage} / {formatNumber(totalPages)} 페이지
            </div>
            <div className="flex flex-wrap items-center gap-1">
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label="첫 페이지"
                disabled={safePage <= 1}
                onClick={() =>
                  patchParams({ page: '1' }, { resetPage: false })
                }
              >
                <ChevronsLeft className="size-4" />
              </Button>
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label="이전 페이지"
                disabled={safePage <= 1}
                onClick={() =>
                  patchParams(
                    { page: String(safePage - 1) },
                    { resetPage: false },
                  )
                }
              >
                <ChevronLeft className="size-4" />
              </Button>
              {pageItems.map((item, index) =>
                item === 'ellipsis' ? (
                  <span
                    key={`ellipsis-${index}`}
                    className="px-2 text-sm text-muted-foreground"
                  >
                    …
                  </span>
                ) : (
                  <Button
                    key={item}
                    type="button"
                    variant={item === safePage ? 'default' : 'outline'}
                    size="sm"
                    className="min-w-8 px-2"
                    onClick={() =>
                      patchParams(
                        { page: String(item) },
                        { resetPage: false },
                      )
                    }
                  >
                    {item}
                  </Button>
                ),
              )}
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label="다음 페이지"
                disabled={safePage >= totalPages}
                onClick={() =>
                  patchParams(
                    { page: String(safePage + 1) },
                    { resetPage: false },
                  )
                }
              >
                <ChevronRight className="size-4" />
              </Button>
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label="마지막 페이지"
                disabled={safePage >= totalPages}
                onClick={() =>
                  patchParams(
                    { page: String(totalPages) },
                    { resetPage: false },
                  )
                }
              >
                <ChevronsRight className="size-4" />
              </Button>
            </div>
          </div>
        ) : null}
      </Card>
      )}

      {loadOpen && lockedOwner ? (
        <DepartmentProductLoadDialog
          owner={lockedOwner}
          styles={catalogStyles}
          categoryLabels={categoryLabels}
          alreadyIds={workSet.idSet}
          loading={stylesQuery.isLoading}
          onClose={() => setLoadOpen(false)}
          onAdd={(styleIds) =>
            workSet.add(
              styleIds,
              new Map(catalogStyles.map((style) => [style.id, style.brandId])),
            )
          }
        />
      ) : null}

      <Outlet />
    </div>
  )
}

/** 부서 화면 — 필요한 상품만 불러 그 부서 항목을 채운다. */
export function DepartmentProductsPage() {
  useRenderWatch('DepartmentProductsPage')
  const tabActive = useWorkspaceTabActivity()
  const { owner } = useParams()
  const scope = useCompanyBrandScope()
  if (owner === 'planning' || owner === 'design') {
    if (!tabActive) return null
    return <Navigate to="/products" replace />
  }
  if (!owner || !OWNER_PRESETS.includes(owner as (typeof OWNER_PRESETS)[number])) {
    return <Navigate to="/" replace />
  }
  if (scope.loading) {
    return (
      <>
        <WorkspaceFeedback loading="부서 상품 브랜드를 불러오는 중…" />
        <p className="text-sm text-muted-foreground">브랜드를 불러오는 중...</p>
      </>
    )
  }
  if (scope.error && !scope.brands.length) {
    return <>
      <WorkspaceFeedback error="부서 상품 브랜드를 불러오지 못했습니다." />
      <p className="text-sm text-danger">브랜드를 불러오지 못했습니다.</p>
    </>
  }
  if (owner === 'md') return <MdProductsPage brands={scope.brands} />
  return (
    <ProductsPage
      lockedOwner={owner as FieldOwner}
      companyBrands={scope.brands}
    />
  )
}
