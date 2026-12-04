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
export type ShipmentManualUnitPrices = Readonly<Record<string, number>>
export type ShipmentDeliveryQuantities = Readonly<Record<string, string>>
export type ShipmentDraft = {
  lines: readonly ShipmentDraftLine[]
  merges: ShipmentBoxMerges
  manualUnitPrices?: ShipmentManualUnitPrices
  deliveryQuantities?: ShipmentDeliveryQuantities
}
export type ShipmentDocumentDetails = { fileId: string; shipmentRegion: string; shippedOn: string; createdOn: string }
export type ShipmentStorageScope = { companyId: string; accountId: string }
export type ShipmentLabelItem = {
  sku?: string
  brandId?: string
  name: string
  quantity: number
  factory?: ShipmentFactory
  imageUrl?: string
  imageRef?: string
  shipmentQuantity?: string
  manualProductId?: string
}
export type ShipmentIssuedBox = {
  id: string; sd: number; factory?: ShipmentFactory; items: readonly ShipmentLabelItem[]; issuedAt: string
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
  manualUnitPrices?: ShipmentManualUnitPrices
  deliveryQuantities?: ShipmentDeliveryQuantities
  labelImages?: Readonly<Record<string, string>>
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
  | { type: 'issue'; consumeLineIds: readonly string[];
      boxes: readonly (readonly (ShipmentLabelItem & { lineId: string })[])[] }
  | { type: 'reprint'; sds: readonly number[] }
  | { type: 'correct'; sd: number; items: readonly ShipmentLabelItem[]; sourceItemIndexes?: readonly (number | null)[] }
  | { type: 'exclude'; sd: number }
  | { type: 'confirm' }
  | { type: 'finalize' }

export const SHIPMENT_LABEL_BATCH_LIMIT = 1000
const LABEL_IMAGE_REFERENCE_THRESHOLD = 4_096
const shipmentUuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

export async function isLegacyExampleShipmentDocument(document: Pick<ShipmentDocument, 'draft' | 'boxes' | 'history'>) {
  const catalogIds = document.draft.lines.flatMap(line => {
    const id = line.catalogProductId ?? (line.manualName === undefined ? line.productId : undefined)
    return id && !shipmentUuid.test(id) ? [id] : []
  })
  const snapshotBoxes = [document.boxes, ...document.history.flatMap(event => [event.before ?? [], event.after ?? []])]
  const isUnverifiedLabel = (item: ShipmentLabelItem) => Boolean(item.sku && !shipmentUuid.test(item.brandId ?? ''))
  if (!catalogIds.length && !snapshotBoxes.some(boxes => boxes.some(box => box.items.some(isUnverifiedLabel)))) return false

  const { purchasePreviewData } = await import('./china-purchase-preview')
  const fixtureIds = new Set(purchasePreviewData.products.map(product => product.id))
  if (catalogIds.some(id => fixtureIds.has(id))) return true
  const exampleKey = (sku: string, name: string) => JSON.stringify([sku.trim().toUpperCase(), name.trim()])
  const labels = new Set(purchasePreviewData.products.map(product => exampleKey(product.sku, product.name)))
  return snapshotBoxes.some(boxes => boxes.some(box => box.items.some(item =>
    item.sku && !shipmentUuid.test(item.brandId ?? '') && labels.has(exampleKey(item.sku, item.name)))))
}

export function shipmentLabelImages(history: ShipmentDocument['history']) {
  const images = new Map<string, string>()
  for (const { labelImages } of history) {
    for (const [key, url] of Object.entries(labelImages ?? {})) {
      if (!images.has(key) && validLabelImageUrl(url)) images.set(key, url)
    }
  }
  return images
}

export function shipmentLabelImage(item: ShipmentLabelItem, images: ReadonlyMap<string, string>) {
  return validLabelImageUrl(item.imageUrl) ? item.imageUrl : item.imageRef ? images.get(item.imageRef) : undefined
}

function indexNewLabelImages(history: ShipmentDocument['history'], eventId: string) {
  const byImage = new Map([...shipmentLabelImages(history)].map(([key, url]) => [url, key]))
  const added = new Map<string, string>()
  return {
    added,
    compact(item: ShipmentLabelItem): ShipmentLabelItem {
      if (!item.imageUrl || item.imageUrl.length < LABEL_IMAGE_REFERENCE_THRESHOLD || !/^data:/i.test(item.imageUrl)
        || !validLabelImageUrl(item.imageUrl)) return item
      const { imageUrl, ...rest } = item
      let imageRef = byImage.get(imageUrl)
      if (!imageRef) {
        imageRef = `${eventId}:${added.size + 1}`
        byImage.set(imageUrl, imageRef)
        added.set(imageRef, imageUrl)
      }
      return { ...rest, imageRef }
    },
  }
}

export function compactLegacyShipmentLabelImages(document: ShipmentDocument): ShipmentDocument {
  const firstIssue = document.history.find(event => event.kind === 'issue')
  if (!firstIssue) return document
  const images = indexNewLabelImages(document.history, `legacy:${firstIssue.id}`)
  const compactBoxes = (boxes: readonly ShipmentIssuedBox[]) => boxes.map(box => ({ ...box, items: box.items.map(images.compact) }))
  const history = document.history.map(event => ({ ...event,
    ...(event.before && { before: compactBoxes(event.before) }), ...(event.after && { after: compactBoxes(event.after) }),
  }))
  const boxes = compactBoxes(document.boxes)
  const catalogEvent = history.find(event => event.id === firstIssue.id)
  if (!catalogEvent) return document
  catalogEvent.labelImages = { ...catalogEvent.labelImages, ...Object.fromEntries(images.added) }
  return { ...document, boxes, history }
}

function validDeliveryQuantityKey(key: string) {
  try {
    const pair: unknown = JSON.parse(key)
    return Array.isArray(pair) && pair.length === 2 && validText(pair[0]) && isPositiveInteger(pair[1])
      && JSON.stringify(pair) === key
  } catch {
    return false
  }
}

function deliveryQuantitiesFor(value: ShipmentDeliveryQuantities | undefined, strict = false): ShipmentDeliveryQuantities {
  return Object.fromEntries(Object.entries(value ?? {}).flatMap(([key, quantity]) => {
    if (quantity === '') return []
    if (typeof quantity === 'string' && /^\d+$/.test(quantity) && Number.isSafeInteger(Number(quantity)) && validDeliveryQuantityKey(key)) {
      return [[key, String(Number(quantity))]]
    }
    if (strict) throw new Error('차수별 납품수량을 확인해 주세요.')
    return []
  }))
}

export function getShipmentDeliveryQuantities(document: Pick<ShipmentDocument, 'draft' | 'history' | 'finalizedAt'>) {
  return deliveryQuantitiesFor(document.finalizedAt
    ? document.history.find(entry => entry.kind === 'finalize')?.deliveryQuantities
    : document.draft.deliveryQuantities)
}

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

function validManualUnitPrice(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER
}

export function parseShipmentManualUnitPrice(value: string) {
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(value.trim())) return undefined
  const price = Number(value)
  return validManualUnitPrice(price) ? price : undefined
}

export const shipmentManualProductKey = (productId: string) => JSON.stringify(['draft', productId])

export function shipmentManualLabelKey(item: Pick<ShipmentLabelItem, 'sku' | 'name' | 'manualProductId'>) {
  if (item.sku !== undefined) return undefined
  return validText(item.manualProductId)
    ? shipmentManualProductKey(item.manualProductId)
    : JSON.stringify(['unmatched', null, item.name])
}

function manualUnitPricesFor(
  document: Pick<ShipmentDocument, 'draft' | 'boxes'>,
  prices: ShipmentManualUnitPrices | undefined,
  strict = false,
): ShipmentManualUnitPrices {
  const entries = Object.entries(prices ?? {})
  if (!entries.length) return {}
  const allowed = new Set(document.draft.lines
    .filter(line => line.manualName !== undefined && line.catalogProductId === undefined)
    .map(line => shipmentManualProductKey(line.productId)))
  for (const box of document.boxes) {
    for (const item of box.items) {
      const key = shipmentManualLabelKey(item)
      if (key !== undefined) allowed.add(key)
    }
  }
  return Object.fromEntries(entries.filter(([key, price]) => {
    if (!allowed.has(key)) return false
    if (validManualUnitPrice(price)) return true
    if (strict) throw new Error('직접등록 품목의 단가는 0 이상의 숫자로 입력해 주세요.')
    return false
  }))
}

export function getShipmentManualUnitPrices(document: Pick<ShipmentDocument, 'draft' | 'boxes' | 'finalizedAt' | 'history'>) {
  const prices = document.finalizedAt
    ? document.history.find(entry => entry.kind === 'finalize')?.manualUnitPrices
    : document.draft.manualUnitPrices
  return manualUnitPricesFor(document, prices)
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
    const { sku, brandId, name, quantity, factory, imageUrl, shipmentQuantity } = item
    if (factory !== undefined && !validFactory(factory)) throw new Error('라벨의 생산공장을 확인해 주세요.')
    if (imageUrl !== undefined && !validLabelImageUrl(imageUrl)) throw new Error('라벨의 상품 사진 형식을 확인해 주세요.')
    if (shipmentQuantity !== undefined && parseQuantity(shipmentQuantity) === null) {
      throw new Error('라벨의 선적 총량을 양의 정수로 입력해 주세요.')
    }
    return {
      ...(sku === undefined ? {} : { sku }), name, quantity,
      ...(factory && { factory: { id: factory.id, name: factory.name } }),
      ...(sku && validText(brandId) && { brandId }), ...(imageUrl && { imageUrl }), ...(shipmentQuantity && { shipmentQuantity }),
    }
  })
}

export function validLabelImageUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false
  if (/^data:image\/(?:jpeg|png|webp|gif|avif);base64,[A-Za-z0-9+/]+={0,2}$/i.test(value)) return true
  if (/[\s\\]/.test(value)) return false
  if (/^\/(?!\/)/.test(value)) return true
  return /^https?:\/\//i.test(value) && URL.canParse(value)
}

function sameLabelProduct(left: ShipmentLabelItem, right: ShipmentLabelItem) {
  const sku = left.sku?.trim().toUpperCase()
  const otherSku = right.sku?.trim().toUpperCase()
  return sku || otherSku ? Boolean(sku && sku === otherSku) : left.name.trim() === right.name.trim()
}

function correctBoxItems(box: ShipmentIssuedBox, action: Extract<ShipmentDocumentAction, { type: 'correct' }>, newId: () => string) {
  const items = copyItems(action.items)
  const sources = action.sourceItemIndexes
  if (sources) {
    const indexes = Array.from(sources).filter(index => index !== null)
    if (sources.length !== items.length || indexes.some(index => !Number.isInteger(index) || index < 0 || index >= box.items.length)
      || new Set(indexes).size !== indexes.length) throw new Error('정정할 기존 라벨 품목을 확인해 주세요.')
  }

  return items.map(({ sku, name, quantity }, index): ShipmentLabelItem => {
    const item = { ...(sku === undefined ? {} : { sku }), name, quantity }
    const sourceIndex = sources?.[index]
    const matches = sources
      ? (sourceIndex == null ? [] : [box.items[sourceIndex]])
      : box.items.filter(previous => sameLabelProduct(previous, item))
    const source = matches.length === 1 && sameLabelProduct(matches[0], item) ? matches[0] : undefined
    const manualProductId = sku === undefined
      ? sources && source ? source.manualProductId : `manual:${newId()}`
      : undefined
    const identity = manualProductId ? { manualProductId } : {}
    if (!source) return { ...item, ...identity }
    const factory = source.factory ?? box.factory
    return {
      ...item,
      ...identity,
      ...(source.brandId && { brandId: source.brandId }),
      ...(factory && { factory }),
      ...(source.imageUrl && { imageUrl: source.imageUrl }),
      ...(source.imageRef && { imageRef: source.imageRef }),
      ...(source.shipmentQuantity && { shipmentQuantity: source.shipmentQuantity }),
    }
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
  { consumeLineIds, boxes }: Extract<ShipmentDocumentAction, { type: 'issue' }>,
) {
  if (!Array.isArray(consumeLineIds) || !consumeLineIds.length
    || !Array.isArray(boxes) || !boxes.length || boxes.length > SHIPMENT_LABEL_BATCH_LIMIT) {
    throw new Error('발행할 품목과 상자를 확인해 주세요. 한 번에 상자 1,000개까지 발행할 수 있습니다.')
  }
  const selected = new Set(consumeLineIds)
  if (selected.size !== consumeLineIds.length) throw new Error('발행할 품목이 중복되었습니다.')
  const packs = new Map<string, { lineId: string; quantity: bigint; count: bigint; merged: bigint }>()
  for (const id of selected) {
    const line = lines.get(id)
    if (!line) throw new Error('발행할 품목을 찾을 수 없습니다.')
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
    const snapshot = items.map((item, index) => {
      const lineId = box[index].lineId
      const line = lines.get(lineId)
      if (!line || !selected.has(lineId)) throw new Error('발행 품목에 없는 상품이 라벨에 포함되어 있습니다.')
      addQuantity(quantities, lineId, BigInt(item.quantity))
      return {
        ...item,
        shipmentQuantity: item.shipmentQuantity ?? line.quantity,
        ...(line.manualName !== undefined && line.catalogProductId === undefined && item.sku === undefined
          && { manualProductId: lineId }),
      }
    })
    const key = boxSignature(quantities)
    const remaining = expected.get(key) ?? 0n
    if (remaining < 1n) throw new Error('라벨별 상품 수량을 실제 포장과 맞춰 주세요.')
    expected.set(key, remaining - 1n)
    return snapshot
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
  const priceEdits = savedDraft.manualUnitPrices ?? current.draft.manualUnitPrices
  const quantityEdits = deliveryQuantitiesFor(savedDraft.deliveryQuantities ?? current.draft.deliveryQuantities, true)
  const hasQuantityEdits = Object.keys(quantityEdits).length > 0
  const lines = validateDraft(savedDraft)
  const next = { ...current, revision: current.revision + 1, updatedAt: at, draft: structuredClone(savedDraft) }
  const addHistory = (entry: Omit<ShipmentHistoryEntry, 'id' | 'at'>, id = newId()) => {
    next.history = [...current.history, { ...structuredClone(entry), id, at }]
  }

  switch (action.type) {
    case 'save':
      break
    case 'issue': {
      const { labels, remainingDraft } = issueBoxes(savedDraft, lines, action)
      const eventId = newId()
      const images = indexNewLabelImages(current.history, eventId)
      const added = labels.map((items, index) => ({
        id: newId(), sd: current.boxes.length + index + 1, items: items.map(images.compact), issuedAt: at,
      }))
      next.boxes = [...current.boxes, ...added]
      next.draft = structuredClone(remainingDraft)
      addHistory({ kind: 'issue', sds: added.map(box => box.sd), after: added,
        ...(images.added.size > 0 && { labelImages: Object.fromEntries(images.added) }),
      }, eventId)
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
      const items = correctBoxItems(old, action, newId)
      const { factory, ...original } = old
      const updated = { ...original, ...(factory && items.every(item => item.factory?.id === factory.id) && { factory }), items }
      next.boxes = current.boxes.map(box => box.id === old.id ? updated : box)
      next.pendingLabelChange = { kind: 'correction', sd: old.sd }
      addHistory({ kind: 'correction', ...(old.factory && { factory: old.factory }), sds: [old.sd], before: [old], after: [updated] })
      break
    }
    case 'exclude': {
      const old = boxAt(current.boxes, action.sd)
      const tail = boxAt(current.boxes, current.boxes.length)
      const remaining = current.boxes.filter(box => box.id !== tail.id)
      if (old.id === tail.id) {
        next.boxes = remaining
        addHistory({ kind: 'exclude', ...(old.factory && { factory: old.factory }), sds: [old.sd], before: [old] })
        break
      }
      const moved = { ...tail, sd: old.sd }
      next.boxes = remaining.map(box => box.id === old.id ? moved : box)
      next.pendingLabelChange = { kind: 'replace', sd: old.sd, previousSd: tail.sd }
      addHistory({ kind: 'replace', ...(tail.factory && { factory: tail.factory }), sds: [old.sd, tail.sd], before: [old, tail], after: [moved] })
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
      const manualUnitPrices = manualUnitPricesFor(next, priceEdits, true)
      next.draft = { lines: [], merges: [] }
      addHistory({
        kind: 'finalize', sds: current.boxes.map(box => box.sd),
        ...(Object.keys(manualUnitPrices).length > 0 && { manualUnitPrices }),
        ...(hasQuantityEdits && { deliveryQuantities: quantityEdits }),
      })
      break
    }
    default:
      throw new Error('납품서 작업을 확인해 주세요.')
  }
  if (!next.finalizedAt) {
    const manualUnitPrices = manualUnitPricesFor(next, priceEdits, true)
    const { lines, merges } = next.draft
    next.draft = { lines, merges, ...(Object.keys(manualUnitPrices).length > 0 && { manualUnitPrices }),
      ...(hasQuantityEdits && { deliveryQuantities: quantityEdits }),
    }
  }
  return next
}
