import { Fragment, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ArrowDownUp, ChevronLeft, ChevronRight, FileDown, ImageOff, Lock, Plus, Save, Search, Trash2, Unlink2 } from 'lucide-react'
import { WorkspaceTabOverlay } from '@/components/layout/workspace-tab-overlay'
import { useWorkspaceTabActivity } from '@/components/layout/workspace-tab-activity'
import { Button } from '@/components/ui/button'
import { Input, Select } from '@/components/ui/input'
import { useRenderWatch } from '@/lib/diagnostics'
import { sharedReadPolicy } from '@/lib/query/shared-read-policy'
import { chinaOutboundPurchasePhotoKey, chinaOutboundPurchaseProductsKey, getChinaOutboundPurchasePhoto } from '@/lib/supabase/china-outbound-purchases'
import { productRepresentativeImageMarker, resolveProductRepresentativeUrl } from '@/lib/supabase/product-representative-images'
import { formatPurchaseQuantity, purchaseIsOverdue, purchaseOpenQuantity, purchaseShortDate, type ChinaPurchaseBrand, type ChinaPurchaseData, type ChinaPurchaseProduct } from './china-purchase-model'
import { ChinaPurchaseBrandFace, ChinaPurchaseBrandMark } from './ChinaPurchaseBrandMark'
import { useChinaPurchaseBrands } from './use-china-purchase-brand-logos'
import { purchaseCatalogMatches } from './china-purchase-factory-filter'
import { useChinaOutboundCatalog, useChinaOutboundFactories } from './use-china-outbound-catalog'
import { ChinaShipmentOutputPreviewDialog, type ShipmentOutputMode } from './ChinaShipmentOutputPreviewDialog'
import { ChinaShipmentIssuedBoxes } from './ChinaShipmentIssuedBoxes'
import { ChinaShipmentDeliveryNote } from './ChinaShipmentDeliveryNote'
import { shipmentKoreaDate, shipmentLineLinks, summarizeShipmentDelivery } from './china-shipment-delivery-summary'
import { commitShipmentDocument } from './china-shipment-document-storage'
import { SHIPMENT_LABEL_BATCH_LIMIT, getShipmentDeliveryQuantities, getShipmentManualUnitPrices, validLabelImageUrl, type ShipmentDeliveryQuantities, type ShipmentDocument, type ShipmentDocumentAction, type ShipmentDraftLine, type ShipmentFactory, type ShipmentLabelItem, type ShipmentManualUnitPrices, type ShipmentPack, type ShipmentStorageScope } from './china-shipment-documents'
import { printShipmentLabels } from './ChinaShipmentLabelPrint'
import { indexOutputItems, issuedShipmentBatches, outputPage, packingPage, shipmentBoxKey, shipmentPackKey, SHIPMENT_OUTPUT_PAGE_SIZE, SHIPMENT_PACKING_PAGE_SIZE, type ShipmentBoxRef, type ShipmentOutputModel, type ShipmentSdRange } from './china-shipment-output-boxes'
import './china-purchase-orders.css'
import './china-shipment-file-preview.css'

const allBrands: ChinaPurchaseBrand = { id: 'all', code: 'ALL', name: '전체 브랜드', tone: 'neutral' }
const emptyPack = { perBox: '', boxCount: '' }
const badNumberInput = 'invalid'
const maxSafeQuantity = BigInt(Number.MAX_SAFE_INTEGER)
const labelPhotoWaitMs = 3_000
type Pack = ShipmentPack
type Line = ShipmentDraftLine
type IssueLabelDetails = { factory?: ShipmentFactory; brandId?: string; imageUrl?: string; shipmentQuantity: string }
type IssuePhotoSource = { productId: string; representative?: string; legacyPhoto: boolean }
const packFields = [['perBox', '박스당 수량'], ['boxCount', '박스수']] as const

async function snapshotRepresentativePhoto(source: string, accountId: string, signal: AbortSignal) {
  const url = await resolveProductRepresentativeUrl(source, accountId)
  if (!url || signal.aborted) return undefined
  const response = await fetch(url, { signal })
  if (!response.ok) return undefined
  const image = await response.blob()
  return new Promise<string | undefined>(resolve => {
    const reader = new FileReader()
    reader.onloadend = () => resolve(validLabelImageUrl(reader.result) ? reader.result : undefined)
    reader.readAsDataURL(image)
  })
}

function positiveSafeInteger(value: string) {
  const number = Number(value)
  return /^\d+$/.test(value) && Number.isSafeInteger(number) && number > 0 ? number : null
}

function packTotals(pack: Pack) {
  const perBox = positiveSafeInteger(pack.perBox)
  const boxes = positiveSafeInteger(pack.boxCount)
  const allocated = perBox === null || boxes === null ? 0n : BigInt(perBox) * BigInt(boxes)
  const units = allocated > 0n && allocated <= maxSafeQuantity ? Number(allocated) : null
  return { perBox, boxes, units, allocated }
}

function additionalPacksFor({ additionalPacks, secondPack }: Line) {
  // Preserve the second row in open development tabs during a hot update.
  return additionalPacks ?? (secondPack ? [secondPack] : [])
}

function lineTotals(line: Line) {
  const packs = [line, ...additionalPacksFor(line)].map(pack => ({ pack, totals: packTotals(pack) }))
  let units = 0n
  let allocated = 0n
  let valid = true
  for (const { pack, totals } of packs) {
    allocated += totals.allocated
    if (totals.units !== null && totals.boxes !== null) {
      units += BigInt(totals.units)
    } else if (pack.perBox || pack.boxCount) {
      valid = false
    }
  }
  const quantity = positiveSafeInteger(line.quantity)
  const remaining = quantity === null ? null : BigInt(quantity) - units
  const complete = valid && remaining === 0n
  const unallocated = quantity === null ? null : BigInt(quantity) - allocated
  return { packs: packs.map(entry => {
    const { perBox, allocated: rowAllocation } = entry.totals
    if (unallocated === null || perBox === null) return { ...entry, recommendedBoxes: undefined }
    const available = unallocated + rowAllocation
    return { ...entry, recommendedBoxes: available > 0n ? available / BigInt(perBox) : 0n }
  }), remaining, complete }
}

function labelBatch(model: ShipmentOutputModel, detailsByLine: ReadonlyMap<string, IssueLabelDetails>) {
  if (model.boxCount > BigInt(SHIPMENT_LABEL_BATCH_LIMIT)) throw new Error('한 번에 1,000박스까지 발행할 수 있습니다.')
  const boxes: (ShipmentLabelItem & { lineId: string })[][] = []
  for (let page = 0n; page * SHIPMENT_OUTPUT_PAGE_SIZE < model.rowCount; page++) {
    for (const row of outputPage(model.segments, page)) {
      if (row.number === null) continue
      boxes.push(row.items.map(({ lineId, sku, name, perBox }) => {
        if (perBox === null) throw new Error('박스당 수량을 확인해 주세요.')
        return { lineId, sku, name, quantity: perBox, ...detailsByLine.get(lineId) }
      }))
    }
  }
  return boxes
}

function ProductPhoto({ sku, imageUrl }: { sku: string; imageUrl?: string }) {
  return <span className="shipment-file-product">
    <span className="shipment-file-thumbnail">
      {imageUrl ? <img src={imageUrl} alt="" width={20} height={20} /> : <ImageOff size={12} aria-hidden="true" />}
    </span>
    <span>{sku}</span>
  </span>
}

function ShipmentQuantityStatus({ remaining, complete }: { remaining: bigint | null; complete: boolean }) {
  const excess = remaining !== null && remaining < 0n
  return <div className="shipment-file-quantity-status">
    <span className="shipment-file-dot" data-complete={complete} role="img"
      aria-label={complete ? '입력 완료' : '수량 확인 필요'} />
    {remaining !== null && <span>
      {excess ? `초과 ${(-remaining).toLocaleString('ko-KR')}개`
        : remaining === 0n && !complete ? '수량 확인'
          : <><span className="sr-only">남은 수량 </span>{remaining.toLocaleString('ko-KR')}개</>}
    </span>}
  </div>
}

type SplitHighlight = { controlId: string; boxKey: string }
type SplitHighlightKind = 'pointer' | 'keyboard'

type PackingControls = {
  numberedPacks: ShipmentOutputModel['numberedPacks']
  selected: ReadonlyMap<string, ShipmentBoxRef>
  onSelect: (ref: ShipmentBoxRef, checked: boolean) => void
  onSplit: (members: readonly ShipmentBoxRef[]) => void
  highlightedBox?: string
  onSplitHighlight: (kind: SplitHighlightKind, controlId: string, boxKey?: string) => void
}

function ShipmentSdControls({ range, numberedPacks, selected, onSelect, onSplit, highlightedBox, onSplitHighlight }: PackingControls & { range: ShipmentSdRange }) {
  const [expanded, setExpanded] = useState(false)
  const [page, setPage] = useState(0n)
  const controlId = useId()
  const { first, last, members } = range
  const boxKey = members ? shipmentBoxKey(members[0]) : undefined
  const label = first === last ? `SD ${first}` : `SD ${first}~${last}`
  const lastPage = (last - first) / SHIPMENT_PACKING_PAGE_SIZE
  const currentPage = page > lastPage ? lastPage : page

  useEffect(() => {
    if (!boxKey) return
    return () => {
      onSplitHighlight('pointer', controlId)
      onSplitHighlight('keyboard', controlId)
    }
  }, [boxKey, controlId, onSplitHighlight])

  if (members) return <div className="shipment-file-sd-merged" data-highlighted={boxKey === highlightedBox}>
    <span title={label}>{label}</span>
    <Button type="button" variant="outline" className="shipment-file-sd-control" aria-label={`${label} 묶기 해제`} title="묶기 해제"
      onPointerEnter={event => {
        if (event.pointerType !== 'touch') onSplitHighlight('pointer', controlId, boxKey)
      }}
      onPointerLeave={() => onSplitHighlight('pointer', controlId)}
      onFocus={event => {
        if (event.currentTarget.matches(':focus-visible')) onSplitHighlight('keyboard', controlId, boxKey)
      }}
      onBlur={() => onSplitHighlight('keyboard', controlId)}
      onClick={event => {
        const cell = event.currentTarget.closest('td')
        onSplitHighlight('pointer', controlId)
        onSplitHighlight('keyboard', controlId)
        onSplit(members)
        requestAnimationFrame(() => cell?.querySelector<HTMLElement>('button, input')?.focus({ preventScroll: true }))
      }}><Unlink2 aria-hidden="true" /></Button>
  </div>

  const renderBox = ({ number, ref }: ReturnType<typeof packingPage>[number]) => <label key={shipmentBoxKey(ref)} className="shipment-file-sd-choice">
    <input type="checkbox" aria-label={`SD ${number} 선택`} checked={selected.has(shipmentBoxKey(ref))}
      onChange={event => onSelect(ref, event.currentTarget.checked)} />
    <span>SD {number.toString()}</span>
  </label>

  if (first === last) return packingPage(numberedPacks, range, 0n).map(renderBox)

  return <div className="shipment-file-sd-range">
    <Button type="button" variant="ghost" className="shipment-file-sd-control shipment-file-sd-link" aria-expanded={expanded}
      onClick={() => setExpanded(current => !current)}>{label}</Button>
    {expanded && <div className="shipment-file-sd-choices">
      {packingPage(numberedPacks, range, currentPage).map(renderBox)}
      {lastPage > 0n && <div className="shipment-file-sd-pagination">
        <Button type="button" variant="ghost" className="shipment-file-sd-control" aria-label="이전 박스" disabled={currentPage === 0n}
          onClick={() => setPage(currentPage - 1n)}><ChevronLeft aria-hidden="true" /></Button>
        <span aria-live="polite">{(currentPage + 1n).toString()} / {(lastPage + 1n).toString()}</span>
        <Button type="button" variant="ghost" className="shipment-file-sd-control" aria-label="다음 박스" disabled={currentPage === lastPage}
          onClick={() => setPage(currentPage + 1n)}><ChevronRight aria-hidden="true" /></Button>
      </div>}
    </div>}
  </div>
}

function ShipmentPackCells({ itemLabel, pack, units, recommendedBoxes, sdRanges, rowNumber, onEdit, onAdd, packing, onCommitBoxes }: {
  itemLabel: string
  pack: Pack
  units: number | null
  recommendedBoxes?: bigint
  sdRanges?: readonly ShipmentSdRange[]
  rowNumber: number
  onEdit: (field: keyof Pack, value: string) => void
  onAdd?: () => void
  packing: PackingControls
  onCommitBoxes: (value: string) => void
}) {
  const recommendationId = useId()
  const recommendation = pack.boxCount === '' ? recommendedBoxes?.toString() : undefined
  return <>
    {packFields.map(([field, label]) => <td key={field}>
      <Input type="number" min={1} step={1} inputMode="numeric" aria-label={`${itemLabel}${rowNumber > 1 ? ` ${rowNumber}행` : ''} ${label}`}
        className={field === 'boxCount' ? 'shipment-file-box-count-input' : undefined}
        placeholder={field === 'boxCount' ? recommendation : undefined}
        title={field === 'boxCount' ? recommendation : undefined}
        aria-describedby={field === 'boxCount' && recommendation ? recommendationId : undefined}
        autoFocus={rowNumber > 1 && field === 'perBox'} value={pack[field] === badNumberInput ? '' : pack[field]}
        onBlur={field === 'boxCount' ? event => onCommitBoxes(event.currentTarget.value) : undefined}
        onInput={event => {
          const input = event.currentTarget
          onEdit(field, input.validity.badInput ? badNumberInput : input.value)
        }} />
      {field === 'boxCount' && recommendation && <span id={recommendationId} className="sr-only">추천 박스수 {recommendation}</span>}
    </td>)}
    <td className="shipment-file-quantity-total">
      <div className="shipment-file-quantity-result">
        {units !== null && <strong>{formatPurchaseQuantity(units)}개</strong>}
        {onAdd && <Button type="button" variant="outline" className="shipment-file-add-pack"
          aria-label={`${itemLabel} 포장 수량 한 줄 추가`} title="포장 수량 한 줄 추가" onClick={onAdd}><Plus aria-hidden="true" /></Button>}
      </div>
    </td>
    <td className="shipment-file-sd">{sdRanges?.map(range => <ShipmentSdControls key={range.first.toString()} range={range} {...packing} />)}</td>
  </>
}

export function ChinaShipmentFilePreview({ shipmentRegion, shippedOn, createdOn, data, document, storageScope, factories }: {
  shipmentRegion: string
  shippedOn: string
  createdOn: string
  data: ChinaPurchaseData
  document: ShipmentDocument
  storageScope: ShipmentStorageScope
  factories: readonly ShipmentFactory[]
}) {
  useRenderWatch('ChinaShipmentFilePreview')
  const queryClient = useQueryClient()
  const active = useWorkspaceTabActivity()
  const [deliveryNoteOpen, setDeliveryNoteOpen] = useState(false)
  const [deliveryQuantities, setDeliveryQuantities] = useState(() => getShipmentDeliveryQuantities(document))
  const [manualUnitPrices, setManualUnitPrices] = useState(() => getShipmentManualUnitPrices(document))
  const deliveryNoteButtonId = useId()
  const restoreDeliveryFocus = useRef(false)
  useLayoutEffect(() => {
    if (!active || deliveryNoteOpen || !restoreDeliveryFocus.current) return
    restoreDeliveryFocus.current = false
    window.document.getElementById(deliveryNoteButtonId)?.focus({ preventScroll: true })
  }, [active, deliveryNoteButtonId, deliveryNoteOpen])
  const canFinishIssue = useRef(false)
  useLayoutEffect(() => {
    canFinishIssue.current = active
    return () => { canFinishIssue.current = false }
  }, [active])
  const [brand, setBrand] = useState('all')
  const [factoryFilter, setFactoryFilter] = useState('')
  const [search, setSearch] = useState('')
  const [currentDocument, setCurrentDocument] = useState(document)
  const [lines, setLines] = useState(document.draft.lines)
  const [merges, setMerges] = useState(document.draft.merges)
  const [busy, setBusy] = useState(false)
  const [printing, setPrinting] = useState(false)
  const [feedback, setFeedback] = useState<{ message: string; error?: boolean }>()
  const commitLock = useRef(false)
  const issueLock = useRef(false)
  const hasIssuedSummary = currentDocument.boxes.length > 0 || currentDocument.history.length > 0
  const [pointerHighlight, setPointerHighlight] = useState<SplitHighlight>()
  const [keyboardHighlight, setKeyboardHighlight] = useState<SplitHighlight>()
  const [selected, setSelected] = useState<ReadonlyMap<string, ShipmentBoxRef>>(() => new Map())
  const [outputMode, setOutputMode] = useState<ShipmentOutputMode | null>(null)
  const [issueLines, setIssueLines] = useState<ReadonlySet<string>>(() => new Set())
  const [issueFactoryIds, setIssueFactoryIds] = useState<Readonly<Record<string, string>>>({})
  const [manualName, setManualName] = useState<string | null>(null)
  const manualEntryCell = useRef<HTMLTableCellElement>(null)
  const brands = useMemo(() => new Map(data.brands.map(brand => [brand.id, brand])), [data.brands])
  const companyBrands = useChinaPurchaseBrands()
  const products = useMemo(() => new Map(data.products.map(product => [product.id, product])), [data.products])
  const issuedProducts = useMemo(() => {
    const byBrand = new Map<string, ChinaPurchaseProduct | null>()
    const byName = new Map<string, ChinaPurchaseProduct | null>()
    for (const product of data.products) {
      const brandKey = JSON.stringify([product.brandId, product.sku])
      const nameKey = JSON.stringify([product.sku, product.name])
      byBrand.set(brandKey, byBrand.has(brandKey) ? null : product)
      byName.set(nameKey, byName.has(nameKey) ? null : product)
    }
    return { byBrand, byName }
  }, [data.products])
  const issuedBatches = useMemo(() => issuedShipmentBatches(currentDocument), [currentDocument])
  const locked = busy || printing || Boolean(currentDocument.finalizedAt)
  const today = shipmentKoreaDate()
  const orders = useMemo(() => data.products.flatMap(product => {
    let remaining = 0
    let overdue = 0
    for (const round of product.rounds) {
      const quantity = purchaseOpenQuantity(round)
      remaining += quantity
      if (purchaseIsOverdue(round, today)) overdue += quantity
    }
    if (!remaining) return []
    return [{ product, remaining, overdue, isNew: product.rounds.some(round => round.number === 1 && round.source === 'planning') }]
  }), [data.products, today])
  const query = search.trim().toLocaleLowerCase()
  const visible = orders.filter(({ product }) => (brand === 'all' || product.brandId === brand)
    && (!factoryFilter || product.factoryIds?.includes(factoryFilter))
    && (!query || [product.sku, product.name].some(value => value.toLocaleLowerCase().includes(query))))
  const totals = useMemo(() => lines.flatMap(line => {
    const product = line.manualName === undefined ? products.get(line.catalogProductId ?? line.productId) : undefined
    const name = line.manualName ?? product?.name
    if (name === undefined) return []
    return [{ line, product, name, ...lineTotals(line) }]
  }), [lines, products])
  const catalogLines = useMemo(() => {
    const byCatalogId = new Map<string, Line[]>()
    for (const line of lines) {
      if (line.manualName !== undefined) continue
      const id = line.catalogProductId ?? line.productId
      const matches = byCatalogId.get(id)
      if (matches) matches.push(line)
      else byCatalogId.set(id, [line])
    }
    return byCatalogId
  }, [lines])
  const outputItems = useMemo(() => totals.map(({ line, product, name, packs, complete }) => ({
    id: line.productId, sku: product?.sku, name, ready: complete,
    packs: packs.map(({ totals: { boxes, perBox } }) => ({ boxes, perBox })),
  })), [totals])
  const previousSd = BigInt(currentDocument.boxes.length)
  const outputModel = useMemo(() => indexOutputItems(outputItems, merges, previousSd), [merges, outputItems, previousSd])
  const selectedBoxes = useMemo(() => new Map([...selected].filter(([, ref]) => outputModel.canSelect(ref))), [outputModel, selected])
  const canMerge = selectedBoxes.size >= 2
  const readyItems = totals.filter(item => item.complete)
  const eligibleIssueLines = new Set(readyItems.map(item => item.line.productId))
  const usesCatalog = active && outputMode === 'new'
    && readyItems.some(({ line, product }) => product && issueLines.has(line.productId))
  const { companyId, accountId } = storageScope
  const outboundCatalog = useChinaOutboundCatalog(companyId, accountId, usesCatalog)
  const outboundFactories = useChinaOutboundFactories(companyId, accountId, usesCatalog)
  const factoryQueryError = usesCatalog
    ? outboundCatalog.error ?? (outboundFactories.isError ? '생산공장 목록을 불러오지 못했습니다.' : undefined)
    : undefined
  const factoryQueryPending = usesCatalog && !factoryQueryError && (outboundCatalog.loading || outboundFactories.isPending)
  const catalogMatches = useMemo(() => purchaseCatalogMatches(data, outboundCatalog.data, true), [data, outboundCatalog.data])
  const realFactoriesById = useMemo(() => new Map(outboundFactories.data?.map(factory => [factory.id, factory])), [outboundFactories.data])
  const issueDetails = new Map<string, IssueLabelDetails>()
  const issueFactoryOptions = new Map<string, ShipmentFactory[]>()
  const issueFactoryMessages = new Map<string, string>()
  const issuePhotos = new Map<string, IssuePhotoSource>()
  let factoryRequired = false
  let factoryDirectoryMismatch = false
  for (const { line, product } of readyItems) {
    if (!issueLines.has(line.productId)) continue
    const details: IssueLabelDetails = { shipmentQuantity: BigInt(line.quantity).toString() }
    if (product) {
      details.brandId = product.brandId
      if (validLabelImageUrl(product.imageUrl)) details.imageUrl = product.imageUrl
    }
    if (product && usesCatalog && !factoryQueryError && !factoryQueryPending) {
      const matches = catalogMatches.get(product.id)
      const factoryIds = new Set(matches?.flatMap(match => match.factoryIds ?? []))
      const options = [...factoryIds].flatMap(id => {
        const factory = realFactoriesById.get(id)
        return factory ? [{ id: factory.id, name: factory.name }] : []
      })
      const factory = options.length === 1 ? options[0] : options.find(option => option.id === issueFactoryIds[line.productId])
      const match = matches?.length === 1 ? matches[0] : undefined
      const imageUrl = [match?.imageUrl, product.imageUrl].find(validLabelImageUrl)
      if (imageUrl) details.imageUrl = imageUrl
      const representative = productRepresentativeImageMarker(match?.representativeImagePath) ?? undefined
      if (match && (representative || (!imageUrl && match.photoAvailable))) {
        issuePhotos.set(line.productId, { productId: match.id, representative, legacyPhoto: Boolean(match.photoAvailable && !imageUrl) })
      }
      if (!matches) issueFactoryMessages.set(line.productId, 'ALL PRODUCT에서 일치하는 상품을 찾지 못했습니다. 예시 품목은 생산공장 없이 발행됩니다.')
      else if (factoryIds.size !== options.length) {
        issueFactoryMessages.set(line.productId, '등록된 생산공장을 확인하지 못했습니다. 다시 조회해 주세요.')
        factoryRequired = true
        factoryDirectoryMismatch = true
      } else if (!options.length) {
        issueFactoryMessages.set(line.productId, 'ALL PRODUCT에 이 상품의 생산공장을 등록해 주세요.')
        factoryRequired = true
      } else {
        issueFactoryOptions.set(line.productId, options)
        if (factory) details.factory = factory
        else factoryRequired = true
      }
    }
    issueDetails.set(line.productId, details)
  }
  const canPreviewDraft = !currentDocument.finalizedAt && totals.length > 0
  const issueLinks = useMemo(() => shipmentLineLinks(outputModel.validMerges), [outputModel.validMerges])
  const issueModel = useMemo(() => indexOutputItems(outputItems.filter(item => issueLines.has(item.id)), merges, previousSd),
    [merges, outputItems, issueLines, previousSd])
  const canIssue = Boolean(active && issueLines.size && [...issueLines].every(id => eligibleIssueLines.has(id))
    && !factoryQueryError && !factoryQueryPending && !factoryRequired
    && !currentDocument.pendingLabelChange && !locked && issueModel.boxCount > 0n && issueModel.boxCount <= BigInt(SHIPMENT_LABEL_BATCH_LIMIT)
    && previousSd + issueModel.boxCount <= maxSafeQuantity)

  function toggle(catalogProductId: string) {
    const existing = catalogLines.get(catalogProductId)
    if (existing) {
      if (existing.length === 1) removeLine(existing[0].productId)
      return
    }
    const productId = crypto.randomUUID()
    setLines(current => [...current, { productId, catalogProductId, quantity: '', ...emptyPack }])
  }

  function removeLine(productId: string) {
    setLines(current => current.filter(line => line.productId !== productId))
    removeBoxes(ref => ref.productId === productId)
  }

  function closeManualEntry() {
    setManualName(null)
    requestAnimationFrame(() => manualEntryCell.current?.querySelector<HTMLButtonElement>('[data-manual-entry-trigger]')?.focus())
  }

  function addManualLine() {
    const name = manualName?.trim()
    if (!name) return
    const productId = `manual:${crypto.randomUUID()}`
    setLines(current => [...current, { productId, manualName: name, quantity: '', ...emptyPack }])
    closeManualEntry()
  }

  function productSortKey(line: Line) {
    return line.manualName ?? products.get(line.catalogProductId ?? line.productId)?.sku ?? ''
  }

  function toggleIssueLine(lineId: string) {
    const linked = issueLinks.get(lineId) ?? [lineId]
    if ([...linked].some(id => !eligibleIssueLines.has(id))) return
    setIssueLines(current => {
      const next = new Set(current)
      linked.forEach(id => current.has(lineId) ? next.delete(id) : next.add(id))
      return next
    })
  }

  function retryIssueFactories() {
    void queryClient.refetchQueries({ queryKey: chinaOutboundPurchaseProductsKey(companyId, accountId), exact: true, type: 'active' })
    void outboundFactories.refetch()
  }

  async function persist(action: ShipmentDocumentAction, unitPrices: ShipmentManualUnitPrices = manualUnitPrices,
    quantities?: ShipmentDeliveryQuantities): Promise<ShipmentDocument | null> {
    if (commitLock.current) return null
    commitLock.current = true
    setBusy(true)
    setFeedback(undefined)
    try {
      const saved = await commitShipmentDocument(storageScope, {
        ...currentDocument, draft: { lines, merges: outputModel.validMerges, manualUnitPrices: unitPrices,
          deliveryQuantities: quantities ?? currentDocument.draft.deliveryQuantities },
      }, action)
      setCurrentDocument(saved)
      if (quantities || action.type === 'finalize') setDeliveryQuantities(getShipmentDeliveryQuantities(saved))
      setManualUnitPrices(getShipmentManualUnitPrices(saved))
      setLines(saved.draft.lines)
      setMerges(saved.draft.merges)
      setSelected(new Map())
      setFeedback({ message: action.type === 'issue' ? '라벨 발행을 저장했습니다.' : '납품서를 저장했습니다.' })
      return saved
    } catch (error) {
      setFeedback({ message: error instanceof Error ? error.message : '납품서를 저장하지 못했습니다. 다시 확인해 주세요.', error: true })
      return null
    } finally {
      commitLock.current = false
      setBusy(false)
    }
  }

  async function issueLabels() {
    if (!canIssue || commitLock.current || issueLock.current) return
    issueLock.current = true
    const existingIds = new Set(currentDocument.boxes.map(box => box.id))
    setPrinting(true)
    try {
      if (issuePhotos.size) {
        const available = new Map<string, string>()
        const controller = new AbortController()
        const photos = Promise.allSettled([...issuePhotos].map(async ([lineId, { productId, representative, legacyPhoto }]) => {
          const preferred = representative ? await snapshotRepresentativePhoto(representative, accountId, controller.signal).catch(() => undefined) : undefined
          if (controller.signal.aborted) return
          const imageUrl = preferred ?? (legacyPhoto ? await queryClient.fetchQuery({
            ...sharedReadPolicy, queryKey: chinaOutboundPurchasePhotoKey(companyId, accountId, productId),
            queryFn: ({ signal }) => getChinaOutboundPurchasePhoto(productId, signal),
          }) : undefined)
          if (controller.signal.aborted) return
          if (validLabelImageUrl(imageUrl)) available.set(lineId, imageUrl)
        }))
        let timer: ReturnType<typeof setTimeout> | undefined
        const deadline = new Promise<void>(resolve => { timer = setTimeout(resolve, labelPhotoWaitMs) })
        await Promise.race([photos, deadline])
        clearTimeout(timer)
        controller.abort()
        for (const [lineId, imageUrl] of available) {
          const details = issueDetails.get(lineId)
          if (details) issueDetails.set(lineId, { ...details, imageUrl })
        }
      }
      if (!canFinishIssue.current) return
      const saved = await persist({ type: 'issue', consumeLineIds: [...issueLines], boxes: labelBatch(issueModel, issueDetails) })
      if (!saved) return
      setOutputMode('issued')
      setIssueLines(new Set())
      setIssueFactoryIds({})
      await printShipmentLabels(saved, saved.boxes.filter(box => !existingIds.has(box.id)))
    } catch {
      setFeedback({ message: '인쇄를 열지 못했습니다. 발행 이력을 확인한 후 필요하면 재인쇄해 주세요.', error: true })
    } finally {
      issueLock.current = false
      setPrinting(false)
    }
  }

  function updateLine(productId: string, update: (line: Line) => Line) {
    setLines(current => current.map(line => line.productId === productId ? update(line) : line))
  }

  function editPack(productId: string, index: number, field: keyof Pack, value: string) {
    updateLine(productId, current => {
      if (index === 0) return { ...current, [field]: value }
      return { ...current, additionalPacks: additionalPacksFor(current).map((pack, packIndex) =>
        packIndex === index - 1 ? { ...pack, [field]: value } : pack) }
    })
  }

  function commitBoxCount(productId: string, packIndex: number, value: string) {
    const count = BigInt(positiveSafeInteger(value) ?? 0)
    removeBoxes(ref => ref.productId === productId && ref.packIndex === packIndex && ref.offset >= count)
  }

  function removeBoxes(shouldRemove: (ref: ShipmentBoxRef) => boolean) {
    setMerges(current => current.some(group => group.some(shouldRemove))
      ? current.map(group => group.filter(ref => !shouldRemove(ref))).filter(group => group.length >= 2) : current)
    setSelected(current => [...current.values()].some(shouldRemove)
      ? new Map([...current].filter(([, ref]) => !shouldRemove(ref))) : current)
  }

  function selectBox(ref: ShipmentBoxRef, checked: boolean) {
    setSelected(current => {
      const next = new Map(current)
      const key = shipmentBoxKey(ref)
      if (checked) next.set(key, ref)
      else next.delete(key)
      return next
    })
  }

  function mergeBoxes() {
    if (!canMerge) return
    setMerges([...outputModel.validMerges, [...selectedBoxes.values()]])
    setSelected(new Map())
  }

  const setSplitHighlight = useCallback((kind: SplitHighlightKind, controlId: string, boxKey?: string) => {
    const setter = kind === 'pointer' ? setPointerHighlight : setKeyboardHighlight
    setter(current => boxKey ? { controlId, boxKey } : current?.controlId === controlId ? undefined : current)
  }, [])

  const packing: PackingControls = {
    numberedPacks: outputModel.numberedPacks,
    selected: selectedBoxes,
    highlightedBox: (pointerHighlight ?? keyboardHighlight)?.boxKey,
    onSplitHighlight: setSplitHighlight,
    onSelect: selectBox,
    onSplit: members => {
      const key = shipmentBoxKey(members[0])
      setMerges(outputModel.validMerges.filter(group => !group.some(ref => shipmentBoxKey(ref) === key)))
    },
  }

  return <>
    <section className="china-po shipment-file-preview" aria-label="출고 파일 미리보기" hidden={deliveryNoteOpen}>
    <header className="shipment-file-header">
      <div className="china-po-brands" role="group" aria-label="브랜드">
        {[allBrands, ...data.brands].map(item => <Button key={item.id} type="button" variant="ghost" className="china-po-brand"
          data-tone={item.tone} aria-label={item.name} aria-pressed={brand === item.id} onClick={() => setBrand(item.id)}>
          <ChinaPurchaseBrandFace code={item.code} companyBrand={item.id === 'all' ? undefined : companyBrands.get(item.id)} />
        </Button>)}
      </div>
      <div className="shipment-file-heading">
        <h2 title={createdOn ? `작성일 ${purchaseShortDate(createdOn)}` : undefined}>
          납품서 No_ <time dateTime={shippedOn}>{purchaseShortDate(shippedOn)}</time> [{shipmentRegion}]
        </h2>
        <Button id={deliveryNoteButtonId} type="button" size="sm" variant="outline" onClick={() => setDeliveryNoteOpen(true)}>납품서 바로가기</Button>
      </div>
      <Button type="button" size="sm" className="shipment-file-save" disabled={locked} onClick={() => void persist({ type: 'save' })}>
        <Save aria-hidden="true" />{busy ? '저장 중' : '저장'}
      </Button>
    </header>
    {!outputMode && feedback && <p className="shipment-file-feedback" role={feedback.error ? 'alert' : 'status'}>{feedback.message}</p>}

    <div className="shipment-file-workspace">
      <fieldset className="shipment-file-catalog" disabled={locked} aria-label="출고 상품 선택">
        <div className="shipment-file-scroll" role="region" aria-label="상품 표 가로 스크롤" tabIndex={0}>
        <div className="shipment-file-catalog-sheet">
        <div className="shipment-file-tools shipment-file-catalog-tools">
          <label className="shipment-file-factory">생산공장 필터
            <Select value={factoryFilter} onChange={event => setFactoryFilter(event.currentTarget.value)}>
              <option value="">전체</option>
              {factories.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </Select>
          </label>
          <div className="shipment-file-search">
            <Search size={13} aria-hidden="true" />
            <Input type="search" aria-label="출고 상품 검색" placeholder="품번 · 상품명" value={search}
              onChange={event => setSearch(event.currentTarget.value)} />
          </div>
        </div>
          <table className="shipment-file-table shipment-file-catalog-table">
            <caption className="sr-only">출고 대상 상품</caption>
            <thead><tr>
              <th scope="col">BR</th><th scope="col"><span className="sr-only">신규발주</span></th><th scope="col">Photo</th>
              <th scope="col">Product</th><th scope="col"><span className="sr-only">담기</span></th>
              <th scope="col">남은수량</th><th scope="col">+60</th>
            </tr></thead>
            <tbody>{visible.map(({ product, remaining, overdue, isNew }) => <tr key={product.id}>
              <td><ChinaPurchaseBrandMark brand={brands.get(product.brandId)} companyBrand={companyBrands.get(product.brandId)} /></td>
              <td>{isNew && <span className="china-po-new" role="img" aria-label="신규발주">N</span>}</td>
              <th scope="row"><ProductPhoto sku={product.sku} imageUrl={product.imageUrl} /></th><td className="shipment-file-name">{product.name}</td>
              <td><input type="checkbox" checked={catalogLines.has(product.id)}
                disabled={(catalogLines.get(product.id)?.length ?? 0) > 1}
                title={(catalogLines.get(product.id)?.length ?? 0) > 1 ? '담은 상품에서 뺄 줄을 선택해 주세요.' : undefined}
                aria-label={`${product.sku} 담기`} onChange={() => toggle(product.id)} /></td>
              <td>{formatPurchaseQuantity(remaining)}</td>
              <td className="shipment-file-overdue">{overdue ? formatPurchaseQuantity(overdue) : ''}</td>
            </tr>)}
            {visible.length === 0 && <tr><td colSpan={7}>조건에 맞는 상품이 없습니다.</td></tr>}</tbody>
          </table>
        </div>
        </div>
      </fieldset>

      <section className="shipment-file-selected" aria-label="담은 상품과 박스 수량">
        <div className="shipment-file-scroll" role="region" aria-label="담은 상품 표 가로 스크롤" tabIndex={0}>
          <div className="shipment-file-lines-sheet">
        <div className="shipment-file-tools shipment-file-output-tools">
          <div className="shipment-file-output-actions">
          <Button type="button" size="sm" variant="outline" disabled={locked} onClick={() => setLines(current =>
            [...current].sort((left, right) => productSortKey(left).localeCompare(productSortKey(right), 'ko', { numeric: true })))}>
            <ArrowDownUp aria-hidden="true" />정렬
          </Button>
          <Button type="button" size="sm" variant="outline" disabled={busy || printing || (!canPreviewDraft && !hasIssuedSummary)} aria-haspopup="dialog" onClick={event => {
            event.currentTarget.focus({ preventScroll: true })
            setIssueLines(new Set())
            setIssueFactoryIds({})
            setOutputMode(canPreviewDraft && (eligibleIssueLines.size > 0 || !hasIssuedSummary) ? 'new' : 'issued')
          }}><FileDown aria-hidden="true" />출력파일 생성</Button>
            <div className="shipment-file-output-summary">
              <p className="shipment-file-preparing" title={`${outputItems.length} style ${outputModel.preparedBoxes} box 준비중`}><strong>{outputItems.length}</strong> style <strong>{outputModel.preparedBoxes.toString()}</strong> box <em>준비중</em></p>
              {outputModel.boxCount > 0n && <p className="shipment-file-physical-count" title={`총 ${outputModel.boxCount.toLocaleString('ko-KR')}박스`}>총 {outputModel.boxCount.toLocaleString('ko-KR')}박스</p>}
            </div>
            <span className="sr-only" aria-live="polite">{selectedBoxes.size}박스 선택</span>
          </div>
            <div className="shipment-file-sd-toolbar-controls">
              <Button type="button" size="sm" variant="outline" disabled={locked || !canMerge}
                onClick={mergeBoxes}>한 박스로 묶기</Button>
            </div>
          </div>
          <fieldset className="shipment-file-draft" disabled={locked} aria-label="박스 수량 편집">
          <table className="shipment-file-table shipment-file-lines">
            <caption className="sr-only">담은 상품과 박스 수량</caption>
            <thead><tr>
              <th scope="col"><span className="sr-only">삭제</span></th><th scope="col">BR</th>
              <th scope="col">Photo</th><th scope="col">Product</th><th scope="col" className="shipment-file-divider">납품수량</th>
              <th scope="col">/ BOX</th><th scope="col">BOX</th>
              <th scope="col">총수량</th><th scope="col" title="발행 전 예상 번호">SD</th><th scope="col">상태</th>
            </tr></thead>
            {issuedBatches.map(batch => <tbody key={batch.id} className="shipment-file-issued-group">
              <tr><th scope="rowgroup" colSpan={10} className="shipment-file-issued-batch">
                {batch.number}차 출력{batch.factory && ` · ${batch.factory.name}`}
              </th></tr>
              {batch.rows.map(row => {
                const product = row.brandId ? issuedProducts.byBrand.get(JSON.stringify([row.brandId, row.sku]))
                  : issuedProducts.byName.get(JSON.stringify([row.sku, row.name]))
                const issuedBrandId = row.brandId ?? product?.brandId
                const rowSpan = row.packs.length
                return <Fragment key={row.key}>
                  {row.packs.map((pack, index) => <tr key={pack.perBox.toString()} className="shipment-file-issued-row">
                    {index === 0 && <>
                      <td rowSpan={rowSpan}><Lock className="shipment-file-issued-lock" aria-hidden="true" /></td>
                      <td rowSpan={rowSpan}>{issuedBrandId && <ChinaPurchaseBrandMark brand={brands.get(issuedBrandId)} companyBrand={companyBrands.get(issuedBrandId)} />}</td>
                      <td rowSpan={rowSpan}>{row.sku && <ProductPhoto sku={row.sku} imageUrl={product?.imageUrl} />}</td>
                      <th scope="row" rowSpan={rowSpan} className="shipment-file-name">{row.name}</th>
                      <td rowSpan={rowSpan} className="shipment-file-divider">{row.quantity.toLocaleString('ko-KR')}</td>
                    </>}
                    <td>{pack.perBox.toLocaleString('ko-KR')}</td>
                    <td>{formatPurchaseQuantity(pack.boxCount)}</td>
                    <td>{pack.quantity.toLocaleString('ko-KR')}개</td>
                    <td className="shipment-file-sd" title={pack.sdLabel}>{pack.sdLabel}</td>
                    {index === 0 && <td rowSpan={rowSpan}>발행 완료</td>}
                  </tr>)}
                </Fragment>
              })}
            </tbody>)}
            <tbody>{totals.map(({ line, product, name, packs, remaining, complete }) => {
              const { productId } = line
              const itemLabel = product?.sku ?? name
              const rowSpan = packs.length
              const addPack = () => updateLine(productId, current => ({ ...current, additionalPacks: [...additionalPacksFor(current), emptyPack] }))
              const renderPack = ({ pack, totals: packingTotals, recommendedBoxes }: (typeof packs)[number], index: number) => <ShipmentPackCells
                itemLabel={itemLabel} pack={pack} units={packingTotals.units} recommendedBoxes={recommendedBoxes} rowNumber={index + 1}
                sdRanges={outputModel.rangesByPack.get(shipmentPackKey(productId, index))}
                packing={packing}
                onCommitBoxes={value => commitBoxCount(productId, index, value)}
                onEdit={(field, value) => editPack(productId, index, field, value)}
                onAdd={index === rowSpan - 1 ? addPack : undefined} />
              return <Fragment key={productId}>
                <tr>
                  <td rowSpan={rowSpan}><button type="button" aria-label={`${itemLabel} 빼기`}
                    onClick={() => removeLine(productId)}><Trash2 size={12} aria-hidden="true" /></button></td>
                  <td rowSpan={rowSpan}>{product && <ChinaPurchaseBrandMark brand={brands.get(product.brandId)} companyBrand={companyBrands.get(product.brandId)} />}</td>
                  {product ? <>
                    <th scope="row" rowSpan={rowSpan}><ProductPhoto sku={product.sku} imageUrl={product.imageUrl} /></th>
                    <td className="shipment-file-name" rowSpan={rowSpan}>{name}</td>
                  </> : <>
                    <td rowSpan={rowSpan} />
                    <th scope="row" className="shipment-file-name" rowSpan={rowSpan}>{name}</th>
                  </>}
                  <td className="shipment-file-divider" rowSpan={rowSpan}>
                    <Input type="number" min={1} step={1} inputMode="numeric" aria-label={`${itemLabel} 납품수량`} value={line.quantity}
                      onChange={event => {
                        const quantity = event.currentTarget.value
                        updateLine(productId, current => ({ ...current, quantity }))
                      }} />
                  </td>
                  {renderPack(packs[0], 0)}
                  <td rowSpan={rowSpan} className="shipment-file-status-cell">
                    <ShipmentQuantityStatus remaining={remaining} complete={complete} />
                  </td>
                </tr>
                {packs.slice(1).map((pack, index) => <tr key={index}>{renderPack(pack, index + 1)}</tr>)}
              </Fragment>
            })}
            {totals.length === 0 && <tr><td colSpan={4}>왼쪽 목록에서 상품을 담아 주세요.</td>
              <td className="shipment-file-divider" colSpan={6} /></tr>}</tbody>
            <tfoot><tr><td ref={manualEntryCell} colSpan={4}>
              {manualName === null
                ? <Button data-manual-entry-trigger type="button" size="sm" variant="outline" onClick={() => setManualName('')}>제품 직접등록</Button>
                : <form className="shipment-file-manual-entry" aria-label="제품 직접등록" onSubmit={event => {
                  event.preventDefault()
                  addManualLine()
                }} onKeyDown={event => {
                  if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
                  event.stopPropagation()
                  closeManualEntry()
                }}>
                  <Input aria-label="상품명" autoFocus required placeholder="상품명" value={manualName} onChange={event => setManualName(event.currentTarget.value)} />
                  <Button type="submit" size="sm" disabled={!manualName.trim()}>등록</Button>
                  <Button type="button" size="sm" variant="outline" onClick={closeManualEntry}>취소</Button>
                </form>}
            </td>
              <td className="shipment-file-divider" colSpan={6} /></tr></tfoot>
          </table>
          </fieldset>
          </div>
        </div>
        <p className="shipment-file-note">SD는 발행 전 예상 번호입니다.</p>
      </section>
    </div>
    {!deliveryNoteOpen && outputMode && <WorkspaceTabOverlay>
      <ChinaShipmentOutputPreviewDialog model={issueLines.size ? issueModel : outputModel} busy={busy || printing}
        mode={outputMode} onModeChange={setOutputMode} canPreviewDraft={canPreviewDraft}
        hasIssuedSummary={hasIssuedSummary} onClose={() => setOutputMode(null)}
        error={feedback?.error ? feedback.message : undefined}
        management={<ChinaShipmentIssuedBoxes document={currentDocument} hasDraft={lines.length > 0}
          busy={busy || printing} onAction={persist} />}
        controls={<div className="shipment-file-issue-controls">
          <fieldset disabled={locked || Boolean(currentDocument.pendingLabelChange)}>
            <legend>이번에 발행할 상품 선택</legend>
            {eligibleIssueLines.size === 0 && <p>납품수량과 포장수량이 맞는 상품을 먼저 입력해 주세요.</p>}
            {factoryQueryPending && <p role="status">상품별 생산공장을 확인하는 중입니다.</p>}
            {(factoryQueryError || factoryDirectoryMismatch) && <div className="shipment-file-issue-factory-error">
              {factoryQueryError && <p role="alert">{factoryQueryError}</p>}
              <Button type="button" size="sm" variant="outline" onClick={retryIssueFactories}
                disabled={outboundFactories.isFetching}>생산공장 다시 조회</Button>
            </div>}
            {readyItems.map(({ line, product, name }) => {
              const id = line.productId
              const itemLabel = product ? `${product.sku} · ${name}` : name
              const options = issueFactoryOptions.get(id)
              const message = issueFactoryMessages.get(id)
              const linked = [...(issueLinks.get(id) ?? [id])]
              const unavailable = linked.some(id => !eligibleIssueLines.has(id))
              return <div key={id} className="shipment-file-issue-item">
                <label>
                  <input type="checkbox" checked={issueLines.has(id)} disabled={unavailable}
                    onChange={() => toggleIssueLine(id)} />
                  <span>{itemLabel}{linked.length > 1 && (unavailable ? ' · 합포장 수량 확인 필요' : ' · 합포장 상품 함께 선택')}</span>
                </label>
                {options?.length === 1 && <p className="shipment-file-issue-factory">생산공장 · {options[0].name}</p>}
                {options && options.length > 1 && <Select className="shipment-file-issue-factory"
                  aria-label={`${itemLabel} 생산공장`} value={issueDetails.get(id)?.factory?.id ?? ''}
                  onChange={event => {
                    const next = event.currentTarget.value
                    setIssueFactoryIds(current => ({ ...current, [id]: next }))
                  }}>
                  <option value="">생산공장 선택</option>
                  {options.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
                </Select>}
                {message && <p className="shipment-file-issue-factory">{message}</p>}
              </div>
            })}
          </fieldset>
        </div>} footer={<div className="shipment-file-issue-footer">
          {currentDocument.pendingLabelChange && <p>교체한 라벨을 확인한 뒤 발행할 수 있습니다.</p>}
          {issueModel.boxCount > BigInt(SHIPMENT_LABEL_BATCH_LIMIT) && <p>한 번에 {formatPurchaseQuantity(SHIPMENT_LABEL_BATCH_LIMIT)}박스까지 발행할 수 있습니다.</p>}
          {issueModel.boxCount > 0n && <p>발행 번호 <strong>SD-{previousSd + 1n}{issueModel.boxCount > 1n ? ` ~ SD-${previousSd + issueModel.boxCount}` : ''}</strong></p>}
          <Button type="button" size="sm" disabled={!canIssue} onClick={() => void issueLabels()}>
            {busy || printing ? '발행 중' : '라벨 발행 및 인쇄'}
          </Button>
        </div>} />
    </WorkspaceTabOverlay>}
    </section>
    {deliveryNoteOpen && <ChinaShipmentDeliveryNote shipmentRegion={shipmentRegion} shippedOn={shippedOn} brands={data.brands}
      summary={summarizeShipmentDelivery({ document: { boxes: currentDocument.boxes, history: currentDocument.history, draft: { lines, merges } }, data, outputItems, outputModel })}
      initialDeliveryQuantities={deliveryQuantities}
      initialManualUnitPrices={manualUnitPrices} canEditManualPrices={!currentDocument.finalizedAt} saving={busy || printing}
      saveFeedback={feedback} onSaveManualPrices={(prices, quantities) => { void persist({ type: 'save' }, prices, quantities) }}
      onBack={(quantities, prices) => {
        setDeliveryQuantities(quantities)
        setManualUnitPrices(prices)
        restoreDeliveryFocus.current = true
        setDeliveryNoteOpen(false)
      }} />}
  </>
}
