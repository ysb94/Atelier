import type {
  DraftColorImageChoice,
  DraftColorRow,
  DraftOptionRow,
  DraftSpecKey,
  ProductDraft,
  ProductDraftInput,
} from '@/lib/types'
import { inputDiagnosticContext, tracedQuery, type DiagnosticContext } from '@/lib/diagnostics/workflow-trace'
import { normalizeDraftColorNames } from '@/lib/drafts/color-names'
import { normalizeColorPhotoUrls } from '@/lib/drafts/color-photo'
import { normalizeColorSpecs } from '@/lib/drafts/color-spec'
import { emptyDraftInput, MAX_DRAFT_COLORS, newColorRow } from '@/lib/drafts/empty-draft'
import { normalizeDraftBrandId, parseDraftNo } from '@/lib/drafts/company-draft'
import { sanitizeColorWorkOrder, normalizeColorSampleRounds, normalizeColorSampleDone } from '@/lib/drafts/draft-flow'
import { normalizeDraftManualPrice } from '@/lib/drafts/manual-price'
import {
  legacyWorkOrderFields,
  normalizeSampleWorkOrders,
  sanitizeSampleWorkOrders,
} from '@/lib/drafts/sample-work-order'
import { getSupabase } from '@/lib/supabase/client'
import { errorMessage, isMissingColumn } from '@/lib/supabase/map-error'

export {
  MAX_DRAFT_COLORS,
  emptyDraftInput,
  newColorRow,
  newOptionRow,
} from '@/lib/drafts/empty-draft'

const DRAFT_COLUMNS =
  'id, created_by, company_id, brand_id, season_id, draft_no, status, owner, name_ko, name_en, image_url, sample_work_order_url, sample_work_order_name, sample_work_orders, sample_done, order_done, order_in_progress, photo_sample_done, held, hold_reason, held_at, target_cost, cost_currency, cost_confirmed, retail_price, discount_price, origin_country, register_type, open_type, open_type_detail, release_issue, specs, has_options, note, promoted_style_id, created_at, updated_at'

const DRAFT_COLUMNS_LEGACY =
  'id, company_id, brand_id, season_id, draft_no, status, owner, name_ko, name_en, image_url, sample_work_order_url, sample_work_order_name, sample_done, order_done, order_in_progress, photo_sample_done, held, hold_reason, held_at, target_cost, cost_currency, cost_confirmed, retail_price, discount_price, origin_country, register_type, open_type, open_type_detail, release_issue, specs, has_options, note, promoted_style_id, created_at, updated_at'

export type ProductDraftSummary = Omit<ProductDraft, 'imageUrl'>
type DraftSummaryRow = Omit<DraftRow, 'image_url'>
const summaryColumns = (columns: string) => columns.split(', ').filter(column => column !== 'image_url').join(', ')

export function toProductDraftSummary({ imageUrl: _imageUrl, ...summary }: ProductDraft): ProductDraftSummary {
  return summary
}

export function draftListRevisionMatches(listed: ProductDraftSummary, current: ProductDraft) {
  return current.id === listed.id && current.companyId === listed.companyId && current.updatedAt === listed.updatedAt
}

type DraftRow = {
  id: string
  created_by?: string | null
  company_id: string
  brand_id: string | null
  season_id: string | null
  draft_no: string
  status: ProductDraft['status']
  owner: string
  name_ko: string
  name_en: string
  image_url: string | null
  sample_work_order_url: string | null
  sample_work_order_name: string | null
  sample_work_orders: unknown
  sample_done: boolean
  order_done: boolean
  order_in_progress: boolean
  photo_sample_done: boolean
  held: boolean
  hold_reason: string
  held_at: string | null
  target_cost: number | null
  cost_currency: ProductDraft['costCurrency']
  cost_confirmed: boolean
  retail_price: number | null
  discount_price: number | null
  origin_country: string
  register_type: string
  open_type: string
  open_type_detail: string
  release_issue: string
  specs: ProductDraft['specs'] | null
  has_options: boolean
  note: string
  promoted_style_id: string | null
  created_at: string
  updated_at: string
}

type ColorRow = {
  id: string
  draft_id: string
  name: string
  order_qty: number | null
  sample_in_progress: boolean
  sample_work_order_url?: string | null
  sample_work_order_name?: string | null
  sample_work_order_shipped?: boolean
  sample_work_order_shipped_at?: string | null
  sort_order: number
}

const COLOR_COLUMNS =
  'id, draft_id, name, order_qty, sample_in_progress, sample_work_order_url, sample_work_order_name, sample_work_order_shipped, sample_work_order_shipped_at, sort_order'
const COLOR_COLUMNS_LEGACY =
  'id, draft_id, name, order_qty, sample_in_progress, sort_order'

type OptionRow = {
  id: string
  draft_id: string
  style_id: string | null
  name: string
  price: number | null
  sort_order: number
}

const SPEC_KEYS: DraftSpecKey[] = ['size', 'weight', 'fabric', 'coating']

export class ProductDraftStoreError extends Error {
  readonly code: 'not_found' | 'invalid'

  constructor(message: string, code: 'not_found' | 'invalid') {
    super(message)
    this.name = 'ProductDraftStoreError'
    this.code = code
  }
}

function sanitize(input: ProductDraftInput): ProductDraftInput {
  const held = Boolean(input.held)
  const brandId = normalizeDraftBrandId(input.brandId)
  const sampleWorkOrders = sanitizeSampleWorkOrders(input.sampleWorkOrders)
  return {
    ...input,
    brandId,
    seasonId: brandId ? input.seasonId : null,
    owner: input.owner.trim(),
    nameKo: input.nameKo.trim(),
    nameEn: input.nameEn.trim(),
    originCountry: input.originCountry.trim(),
    registerType: input.registerType.trim(),
    openType: input.openType.trim(),
    openTypeDetail: input.openTypeDetail.trim(),
    releaseIssue: input.releaseIssue.trim(),
    note: input.note.trim(),
    holdReason: held ? input.holdReason.trim() : '',
    sampleWorkOrders,
    ...legacyWorkOrderFields(sampleWorkOrders),
    sampleDone: Boolean(input.sampleDone),
    orderDone: Boolean(input.orderDone),
    orderInProgress: Boolean(input.orderInProgress),
    colors: input.colors
      .filter(
        (color) =>
          color.name.trim() ||
          color.orderQty != null ||
          Boolean(color.sampleWorkOrderUrl?.trim()),
      )
      .map((color) =>
        sanitizeColorWorkOrder({
          ...color,
          name: color.name.trim(),
        }),
      ),
    options: input.options
      .filter((row) => row.styleId || row.name.trim() || row.price != null)
      .map((row) => ({
        ...row,
        styleId: brandId ? row.styleId : '',
        name: row.name.trim(),
      })),
  }
}

function toJsonValue(value: number | null | undefined) {
  return value == null ? '' : String(value)
}

function buildPayload(input: ProductDraftInput) {
  return {
    seasonId: input.seasonId ?? '',
    status: input.status,
    owner: input.owner,
    nameKo: input.nameKo,
    nameEn: input.nameEn,
    imageUrl: input.imageUrl ?? '',
    sampleWorkOrderUrl: input.sampleWorkOrderUrl ?? '',
    sampleWorkOrderName: input.sampleWorkOrderName,
    sampleWorkOrders: input.sampleWorkOrders,
    sampleDone: input.sampleDone,
    orderDone: input.orderDone,
    orderInProgress: input.orderInProgress,
    photoSampleDone: input.photoSampleDone,
    held: input.held,
    holdReason: input.holdReason,
    heldAt: input.heldAt,
    targetCost: toJsonValue(input.targetCost),
    costCurrency: input.costCurrency,
    costConfirmed: input.costConfirmed,
    retailPrice: toJsonValue(input.retailPrice),
    discountPrice: toJsonValue(input.discountPrice),
    originCountry: input.originCountry,
    registerType: input.registerType,
    openType: input.openType,
    openTypeDetail: input.openTypeDetail,
    releaseIssue: input.releaseIssue,
    specs: { ...input.specs, colorPhotoUrls: normalizeColorPhotoUrls(input.specs, input.colors) },
    hasOptions: input.hasOptions,
    note: input.note,
  }
}

function normalizeSpecs(raw: ProductDraft['specs'] | null | undefined, colors: DraftColorRow[]) {
  const base = emptyDraftInput().specs
  for (const key of SPEC_KEYS) {
    const spec = raw?.[key]
    base[key] = {
      value: spec?.value ?? '',
      confirmed: Boolean(spec?.confirmed),
      note: spec?.note ?? '',
    }
  }
  base.colorSpecs = normalizeColorSpecs(raw?.colorSpecs)
  if (typeof raw?.specDocumentConfirmed === 'boolean') base.specDocumentConfirmed = raw.specDocumentConfirmed
  if (typeof raw?.proposer?.id === 'string' && raw.proposer.id && typeof raw.proposer.name === 'string' && raw.proposer.name.trim()) {
    base.proposer = { id: raw.proposer.id, name: raw.proposer.name.trim() }
  }
  if (typeof raw?.confirmedPriceRequestId === 'string') base.confirmedPriceRequestId = raw.confirmedPriceRequestId
  const manualPrice = normalizeDraftManualPrice(raw?.manualPrice)
  if (manualPrice) base.manualPrice = manualPrice
  if (typeof raw?.openChannelTargetId === 'string') base.openChannelTargetId = raw.openChannelTargetId
  const colorNames: NonNullable<ProductDraft['specs']['colorNames']> = {}
  const colorImageChoices: Record<string, DraftColorImageChoice> = {}
  for (const { id } of colors) {
    const names = normalizeDraftColorNames(raw?.colorNames?.[id])
    if (names.nameEn || names.nameKo) colorNames[id] = names
    const choice = raw?.colorImageChoices?.[id]
    if (choice === 'Image' || choice === 'None') colorImageChoices[id] = choice
  }
  if (Object.keys(colorNames).length) base.colorNames = colorNames
  if (Object.keys(colorImageChoices).length) base.colorImageChoices = colorImageChoices
  const colorPhotoUrls = normalizeColorPhotoUrls(raw, colors)
  if (colorPhotoUrls) base.colorPhotoUrls = colorPhotoUrls
  const releaseSchedule = raw?.releaseSchedule
  if (typeof releaseSchedule?.seasonId === 'string' &&
      (releaseSchedule.certainty === 'tentative' || releaseSchedule.certainty === 'confirmed')) {
    base.releaseSchedule = {
      seasonId: releaseSchedule.seasonId,
      certainty: releaseSchedule.certainty,
      targetDate: typeof releaseSchedule.targetDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(releaseSchedule.targetDate)
        ? releaseSchedule.targetDate : null,
    }
  }
  base.nameConfirmed = Boolean(raw?.nameConfirmed)
  base.colorsConfirmed = Boolean(raw?.colorsConfirmed)
  base.colorNamesConfirmed = Boolean(raw?.colorNamesConfirmed)
  base.colorSampleRequestedAt =
    typeof raw?.colorSampleRequestedAt === 'string' && raw.colorSampleRequestedAt.trim()
      ? raw.colorSampleRequestedAt
      : null
  base.colorSampleRounds = normalizeColorSampleRounds(raw?.colorSampleRounds)
  base.colorSampleDone = normalizeColorSampleDone(raw?.colorSampleDone)
  const assignment = raw?.chinaWorkAssignment
  if (
    assignment
    && typeof assignment.assigneeId === 'string'
    && assignment.assigneeId.trim()
    && typeof assignment.assignedAt === 'string'
    && assignment.assignedAt.trim()
  ) {
    base.chinaWorkAssignment = {
      assigneeId: assignment.assigneeId,
      assigneeName: typeof assignment.assigneeName === 'string' ? assignment.assigneeName : '',
      assignedAt: assignment.assignedAt,
    }
  }
  return base
}

function assembleSummary(
  row: DraftSummaryRow,
  colors: DraftColorRow[],
  options: DraftOptionRow[],
): ProductDraftSummary {
  const sampleWorkOrders = normalizeSampleWorkOrders(
    row.sample_work_orders,
    row.sample_work_order_url,
    row.sample_work_order_name ?? '',
  )
  return {
    id: row.id,
    createdBy: row.created_by ?? null,
    companyId: row.company_id,
    brandId: row.brand_id,
    draftNo: row.draft_no,
    seasonId: row.season_id,
    status: row.status,
    owner: row.owner,
    nameKo: row.name_ko,
    nameEn: row.name_en,
    sampleWorkOrders,
    ...legacyWorkOrderFields(sampleWorkOrders),
    colors,
    sampleDone: row.sample_done,
    orderDone: row.order_done,
    orderInProgress: Boolean(row.order_in_progress),
    photoSampleDone: row.photo_sample_done,
    held: row.held,
    holdReason: row.hold_reason,
    heldAt: row.held_at,
    targetCost: row.target_cost,
    costCurrency: row.cost_currency,
    costConfirmed: row.cost_confirmed,
    retailPrice: row.retail_price,
    discountPrice: row.discount_price,
    originCountry: row.origin_country,
    registerType: row.register_type,
    openType: row.open_type,
    openTypeDetail: row.open_type_detail,
    releaseIssue: row.release_issue,
    specs: normalizeSpecs(row.specs, colors),
    hasOptions: row.has_options,
    options,
    note: row.note,
    promotedStyleId: row.promoted_style_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function assemble(row: DraftRow, colors: DraftColorRow[], options: DraftOptionRow[]): ProductDraft {
  return { ...assembleSummary(row, colors, options), imageUrl: row.image_url }
}

async function loadChildren(draftIds: string[]) {
  if (draftIds.length === 0) {
    return {
      colorsByDraft: new Map<string, DraftColorRow[]>(),
      optionsByDraft: new Map<string, DraftOptionRow[]>(),
    }
  }

  const supabase = getSupabase()
  const [colorFirst, optionResult] = await Promise.all([
    supabase
      .from('draft_colors')
      .select(COLOR_COLUMNS)
      .in('draft_id', draftIds)
      .order('sort_order', { ascending: true }),
    supabase
      .from('draft_options')
      .select('id, draft_id, style_id, name, price, sort_order')
      .in('draft_id', draftIds)
      .order('sort_order', { ascending: true }),
  ])
  const colorResult =
    colorFirst.error && isMissingColumn(colorFirst.error)
      ? await supabase
          .from('draft_colors')
          .select(COLOR_COLUMNS_LEGACY)
          .in('draft_id', draftIds)
          .order('sort_order', { ascending: true })
      : colorFirst
  const { data: optionData, error: optionError } = optionResult
  const colorError = colorResult.error
  const colorData = colorResult.data

  if (colorError) {
    throw new ProductDraftStoreError(
      errorMessage(colorError, '기획안 컬러를 불러오지 못했습니다.'),
      'invalid',
    )
  }
  if (optionError) {
    throw new ProductDraftStoreError(
      errorMessage(optionError, '기획안 옵션을 불러오지 못했습니다.'),
      'invalid',
    )
  }

  const colorsByDraft = new Map<string, DraftColorRow[]>()
  for (const row of (colorData as ColorRow[]) ?? []) {
    const list = colorsByDraft.get(row.draft_id) ?? []
    list.push(
      sanitizeColorWorkOrder({
        id: row.id,
        name: row.name,
        orderQty: row.order_qty,
        sampleInProgress: Boolean(row.sample_in_progress),
        sampleWorkOrderUrl: row.sample_work_order_url ?? null,
        sampleWorkOrderName: row.sample_work_order_name ?? '',
        sampleWorkOrderShipped: Boolean(row.sample_work_order_shipped),
        sampleWorkOrderShippedAt: row.sample_work_order_shipped_at ?? null,
      }),
    )
    colorsByDraft.set(row.draft_id, list)
  }

  const optionsByDraft = new Map<string, DraftOptionRow[]>()
  for (const row of (optionData as OptionRow[]) ?? []) {
    const list = optionsByDraft.get(row.draft_id) ?? []
    list.push({
      id: row.id,
      styleId: row.style_id ?? '',
      name: row.name,
      price: row.price,
    })
    optionsByDraft.set(row.draft_id, list)
  }

  return { colorsByDraft, optionsByDraft }
}

async function saveViaRpc(
  companyId: string,
  brandId: string | null,
  id: string | null,
  input: ProductDraftInput,
  temporaryInformationRevision?: string,
): Promise<string> {
  const clean = sanitize(input)
  if (!clean.nameKo && !clean.nameEn) {
    throw new ProductDraftStoreError(
      '한글명이나 영문명 중 하나는 입력하세요.',
      'invalid',
    )
  }
  if (clean.status === 'confirmed' && !clean.brandId) {
    throw new ProductDraftStoreError(
      '출시 확정 전에 브랜드를 지정하세요.',
      'invalid',
    )
  }

  const args = {
    p_company_id: companyId,
    p_brand_id: brandId,
    p_id: id,
    p_payload: { ...buildPayload(clean), expectedUpdatedAt: input.expectedUpdatedAt ?? null },
    p_colors: clean.colors.map((color) => ({
      id: color.id,
      name: color.name,
      orderQty: toJsonValue(color.orderQty),
      sampleInProgress: Boolean(color.sampleInProgress),
      sampleWorkOrderUrl: color.sampleWorkOrderUrl ?? '',
      sampleWorkOrderName: color.sampleWorkOrderName,
      sampleWorkOrderShipped: Boolean(color.sampleWorkOrderShipped),
      sampleWorkOrderShippedAt: color.sampleWorkOrderShippedAt ?? '',
    })),
    p_options: clean.options.map((option) => ({
      id: option.id,
      styleId: option.styleId,
      name: option.name,
      price: toJsonValue(option.price),
    })),
  }
  const request = temporaryInformationRevision
    ? getSupabase().rpc('save_product_draft_information', { ...args, p_temporary_revision: temporaryInformationRevision })
    : getSupabase().rpc('save_product_draft', args)
  const { data, error } = await tracedQuery(request, inputDiagnosticContext(input))

  if (error) {
    throw new ProductDraftStoreError(
      errorMessage(error, '기획안을 저장하지 못했습니다.'),
      'invalid',
    )
  }

  return data as string
}

async function selectDraftRows<Row extends DraftSummaryRow = DraftRow>(
  apply: (
    query: ReturnType<ReturnType<typeof getSupabase>['from']>,
    columns: string,
  ) => PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }>,
  columnsForRead = (columns: string) => columns,
) {
  const supabase = getSupabase()
  const first = await apply(supabase.from('product_drafts'), columnsForRead(DRAFT_COLUMNS))
  if (!first.error) return (first.data as Row[] | Row | null) ?? null
  if (!isMissingColumn(first.error)) {
    throw new ProductDraftStoreError(
      errorMessage(first.error, '기획안을 불러오지 못했습니다.'),
      'invalid',
    )
  }
  const fallback = await apply(supabase.from('product_drafts'), columnsForRead(DRAFT_COLUMNS_LEGACY))
  if (fallback.error) {
    throw new ProductDraftStoreError(
      errorMessage(fallback.error, '기획안을 불러오지 못했습니다.'),
      'invalid',
    )
  }
  return (fallback.data as Row[] | Row | null) ?? null
}

export async function listCompanyProductDraftSummaries(companyId: string, signal?: AbortSignal): Promise<ProductDraftSummary[]> {
  const data = await selectDraftRows<DraftSummaryRow>((query, columns) => {
    const request = query.select(columns).eq('company_id', companyId)
    return signal ? request.abortSignal(signal) : request
  }, summaryColumns)
  return assembleDraftSummaries(Array.isArray(data) ? data : data ? [data] : [])
}

export async function listProductDrafts(
  brandId: string,
): Promise<ProductDraftSummary[]> {
  const data = await selectDraftRows<DraftSummaryRow>((query, columns) =>
    query.select(columns).eq('brand_id', brandId), summaryColumns)
  return assembleDraftSummaries(Array.isArray(data) ? data : data ? [data] : [])
}

async function assembleDraftSummaries(rows: DraftSummaryRow[]) {
  const { colorsByDraft, optionsByDraft } = await loadChildren(
    rows.map((row) => row.id),
  )

  return rows
    .map((row) =>
      assembleSummary(
        row,
        colorsByDraft.get(row.id) ?? [],
        optionsByDraft.get(row.id) ?? [],
      ),
    )
    .sort((a, b) => parseDraftNo(b.draftNo) - parseDraftNo(a.draftNo))
}

export async function getProductDraftById(
  id: string,
): Promise<ProductDraft | undefined> {
  const data = await selectDraftRows((query, columns) =>
    query.select(columns).eq('id', id).maybeSingle(),
  )
  if (!data || Array.isArray(data)) return undefined

  const row = data as DraftRow
  const { colorsByDraft, optionsByDraft } = await loadChildren([row.id])
  return assemble(
    row,
    colorsByDraft.get(row.id) ?? [],
    optionsByDraft.get(row.id) ?? [],
  )
}

export async function createProductDraft(
  companyId: string,
  input: ProductDraftInput,
): Promise<ProductDraft> {
  const id = await saveViaRpc(companyId, normalizeDraftBrandId(input.brandId), null, input)
  const created = await getProductDraftById(id)
  if (!created) {
    throw new ProductDraftStoreError('기획안을 저장하지 못했습니다.', 'invalid')
  }
  return created
}

export type DraftColorEdit = {
  id: string | null
  nameEn: string
  nameKo: string
  photoChange?: { choice: 'Image'; url: string } | { choice: 'None'; url: null }
}

export async function saveDraftColors<Draft extends ProductDraftSummary>(
  draft: Draft,
  edits: readonly DraftColorEdit[],
  expectedUpdatedAt: string,
  context?: DiagnosticContext,
): Promise<Draft> {
  if (draft.updatedAt !== expectedUpdatedAt) {
    throw new Error('다른 곳에서 기획안을 수정했습니다. 컬러 문서를 다시 열어 주세요.')
  }
  if (edits.length > MAX_DRAFT_COLORS) {
    throw new Error(`최대 ${MAX_DRAFT_COLORS}컬러까지 추가할 수 있습니다.`)
  }
  const existing = new Map(draft.colors.map(color => [color.id, color]))
  const choices: Record<string, DraftColorImageChoice> = {}
  const photos: Record<string, string> = {}
  const names: NonNullable<ProductDraft['specs']['colorNames']> = {}
  const colors: DraftColorRow[] = []
  const changes = edits.map(({ id, nameEn, nameKo, photoChange }) => {
    const previous = id ? existing.get(id) : undefined
    if (id && !previous) throw new Error('컬러를 찾지 못했습니다. 컬러 문서를 다시 열어 주세요.')
    const colorNames = normalizeDraftColorNames({ nameEn, nameKo })
    const name = colorNames.nameKo || colorNames.nameEn
    if (!name) throw new Error('영문 또는 한글명을 입력해 주세요.')
    const color = { ...(previous ?? newColorRow(crypto.randomUUID())), name }
    colors.push(color)
    names[color.id] = colorNames
    const previousChoice = draft.specs.colorImageChoices?.[color.id]
    const previousPhoto = draft.specs.colorPhotoUrls?.[color.id]
    const choice = photoChange?.choice ?? previousChoice
    const photo = photoChange ? photoChange.url : previousPhoto
    if (choice) choices[color.id] = choice
    if (choice === 'Image' && photo) photos[color.id] = photo
    const change = { id: color.id, name: color.name, ...colorNames }
    if (!photoChange) return change
    return { ...change, imageChoice: photoChange.choice, photoUrl: photoChange.url }
  })

  const request = getSupabase().rpc('save_draft_colors_with_names', {
    p_draft_id: draft.id,
    p_expected_updated_at: expectedUpdatedAt,
    p_colors: changes,
  })
  const { data, error } = await tracedQuery(request, context)
  if (error || typeof data !== 'string') {
    const message = error?.code === 'PGRST202'
      ? '컬러 영문·한글명을 저장하려면 DB 마이그레이션 적용이 필요합니다.'
      : error?.code === '57014' ? '컬러 저장 시간이 초과되었습니다. 다시 시도해 주세요.'
      : errorMessage(error, '컬러를 저장하지 못했습니다.')
    throw new ProductDraftStoreError(message, 'invalid')
  }
  return {
    ...draft,
    updatedAt: data,
    colors,
    specs: {
      ...draft.specs,
      colorNames: names,
      colorImageChoices: choices,
      colorPhotoUrls: Object.keys(photos).length ? photos : undefined,
    },
  }
}

export async function saveDraftReleaseFolder<Draft extends ProductDraftSummary>(
  draft: Draft,
  seasonId: string | null,
  context?: DiagnosticContext,
): Promise<Draft> {
  const request = getSupabase().from('product_drafts')
    .update({ season_id: seasonId })
    .eq('id', draft.id)
    .eq('company_id', draft.companyId)
    .eq('updated_at', draft.updatedAt)
    .select('season_id, updated_at')
    .maybeSingle()
  const { data, error } = await tracedQuery(request, context)
  if (error) {
    throw new ProductDraftStoreError(errorMessage(error, '출시 폴더를 저장하지 못했습니다.'), 'invalid')
  }
  if (!data) {
    throw new ProductDraftStoreError('기획안이 변경되었습니다. 새로고침한 뒤 다시 선택해 주세요.', 'invalid')
  }
  const specs = draft.specs.releaseSchedule?.seasonId === data.season_id
    ? draft.specs : { ...draft.specs, releaseSchedule: undefined }
  return { ...draft, specs, seasonId: data.season_id, updatedAt: data.updated_at }
}

export async function fillDraftOwner(draft: ProductDraftSummary, owner: string, context?: DiagnosticContext): Promise<ProductDraftSummary> {
  if (draft.owner.trim()) return draft
  const request = getSupabase().from('product_drafts')
    .update({ owner })
    .eq('id', draft.id).eq('company_id', draft.companyId)
    .eq('updated_at', draft.updatedAt).eq('owner', draft.owner)
    .select('owner, updated_at').maybeSingle()
  const { data, error } = await tracedQuery(request, context)
  if (error) throw new ProductDraftStoreError(errorMessage(error, '기획안 작성자를 저장하지 못했습니다.'), 'invalid')
  if (!data) throw new ProductDraftStoreError('기획안이 변경되었습니다. 다시 조회해 주세요.', 'invalid')
  return { ...draft, owner: data.owner, updatedAt: data.updated_at }
}

export async function updateProductDraft(
  id: string,
  input: ProductDraftInput,
  temporaryInformationRevision?: string,
): Promise<ProductDraft> {
  const { data: existing, error } = await getSupabase()
    .from('product_drafts')
    .select('company_id')
    .eq('id', id)
    .maybeSingle()
  if (error) {
    throw new ProductDraftStoreError(
      errorMessage(error, '기획안을 불러오지 못했습니다.'),
      'invalid',
    )
  }
  if (!existing) {
    throw new ProductDraftStoreError('기획안을 찾을 수 없습니다.', 'not_found')
  }
  await saveViaRpc(
    existing.company_id,
    normalizeDraftBrandId(input.brandId),
    id,
    input,
    temporaryInformationRevision,
  )
  const updated = await getProductDraftById(id)
  if (!updated) {
    throw new ProductDraftStoreError('기획안을 저장하지 못했습니다.', 'invalid')
  }
  return updated
}

export async function deleteProductDraft(id: string): Promise<void> {
  const existing = await getProductDraftById(id)
  if (!existing) {
    throw new ProductDraftStoreError('기획안을 찾을 수 없습니다.', 'not_found')
  }
  const { error } = await getSupabase()
    .from('product_drafts')
    .delete()
    .eq('id', id)
  if (error) {
    throw new ProductDraftStoreError(
      errorMessage(error, '기획안을 삭제하지 못했습니다.'),
      'invalid',
    )
  }
}

export async function countProductDraftsBySeason(
  seasonId: string,
): Promise<number> {
  const { count, error } = await getSupabase()
    .from('product_drafts')
    .select('id', { count: 'exact', head: true })
    .eq('season_id', seasonId)
  if (error) {
    throw new ProductDraftStoreError(
      errorMessage(error, '기획안 수를 불러오지 못했습니다.'),
      'invalid',
    )
  }
  return count ?? 0
}
