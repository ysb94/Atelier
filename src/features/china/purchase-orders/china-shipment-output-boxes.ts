import type { ShipmentDocument } from './china-shipment-documents'

type BoxContents = { lineId: string; sku?: string; name: string; perBox: number | null }

export type ChinaShipmentOutputItem = {
  id: string
  sku?: string
  name: string
  ready: boolean
  packs: readonly { boxes: number | null; perBox: number | null }[]
}

export type ShipmentBoxRef = { productId: string; packIndex: number; offset: bigint }
export type ShipmentBoxMerges = readonly (readonly ShipmentBoxRef[])[]

type IssuedProduct = {
  brandId?: string
  sku?: string
  name: string
  boxesByQuantity: Map<bigint, number[]>
}

function issuedSdLabel(sds: number[]) {
  const ranges: { first: number; last: number }[] = []
  for (const sd of sds.sort((a, b) => a - b)) {
    const range = ranges.at(-1)
    if (range && range.last + 1 === sd) range.last = sd
    else ranges.push({ first: sd, last: sd })
  }
  return 'SD ' + ranges.map(({ first, last }) => first === last ? String(first) : `${first}~${last}`).join(', ')
}

export function issuedShipmentBatches(document: Pick<ShipmentDocument, 'boxes' | 'history'>) {
  const activeBoxes = new Map(document.boxes.map(box => [box.id, box]))
  return document.history.filter(entry => entry.kind === 'issue').flatMap((entry, index) => {
    const products = new Map<string, IssuedProduct>()
    for (const snapshot of entry.after ?? []) {
      const active = activeBoxes.get(snapshot.id)
      if (!active) continue
      const inBox = new Map<string, Omit<IssuedProduct, 'boxesByQuantity'> & { quantity: bigint }>()
      for (const { brandId, sku, name, quantity } of active.items) {
        const key = brandId && sku ? JSON.stringify(['catalog', brandId, sku])
          : JSON.stringify([sku ?? '', name])
        inBox.set(key, { brandId, sku, name, quantity: (inBox.get(key)?.quantity ?? 0n) + BigInt(quantity) })
      }
      for (const [key, { brandId, sku, name, quantity }] of inBox) {
        const product: IssuedProduct = products.get(key) ?? { brandId, sku, name, boxesByQuantity: new Map() }
        const sds = product.boxesByQuantity.get(quantity) ?? []
        sds.push(active.sd)
        product.boxesByQuantity.set(quantity, sds)
        products.set(key, product)
      }
    }
    if (!products.size) return []
    const rows = [...products].map(([key, { brandId, sku, name, boxesByQuantity }]) => {
      const packs = [...boxesByQuantity].map(([perBox, sds]) => ({
        perBox, quantity: perBox * BigInt(sds.length), boxCount: sds.length, sdLabel: issuedSdLabel(sds),
      }))
      return { key, brandId, sku, name, packs, quantity: packs.reduce((sum, pack) => sum + pack.quantity, 0n) }
    })
    return [{ id: entry.id, number: index + 1, factory: entry.factory, rows }]
  })
}

export function shipmentPackKey(productId: string, packIndex: number) {
  return JSON.stringify([productId, packIndex])
}

export function shipmentBoxKey({ productId, packIndex, offset }: ShipmentBoxRef) {
  return shipmentPackKey(productId, packIndex) + ':' + offset
}

type PackRange = { productId: string; packIndex: number; count: bigint; order: bigint; contents: BoxContents; ready: boolean }
type Segment =
  | { kind: 'range'; pack: PackRange; offset: bigint }
  | { kind: 'merged'; members: readonly ShipmentBoxRef[]; contents: BoxContents[] }
  | { kind: 'unboxed'; contents: BoxContents }

export type ShipmentSdRange = { first: bigint; last: bigint; members?: readonly ShipmentBoxRef[] }
export const SHIPMENT_OUTPUT_PAGE_SIZE = 100n
export const SHIPMENT_PACKING_PAGE_SIZE = 8n

export function indexOutputItems(items: readonly ChinaShipmentOutputItem[], merges: ShipmentBoxMerges, previousSd = 0n) {
  let order = 0n
  const packsByKey = new Map<string, PackRange>()
  const source = items.flatMap(({ id, sku, name, ready, packs }): (PackRange | BoxContents)[] => {
    const ranges = packs.flatMap(({ boxes, perBox }, packIndex) => {
      if (boxes === null) return []
      const count = BigInt(boxes)
      const pack = { productId: id, packIndex, count, order, contents: { lineId: id, sku, name, perBox }, ready }
      order += count
      packsByKey.set(shipmentPackKey(id, packIndex), pack)
      return [pack]
    })
    return ranges.length ? ranges : [{ lineId: id, sku, name, perBox: packs.find(pack => pack.perBox !== null)?.perBox ?? null }]
  })

  const editsByPack = new Map<PackRange, { offset: bigint; merged: Extract<Segment, { kind: 'merged' }>; first: boolean; ready: boolean }[]>()
  const validMerges: ShipmentBoxRef[][] = []
  const mergedKeys = new Set<string>()
  for (const merge of merges) {
    const members = merge.flatMap(ref => {
      const pack = packsByKey.get(shipmentPackKey(ref.productId, ref.packIndex))
      return pack && ref.offset < pack.count ? [{ ref, pack, order: pack.order + ref.offset }] : []
    }).sort((a, b) => a.order < b.order ? -1 : a.order > b.order ? 1 : 0)
    if (members.length < 2) continue
    const refs = members.map(({ ref }) => ref)
    validMerges.push(refs)
    const merged = { kind: 'merged' as const, members: refs, contents: members.map(({ pack }) => pack.contents) }
    const ready = members.every(({ pack }) => pack.ready)
    members.forEach(({ ref, pack }, index) => {
      mergedKeys.add(shipmentBoxKey(ref))
      const edits = editsByPack.get(pack) ?? []
      edits.push({ offset: ref.offset, merged, first: index === 0, ready })
      editsByPack.set(pack, edits)
    })
  }

  let boxCount = 0n
  let preparedBoxes = 0n
  let rowCount = 0n
  const rangesByPack = new Map<string, ShipmentSdRange[]>()
  const segments: { value: Segment; start: bigint; end: bigint; firstNumber: bigint | null }[] = []
  const numberedPacks: { pack: PackRange; offset: bigint; first: bigint; last: bigint }[] = []

  function append(value: Segment, count: bigint, ready = false) {
    const firstNumber = value.kind === 'unboxed' ? null : previousSd + boxCount + 1n
    const start = rowCount
    rowCount += count
    segments.push({ value, start, end: rowCount, firstNumber })
    if (firstNumber === null) return
    boxCount += count
    const lastNumber = previousSd + boxCount
    if (ready) preparedBoxes += count
    if (value.kind === 'range') numberedPacks.push({ pack: value.pack, offset: value.offset, first: firstNumber, last: lastNumber })
    const keys = value.kind === 'range'
      ? [shipmentPackKey(value.pack.productId, value.pack.packIndex)]
      : value.kind === 'merged'
        ? new Set(value.members.map(ref => shipmentPackKey(ref.productId, ref.packIndex))) : []
    for (const key of keys) {
      const ranges = rangesByPack.get(key) ?? []
      const previous = ranges.at(-1)
      if (value.kind === 'range' && previous && !previous.members && previous.last + 1n === firstNumber) previous.last = lastNumber
      else ranges.push({ first: firstNumber, last: lastNumber, members: value.kind === 'merged' ? value.members : undefined })
      rangesByPack.set(key, ranges)
    }
  }

  for (const pack of source) {
    if (!('count' in pack)) {
      append({ kind: 'unboxed', contents: pack }, 1n)
      continue
    }
    let next = 0n
    const edits = editsByPack.get(pack)?.sort((a, b) => a.offset < b.offset ? -1 : a.offset > b.offset ? 1 : 0) ?? []
    for (const edit of edits) {
      if (next < edit.offset) append({ kind: 'range', pack, offset: next }, edit.offset - next, pack.ready)
      if (edit.first) append(edit.merged, 1n, edit.ready)
      next = edit.offset + 1n
    }
    if (next < pack.count) append({ kind: 'range', pack, offset: next }, pack.count - next, pack.ready)
  }
  function canSelect(ref: ShipmentBoxRef) {
    const pack = packsByKey.get(shipmentPackKey(ref.productId, ref.packIndex))
    return Boolean(pack && ref.offset < pack.count && !mergedKeys.has(shipmentBoxKey(ref)))
  }

  return { segments, rowCount, boxCount, preparedBoxes, rangesByPack, validMerges, numberedPacks, canSelect }
}

export type ShipmentOutputModel = ReturnType<typeof indexOutputItems>
type OutputSegments = ShipmentOutputModel['segments']

export function packingPage(packs: ShipmentOutputModel['numberedPacks'], range: ShipmentSdRange, page: bigint) {
  const first = range.first + page * SHIPMENT_PACKING_PAGE_SIZE
  const end = first + SHIPMENT_PACKING_PAGE_SIZE
  const boxes = []
  let start = 0
  let stop = packs.length
  while (start < stop) {
    const middle = Math.floor((start + stop) / 2)
    if (packs[middle].last < first) start = middle + 1
    else stop = middle
  }
  for (let index = start; index < packs.length; index++) {
    const entry = packs[index]
    if (entry.first >= end || entry.first > range.last) break
    const { productId, packIndex } = entry.pack
    for (let number = entry.first > first ? entry.first : first; number <= entry.last && number <= range.last && number < end; number++) {
      boxes.push({ number, ref: { productId, packIndex, offset: entry.offset + number - entry.first } })
    }
  }
  return boxes
}

export function outputPage(segments: OutputSegments, page: bigint) {
  const start = page * SHIPMENT_OUTPUT_PAGE_SIZE
  const end = start + SHIPMENT_OUTPUT_PAGE_SIZE
  const rows = []
  for (const { value, start: groupStart, end: groupEnd, firstNumber } of segments) {
    if (groupEnd <= start) continue
    if (groupStart >= end) break
    for (let row = groupStart > start ? groupStart : start; row < groupEnd && row < end; row++) {
      const offset = row - groupStart
      const number = firstNumber === null ? null : firstNumber + offset
      const ref = value.kind === 'range'
        ? { productId: value.pack.productId, packIndex: value.pack.packIndex, offset: value.offset + offset } : null
      const members = value.kind === 'merged' ? value.members : null
      const key = ref ? shipmentBoxKey(ref) : members ? shipmentBoxKey(members[0]) : `unboxed-${row}`
      const items = value.kind === 'merged' ? value.contents : [value.kind === 'range' ? value.pack.contents : value.contents]
      rows.push({ key, ref, number, items, members })
    }
  }
  return rows
}
