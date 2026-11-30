import type {
  CargoInboundLineDraft,
  CargoInboundReceipt,
  CargoInboundStage,
} from '@/lib/cargo/inbound'
import type { CargoLineListValues } from '@/lib/cargo/line-list'
import { refreshWarehouseTidyRequestNotes } from '@/lib/cargo/warehouse-tidy'
import {
  cargoLineHasContent,
  parseCargoInteger,
} from '@/lib/cargo/inbound'
import {
  diagnosticOperation,
  startWorkflow,
  tracedQuery,
  type DiagnosticContext,
} from '@/lib/diagnostics/workflow-trace'
import { getSupabase } from '@/lib/supabase/client'
import { errorMessage } from '@/lib/supabase/map-error'
import { isSupabaseReadTimeout } from '@/lib/supabase/request-policy'

const SHIPMENT_COLUMNS =
  'id, brand_id, shipment_no, stage, shipped_on, scheduled_inbound_on, port_contact_note, vessel_name, origin_port, warehouse_summary, tidy_saved_at, completed_at, created_at, updated_at, cargo_inbound_lines(id, source_row_no, item_no, product_name, source_style_no, quantity, units_per_box, box_count, photo_ref, note, request_note)'

const TIDY_ROW_COLUMNS =
  'id, brand_id, shipment_id, line_id, row_no, part_index, item_no, product_name, style_no, quantity, units_per_box, box_count, stow_label, note, shipped_code, latest_slot, latest_box_count, warehouse_slot'

const RECEIPT_COLUMNS =
  'receipt_id, cargo_inbound_line_id, receiving_mode, box_qr, actual_box_count, actual_qty, received_at, received_location_code'
const RECEIPT_LINE_BATCH_SIZE = 100
const RECEIPT_PAGE_SIZE = 500

type CargoInboundReceiptRow = {
  receipt_id: string
  cargo_inbound_line_id: string
  receiving_mode: CargoInboundReceipt['mode']
  box_qr: string | null
  actual_box_count: number
  actual_qty: number
  received_at: string | null
  received_location_code: string | null
}

type CargoInboundReceiptResult =
  | { ready: false }
  | { ready: true; receipts: CargoInboundReceipt[] }

type CargoInboundLineRow = {
  id: string
  source_row_no: number
  item_no: string
  product_name: string
  source_style_no: string
  quantity: number | null
  units_per_box: number | null
  box_count: number | null
  photo_ref: string
  note: string
  request_note: string
}

type CargoInboundShipmentRow = {
  id: string
  brand_id: string
  shipment_no: string
  stage: CargoInboundStage
  shipped_on: string
  scheduled_inbound_on: string | null
  port_contact_note: string
  vessel_name: string
  origin_port: string
  warehouse_summary: string
  tidy_saved_at: string | null
  completed_at: string | null
  created_at: string
  updated_at: string
  cargo_inbound_lines?: CargoInboundLineRow[] | null
}

export type CargoInboundShipment = {
  id: string
  brandId: string
  shipmentNo: string
  stage: CargoInboundStage
  shippedAt: string
  scheduledInboundAt: string | null
  portContactNote: string
  vesselName: string
  originPort: string
  warehouseSummary: string
  tidySavedAt: string | null
  completedAt: string | null
  createdAt: string
  updatedAt: string
  lines: CargoInboundLineDraft[]
}

export type SaveCargoInboundInput = {
  brandId: string
  shipDate: string
  rows: CargoInboundLineDraft[]
}

type CompleteCargoInboundInput = {
  brandId: string
  shipmentId: string
  stage: Exclude<CargoInboundStage, 'done'>
  schedule?: { inboundDate: string; note: string }
}

export class CargoInboundStoreError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'CargoInboundStoreError'
  }
}

function formatOptionalInteger(value: number | null): string {
  return value == null ? '' : String(value)
}

function toShipment(row: CargoInboundShipmentRow): CargoInboundShipment {
  const lines = [...(row.cargo_inbound_lines ?? [])]
    .sort((left, right) => left.source_row_no - right.source_row_no)
    .map((line) => ({
      id: line.id,
      no: line.item_no,
      name: line.product_name,
      photo: line.photo_ref,
      styleNo: line.source_style_no,
      qty: formatOptionalInteger(line.quantity),
      perBox: formatOptionalInteger(line.units_per_box),
      boxes: formatOptionalInteger(line.box_count),
      note: line.note,
      requestNote: line.request_note,
    }))

  return {
    id: row.id,
    brandId: row.brand_id,
    shipmentNo: row.shipment_no,
    stage: row.stage,
    shippedAt: row.shipped_on,
    scheduledInboundAt: row.scheduled_inbound_on,
    portContactNote: row.port_contact_note,
    vesselName: row.vessel_name,
    originPort: row.origin_port,
    warehouseSummary: row.warehouse_summary,
    tidySavedAt: row.tidy_saved_at,
    completedAt: row.completed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lines,
  }
}

function cleanBrandIds(brandIds: readonly string[]): string[] {
  return [...new Set(brandIds.map((id) => id.trim()).filter(Boolean))]
}

export async function listCargoInbounds(
  brandIds: readonly string[],
): Promise<CargoInboundShipment[]> {
  const ids = cleanBrandIds(brandIds)
  if (ids.length === 0) return []

  const { data, error } = await getSupabase()
    .from('cargo_inbound_shipments')
    .select(SHIPMENT_COLUMNS)
    .in('brand_id', ids)
    .order('shipped_on', { ascending: false })
    .order('created_at', { ascending: false })

  if (error) {
    throw new CargoInboundStoreError(
      errorMessage(error, '화물 입고 목록을 불러오지 못했습니다.'),
    )
  }
  return ((data as CargoInboundShipmentRow[]) ?? []).map(toShipment)
}

export async function listCargoInboundReceipts(
  brandId: string,
  lineIds: readonly string[],
  signal?: AbortSignal,
): Promise<CargoInboundReceiptResult> {
  const ids = [...new Set(lineIds.filter(Boolean))]
  if (!brandId || ids.length === 0) return { ready: true, receipts: [] }

  const trace = startWorkflow('db', 'cargo_inbound_receipts')
  const receipts: CargoInboundReceipt[] = []
  const db = getSupabase()

  // Split the line IDs to keep the PostgREST filter short, and page large shipments.
  for (let start = 0; start < ids.length; start += RECEIPT_LINE_BATCH_SIZE) {
    const batch = ids.slice(start, start + RECEIPT_LINE_BATCH_SIZE)
    for (let offset = 0; ; offset += RECEIPT_PAGE_SIZE) {
      const query = db
        .from('cargo_inbound_receipts')
        .select(RECEIPT_COLUMNS)
        .eq('brand_id', brandId)
        .in('cargo_inbound_line_id', batch)
        .order('cargo_inbound_line_id')
        .order('created_at')
        .order('receipt_id')
        .range(offset, offset + RECEIPT_PAGE_SIZE - 1)
      if (signal) query.abortSignal(signal)

      const { data, error } = await trace.run('read_receipts', context => tracedQuery(query, context))
      if (error) {
        trace.fail(error)
        if (error.code === 'PGRST205' || error.code === '42P01') return { ready: false }
        const message = isSupabaseReadTimeout(error) ? error.message : 'Finder 입고 내역을 불러오지 못했습니다.'
        throw new CargoInboundStoreError(message, { cause: error })
      }

      const rows = (data ?? []) as CargoInboundReceiptRow[]
      for (const row of rows) {
        receipts.push({
          id: row.receipt_id,
          lineId: row.cargo_inbound_line_id,
          mode: row.receiving_mode,
          boxQr: row.box_qr?.trim() || null,
          actualBoxCount: row.actual_box_count,
          actualQty: row.actual_qty,
          receivedAt: row.received_at,
          receivedLocationCode: row.received_location_code?.trim() || null,
        })
      }
      if (rows.length < RECEIPT_PAGE_SIZE) break
    }
  }

  trace.done()
  return { ready: true, receipts }
}

export async function saveCargoInbound(
  input: SaveCargoInboundInput,
): Promise<string> {
  return diagnosticOperation('db', 'cargo_inbound_register', async trace => {
    trace.step('validate_input')
    const lines = parseCargoInboundLines(input)
    const { data, error } = await trace.run('db_save', context => tracedQuery(
      getSupabase().rpc('save_cargo_inbound', {
        p_brand_id: input.brandId,
        p_shipped_on: input.shipDate,
        p_lines: lines,
      }),
      context,
    ))
    if (error || typeof data !== 'string') {
      const failure = error ?? new Error('Missing shipment ID')
      trace.fail(failure)
      throw new CargoInboundStoreError(
        error?.code === '57014'
          ? '화물 품목 저장 시간이 초과됐습니다. 입력한 내용은 남아 있으니 다시 등록해 주세요.'
          : errorMessage(error, '화물 입고를 저장하지 못했습니다.'),
        { cause: failure },
      )
    }
    trace.step('saved', { writeOutcome: 'committed' })
    return data
  })
}

function parseCargoInboundLines(input: SaveCargoInboundInput) {
  const rows = input.rows.filter(cargoLineHasContent)
  if (!input.brandId.trim()) {
    throw new CargoInboundStoreError('공용 창고 정보를 불러오지 못했습니다.')
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.shipDate)) {
    throw new CargoInboundStoreError('선적일을 확인하세요.')
  }
  if (rows.length === 0) {
    throw new CargoInboundStoreError('저장할 화물 품목이 없습니다.')
  }

  try {
    return rows.map((row, index) => ({
      source_row_no: index + 1,
      item_no: row.no.trim() || String(index + 1),
      product_name: row.name.trim(),
      source_style_no: row.styleNo.trim(),
      quantity: parseCargoInteger(row.qty, `${index + 1}행 총수량`),
      units_per_box: parseCargoInteger(row.perBox, `${index + 1}행 박스 당`),
      box_count: parseCargoInteger(row.boxes, `${index + 1}행 박스`),
      photo_ref: row.photo.trim(),
      note: row.note.trim(),
    }))
  } catch (error) {
    throw new CargoInboundStoreError(
      error instanceof Error ? error.message : '화물 수량을 확인하세요.',
    )
  }

}

export async function scheduleCargoInbound(
  brandId: string,
  shipmentId: string,
  inboundDate: string,
  note: string,
): Promise<void> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(inboundDate)) {
    throw new CargoInboundStoreError('입고일을 확인하세요.')
  }

  const { data, error } = await getSupabase()
    .from('cargo_inbound_shipments')
    .update({
      stage: 'scheduled',
      scheduled_inbound_on: inboundDate,
      port_contact_note: note.trim(),
    })
    .eq('brand_id', brandId)
    .eq('id', shipmentId)
    .in('stage', ['shipped', 'scheduled'])
    .select('id')
    .maybeSingle()

  if (error || !data) {
    throw new CargoInboundStoreError(
      errorMessage(error, '이미 완료되었거나 수정 권한이 없는 화물입니다. 목록을 새로고침해 주세요.'),
    )
  }
}

export async function completeCargoInbound(
  { brandId, shipmentId, stage, schedule }: CompleteCargoInboundInput,
  parent?: DiagnosticContext,
): Promise<void> {
  return diagnosticOperation('db', 'cargo_inbound_complete', async trace => {
    trace.step('validate_input')
    if (!brandId.trim() || !shipmentId.trim()) {
      trace.block('missing_shipment')
      throw new CargoInboundStoreError('완료할 화물을 확인하세요.')
    }
    if (
      (stage === 'shipped' || schedule) &&
      !/^\d{4}-\d{2}-\d{2}$/.test(schedule?.inboundDate ?? '')
    ) {
      trace.block('missing_inbound_date')
      throw new CargoInboundStoreError('입고일을 입력해 주세요.')
    }

    const shipments = getSupabase().from('cargo_inbound_shipments')
    const { data, error } = await trace.run('db_update', context => tracedQuery(
      shipments.update({
        stage: 'done',
        completed_at: new Date().toISOString(),
        warehouse_summary: '창고자리 입력 생략',
        ...(schedule ? {
          scheduled_inbound_on: schedule.inboundDate,
          port_contact_note: schedule.note.trim(),
        } : {}),
      })
        .eq('brand_id', brandId)
        .eq('id', shipmentId)
        .eq('stage', stage)
        .select('id')
        .maybeSingle(),
      context,
    ))
    if (error) {
      trace.fail(error)
      throw new CargoInboundStoreError(
        error.code === '42501' ? '화물을 완료할 권한이 없습니다.' : '화물 완료 처리에 실패했습니다. 다시 시도해 주세요.',
        { cause: error },
      )
    }
    if (data) {
      trace.step('saved', { writeOutcome: 'committed' })
      return
    }

    // 다른 직원이 먼저 완료했거나 응답을 받지 못해 재시도할 수 있다.
    const { data: current, error: readError } = await trace.run('check_current_stage', context => tracedQuery(
      shipments.select('stage').eq('brand_id', brandId).eq('id', shipmentId).maybeSingle(),
      context,
    ))
    if (readError) {
      trace.fail(readError)
      throw new CargoInboundStoreError('화물 상태를 확인하지 못했습니다. 다시 시도해 주세요.', { cause: readError })
    }
    if (current?.stage !== 'done') {
      trace.block('no_changed_row', { writeOutcome: 'not_changed' })
      throw new CargoInboundStoreError('화물 상태가 바뀌었거나 수정 권한이 없습니다. 목록을 새로고침해 주세요.')
    }
  }, parent)
}

export async function deleteCargoInbound(
  brandId: string,
  shipmentId: string,
): Promise<void> {
  if (!brandId.trim() || !shipmentId.trim()) {
    throw new CargoInboundStoreError('삭제할 화물을 확인하세요.')
  }

  const { data, error } = await getSupabase()
    .from('cargo_inbound_shipments')
    .delete()
    .eq('brand_id', brandId)
    .eq('id', shipmentId)
    .select('id')

  if (error || !data?.length) {
    throw new CargoInboundStoreError(
      errorMessage(error, '화물 선적을 삭제하지 못했습니다.'),
    )
  }
}

export type CargoInboundTidyRow = {
  id: string
  brandId: string
  shipmentId: string
  lineId: string | null
  rowNo: number
  partIndex: number
  no: string
  name: string
  styleNo: string
  quantity: number | null
  unitsPerBox: number | null
  boxCount: number | null
  stow: string
  note: string
  shippedAt: string
  latestSlot: string
  latestBoxCount: number | null
  warehouseSlot: string
}

export type CargoInboundTidySlotInput = {
  id: string
  warehouseSlot: string
}

type CargoInboundTidyRowRecord = {
  id: string
  brand_id: string
  shipment_id: string
  line_id: string | null
  row_no: number
  part_index: number
  item_no: string
  product_name: string
  style_no: string
  quantity: number | null
  units_per_box: number | null
  box_count: number | null
  stow_label: string
  note: string
  shipped_code: string
  latest_slot: string
  latest_box_count: number | null
  warehouse_slot: string
}

function toTidyRow(row: CargoInboundTidyRowRecord): CargoInboundTidyRow {
  return {
    id: row.id,
    brandId: row.brand_id,
    shipmentId: row.shipment_id,
    lineId: row.line_id,
    rowNo: row.row_no,
    partIndex: row.part_index,
    no: row.item_no,
    name: row.product_name,
    styleNo: row.style_no,
    quantity: row.quantity,
    unitsPerBox: row.units_per_box,
    boxCount: row.box_count,
    stow: row.stow_label,
    note: row.note,
    shippedAt: row.shipped_code,
    latestSlot: row.latest_slot,
    latestBoxCount: row.latest_box_count,
    warehouseSlot: row.warehouse_slot,
  }
}

export async function listCargoInboundTidyRows(
  brandId: string,
  shipmentId: string,
): Promise<CargoInboundTidyRow[]> {
  if (!brandId.trim() || !shipmentId.trim()) return []

  const { data, error } = await getSupabase()
    .from('cargo_inbound_tidy_rows')
    .select(TIDY_ROW_COLUMNS)
    .eq('brand_id', brandId)
    .eq('shipment_id', shipmentId)
    .order('row_no', { ascending: true })

  if (error) {
    throw new CargoInboundStoreError(
      errorMessage(error, '창고정리용 목록을 불러오지 못했습니다.'),
    )
  }
  return ((data as CargoInboundTidyRowRecord[]) ?? []).map(toTidyRow)
}

/** 저장본을 교체하지 않고 최신 요청 사항이 달라진 행의 비고만 수정한다. */
export async function refreshCargoInboundTidyRequestNotes(
  brandId: string,
  shipmentId: string,
): Promise<number> {
  if (!brandId.trim() || !shipmentId.trim()) {
    throw new CargoInboundStoreError('화물을 확인하세요.')
  }
  const { data, error } = await getSupabase()
    .from('cargo_inbound_shipments')
    .select(SHIPMENT_COLUMNS)
    .eq('brand_id', brandId)
    .eq('id', shipmentId)
    .maybeSingle()
  if (error || !data) {
    throw new CargoInboundStoreError(
      errorMessage(error, '현재 요청 사항을 불러오지 못했습니다.'),
    )
  }
  const shipment = toShipment(data as CargoInboundShipmentRow)
  if (shipment.stage !== 'scheduled' || !shipment.tidySavedAt) {
    throw new CargoInboundStoreError('입고 예정 화물의 저장된 목록에서 불러오세요.')
  }
  const rows = await listCargoInboundTidyRows(brandId, shipmentId)
  const refreshed = refreshWarehouseTidyRequestNotes(rows, shipment.lines)
  let changedCount = 0
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index]!
    const next = refreshed[index]!
    if (next.note === row.note) continue
    const result = await getSupabase()
      .from('cargo_inbound_tidy_rows')
      .update({ note: next.note })
      .eq('brand_id', brandId)
      .eq('shipment_id', shipmentId)
      .eq('id', row.id)
      .eq('note', row.note)
      .select('id')
      .maybeSingle()
    if (result.error || !result.data) {
      throw new CargoInboundStoreError(
        errorMessage(result.error, '요청 사항 반영 중 목록이 바뀌었거나 저장에 실패했습니다. 다시 불러오세요.'),
      )
    }
    changedCount += 1
  }
  return changedCount
}

export async function saveCargoInboundTidyRows(
  brandId: string,
  shipmentId: string,
  rows: readonly CargoLineListValues[],
): Promise<string> {
  if (!brandId.trim() || !shipmentId.trim()) {
    throw new CargoInboundStoreError('화물을 확인하세요.')
  }
  if (rows.length === 0) {
    throw new CargoInboundStoreError('저장할 창고정리용 목록이 없습니다.')
  }

  const payload = rows.map((row) => ({
    line_id: row.lineId.trim() || null,
    part_index: row.partIndex,
    item_no: row.no,
    product_name: row.name,
    style_no: row.styleNo,
    quantity: row.quantity,
    units_per_box: row.unitsPerBox,
    box_count: row.boxCount,
    stow_label: row.stow,
    note: row.note,
    shipped_code: row.shippedAt,
    latest_slot: row.latestSlot,
    latest_box_count: row.latestBoxCount,
  }))

  const { data, error } = await getSupabase().rpc('save_cargo_inbound_tidy_rows', {
    p_brand_id: brandId,
    p_shipment_id: shipmentId,
    p_rows: payload,
  })

  if (error || typeof data !== 'string') {
    throw new CargoInboundStoreError(
      errorMessage(error, '창고정리용 목록을 저장하지 못했습니다.'),
    )
  }
  return data
}

export async function saveCargoInboundTidySlots(
  brandId: string,
  shipmentId: string,
  slots: readonly CargoInboundTidySlotInput[],
  complete: boolean,
): Promise<void> {
  if (!brandId.trim() || !shipmentId.trim()) {
    throw new CargoInboundStoreError('화물을 확인하세요.')
  }

  const payload = slots.map((slot) => ({
    id: slot.id,
    warehouse_slot: slot.warehouseSlot,
  }))

  const { error } = await getSupabase().rpc('save_cargo_inbound_tidy_slots', {
    p_brand_id: brandId,
    p_shipment_id: shipmentId,
    p_slots: payload,
    p_complete: complete,
  })

  if (error) {
    throw new CargoInboundStoreError(
      errorMessage(error, '창고자리를 저장하지 못했습니다.'),
    )
  }
}

export async function saveCargoInboundRequestNotes(
  brandId: string,
  notes: ReadonlyArray<{ lineId: string; requestNote: string }>,
): Promise<void> {
  if (!brandId.trim()) {
    throw new CargoInboundStoreError('브랜드를 선택하세요.')
  }
  const rows = notes.filter((note) => note.lineId.trim())
  if (rows.length === 0) return

  const results = await Promise.all(
    rows.map((note) =>
      getSupabase()
        .from('cargo_inbound_lines')
        .update({ request_note: note.requestNote.trim() })
        .eq('brand_id', brandId)
        .eq('id', note.lineId)
        .select('id')
        .maybeSingle(),
    ),
  )

  const failed = results.find((result) => result.error || !result.data)
  if (failed) {
    throw new CargoInboundStoreError(
      errorMessage(failed.error, '요청 사항을 저장하지 못했습니다.'),
    )
  }
}
