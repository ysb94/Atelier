import type {
  RoomListStockPosition,
  WarehouseBox,
  WarehouseBoxAction,
  WarehouseBoxCompletionKind,
  WarehouseBoxMovement,
  WarehouseBoxStatus,
  WarehouseInventoryKind,
  WarehouseInventorySet,
  WarehouseInventoryStatus,
  WarehouseLocation,
  WarehouseQuantityStatus,
  WarehouseReviewFlag,
  WarehouseStockAction,
  WarehouseStockMovement,
  WarehouseStockPosition,
  WarehouseUsagePriority,
  WarehouseZone,
} from '@/lib/types'
import { normalizeStyleNo } from '@/lib/import/transform'
import {
  assignWarehouseUsageRanks,
  isWarehouseQuantityKnown,
  summarizeWarehouseStockByStyle,
  toWarehouseImportRpcRows,
  warehousePositionQty,
  type LatestReceivedStockPosition,
  type PreparedWarehouseImportRow,
} from '@/lib/warehouse/stock'
import { getSupabase } from '@/lib/supabase/client'
import type { PopularProductPosition } from '@/lib/warehouse/popular-products'
import { missingStyleWarehouseProducts, type MissingStyleWarehousePosition } from '@/lib/warehouse/missing-style-products'
import { diagnosticOperation, tracedQuery, type DiagnosticContext } from '@/lib/diagnostics/workflow-trace'
import { errorMessage, isUniqueViolation } from '@/lib/supabase/map-error'

const PAGE_SIZE = 1000
const REVIEW_FLAGS = new Set<WarehouseReviewFlag>([
  'missing_style',
  'date_review',
  'duplicate_suspect',
  'special_location',
  'quantity_unknown',
])
const USAGE_PRIORITIES = new Set<WarehouseUsagePriority>([
  'first',
  'second',
  'fifo',
  'last',
])

const SET_COLUMNS =
  'id, brand_id, warehouse_id, kind, status, source_file_name, row_count, imported_at, imported_by'
// Read optional position fields during rollout without requiring every DB to have them yet.
const POSITION_COLUMNS =
  '*, warehouse_locations!inner(code, zone)'
const LOCATION_COLUMNS = 'id, warehouse_id, code, zone'
const MOVEMENT_COLUMNS =
  'id, brand_id, set_id, action, position_id, box_id, style_id, from_location_code, to_location_code, box_count, unit_count, reason, actor_id, created_at'
const BOX_COLUMNS =
  'id, brand_id, set_id, display_code, location_id, style_id, received_on, initial_qty, current_qty, status, usage_priority, note, source_position_id, created_by, archived_at, archived_by, completed_at, completed_by, completion_kind, created_at, updated_at, warehouse_locations!warehouse_boxes_location_fkey(code, zone), styles!warehouse_boxes_style_fkey(style_no, name)'
const BOX_MOVEMENT_COLUMNS =
  'id, brand_id, box_id, action, from_location_id, from_location_code, from_zone, to_location_id, to_location_code, to_zone, from_qty, to_qty, reason, actor_id, created_at'
const BOX_STATUSES = new Set<WarehouseBoxStatus>([
  'sealed',
  'opened',
  'depleted',
])
const BOX_ACTIONS = new Set<WarehouseBoxAction>([
  'create',
  'update',
  'move',
  'open',
  'deplete',
  'archive',
  'box_outbound',
])
const BOX_COMPLETION_KINDS = new Set<WarehouseBoxCompletionKind>([
  'depleted',
  'box_outbound',
])

export class WarehouseStockStoreError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'WarehouseStockStoreError'
  }
}

type InventorySetRow = {
  id: string
  brand_id: string
  warehouse_id: string
  kind: WarehouseInventoryKind
  status: WarehouseInventoryStatus
  source_file_name: string
  row_count: number
  imported_at: string
  imported_by: string | null
}

type LocationRow = {
  id: string
  warehouse_id: string
  code: string
  zone: WarehouseZone
}

type PositionRow = {
  id: string
  brand_id: string
  set_id: string
  warehouse_id: string
  location_id: string
  style_id: string | null
  source_style_no: string
  normalized_style_no: string
  source_product_name: string
  received_on: string | null
  received_on_raw: string
  is_forced_priority: boolean
  is_final_location: boolean
  usage_priority: string | null
  quantity_status: string | null
  units_per_box: number | null
  remaining_boxes: number | null
  units_per_box_raw: string | null
  remaining_boxes_raw: string | null
  opened_units: number
  review_flags: string[] | null
  source_row_number: number
  note: string
  external_row_id: string | null
  box_qr?: string | null
  created_at: string
  updated_at: string
  warehouse_locations?:
    | { code: string; zone: WarehouseZone }
    | Array<{ code: string; zone: WarehouseZone }>
    | null
}

type MovementRow = {
  id: string
  brand_id: string
  set_id: string
  action: WarehouseStockAction
  position_id: string | null
  box_id: string | null
  style_id: string | null
  from_location_code: string | null
  to_location_code: string | null
  box_count: number
  unit_count: number
  reason: string
  actor_id: string | null
  created_at: string
}

export type WarehouseReceiveInput = {
  styleId: string | null
  sourceStyleNo: string
  sourceProductName: string
  locationCode: string
  zone?: WarehouseZone
  receivedOn: string | null
  receivedOnRaw: string
  isForcedPriority: boolean
  isFinalLocation: boolean
  unitsPerBox: number
  remainingBoxes: number
  note?: string
}

export type WarehouseMoveInput = {
  positionId: string
  toLocationCode: string
  toZone?: WarehouseZone
  boxCount: number
  reason?: string
}

export type WarehouseAdjustInput = {
  positionId: string
  remainingBoxes: number
  openedUnits: number
  unitsPerBox?: number
  reason?: string
}

export type WarehouseBoxCreateInput = {
  displayCode: string
  styleId: string
  locationCode: string
  zone: WarehouseZone
  receivedOn: string
  initialQty: number
  currentQty: number
  usagePriority?: WarehouseUsagePriority
  note?: string
  sourcePositionId?: string | null
}

export type WarehouseBoxUpdateInput = {
  currentQty?: number
  usagePriority?: WarehouseUsagePriority
  note?: string
}

export type WarehouseBoxMoveInput = {
  locationCode: string
  zone: WarehouseZone
}

type BoxRow = {
  id: string
  brand_id: string
  set_id: string | null
  display_code: string
  location_id: string
  style_id: string
  received_on: string | null
  initial_qty: number
  current_qty: number
  status: string
  usage_priority: string | null
  note: string | null
  source_position_id: string | null
  created_by: string | null
  archived_at: string | null
  archived_by: string | null
  completed_at: string | null
  completed_by: string | null
  completion_kind: string | null
  created_at: string
  updated_at: string
  warehouse_locations?:
    | { code: string; zone: WarehouseZone }
    | Array<{ code: string; zone: WarehouseZone }>
    | null
  styles?:
    | { style_no: string; name: string }
    | Array<{ style_no: string; name: string }>
    | null
}

type BoxMovementRow = {
  id: string
  brand_id: string
  box_id: string
  action: string
  from_location_id: string | null
  from_location_code: string | null
  from_zone: string | null
  to_location_id: string | null
  to_location_code: string | null
  to_zone: string | null
  from_qty: number | null
  to_qty: number | null
  reason: string
  actor_id: string | null
  created_at: string
}

function toSet(row: InventorySetRow): WarehouseInventorySet {
  return {
    id: row.id,
    brandId: row.brand_id,
    warehouseId: row.warehouse_id,
    kind: row.kind,
    status: row.status,
    sourceFileName: row.source_file_name,
    rowCount: row.row_count,
    importedAt: row.imported_at,
    importedBy: row.imported_by,
  }
}

function toLocation(row: LocationRow): WarehouseLocation {
  return {
    id: row.id,
    warehouseId: row.warehouse_id,
    code: row.code,
    zone: row.zone,
  }
}

function toReviewFlags(value: string[] | null): WarehouseReviewFlag[] {
  return (value ?? []).filter((flag): flag is WarehouseReviewFlag =>
    REVIEW_FLAGS.has(flag as WarehouseReviewFlag),
  )
}

function embeddedLocation(row: PositionRow): WarehouseLocation | undefined {
  const raw = Array.isArray(row.warehouse_locations)
    ? row.warehouse_locations[0]
    : row.warehouse_locations
  if (!raw) return undefined
  return {
    id: row.location_id,
    warehouseId: row.warehouse_id,
    code: raw.code,
    zone: raw.zone,
  }
}

function toPosition(
  row: PositionRow,
  location: WarehouseLocation | undefined,
  usageRank: number | null,
): WarehouseStockPosition {
  return {
    id: row.id,
    brandId: row.brand_id,
    setId: row.set_id,
    warehouseId: row.warehouse_id,
    locationId: row.location_id,
    locationCode: location?.code ?? '',
    zone: location?.zone ?? 'box_storage',
    styleId: row.style_id,
    styleNo: row.normalized_style_no,
    styleName: row.source_product_name,
    sourceStyleNo: row.source_style_no,
    sourceProductName: row.source_product_name,
    receivedOn: row.received_on,
    receivedOnRaw: row.received_on_raw,
    isForcedPriority: row.is_forced_priority,
    isFinalLocation: row.is_final_location,
    usagePriority: USAGE_PRIORITIES.has(row.usage_priority as WarehouseUsagePriority)
      ? (row.usage_priority as WarehouseUsagePriority)
      : row.is_forced_priority
        ? 'first'
        : 'fifo',
    quantityStatus:
      row.quantity_status === 'unknown' ||
      row.units_per_box == null ||
      row.remaining_boxes == null
        ? 'unknown'
        : 'known',
    unitsPerBox: row.units_per_box,
    remainingBoxes: row.remaining_boxes,
    unitsPerBoxRaw: row.units_per_box_raw ?? '',
    remainingBoxesRaw: row.remaining_boxes_raw ?? '',
    openedUnits: row.opened_units,
    reviewFlags: toReviewFlags(row.review_flags),
    sourceRowNumber: row.source_row_number,
    note: row.note,
    externalRowId: row.external_row_id,
    boxQr: row.box_qr ?? null,
    usageRank,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function toMovement(row: MovementRow): WarehouseStockMovement {
  return {
    id: row.id,
    brandId: row.brand_id,
    setId: row.set_id,
    action: row.action,
    positionId: row.position_id,
    boxId: row.box_id,
    styleId: row.style_id,
    fromLocationCode: row.from_location_code,
    toLocationCode: row.to_location_code,
    boxCount: row.box_count,
    unitCount: row.unit_count,
    reason: row.reason,
    actorId: row.actor_id,
    createdAt: row.created_at,
  }
}

function firstEmbed<T>(value: T | T[] | null | undefined): T | undefined {
  if (!value) return undefined
  return Array.isArray(value) ? value[0] : value
}

function toBoxStatus(value: string): WarehouseBoxStatus {
  return BOX_STATUSES.has(value as WarehouseBoxStatus)
    ? (value as WarehouseBoxStatus)
    : 'sealed'
}

function toBoxCompletionKind(
  value: string | null,
): WarehouseBoxCompletionKind | null {
  return value && BOX_COMPLETION_KINDS.has(value as WarehouseBoxCompletionKind)
    ? (value as WarehouseBoxCompletionKind)
    : null
}

function toBoxAction(value: string): WarehouseBoxAction {
  return BOX_ACTIONS.has(value as WarehouseBoxAction)
    ? (value as WarehouseBoxAction)
    : 'update'
}

function toBoxZone(value: string | null | undefined): WarehouseZone {
  return value === 'picking' ? 'picking' : 'box_storage'
}

function toBox(row: BoxRow): WarehouseBox {
  const location = firstEmbed(row.warehouse_locations)
  const style = firstEmbed(row.styles)
  return {
    id: row.id,
    brandId: row.brand_id,
    setId: row.set_id,
    displayCode: row.display_code,
    locationId: row.location_id,
    locationCode: location?.code ?? '',
    zone: toBoxZone(location?.zone),
    styleId: row.style_id,
    styleNo: style?.style_no ?? '',
    styleName: style?.name ?? '',
    receivedOn: row.received_on,
    initialQty: row.initial_qty,
    currentQty: row.current_qty,
    status: toBoxStatus(row.status),
    usagePriority: USAGE_PRIORITIES.has(
      row.usage_priority as WarehouseUsagePriority,
    )
      ? (row.usage_priority as WarehouseUsagePriority)
      : 'fifo',
    note: row.note ?? '',
    sourcePositionId: row.source_position_id,
    createdBy: row.created_by,
    archivedAt: row.archived_at,
    archivedBy: row.archived_by,
    completedAt: row.completed_at ?? null,
    completedBy: row.completed_by ?? null,
    completionKind: toBoxCompletionKind(row.completion_kind),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function toBoxMovement(row: BoxMovementRow): WarehouseBoxMovement {
  return {
    id: row.id,
    brandId: row.brand_id,
    boxId: row.box_id,
    action: toBoxAction(row.action),
    fromLocationId: row.from_location_id,
    fromLocationCode: row.from_location_code,
    fromZone: row.from_zone ? toBoxZone(row.from_zone) : null,
    toLocationId: row.to_location_id,
    toLocationCode: row.to_location_code,
    toZone: row.to_zone ? toBoxZone(row.to_zone) : null,
    fromQty: row.from_qty,
    toQty: row.to_qty,
    reason: row.reason,
    actorId: row.actor_id,
    createdAt: row.created_at,
  }
}

function boxRpcError(error: { code?: string; message?: string } | null, fallback: string) {
  if (error && isUniqueViolation(error)) {
    return '이미 등록된 박스 고유번호입니다.'
  }
  return errorMessage(error, fallback)
}

export async function listWarehouseInventorySets(
  brandId: string,
  context?: DiagnosticContext,
): Promise<WarehouseInventorySet[]> {
  const supabase = getSupabase()
  const all: WarehouseInventorySet[] = []
  for (let from = 0; ; from += PAGE_SIZE) {
    const query = supabase
      .from('warehouse_inventory_sets')
      .select(SET_COLUMNS)
      .eq('brand_id', brandId)
      .order('imported_at', { ascending: false })
      .range(from, from + PAGE_SIZE - 1)
    const { data, error } = await tracedQuery(query, context)
    if (error) {
      throw new WarehouseStockStoreError(
        errorMessage(error, '창고 연습 세트를 불러오지 못했습니다.'),
        { cause: error },
      )
    }
    const rows = (data as InventorySetRow[]) ?? []
    all.push(...rows.map(toSet))
    if (rows.length < PAGE_SIZE) break
  }
  return all
}

export async function getActiveWarehouseInventorySet(
  brandId: string,
  context?: DiagnosticContext,
): Promise<WarehouseInventorySet | null> {
  const sets = await listWarehouseInventorySets(brandId, context)
  return (
    sets.find((set) => set.kind === 'sandbox' && set.status === 'active') ??
    null
  )
}

export type WarehouseInventorySetRealtimeStatus =
  | 'connecting'
  | 'subscribed'
  | 'reconnecting'
  | 'error'

export function subscribeWarehouseInventorySetChanges(
  brandId: string,
  handlers: {
    onChange: () => void
    onStatus?: (status: WarehouseInventorySetRealtimeStatus) => void
  },
): () => void {
  const supabase = getSupabase()
  handlers.onStatus?.('connecting')
  const channel = supabase
    .channel(`warehouse-inventory-sets:${brandId}`)
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'warehouse_inventory_sets',
        filter: `brand_id=eq.${brandId}`,
      },
      () => {
        handlers.onChange()
      },
    )
    .subscribe((status, error) => {
      if (status === 'SUBSCRIBED') {
        handlers.onStatus?.('subscribed')
        return
      }
      if (status === 'TIMED_OUT' || status === 'CHANNEL_ERROR') {
        console.warn('[warehouse] Realtime 구독이 끊겼습니다', {
          brandId,
          status,
          message: error?.message,
        })
        handlers.onStatus?.(status === 'TIMED_OUT' ? 'reconnecting' : 'error')
        return
      }
      if (status === 'CLOSED') {
        handlers.onStatus?.('reconnecting')
      }
    })

  return () => {
    void supabase.removeChannel(channel)
  }
}

export async function listWarehouseLocations(
  warehouseId: string,
): Promise<WarehouseLocation[]> {
  const supabase = getSupabase()
  const all: WarehouseLocation[] = []
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await supabase
      .from('warehouse_locations')
      .select(LOCATION_COLUMNS)
      .eq('warehouse_id', warehouseId)
      .order('code', { ascending: true })
      .range(from, from + PAGE_SIZE - 1)
    if (error) {
      throw new WarehouseStockStoreError(
        errorMessage(error, '창고 자리를 불러오지 못했습니다.'),
      )
    }
    const rows = (data as LocationRow[]) ?? []
    all.push(...rows.map(toLocation))
    if (rows.length < PAGE_SIZE) break
  }
  return all
}

async function readPositionRows<T = PositionRow>(
  brandId: string,
  setId: string,
  { zone, columns = POSITION_COLUMNS, context, locationCode, signal, lookup, withoutStyleNo, receivedOnly }: {
    zone?: WarehouseZone
    columns?: string
    context?: DiagnosticContext
    locationCode?: string
    signal?: AbortSignal
    withoutStyleNo?: boolean
    receivedOnly?: boolean
    lookup?: { column: 'normalized_style_no' | 'source_style_no' | 'source_product_name'; values: string[] }
  } = {},
): Promise<T[]> {
  const supabase = getSupabase()
  const raw: T[] = []
  for (let from = 0; ; from += PAGE_SIZE) {
    let query = supabase
      .from('warehouse_stock_positions')
      .select(columns)
      .eq('brand_id', brandId)
      .eq('set_id', setId)
      .order('source_row_number', { ascending: true })
      .order('id', { ascending: true })
      .range(from, from + PAGE_SIZE - 1)
    if (zone) query = query.eq('warehouse_locations.zone', zone)
    if (locationCode !== undefined) query = query.eq('warehouse_locations.code', locationCode)
    if (lookup) query = query.in(lookup.column, lookup.values)
    if (withoutStyleNo) query = query.eq('normalized_style_no', '')
    if (receivedOnly) query = query.not('received_on', 'is', null)
    if (signal) query = query.abortSignal(signal)
    const { data, error } = await tracedQuery(query, context)
    if (error) {
      throw new WarehouseStockStoreError(
        errorMessage(error, '창고 재고를 불러오지 못했습니다.'),
        { cause: error },
      )
    }
    const rows = (data as T[]) ?? []
    raw.push(...rows)
    if (rows.length < PAGE_SIZE) break
  }
  return raw
}

export async function listWarehouseLatestReceivedStockPositions(
  brandId: string, setId: string, signal?: AbortSignal,
): Promise<LatestReceivedStockPosition[]> {
  type LocationCode = { code: string }
  type Row = Pick<PositionRow, 'normalized_style_no' | 'received_on' | 'remaining_boxes'> & {
    warehouse_locations: LocationCode | LocationCode[] | null
  }
  // The browser's SKU normalization also folds separators in older stored values.
  // Keep all dated candidates in the active set so an exact SQL match cannot drop those rows.
  const rows = await readPositionRows<Row>(brandId, setId, {
    columns: 'normalized_style_no, received_on, remaining_boxes, warehouse_locations!inner(code)',
    receivedOnly: true,
    signal,
  })
  return rows.map(row => ({
    styleNo: row.normalized_style_no,
    locationCode: firstEmbed(row.warehouse_locations)?.code ?? '',
    receivedOn: row.received_on,
    remainingBoxes: row.remaining_boxes,
  }))
}

export async function listWarehouseTidyPreviewStockPositions(
  brandId: string, setId: string, signal?: AbortSignal,
): Promise<Pick<WarehouseStockPosition, 'styleNo' | 'remainingBoxes' | 'openedUnits' | 'quantityStatus'>[]> {
  type Row = Pick<PositionRow, 'normalized_style_no' | 'remaining_boxes' | 'opened_units' | 'quantity_status' | 'units_per_box'>
  // Keep undated rows: remaining boxes, opened units or an unknown quantity still affect the preview.
  const rows = await readPositionRows<Row>(brandId, setId, {
    columns: 'normalized_style_no, remaining_boxes, opened_units, quantity_status, units_per_box, warehouse_locations!inner(code)',
    signal,
  })
  return rows.map(row => ({
    styleNo: row.normalized_style_no,
    remainingBoxes: row.remaining_boxes,
    openedUnits: row.opened_units,
    quantityStatus: row.quantity_status === 'unknown' || row.units_per_box == null || row.remaining_boxes == null ? 'unknown' : 'known',
  }))
}

/** Same RLS, set/order and inner location join; omit fields unused by totals. */
export async function getWarehouseStockSummary(brandId: string, setId: string) {
  type SummaryRow = Pick<PositionRow, 'normalized_style_no' | 'received_on' | 'received_on_raw' |
    'is_forced_priority' | 'is_final_location' | 'usage_priority' | 'quantity_status' |
    'units_per_box' | 'remaining_boxes' | 'opened_units' | 'source_row_number' | 'warehouse_locations'>
  const raw = await readPositionRows<SummaryRow>(brandId, setId, {
    columns: 'id, normalized_style_no, received_on, received_on_raw, is_forced_priority, is_final_location, usage_priority, quantity_status, units_per_box, remaining_boxes, opened_units, source_row_number, warehouse_locations!inner(code, zone)',
  })
  return summarizeWarehouseStockByStyle(raw.map(row => {
    const location = Array.isArray(row.warehouse_locations) ? row.warehouse_locations[0] : row.warehouse_locations
    return {
      styleNo: row.normalized_style_no, locationCode: location?.code ?? '', zone: location?.zone ?? 'box_storage',
      receivedOn: row.received_on, receivedOnRaw: row.received_on_raw,
      isForcedPriority: row.is_forced_priority, isFinalLocation: row.is_final_location,
      usagePriority: USAGE_PRIORITIES.has(row.usage_priority as WarehouseUsagePriority)
        ? row.usage_priority as WarehouseUsagePriority : row.is_forced_priority ? 'first' as const : 'fifo' as const,
      quantityStatus: row.quantity_status === 'unknown' || row.units_per_box == null || row.remaining_boxes == null
        ? 'unknown' as const : 'known' as const,
      unitsPerBox: row.units_per_box, remainingBoxes: row.remaining_boxes,
      openedUnits: row.opened_units, sourceRowNumber: row.source_row_number,
    }
  }))
}

/** Read the fields needed for box conversion and FIFO leading picking box totals. */
export function listWarehouseOutboundBoxQuantities(brandId: string, setId: string, signal?: AbortSignal) {
  type BoxRow = Pick<PositionRow, 'source_product_name' | 'units_per_box' | 'remaining_boxes' | 'warehouse_locations'
    | 'received_on' | 'received_on_raw' | 'source_row_number' | 'quantity_status' | 'opened_units'>
  return diagnosticOperation('app', 'warehouse_organization_boxes', async trace => {
    const rows = await trace.run('read_box_quantities', context => readPositionRows<BoxRow>(brandId, setId, {
      columns: 'source_product_name, units_per_box, remaining_boxes, received_on, received_on_raw, source_row_number, quantity_status, opened_units, warehouse_locations!inner(code, zone)', context, signal,
    }))
    return rows.map(row => ({ styleName: row.source_product_name, unitsPerBox: row.units_per_box, remainingBoxes: row.remaining_boxes,
      receivedOn: row.received_on, receivedOnRaw: row.received_on_raw, sourceRowNumber: row.source_row_number,
      quantityStatus: row.quantity_status === 'unknown' || row.units_per_box == null || row.remaining_boxes == null ? 'unknown' as const : 'known' as const,
      openedUnits: row.opened_units,
      locationCode: (Array.isArray(row.warehouse_locations) ? row.warehouse_locations[0] : row.warehouse_locations)?.code ?? '',
      zone: (Array.isArray(row.warehouse_locations) ? row.warehouse_locations[0] : row.warehouse_locations)?.zone ?? 'box_storage',
    }))
  })
}

export function listWarehouseMissingStyleProducts(brandId: string, setId: string, signal?: AbortSignal): Promise<MissingStyleWarehousePosition[]> {
  type MissingStyleRow = Pick<PositionRow, 'id' | 'source_style_no' | 'normalized_style_no' | 'source_product_name'
    | 'received_on' | 'received_on_raw' | 'is_final_location' | 'quantity_status' | 'units_per_box'
    | 'remaining_boxes' | 'opened_units' | 'warehouse_locations'>
  return diagnosticOperation('app', 'warehouse_missing_style_products', async trace => {
    const rows = await trace.run('read_box_stock_without_number', context => readPositionRows<MissingStyleRow>(brandId, setId, {
      zone: 'box_storage', withoutStyleNo: true, signal, context,
      columns: 'id, source_style_no, normalized_style_no, source_product_name, received_on, received_on_raw, is_final_location, quantity_status, units_per_box, remaining_boxes, opened_units, warehouse_locations!inner(code, zone)',
    }))
    return missingStyleWarehouseProducts(rows.map(row => {
      const location = Array.isArray(row.warehouse_locations) ? row.warehouse_locations[0] : row.warehouse_locations
      return { id: row.id, styleNo: row.normalized_style_no, sourceStyleNo: row.source_style_no,
        styleName: row.source_product_name, receivedOn: row.received_on, receivedOnRaw: row.received_on_raw,
        locationCode: location?.code ?? '', zone: location?.zone ?? 'box_storage', isFinalLocation: row.is_final_location,
        quantityStatus: row.quantity_status === 'unknown' || row.units_per_box == null || row.remaining_boxes == null ? 'unknown' as const : 'known' as const,
        unitsPerBox: row.units_per_box, remainingBoxes: row.remaining_boxes, openedUnits: row.opened_units }
    }))
  })
}

export async function listWarehouseStockPositions(
  brandId: string,
  setId: string,
  zone?: WarehouseZone,
  context?: DiagnosticContext,
): Promise<WarehouseStockPosition[]> {
  const raw = await readPositionRows(brandId, setId, { zone, context })
  if (raw.length === 0) return []

  const ranked = assignWarehouseUsageRanks(
    raw.map((row) => ({
      styleNo: row.normalized_style_no,
      isFinalLocation: row.is_final_location,
      isForcedPriority: row.is_forced_priority,
      receivedOn: row.received_on,
      receivedOnRaw: row.received_on_raw,
      usagePriority: USAGE_PRIORITIES.has(
        row.usage_priority as WarehouseUsagePriority,
      )
        ? (row.usage_priority as WarehouseUsagePriority)
        : undefined,
      quantityStatus: (row.quantity_status ?? undefined) as
        | WarehouseQuantityStatus
        | undefined,
      sourceRowNumber: row.source_row_number,
      remainingBoxes: row.remaining_boxes,
      unitsPerBox: row.units_per_box,
      openedUnits: row.opened_units,
    })),
  )

  return raw.map((row, index) =>
    toPosition(row, embeddedLocation(row), ranked[index]?.usageRank ?? null),
  )
}

const ROOM_LIST_POSITION_PAGE_SIZE = 250

export async function listRoomListStockPositions(
  brandId: string,
  setId: string,
  names: readonly string[],
  signal: AbortSignal,
  context?: DiagnosticContext,
): Promise<RoomListStockPosition[]> {
  type Row = Pick<PositionRow, 'warehouse_id' | 'style_id' | 'normalized_style_no' |
    'source_style_no' | 'source_product_name' | 'received_on' | 'received_on_raw' |
    'created_at' | 'source_row_number' | 'quantity_status' | 'units_per_box' | 'remaining_boxes' |
    'opened_units'> & { zone: WarehouseZone; location_code: string }
  if (!names.length) return []
  const positions: RoomListStockPosition[] = []
  const client = getSupabase()
  for (let offset = 0; ; offset += ROOM_LIST_POSITION_PAGE_SIZE) {
    signal.throwIfAborted()
    const query = client.rpc('list_room_list_stock_positions', {
      p_brand_id: brandId, p_set_id: setId, p_names: names, p_offset: offset,
    }).abortSignal(signal)
    const { data, error } = await tracedQuery(query, context)
    if (error) {
      throw new WarehouseStockStoreError(errorMessage(error, '창고 재고를 불러오지 못했습니다.'), { cause: error })
    }
    if (!Array.isArray(data)) throw new WarehouseStockStoreError('창고 위치 조회 응답을 확인해 주세요.')
    const page = data as Row[]
    for (const row of page) {
      positions.push({
        brandId, warehouseId: row.warehouse_id, zone: row.zone, locationCode: row.location_code,
        styleId: row.style_id, styleNo: row.normalized_style_no, sourceStyleNo: row.source_style_no,
        styleName: row.source_product_name, receivedOn: row.received_on, receivedOnRaw: row.received_on_raw,
        createdAt: row.created_at, sourceRowNumber: row.source_row_number,
        quantityStatus: isWarehouseQuantityKnown({
          quantityStatus: row.quantity_status === 'unknown' ? 'unknown' : 'known',
          unitsPerBox: row.units_per_box, remainingBoxes: row.remaining_boxes,
        }) ? 'known' : 'unknown',
        unitsPerBox: row.units_per_box, remainingBoxes: row.remaining_boxes, openedUnits: row.opened_units,
      })
    }
    if (page.length < ROOM_LIST_POSITION_PAGE_SIZE) return positions
  }
}

export function listWarehouseLocationProducts(
  brandId: string,
  setId: string,
  locationCode: string,
  signal?: AbortSignal,
) {
  type ProductRow = Pick<PositionRow, 'source_product_name' | 'source_style_no' | 'normalized_style_no' |
    'quantity_status' | 'units_per_box' | 'remaining_boxes' | 'opened_units'>
  return diagnosticOperation('app', 'warehouse_location_products', async trace => {
    const rows = await trace.run('read_location_positions', context =>
      readPositionRows<ProductRow>(brandId, setId, {
        columns: 'source_product_name, source_style_no, normalized_style_no, quantity_status, units_per_box, remaining_boxes, opened_units, warehouse_locations!inner(code)',
        locationCode,
        context,
        signal,
      }),
    )
    const products = new Map<string, { name: string; styleNo: string }>()
    for (const row of rows) {
      const stock = {
        quantityStatus: row.quantity_status === 'unknown' ? 'unknown' as const : 'known' as const,
        unitsPerBox: row.units_per_box,
        remainingBoxes: row.remaining_boxes,
        openedUnits: row.opened_units,
      }
      if (isWarehouseQuantityKnown(stock) && warehousePositionQty(stock) <= 0) continue

      const name = row.source_product_name.trim()
      const styleNo = (row.normalized_style_no || row.source_style_no).trim()
      if (!name && !styleNo) continue

      const key = styleNo ? `sku:${normalizeStyleNo(styleNo)}` : `name:${name.normalize('NFKC')}`
      const previous = products.get(key)
      if (!previous || (!previous.name && name)) products.set(key, { name, styleNo })
    }
    return [...products.values()]
  })
}

export function listWarehousePopularProductPositions(brandId: string, setId: string, entries: readonly string[], signal?: AbortSignal) {
  type ProductPositionRow = Pick<PositionRow, 'id' | 'source_product_name' | 'source_style_no' | 'normalized_style_no'
    | 'received_on' | 'received_on_raw' | 'is_forced_priority' | 'is_final_location' | 'usage_priority'
    | 'quantity_status' | 'units_per_box' | 'remaining_boxes' | 'opened_units' | 'source_row_number' | 'warehouse_locations'>
  return diagnosticOperation('app', 'warehouse_popular_product_positions', async trace => {
    const rows = new Map<string, ProductPositionRow>()
    const wanted = [...new Set(entries.map(value => value.trim()).filter(Boolean))]
    for (let start = 0; start < wanted.length; start += 100) {
      const batch = wanted.slice(start, start + 100)
      const lookups = [
        { column: 'normalized_style_no' as const, values: [...new Set(batch.map(normalizeStyleNo))] },
        { column: 'source_style_no' as const, values: [...new Set([...batch, ...batch.map(normalizeStyleNo)])] },
        { column: 'source_product_name' as const, values: batch },
      ]
      const results = await trace.run('read_matching_positions', context => Promise.all(lookups.map(lookup =>
        readPositionRows<ProductPositionRow>(brandId, setId, {
          columns: 'id, source_product_name, source_style_no, normalized_style_no, received_on, received_on_raw, is_forced_priority, is_final_location, usage_priority, quantity_status, units_per_box, remaining_boxes, opened_units, source_row_number, warehouse_locations!inner(code, zone)',
          lookup, signal, context,
        }),
      )))
      for (const result of results) for (const row of result) rows.set(row.id, row)
    }
    return [...rows.values()].map((row): PopularProductPosition => {
      const location = firstEmbed(row.warehouse_locations)
      return {
        name: row.source_product_name.trim(), styleNo: (row.normalized_style_no || row.source_style_no).trim(),
        locationCode: location?.code ?? '', isFinalLocation: row.is_final_location, isForcedPriority: row.is_forced_priority,
        usagePriority: USAGE_PRIORITIES.has(row.usage_priority as WarehouseUsagePriority)
          ? row.usage_priority as WarehouseUsagePriority : row.is_forced_priority ? 'first' : 'fifo',
        receivedOn: row.received_on, receivedOnRaw: row.received_on_raw, sourceRowNumber: row.source_row_number,
        quantityStatus: row.quantity_status === 'unknown' ? 'unknown' : 'known',
        unitsPerBox: row.units_per_box, remainingBoxes: row.remaining_boxes, openedUnits: row.opened_units,
      }
    })
  })
}

export const WAREHOUSE_STOCK_CONDITION_LABELS = {
  normal: '정상',
  defective: '불량',
  needs_repair: '수선 필요',
  under_repair: '수선 중',
  needs_inspection: '검수 필요',
  awaiting_inspection: '검수전',
  sale_hold: '판매보류',
  production_error: '오제작',
} as const

export type WarehouseStockCondition = keyof typeof WAREHOUSE_STOCK_CONDITION_LABELS

export async function listWarehouseStockConditionLinks(brandId: string) {
  type LinkRow = {
    external_row_id: string
    source_product_name: string
    condition: Exclude<WarehouseStockCondition, 'normal'>
    styles: { style_no: string } | { style_no: string }[] | null
  }
  const links = []
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await getSupabase()
      .from('warehouse_stock_condition_links')
      .select('external_row_id, source_product_name, condition, styles!warehouse_stock_condition_links_style_fkey(style_no)')
      .eq('brand_id', brandId)
      .order('external_row_id')
      .range(from, from + PAGE_SIZE - 1)
    if (error) throw new WarehouseStockStoreError(errorMessage(error, '재고 상태를 불러오지 못했습니다.'), { cause: error })
    const rows = (data ?? []) as LinkRow[]
    links.push(...rows.map(row => ({
      externalRowId: row.external_row_id,
      sourceProductName: row.source_product_name,
      condition: row.condition,
      referenceStyleNo: (Array.isArray(row.styles) ? row.styles[0] : row.styles)?.style_no ?? '',
    })))
    if (rows.length < PAGE_SIZE) return links
  }
}

export async function saveWarehouseStockCondition(
  brandId: string,
  requestId: string,
  condition: WarehouseStockCondition,
  target: { positionId: string; expectedCondition: WarehouseStockCondition } | { receive: WarehouseReceiveInput },
  context?: DiagnosticContext,
) {
  const receive = 'receive' in target ? target.receive : null
  const { error } = await tracedQuery(getSupabase().rpc('save_warehouse_stock_condition', {
    p_brand_id: brandId,
    p_request_id: requestId,
    p_position_id: 'positionId' in target ? target.positionId : null,
    p_condition: condition,
    p_expected_condition: 'expectedCondition' in target ? target.expectedCondition : null,
    p_receive: receive ? {
      style_id: receive.styleId,
      source_product_name: receive.sourceProductName,
      location_code: receive.locationCode,
      zone: receive.zone ?? 'box_storage',
      received_on: receive.receivedOn,
      received_on_raw: receive.receivedOnRaw,
      is_forced_priority: receive.isForcedPriority,
      is_final_location: receive.isFinalLocation,
      units_per_box: receive.unitsPerBox,
      remaining_boxes: receive.remainingBoxes,
      note: receive.note ?? '',
    } : null,
  }), context)
  if (error) {
    throw new WarehouseStockStoreError(errorMessage(error, '재고 상태를 저장하지 못했습니다.'), { cause: error })
  }
}

export async function correctWarehouseStockRow(
  brandId: string,
  requestId: string,
  row: Pick<WarehouseStockPosition, 'id' | 'updatedAt'>,
  changes: Record<string, string | null>,
  context?: DiagnosticContext,
) {
  const { error } = await tracedQuery(getSupabase().rpc('correct_warehouse_stock_row', {
    p_brand_id: brandId,
    p_request_id: requestId,
    p_position_id: row.id,
    p_expected_updated_at: row.updatedAt,
    p_changes: changes,
  }), context)
  if (error?.code === 'PGRST202') {
    throw new WarehouseStockStoreError('재고 행 수정 서버 기능 적용 대기 중입니다.', { cause: error })
  }
  if (error) throw new WarehouseStockStoreError(errorMessage(error, '재고 행을 수정하지 못했습니다.'), { cause: error })
}

export async function trySaveWarehouseStockWork(
  brandId: string,
  requestId: string,
  row: Pick<WarehouseStockPosition, 'id' | 'updatedAt'>,
  action: 'move' | 'adjust' | 'deplete',
  payload: Record<string, string | number>,
  context?: DiagnosticContext,
) {
  const { error } = await tracedQuery(getSupabase().rpc('save_warehouse_stock_work', {
    p_brand_id: brandId,
    p_request_id: requestId,
    p_position_id: row.id,
    p_expected_updated_at: row.updatedAt,
    p_action: action,
    p_payload: payload,
  }), context)
  // PostgREST did not find the RPC signature, so it has not executed a write.
  if (error?.code === 'PGRST202') return false
  if (error) throw new WarehouseStockStoreError(errorMessage(error, '창고 작업을 저장하지 못했습니다.'), { cause: error })
  return true
}

export type WarehouseSheetDifference = {
  id: string | null
  field: string
  expected: string | null
  actual: string | null
  target: string | null
}

type WarehouseSheetConflict = {
  id: string
  row_ids: string[]
  failed_at: string
  failure: {
    reason: string
    differences: WarehouseSheetDifference[]
  }
}

export type WarehouseSheetActivity = {
  conflicts: WarehouseSheetConflict[]
  repairs: {
    id: string
    row_ids: string[]
    completed_at: string
    repair_observed_at: string
    repair_differences: WarehouseSheetDifference[]
  }[]
}

export async function getWarehouseSheetActivity(brandId: string): Promise<WarehouseSheetActivity> {
  const supabase = getSupabase()
  const args = { p_brand_id: brandId }
  const empty = { conflicts: [], repairs: [] }
  const activity = await supabase.rpc('list_atelier_stock_sheet_activity', args)
  if (!activity.error) return (activity.data as WarehouseSheetActivity | null) ?? empty
  if (activity.error.code === '42501') return empty
  if (activity.error.code !== 'PGRST202') {
    throw new WarehouseStockStoreError(errorMessage(activity.error, '창고입력 반영 상태를 불러오지 못했습니다.'), { cause: activity.error })
  }
  const { data, error } = await supabase.rpc('list_atelier_stock_sheet_conflicts', args)
  if (error?.code === 'PGRST202' || error?.code === '42501') return empty
  if (error) throw new WarehouseStockStoreError(errorMessage(error, '창고입력 반영 상태를 불러오지 못했습니다.'), { cause: error })
  return { conflicts: (data as WarehouseSheetConflict[] | null) ?? [], repairs: [] }
}

export async function listWarehouseStockMovements(
  brandId: string,
  setId?: string,
  positionId?: string,
): Promise<WarehouseStockMovement[]> {
  const supabase = getSupabase()
  const all: WarehouseStockMovement[] = []
  for (let from = 0; ; from += PAGE_SIZE) {
    let query = supabase
      .from('warehouse_stock_movements')
      .select(MOVEMENT_COLUMNS)
      .eq('brand_id', brandId)
      .order('created_at', { ascending: false })
      .range(from, from + PAGE_SIZE - 1)
    if (setId) query = query.eq('set_id', setId)
    if (positionId) query = query.eq('position_id', positionId)
    const { data, error } = await query
    if (error) {
      throw new WarehouseStockStoreError(
        errorMessage(error, '창고 이력을 불러오지 못했습니다.'),
      )
    }
    const rows = (data as MovementRow[]) ?? []
    all.push(...rows.map(toMovement))
    if (rows.length < PAGE_SIZE) break
  }
  return all
}

export async function importWarehouseInventorySet(
  brandId: string,
  sourceFileName: string,
  rows: PreparedWarehouseImportRow[],
  zone: WarehouseZone,
): Promise<WarehouseInventorySet> {
  const payload = toWarehouseImportRpcRows(rows, zone)
  const { data, error } = await getSupabase().rpc(
    'import_warehouse_inventory_set',
    {
      p_brand_id: brandId,
      p_source_file_name: sourceFileName,
      p_rows: payload,
    },
  )
  if (error || !data) {
    throw new WarehouseStockStoreError(
      errorMessage(error, '창고 연습 데이터를 가져오지 못했습니다.'),
    )
  }
  return toSet(data as InventorySetRow)
}

export async function restoreWarehouseInventorySet(
  brandId: string,
  setId: string,
): Promise<WarehouseInventorySet> {
  const { data, error } = await getSupabase().rpc(
    'restore_warehouse_inventory_set',
    {
      p_brand_id: brandId,
      p_set_id: setId,
    },
  )
  if (error || !data) {
    throw new WarehouseStockStoreError(
      errorMessage(error, '이전 연습 세트를 복원하지 못했습니다.'),
    )
  }
  return toSet(data as InventorySetRow)
}

export async function applyWarehouseStockAction(
  brandId: string,
  action: Exclude<WarehouseStockAction, 'import' | 'label'>,
  payload: Record<string, unknown>,
): Promise<void> {
  const { error } = await getSupabase().rpc('apply_warehouse_stock_action', {
    p_brand_id: brandId,
    p_action: action,
    p_payload: payload,
  })
  if (error) {
    throw new WarehouseStockStoreError(
      errorMessage(error, '창고 작업을 저장하지 못했습니다.'),
    )
  }
}

export async function receiveWarehouseStock(
  brandId: string,
  input: WarehouseReceiveInput,
): Promise<void> {
  await applyWarehouseStockAction(brandId, 'receive', {
    style_id: input.styleId,
    source_style_no: input.sourceStyleNo,
    normalized_style_no: normalizeStyleNo(input.sourceStyleNo),
    source_product_name: input.sourceProductName,
    location_code: input.locationCode,
    zone: input.zone ?? 'box_storage',
    received_on: input.receivedOn,
    received_on_raw: input.receivedOnRaw,
    is_forced_priority: input.isForcedPriority,
    is_final_location: input.isFinalLocation,
    units_per_box: input.unitsPerBox,
    remaining_boxes: input.remainingBoxes,
    note: input.note ?? '',
  })
}

export async function moveWarehouseStock(
  brandId: string,
  input: WarehouseMoveInput,
  action: 'move' | 'replenish' = 'move',
): Promise<void> {
  await applyWarehouseStockAction(brandId, action, {
    position_id: input.positionId,
    to_location_code: input.toLocationCode,
    to_zone: input.toZone,
    box_count: input.boxCount,
    reason: input.reason,
  })
}

export async function depleteWarehouseStock(
  brandId: string,
  positionId: string,
  reason?: string,
): Promise<void> {
  await applyWarehouseStockAction(brandId, 'deplete', {
    position_id: positionId,
    reason,
  })
}

export async function adjustWarehouseStock(
  brandId: string,
  input: WarehouseAdjustInput,
): Promise<void> {
  await applyWarehouseStockAction(brandId, 'adjust', {
    position_id: input.positionId,
    remaining_boxes: input.remainingBoxes,
    opened_units: input.openedUnits,
    units_per_box: input.unitsPerBox,
    reason: input.reason,
  })
}

export async function openWarehouseStock(
  brandId: string,
  positionId: string,
  boxCount: number,
  reason?: string,
): Promise<void> {
  await applyWarehouseStockAction(brandId, 'open', {
    position_id: positionId,
    box_count: boxCount,
    reason,
  })
}

export type WarehouseRegisteredSlot = {
  warehouseId: string
  code: string
  zone: WarehouseZone
}

type RegisteredSlotRow = {
  warehouse_id: string
  code: string
  zone: WarehouseZone
}

export async function listWarehouseRegisteredSlots(
  warehouseId: string,
): Promise<WarehouseRegisteredSlot[]> {
  if (!warehouseId.trim()) return []
  const all: WarehouseRegisteredSlot[] = []
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await getSupabase()
      .from('warehouse_registered_slots')
      .select('warehouse_id, code, zone')
      .eq('warehouse_id', warehouseId)
      .order('code', { ascending: true })
      .range(from, from + PAGE_SIZE - 1)
    if (error) {
      throw new WarehouseStockStoreError(
        errorMessage(error, '창고 자리 등록을 불러오지 못했습니다.'),
      )
    }
    const rows = (data as RegisteredSlotRow[]) ?? []
    all.push(
      ...rows.map((row) => ({
        warehouseId: row.warehouse_id,
        code: row.code,
        zone: row.zone,
      })),
    )
    if (rows.length < PAGE_SIZE) break
  }
  return all
}

export async function saveWarehouseRegisteredSlots(
  warehouseId: string,
  zone: WarehouseZone,
  codes: readonly string[],
  brandId: string,
): Promise<{ reclassifiedCount: number }> {
  if (!warehouseId.trim() || !brandId.trim()) {
    throw new WarehouseStockStoreError('창고를 확인하세요.')
  }
  const nextCodes = [
    ...new Set(codes.map((code) => code.trim()).filter(Boolean)),
  ]
  const { data, error } = await getSupabase().rpc('save_warehouse_registered_slots', {
    p_brand_id: brandId,
    p_warehouse_id: warehouseId,
    p_zone: zone,
    p_codes: nextCodes,
  })
  if (error) {
    throw new WarehouseStockStoreError(
      errorMessage(error, '창고 자리를 저장하지 못했습니다.'),
    )
  }
  return { reclassifiedCount: Number((data as { reclassified_count?: number } | null)?.reclassified_count ?? 0) }
}

export async function listWarehouseBoxes(
  brandId: string,
  options?: { includeClosed?: boolean; includeArchived?: boolean },
): Promise<WarehouseBox[]> {
  const supabase = getSupabase()
  const includeClosed = Boolean(
    options?.includeClosed || options?.includeArchived,
  )
  const all: WarehouseBox[] = []
  for (let from = 0; ; from += PAGE_SIZE) {
    let query = supabase
      .from('warehouse_boxes')
      .select(BOX_COLUMNS)
      .eq('brand_id', brandId)
      .not('location_id', 'is', null)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(from, from + PAGE_SIZE - 1)
    if (!includeClosed) {
      query = query.is('archived_at', null).is('completed_at', null)
    }
    const { data, error } = await query
    if (error) {
      throw new WarehouseStockStoreError(
        errorMessage(error, '개별 박스를 불러오지 못했습니다.'),
      )
    }
    const rows = (data as BoxRow[]) ?? []
    all.push(...rows.map(toBox))
    if (rows.length < PAGE_SIZE) break
  }
  return all
}

export async function listWarehouseBoxMovements(
  brandId: string,
  boxId?: string,
): Promise<WarehouseBoxMovement[]> {
  const supabase = getSupabase()
  const all: WarehouseBoxMovement[] = []
  for (let from = 0; ; from += PAGE_SIZE) {
    let query = supabase
      .from('warehouse_box_movements')
      .select(BOX_MOVEMENT_COLUMNS)
      .eq('brand_id', brandId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(from, from + PAGE_SIZE - 1)
    if (boxId) query = query.eq('box_id', boxId)
    const { data, error } = await query
    if (error) {
      throw new WarehouseStockStoreError(
        errorMessage(error, '개별 박스 이력을 불러오지 못했습니다.'),
      )
    }
    const rows = (data as BoxMovementRow[]) ?? []
    all.push(...rows.map(toBoxMovement))
    if (rows.length < PAGE_SIZE) break
  }
  return all
}

export async function createWarehouseBox(
  brandId: string,
  input: WarehouseBoxCreateInput,
): Promise<WarehouseBox> {
  const { data, error } = await getSupabase().rpc('create_warehouse_box', {
    p_brand_id: brandId,
    p_display_code: input.displayCode,
    p_style_id: input.styleId,
    p_location_code: input.locationCode,
    p_zone: input.zone,
    p_received_on: input.receivedOn,
    p_initial_qty: input.initialQty,
    p_current_qty: input.currentQty,
    p_usage_priority: input.usagePriority ?? 'fifo',
    p_note: input.note ?? '',
    p_source_position_id: input.sourcePositionId ?? null,
  })
  if (error || !data) {
    throw new WarehouseStockStoreError(
      boxRpcError(error, '개별 박스를 등록하지 못했습니다.'),
    )
  }
  return toBox(data as BoxRow)
}

export async function updateWarehouseBox(
  brandId: string,
  boxId: string,
  input: WarehouseBoxUpdateInput,
): Promise<WarehouseBox> {
  const { data, error } = await getSupabase().rpc('update_warehouse_box', {
    p_brand_id: brandId,
    p_box_id: boxId,
    p_current_qty: input.currentQty ?? null,
    p_usage_priority: input.usagePriority ?? null,
    p_note: input.note ?? null,
  })
  if (error || !data) {
    throw new WarehouseStockStoreError(
      boxRpcError(error, '개별 박스를 수정하지 못했습니다.'),
    )
  }
  return toBox(data as BoxRow)
}

export async function moveWarehouseBox(
  brandId: string,
  boxId: string,
  input: WarehouseBoxMoveInput,
): Promise<WarehouseBox> {
  const { data, error } = await getSupabase().rpc('move_warehouse_box', {
    p_brand_id: brandId,
    p_box_id: boxId,
    p_location_code: input.locationCode,
    p_zone: input.zone,
  })
  if (error || !data) {
    throw new WarehouseStockStoreError(
      boxRpcError(error, '개별 박스를 이동하지 못했습니다.'),
    )
  }
  return toBox(data as BoxRow)
}

export async function completeWarehouseBoxOutbound(
  brandId: string,
  boxId: string,
  reason?: string,
): Promise<WarehouseBox> {
  const { data, error } = await getSupabase().rpc(
    'complete_warehouse_box_outbound',
    {
      p_brand_id: brandId,
      p_box_id: boxId,
      p_reason: reason ?? '',
    },
  )
  if (error || !data) {
    throw new WarehouseStockStoreError(
      boxRpcError(error, '박스를 출고하지 못했습니다.'),
    )
  }
  return toBox(data as BoxRow)
}
