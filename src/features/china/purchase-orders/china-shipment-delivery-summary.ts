import { purchaseReceived, purchaseRemaining, type ChinaPurchaseData, type ChinaPurchaseProduct } from './china-purchase-model'
import { shipmentLabelImage, shipmentLabelImages, shipmentManualLabelKey, shipmentManualProductKey, type ShipmentDocument } from './china-shipment-documents'
import { indexOutputItems, type ChinaShipmentOutputItem, type ShipmentBoxMerges, type ShipmentOutputModel } from './china-shipment-output-boxes'

export type ShipmentDeliveryPhase = 'issued' | 'ready'
type ShipmentDeliveryRow = {
  key: string
  brandId?: string
  sku?: string
  name: string
  imageUrl?: string
  manualPriceKey?: string
  quantity: bigint
  packSizes: ReadonlyMap<bigint, bigint>
  orderRounds: ReadonlyMap<number, ShipmentDeliveryOrderRound>
}
type ShipmentDeliveryOrderRound = { orderedOn: string; remaining: number; received: number }
type DeliveryGroup = { rows: ShipmentDeliveryRow[]; quantity: bigint; boxCount: bigint }
export type ShipmentDeliverySummary = Record<ShipmentDeliveryPhase, DeliveryGroup>

const shipmentSeoulDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' })

export function shipmentKoreaDate(now = new Date()) {
  return shipmentSeoulDate.format(now)
}

type Item = Pick<ShipmentDeliveryRow, 'key' | 'brandId' | 'sku' | 'name' | 'imageUrl' | 'manualPriceKey' | 'quantity'>
type AccumulatedItem = Item & { packSizes: Map<bigint, bigint> }
const noOrderRounds: ReadonlyMap<number, ShipmentDeliveryOrderRound> = new Map()

function indexProductsBySku(products: readonly ChinaPurchaseProduct[]) {
  const bySku = new Map<string, ChinaPurchaseProduct[]>()
  for (const product of products) {
    const matches = bySku.get(product.sku)
    if (matches) matches.push(product)
    else bySku.set(product.sku, [product])
  }
  return bySku
}

const shipmentProductKey = (brandId: string, sku: string) => JSON.stringify([brandId, sku])

function shipmentItemKey(brandId: string | undefined, sku: string | undefined, name: string, draftLineId?: string) {
  if (brandId && sku) return shipmentProductKey(brandId, sku)
  if (draftLineId) return shipmentManualProductKey(draftLineId)
  return JSON.stringify(['unmatched', sku ?? null, name])
}

function indexOrderRounds(products: readonly ChinaPurchaseProduct[]) {
  const byProduct = new Map<string, ReadonlyMap<number, ShipmentDeliveryOrderRound>>()
  for (const product of products) {
    if (!product.brandId || !product.sku) continue
    const key = shipmentProductKey(product.brandId, product.sku)
    if (byProduct.has(key)) {
      byProduct.set(key, noOrderRounds)
      continue
    }
    const rounds = new Map<number, ShipmentDeliveryOrderRound>()
    const seen = new Set<number>()
    for (const round of product.rounds) {
      const { number, orderedOn } = round
      if (!Number.isSafeInteger(number) || number <= 0) continue
      if (seen.has(number)) {
        rounds.delete(number)
        continue
      }
      seen.add(number)
      rounds.set(number, { orderedOn, remaining: purchaseRemaining(round), received: purchaseReceived(round) })
    }
    byProduct.set(key, rounds)
  }
  return byProduct
}

function accumulateDelivery(orderRoundsByProduct: ReadonlyMap<string, ReadonlyMap<number, ShipmentDeliveryOrderRound>>) {
  const rows = new Map<string, AccumulatedItem>()
  let boxCount = 0n
  let quantity = 0n

  function addBoxes(items: readonly Item[], count: bigint) {
    const byItem = new Map<string, Item>()
    for (const item of items) {
      const previous = byItem.get(item.key)
      byItem.set(item.key, previous
        ? { ...previous, imageUrl: previous.imageUrl ?? item.imageUrl, quantity: previous.quantity + item.quantity }
        : item)
    }
    boxCount += count
    for (const item of byItem.values()) {
      const row = rows.get(item.key) ?? { ...item, quantity: 0n, packSizes: new Map<bigint, bigint>() }
      const packedQuantity = item.quantity * count
      quantity += packedQuantity
      row.quantity += packedQuantity
      row.packSizes.set(item.quantity, (row.packSizes.get(item.quantity) ?? 0n) + count)
      row.imageUrl ??= item.imageUrl
      rows.set(item.key, row)
    }
  }

  function result(): DeliveryGroup {
    return { boxCount, quantity, rows: [...rows.values()].map(row => ({
      ...row,
      orderRounds: orderRoundsByProduct.get(row.key) ?? noOrderRounds,
    })) }
  }

  return { addBoxes, result }
}

export function shipmentLineLinks(merges: ShipmentBoxMerges) {
  const neighbors = new Map<string, Set<string>>()
  for (const [first, ...rest] of merges) {
    const connections = neighbors.get(first.productId) ?? new Set<string>()
    neighbors.set(first.productId, connections)
    for (const ref of rest) {
      const other = neighbors.get(ref.productId) ?? new Set<string>()
      other.add(first.productId)
      neighbors.set(ref.productId, other)
      connections.add(ref.productId)
    }
  }
  const links = new Map<string, ReadonlySet<string>>()
  for (const id of neighbors.keys()) {
    if (links.has(id)) continue
    const linked = new Set([id])
    for (const connected of linked) neighbors.get(connected)?.forEach(neighbor => linked.add(neighbor))
    for (const connected of linked) links.set(connected, linked)
  }
  return links
}

function readyOutput(items: readonly ChinaShipmentOutputItem[], model: ShipmentOutputModel) {
  const incomplete = items.filter(item => !item.ready)
  if (!incomplete.length) return model

  const links = shipmentLineLinks(model.validMerges)
  // Issuing one line consumes the whole line, including every line linked through a merged carton.
  const blocked = new Set(incomplete.flatMap(item => [...(links.get(item.id) ?? [item.id])]))
  return indexOutputItems(items.filter(item => !blocked.has(item.id)), model.validMerges)
}

export function summarizeShipmentDelivery({ document, data, outputItems, outputModel }: {
  document: Pick<ShipmentDocument, 'boxes' | 'draft'> & Partial<Pick<ShipmentDocument, 'history'>>
  data: ChinaPurchaseData
  outputItems: readonly ChinaShipmentOutputItem[]
  outputModel: ShipmentOutputModel
}): ShipmentDeliverySummary {
  const orderRoundsByProduct = indexOrderRounds(data.products)
  const issued = accumulateDelivery(orderRoundsByProduct)
  const ready = accumulateDelivery(orderRoundsByProduct)
  const productsBySku = indexProductsBySku(data.products)
  const productsById = new Map<string, ChinaPurchaseProduct | null>()
  for (const product of data.products) productsById.set(product.id, productsById.has(product.id) ? null : product)
  const draftLines = new Map(document.draft.lines.map(line => [line.productId, line]))
  const images = shipmentLabelImages(document.history ?? [])

  for (const box of document.boxes) {
    issued.addBoxes(box.items.map((item, index) => {
      const { sku, name, quantity } = item
      const matches = sku ? productsBySku.get(sku) ?? [] : []
      const uniqueBrandIds = new Set(matches.map(product => product.brandId))
      const brandId = item.brandId ?? (uniqueBrandIds.size === 1 ? matches[0].brandId : undefined)
      const knownProducts = brandId ? matches.filter(product => product.brandId === brandId) : []
      const image = shipmentLabelImage(item, images) ?? (knownProducts.length === 1 ? knownProducts[0].imageUrl : undefined)
      const manualPriceKey = shipmentManualLabelKey(item)
      const key = !brandId && uniqueBrandIds.size > 1 ? JSON.stringify(['ambiguous', box.id, index]) : shipmentItemKey(brandId, sku, name)
      return { key: manualPriceKey ?? key, brandId, sku, name,
        imageUrl: image, manualPriceKey, quantity: BigInt(quantity) }
    }), 1n)
  }

  for (const { value, start, end } of readyOutput(outputItems, outputModel).segments) {
    if (value.kind === 'unboxed') continue
    const contents = value.kind === 'merged' ? value.contents : [value.pack.contents]
    ready.addBoxes(contents.flatMap(({ lineId, sku, name, perBox }) => {
      if (perBox === null) return []
      const line = draftLines.get(lineId)
      const product = line && line.manualName === undefined ? productsById.get(line.catalogProductId ?? lineId) : undefined
      const matchingProduct = product?.sku === sku ? product : undefined
      const brandId = matchingProduct?.brandId
      const manualPriceKey = line?.manualName !== undefined && line.catalogProductId === undefined && sku === undefined
        ? shipmentManualProductKey(lineId) : undefined
      return [{
        key: shipmentItemKey(brandId, sku, name, lineId), brandId, sku, name, imageUrl: matchingProduct?.imageUrl,
        manualPriceKey, quantity: BigInt(perBox),
      }]
    }), end - start)
  }

  return { issued: issued.result(), ready: ready.result() }
}

export function shipmentDeliveryOrderRoundNumbers(summary: ShipmentDeliverySummary) {
  const numbers = new Set<number>()
  for (const group of Object.values(summary)) {
    for (const row of group.rows) for (const number of row.orderRounds.keys()) numbers.add(number)
  }
  return [...numbers].sort((left, right) => left - right)
}

export function shipmentDeliveryQuantityKey(productKey: string, round: number) {
  return JSON.stringify([productKey, round])
}

export function shipmentDeliveryUnallocatedQuantities(summary: ShipmentDeliverySummary, quantities: Readonly<Record<string, string>>) {
  function enteredQuantity(row: ShipmentDeliveryRow) {
    let total = 0n
    for (const round of row.orderRounds.keys()) {
      const value = quantities[shipmentDeliveryQuantityKey(row.key, round)]
      if (value && /^\d+$/.test(value)) total += BigInt(value)
    }
    return total
  }

  const remaining = { issued: new Map<string, bigint>(), ready: new Map<string, bigint>() }
  const readyKeys = new Set(summary.ready.rows.map(row => row.key))
  const carried = new Map<string, bigint>()
  // A shared SKU's round inputs count once, against issued cartons first.
  for (const row of summary.issued.rows) {
    const left = row.quantity - enteredQuantity(row)
    if (left < 0n && readyKeys.has(row.key)) {
      carried.set(row.key, left)
      remaining.issued.set(row.key, 0n)
    } else {
      remaining.issued.set(row.key, left)
    }
  }
  for (const row of summary.ready.rows) {
    const deduction = remaining.issued.has(row.key) ? carried.get(row.key) ?? 0n : -enteredQuantity(row)
    remaining.ready.set(row.key, row.quantity + deduction)
  }
  return remaining
}

const skuOrder = new Intl.Collator('ko', { numeric: true, sensitivity: 'base' })
const descendingBigInt = (left: bigint, right: bigint) => left === right ? 0 : left > right ? -1 : 1

export function orderShipmentDeliveryRows(rows: readonly ShipmentDeliveryRow[], companyBrands: ReadonlyMap<string, { id: string }>) {
  const brandRanks = new Map<string, number>()
  for (const brand of companyBrands.values()) {
    if (!brandRanks.has(brand.id)) brandRanks.set(brand.id, brandRanks.size)
  }

  const ordered = rows.map(product => {
    const brandGroup = product.brandId ? companyBrands.get(product.brandId)?.id ?? product.brandId : undefined
    const brandRank = brandGroup ? brandRanks.get(brandGroup) ?? brandRanks.size : brandRanks.size + 1
    const packs = [...product.packSizes].sort(([left], [right]) => descendingBigInt(left, right))
    return { product, brandGroup, brandRank, packs }
  }).sort((left, right) => {
    const [leftSize, leftCount] = left.packs[0] ?? [0n, 0n]
    const [rightSize, rightCount] = right.packs[0] ?? [0n, 0n]
    const leftBrand = left.brandGroup ?? ''
    const rightBrand = right.brandGroup ?? ''
    return left.brandRank - right.brandRank
      || (leftBrand === rightBrand ? 0 : leftBrand < rightBrand ? -1 : 1)
      || skuOrder.compare(left.product.sku ?? '', right.product.sku ?? '')
      || descendingBigInt(leftSize, rightSize)
      || descendingBigInt(leftCount, rightCount)
  })

  return ordered.map(({ product, packs, brandGroup }, index) => ({
    product, packs, separatesBrand: index > 0 && ordered[index - 1].brandGroup !== brandGroup,
  }))
}

const wholeMoney = new Intl.NumberFormat('ko-KR')

export function formatShipmentDeliveryPrice(price: number, quantity = 1n) {
  const [mantissa, exponent = '0'] = Math.abs(price).toString().split('e')
  const [whole, fraction = ''] = mantissa.split('.')
  const amount = BigInt(whole + fraction) * quantity
  const decimalShift = Number(exponent) - fraction.length + 2
  const scale = 10n ** BigInt(Math.abs(decimalShift))
  const cents = decimalShift < 0 ? (amount + scale / 2n) / scale : amount * scale
  const sign = price < 0 && cents > 0n ? '-' : ''
  return `${sign}${wholeMoney.format(cents / 100n)}.${String(cents % 100n).padStart(2, '0')}`
}
