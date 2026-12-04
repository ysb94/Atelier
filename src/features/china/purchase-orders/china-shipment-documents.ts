import { shipmentBoxKey, shipmentPackKey, type ShipmentBoxMerges } from './china-shipment-output-boxes'

export type ShipmentFactory = { id: string; name: string }
export type ShipmentPack = { perBox: string; boxCount: string }
export type ShipmentDraftLine = ShipmentPack & {
  productId: string
  catalogProductId?: string
  manualName?: string
  quantity: string
  factory?: ShipmentFactory
  additionalPacks?: readonly ShipmentPack[]
  secondPack?: ShipmentPack
}
export type ShipmentDraft = { lines: readonly ShipmentDraftLine[]; merges: ShipmentBoxMerges }
export type ShipmentDocumentDetails = { fileId: string; shipmentRegion: string; shippedOn: string; createdOn: string }
export type ShipmentStorageScope = { companyId: string; accountId: string }
export type ShipmentLabelItem = { sku?: string; name: string; quantity: number }
export type ShipmentIssuedBox = {
  id: string; sd: number; factory: ShipmentFactory; items: readonly ShipmentLabelItem[]; issuedAt: string
}
export type ShipmentPendingLabelChange = { kind: 'correction' | 'replace'; sd: number; previousSd?: number }
export type ShipmentHistoryEntry = {
  id: string
  kind: 'issue' | 'reprint' | 'correction' | 'exclude' | 'replace' | 'confirm' | 'finalize'
  at: string
  sds: readonly number[]
  factory?: ShipmentFactory
  before?: readonly ShipmentIssuedBox[]
  after?: readonly ShipmentIssuedBox[]
}
export type ShipmentDocument = ShipmentDocumentDetails & {
  revision: number
  updatedAt: string
  draft: ShipmentDraft
  boxes: readonly ShipmentIssuedBox[]
  history: readonly ShipmentHistoryEntry[]
  pendingLabelChange: ShipmentPendingLabelChange | null
  finalizedAt: string | null
}
export type ShipmentDocumentAction =
  | { type: 'save' }
  | { type: 'issue'; factory: ShipmentFactory; consumeLineIds: readonly string[];
      boxes: readonly (readonly (ShipmentLabelItem & { lineId: string })[])[] }
  | { type: 'reprint'; sds: readonly number[] }
  | { type: 'correct'; sd: number; items: readonly ShipmentLabelItem[] }
  | { type: 'exclude'; sd: number }
  | { type: 'confirm' }
  | { type: 'finalize' }

export const SHIPMENT_LABEL_BATCH_LIMIT = 1000

export function createShipmentDocument({ fileId, shipmentRegion, shippedOn, createdOn }: ShipmentDocumentDetails): ShipmentDocument {
  if (!validText(fileId) || !validText(shipmentRegion) || !validDate(shippedOn) || !validDate(createdOn)) {
    throw new Error('납품서 번호, 출고 지역과 날짜를 확인해 주세요.')
  }
  return {
    fileId, shipmentRegion, shippedOn, createdOn, revision: 0, updatedAt: '',
    draft: { lines: [], merges: [] }, boxes: [], history: [], pendingLabelChange: null, finalizedAt: null,
  }
}

function validText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function validDate(value: string) {
  const date = new Date(value)
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

function validFactory(value: ShipmentFactory | undefined): value is ShipmentFactory {
  return Boolean(value && validText(value.id) && validText(value.name))
}

function isPositiveInteger(value: number) {
  return Number.isSafeInteger(value) && value > 0
}

function parseQuantity(value: string) {
  const number = Number(value)
  return typeof value === 'string' && /^[0-9]+$/.test(value) && isPositiveInteger(number) ? number : null
}

function validPack(pack: ShipmentPack) {
  return pack && typeof pack.perBox === 'string' && typeof pack.boxCount === 'string'
}

function validateDraft(draft: ShipmentDraft) {
  if (!draft || !Array.isArray(draft.lines) || !Array.isArray(draft.merges)) throw new Error('납품서 작성 내용을 확인해 주세요.')
  const lines = new Map<string, ShipmentDraftLine>()
  for (const line of draft.lines) {
    if (!validPack(line) || !validText(line.productId) || typeof line.quantity !== 'string' || lines.has(line.productId)
      || (line.factory !== undefined && !validFactory(line.factory))
      || (line.manualName !== undefined && !validText(line.manualName))
      || (line.catalogProductId !== undefined && !validText(line.catalogProductId))
      || (line.secondPack !== undefined && !validPack(line.secondPack))
      || (line.additionalPacks !== undefined && (!Array.isArray(line.additionalPacks) || !line.additionalPacks.every(validPack)))) {
      throw new Error('출고 품목에 누락되거나 중복된 줄이 있습니다.')
    }
    lines.set(line.productId, line)
  }
  const merged = new Set<string>()
  for (const merge of draft.merges) {
    if (!Array.isArray(merge) || merge.length < 2) throw new Error('합포장할 상자를 두 개 이상 선택해 주세요.')
    for (const ref of merge) {
      if (!ref || !lines.has(ref.productId) || !Number.isSafeInteger(ref.packIndex) || ref.packIndex < 0
        || typeof ref.offset !== 'bigint' || ref.offset < 0n || merged.has(shipmentBoxKey(ref))) {
        throw new Error('합포장에 없거나 중복된 상자가 있습니다.')
      }
      merged.add(shipmentBoxKey(ref))
    }
  }
  return lines
}

function copyItems(items: readonly ShipmentLabelItem[]): ShipmentLabelItem[] {
  if (!Array.isArray(items) || !items.length) throw new Error('라벨의 상품명과 수량을 확인해 주세요.')
  return Array.from(items, item => {
    if (!item || !validText(item.name) || !isPositiveInteger(item.quantity)
      || (item.sku !== undefined && !validText(item.sku))) throw new Error('라벨의 상품명과 수량을 확인해 주세요.')
    const { sku, name, quantity } = item
    return { ...(sku === undefined ? {} : { sku }), name, quantity }
  })
}

function boxSignature(quantities: ReadonlyMap<string, bigint>) {
  return JSON.stringify([...quantities].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    .map(([id, quantity]) => [id, quantity.toString()]))
}

function addQuantity(quantities: Map<string, bigint>, id: string, quantity: bigint) {
  quantities.set(id, (quantities.get(id) ?? 0n) + quantity)
}

function issueBoxes(draft: ShipmentDraft, lines: Map<string, ShipmentDraftLine>,
  { factory, consumeLineIds, boxes }: Extract<ShipmentDocumentAction, { type: 'issue' }>,
) {
  if (!validFactory(factory) || !Array.isArray(consumeLineIds) || !consumeLineIds.length
    || !Array.isArray(boxes) || !boxes.length || boxes.length > SHIPMENT_LABEL_BATCH_LIMIT) {
    throw new Error('공장과 발행할 상자를 확인해 주세요. 한 번에 상자 1,000개까지 발행할 수 있습니다.')
  }
  const selected = new Set(consumeLineIds)
  if (selected.size !== consumeLineIds.length) throw new Error('발행할 품목이 중복되었습니다.')
  const packs = new Map<string, { lineId: string; quantity: bigint; count: bigint; merged: bigint }>()
  for (const id of selected) {
    const line = lines.get(id)
    if (!line || line.factory?.id !== factory.id) throw new Error('선택한 공장에 배정된 품목만 발행할 수 있습니다.')
    const quantity = parseQuantity(line.quantity)
    let packed = 0n
    const extraPacks = line.additionalPacks ?? (line.secondPack ? [line.secondPack] : [])
    for (const [index, pack] of [line, ...extraPacks].entries()) {
      if (!pack.perBox && !pack.boxCount) continue
      const perBox = parseQuantity(pack.perBox)
      const count = parseQuantity(pack.boxCount)
      if (perBox === null || count === null) throw new Error('박스당 수량과 박스 수를 모두 양의 정수로 입력해 주세요.')
      packed += BigInt(perBox) * BigInt(count)
      packs.set(shipmentPackKey(id, index), { lineId: id, quantity: BigInt(perBox), count: BigInt(count), merged: 0n })
    }
    if (quantity === null || packed !== BigInt(quantity)) throw new Error('품목의 출고 수량과 포장 수량을 맞춰 주세요.')
  }

  const expected = new Map<string, bigint>()
  let physicalCount = 0n
  const remainingMerges = draft.merges.filter(merge => {
    if (!merge.some(ref => selected.has(ref.productId))) return true
    if (!merge.every(ref => selected.has(ref.productId))) throw new Error('발행하지 않는 품목과 합포장된 상자를 먼저 분리해 주세요.')
    const quantities = new Map<string, bigint>()
    for (const ref of merge) {
      const pack = packs.get(shipmentPackKey(ref.productId, ref.packIndex))
      if (!pack || ref.offset >= pack.count) throw new Error('합포장한 상자의 번호를 확인해 주세요.')
      pack.merged += 1n
      addQuantity(quantities, ref.productId, pack.quantity)
    }
    addQuantity(expected, boxSignature(quantities), 1n)
    physicalCount += 1n
    return false
  })
  for (const { lineId, quantity, count, merged } of packs.values()) {
    addQuantity(expected, boxSignature(new Map([[lineId, quantity]])), count - merged)
    physicalCount += count - merged
  }
  if (physicalCount !== BigInt(boxes.length)) throw new Error('발행할 라벨 수와 실제 포장 상자 수가 다릅니다.')

  const labels = Array.from(boxes, box => {
    const items = copyItems(box)
    const quantities = new Map<string, bigint>()
    for (const item of box) {
      if (!selected.has(item.lineId)) throw new Error('발행 품목에 없는 상품이 라벨에 포함되어 있습니다.')
      addQuantity(quantities, item.lineId, BigInt(item.quantity))
    }
    const key = boxSignature(quantities)
    const remaining = expected.get(key) ?? 0n
    if (remaining < 1n) throw new Error('라벨별 상품 수량을 실제 포장과 맞춰 주세요.')
    expected.set(key, remaining - 1n)
    return items
  })
  return { labels, remainingDraft: { lines: draft.lines.filter(line => !selected.has(line.productId)), merges: remainingMerges } }
}

function boxAt(boxes: readonly ShipmentIssuedBox[], sd: number) {
  const box = isPositiveInteger(sd) ? boxes.find(box => box.sd === sd) : undefined
  if (!box) throw new Error('발행한 상자 번호를 확인해 주세요.')
  return box
}

export function applyShipmentDocumentAction(
  current: ShipmentDocument,
  draft: ShipmentDraft,
  action: ShipmentDocumentAction,
  { at, newId }: { at: string; newId: () => string },
): ShipmentDocument {
  if (current.finalizedAt && action.type !== 'reprint') throw new Error('확정된 납품서는 라벨 재출력만 할 수 있습니다.')
  const pending = current.pendingLabelChange
  if (pending && (action.type === 'issue' || action.type === 'correct' || action.type === 'exclude' || action.type === 'finalize')) {
    throw new Error('교체한 라벨을 확인한 뒤 계속해 주세요.')
  }
  const savedDraft = current.finalizedAt ? current.draft : draft
  const lines = validateDraft(savedDraft)
  const next = { ...current, revision: current.revision + 1, updatedAt: at, draft: structuredClone(savedDraft) }
  const addHistory = (entry: Omit<ShipmentHistoryEntry, 'id' | 'at'>) => {
    next.history = [...current.history, { ...structuredClone(entry), id: newId(), at }]
  }

  switch (action.type) {
    case 'save':
      return next
    case 'issue': {
      const { labels, remainingDraft } = issueBoxes(savedDraft, lines, action)
      const added = labels.map((items, index) => ({
        id: newId(), sd: current.boxes.length + index + 1, factory: { ...action.factory }, items, issuedAt: at,
      }))
      next.boxes = [...current.boxes, ...added]
      next.draft = structuredClone(remainingDraft)
      addHistory({ kind: 'issue', factory: action.factory, sds: added.map(box => box.sd), after: added })
      break
    }
    case 'reprint': {
      if (!Array.isArray(action.sds) || !action.sds.length || action.sds.length > SHIPMENT_LABEL_BATCH_LIMIT
        || new Set(action.sds).size !== action.sds.length) throw new Error('재출력할 상자 번호를 확인해 주세요.')
      const boxes = action.sds.map(sd => boxAt(current.boxes, sd))
      addHistory({ kind: 'reprint', sds: action.sds, after: boxes })
      break
    }
    case 'correct': {
      const old = boxAt(current.boxes, action.sd)
      const updated = { ...old, items: copyItems(action.items) }
      next.boxes = current.boxes.map(box => box.id === old.id ? updated : box)
      next.pendingLabelChange = { kind: 'correction', sd: old.sd }
      addHistory({ kind: 'correction', factory: old.factory, sds: [old.sd], before: [old], after: [updated] })
      break
    }
    case 'exclude': {
      const old = boxAt(current.boxes, action.sd)
      const tail = boxAt(current.boxes, current.boxes.length)
      const remaining = current.boxes.filter(box => box.id !== tail.id)
      if (old.id === tail.id) {
        next.boxes = remaining
        addHistory({ kind: 'exclude', factory: old.factory, sds: [old.sd], before: [old] })
        break
      }
      const moved = { ...tail, sd: old.sd }
      next.boxes = remaining.map(box => box.id === old.id ? moved : box)
      next.pendingLabelChange = { kind: 'replace', sd: old.sd, previousSd: tail.sd }
      addHistory({ kind: 'replace', factory: tail.factory, sds: [old.sd, tail.sd], before: [old, tail], after: [moved] })
      break
    }
    case 'confirm':
      if (!pending) throw new Error('확인할 라벨 교체가 없습니다.')
      next.pendingLabelChange = null
      addHistory({ kind: 'confirm', sds: [pending.sd], after: [boxAt(current.boxes, pending.sd)] })
      break
    case 'finalize': {
      if (savedDraft.lines.length || savedDraft.merges.length) throw new Error('작성 중인 품목을 모두 발행하거나 제거해 주세요.')
      if (!current.boxes.length || new Set(current.boxes.map(box => box.id)).size !== current.boxes.length
        || current.boxes.some((box, index) => !validText(box.id) || box.sd !== index + 1)) {
        throw new Error('발행된 상자 번호가 1번부터 연속인지 확인해 주세요.')
      }
      next.finalizedAt = at
      addHistory({ kind: 'finalize', sds: current.boxes.map(box => box.sd) })
      break
    }
    default:
      throw new Error('납품서 작업을 확인해 주세요.')
  }
  return next
}
