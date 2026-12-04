import { Fragment, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { ArrowDownUp, ChevronLeft, ChevronRight, FileDown, ImageOff, Lock, Plus, Save, Search, Trash2, Unlink2 } from 'lucide-react'
import { WorkspaceTabOverlay } from '@/components/layout/workspace-tab-overlay'
import { Button } from '@/components/ui/button'
import { Input, Select } from '@/components/ui/input'
import { formatPurchaseQuantity, purchaseIsOverdue, purchaseOpenQuantity, purchaseShortDate, type ChinaPurchaseBrand, type ChinaPurchaseData } from './china-purchase-model'
import { purchasePreviewDate } from './china-purchase-preview-state'
import { ChinaShipmentOutputPreviewDialog, type ShipmentOutputMode } from './ChinaShipmentOutputPreviewDialog'
import { ChinaShipmentIssuedBoxes } from './ChinaShipmentIssuedBoxes'
import { commitShipmentDocument } from './china-shipment-document-storage'
import { SHIPMENT_LABEL_BATCH_LIMIT, type ShipmentDocument, type ShipmentDocumentAction, type ShipmentDraftLine, type ShipmentFactory, type ShipmentLabelItem, type ShipmentPack, type ShipmentStorageScope } from './china-shipment-documents'
import { printShipmentLabels } from './ChinaShipmentLabelPrint'
import { indexOutputItems, issuedShipmentBatches, outputPage, packingPage, shipmentBoxKey, shipmentPackKey, SHIPMENT_OUTPUT_PAGE_SIZE, SHIPMENT_PACKING_PAGE_SIZE, type ShipmentBoxMerges, type ShipmentBoxRef, type ShipmentOutputModel, type ShipmentSdRange } from './china-shipment-output-boxes'
import './china-purchase-orders.css'
import './china-shipment-file-preview.css'

const allBrands: ChinaPurchaseBrand = { id: 'all', code: 'ALL', name: '전체 브랜드', tone: 'neutral' }
const emptyPack = { perBox: '', boxCount: '' }
const badNumberInput = 'invalid'
const maxSafeQuantity = BigInt(Number.MAX_SAFE_INTEGER)
type Pack = ShipmentPack
type Line = ShipmentDraftLine
const packFields = [['perBox', '박스당 수량'], ['boxCount', '박스수']] as const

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

function shipmentLineLinks(merges: ShipmentBoxMerges) {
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

function labelBatch(model: ShipmentOutputModel) {
  if (model.boxCount > BigInt(SHIPMENT_LABEL_BATCH_LIMIT)) throw new Error('한 번에 1,000박스까지 발행할 수 있습니다.')
  const boxes: (ShipmentLabelItem & { lineId: string })[][] = []
  for (let page = 0n; page * SHIPMENT_OUTPUT_PAGE_SIZE < model.rowCount; page++) {
    for (const row of outputPage(model.segments, page)) {
      if (row.number === null) continue
      boxes.push(row.items.map(({ lineId, sku, name, perBox }) => {
        if (perBox === null) throw new Error('박스당 수량을 확인해 주세요.')
        return { lineId, sku, name, quantity: perBox }
      }))
    }
  }
  return boxes
}

function BrandMark({ brand }: { brand?: ChinaPurchaseBrand }) {
  return <span className="china-po-mark" data-tone={brand?.tone ?? 'neutral'} title={brand?.name}>{brand?.code ?? '—'}</span>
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
  const [brand, setBrand] = useState('all')
  const [factory, setFactory] = useState('')
  const [search, setSearch] = useState('')
  const [currentDocument, setCurrentDocument] = useState(document)
  const [lines, setLines] = useState(document.draft.lines)
  const [merges, setMerges] = useState(document.draft.merges)
  const [busy, setBusy] = useState(false)
  const [printing, setPrinting] = useState(false)
  const [feedback, setFeedback] = useState<{ message: string; error?: boolean }>()
  const commitLock = useRef(false)
  const hasIssuedSummary = currentDocument.boxes.length > 0 || currentDocument.history.length > 0
  const [pointerHighlight, setPointerHighlight] = useState<SplitHighlight>()
  const [keyboardHighlight, setKeyboardHighlight] = useState<SplitHighlight>()
  const [selected, setSelected] = useState<ReadonlyMap<string, ShipmentBoxRef>>(() => new Map())
  const [outputMode, setOutputMode] = useState<ShipmentOutputMode | null>(null)
  const [issueLines, setIssueLines] = useState<ReadonlySet<string>>(() => new Set())
  const [manualName, setManualName] = useState<string | null>(null)
  const manualEntryCell = useRef<HTMLTableCellElement>(null)
  const brands = useMemo(() => new Map(data.brands.map(brand => [brand.id, brand])), [data.brands])
  const products = useMemo(() => new Map(data.products.map(product => [product.id, product])), [data.products])
  const productsByNameAndSku = useMemo(() => new Map(data.products.map(product => [JSON.stringify([product.sku, product.name]), product])), [data.products])
  const issuedBatches = useMemo(() => issuedShipmentBatches(currentDocument), [currentDocument])
  const activeFactory = factories.find(candidate => candidate.id === factory)
  const locked = busy || printing || Boolean(currentDocument.finalizedAt)
  const orders = useMemo(() => data.products.flatMap(product => {
    let remaining = 0
    let overdue = 0
    for (const round of product.rounds) {
      const quantity = purchaseOpenQuantity(round)
      remaining += quantity
      if (purchaseIsOverdue(round, purchasePreviewDate)) overdue += quantity
    }
    if (!remaining) return []
    return [{ product, remaining, overdue, isNew: product.rounds.some(round => round.number === 1 && round.source === 'planning') }]
  }), [data.products])
  const query = search.trim().toLocaleLowerCase()
  const visible = orders.filter(({ product }) => (brand === 'all' || product.brandId === brand)
    && (!factory || product.factoryIds?.includes(factory))
    && (!query || [product.sku, product.name].some(value => value.toLocaleLowerCase().includes(query))))
  const totals = useMemo(() => lines.flatMap(line => {
    const product = line.manualName === undefined ? products.get(line.catalogProductId ?? line.productId) : undefined
    const name = line.manualName ?? product?.name
    if (name === undefined) return []
    return [{ line, product, name, ...lineTotals(line) }]
  }), [lines, products])
  const draftMerges = useMemo(() => {
    const assignments = new Map(lines.map(line => [line.productId, line.factory?.id]))
    return merges.filter(group => {
      const first = assignments.get(group[0]?.productId)
      return first && group.every(ref => assignments.get(ref.productId) === first)
    })
  }, [lines, merges])
  const outputItems = useMemo(() => totals.map(({ line, product, name, packs, complete }) => ({
    id: line.productId, sku: product?.sku, name, ready: complete,
    packs: packs.map(({ totals: { boxes, perBox } }) => ({ boxes, perBox })),
  })), [totals])
  const previousSd = BigInt(currentDocument.boxes.length)
  const factoryItems = useMemo(() => {
    if (!activeFactory) return outputItems
    const ids = new Set(lines.filter(line => line.factory?.id === activeFactory.id).map(line => line.productId))
    return outputItems.filter(item => ids.has(item.id))
  }, [activeFactory, lines, outputItems])
  const outputModel = useMemo(() => indexOutputItems(factoryItems, draftMerges, previousSd), [draftMerges, factoryItems, previousSd])
  const fullDraft = useMemo(() => activeFactory ? indexOutputItems(outputItems, draftMerges) : outputModel,
    [activeFactory, draftMerges, outputItems, outputModel])
  const selectedBoxes = useMemo(() => new Map([...selected].filter(([, ref]) => outputModel.canSelect(ref))), [outputModel, selected])
  const assignments = useMemo(() => new Map(lines.map(line => [line.productId, line.factory?.id])), [lines])
  const selectedFactories = new Set([...selectedBoxes.values()].map(ref => assignments.get(ref.productId)))
  const canMerge = selectedBoxes.size >= 2 && selectedFactories.size === 1 && !selectedFactories.has(undefined)
  const eligibleIssueLines = new Set(activeFactory ? factoryItems.filter(item => item.ready).map(item => item.id) : [])
  const canPreviewDraft = !currentDocument.finalizedAt && totals.length > 0
  const issueLinks = useMemo(() => shipmentLineLinks(outputModel.validMerges), [outputModel.validMerges])
  const issueModel = useMemo(() => indexOutputItems(factoryItems.filter(item => issueLines.has(item.id)), draftMerges, previousSd),
    [draftMerges, factoryItems, issueLines, previousSd])
  const canIssue = Boolean(activeFactory && issueLines.size && [...issueLines].every(id => eligibleIssueLines.has(id))
    && !currentDocument.pendingLabelChange && !locked && issueModel.boxCount > 0n && issueModel.boxCount <= BigInt(SHIPMENT_LABEL_BATCH_LIMIT)
    && previousSd + issueModel.boxCount <= maxSafeQuantity)

  function factoryOptions(catalogProductId?: string) {
    const allowed = catalogProductId ? products.get(catalogProductId)?.factoryIds : undefined
    return allowed?.length ? factories.filter(candidate => allowed.includes(candidate.id)) : factories
  }

  function catalogLine(catalogProductId: string) {
    return lines.find(line => !line.manualName && (line.catalogProductId ?? line.productId) === catalogProductId
      && (!activeFactory || line.factory?.id === activeFactory.id))
  }

  function toggle(catalogProductId: string) {
    const existing = catalogLine(catalogProductId)
    if (existing) return removeLine(existing.productId)
    const candidates = factoryOptions(catalogProductId)
    const assigned = activeFactory ? candidates.find(candidate => candidate.id === activeFactory.id)
      : candidates.length === 1 ? candidates[0] : undefined
    const productId = crypto.randomUUID()
    setLines(current => [...current, { productId, catalogProductId, quantity: '', factory: assigned, ...emptyPack }])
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
    setLines(current => [...current, { productId, manualName: name, quantity: '', factory: activeFactory, ...emptyPack }])
    closeManualEntry()
  }

  function productSortKey(line: Line) {
    return line.manualName ?? products.get(line.catalogProductId ?? line.productId)?.sku ?? ''
  }

  function assignFactory(line: Line, nextId: string) {
    if (line.factory?.id === nextId) return
    const catalogId = line.manualName ? undefined : line.catalogProductId ?? line.productId
    const next = factoryOptions(catalogId).find(candidate => candidate.id === nextId)
    if (catalogId && next && lines.some(item => item.productId !== line.productId && !item.manualName
      && (item.catalogProductId ?? item.productId) === catalogId && item.factory?.id === next.id)) {
      setFeedback({ message: '같은 상품이 이미 이 공장에 배정되어 있습니다.', error: true })
      return
    }
    setFeedback(undefined)
    updateLine(line.productId, current => ({ ...current, factory: next }))
    removeBoxes(ref => ref.productId === line.productId)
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

  async function persist(action: ShipmentDocumentAction): Promise<ShipmentDocument | null> {
    if (commitLock.current) return null
    commitLock.current = true
    setBusy(true)
    setFeedback(undefined)
    try {
      const saved = await commitShipmentDocument(storageScope, { ...currentDocument, draft: { lines, merges: fullDraft.validMerges } }, action)
      setCurrentDocument(saved)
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
    if (!canIssue || !activeFactory || commitLock.current) return
    const existingIds = new Set(currentDocument.boxes.map(box => box.id))
    setPrinting(true)
    try {
      const saved = await persist({ type: 'issue', factory: activeFactory, consumeLineIds: [...issueLines], boxes: labelBatch(issueModel) })
      if (!saved) return
      setOutputMode('issued')
      setIssueLines(new Set())
      await printShipmentLabels(saved, saved.boxes.filter(box => !existingIds.has(box.id)))
    } catch {
      setFeedback({ message: '인쇄를 열지 못했습니다. 발행 이력을 확인한 후 필요하면 재인쇄해 주세요.', error: true })
    } finally {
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
    setMerges([...fullDraft.validMerges, [...selectedBoxes.values()]])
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
      setMerges(fullDraft.validMerges.filter(group => !group.some(ref => shipmentBoxKey(ref) === key)))
    },
  }

  return <section className="china-po shipment-file-preview" aria-label="출고 파일 미리보기">
    <header className="shipment-file-header">
      <div className="china-po-brands" role="group" aria-label="브랜드">
        {[allBrands, ...data.brands].map(item => <Button key={item.id} type="button" variant="ghost" className="china-po-brand"
          data-tone={item.tone} aria-label={item.name} aria-pressed={brand === item.id} onClick={() => setBrand(item.id)}>{item.code}</Button>)}
      </div>
      <div className="shipment-file-heading">
        <h2 title={createdOn ? `작성일 ${purchaseShortDate(createdOn)}` : undefined}>
          납품서 No_ <time dateTime={shippedOn}>{purchaseShortDate(shippedOn)}</time> [{shipmentRegion}]
        </h2>
        <Button type="button" size="sm" variant="outline" disabled>납품서 바로가기</Button>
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
          <label className="shipment-file-factory">생산공장 선택
            <Select value={factory} onChange={event => {
              setFactory(event.currentTarget.value)
              setSelected(new Map())
            }}>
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
              <td><BrandMark brand={brands.get(product.brandId)} /></td>
              <td>{isNew && <span className="china-po-new" role="img" aria-label="신규발주">N</span>}</td>
              <th scope="row"><ProductPhoto sku={product.sku} imageUrl={product.imageUrl} /></th><td className="shipment-file-name">{product.name}</td>
              <td><input type="checkbox" checked={Boolean(catalogLine(product.id))}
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
            setOutputMode(canPreviewDraft && (eligibleIssueLines.size > 0 || !hasIssuedSummary) ? 'new' : 'issued')
          }}><FileDown aria-hidden="true" />출력파일 생성</Button>
            <div className="shipment-file-output-summary">
              <p className="shipment-file-preparing" title={`${factoryItems.length} style ${outputModel.preparedBoxes} box 준비중`}><strong>{factoryItems.length}</strong> style <strong>{outputModel.preparedBoxes.toString()}</strong> box <em>준비중</em></p>
              {outputModel.boxCount > 0n && <p className="shipment-file-physical-count" title={`총 ${outputModel.boxCount.toLocaleString('ko-KR')}박스`}>총 {outputModel.boxCount.toLocaleString('ko-KR')}박스</p>}
            </div>
            <span className="sr-only" aria-live="polite">{selectedBoxes.size}박스 선택</span>
          </div>
            <div className="shipment-file-sd-toolbar-controls">
              <Button type="button" size="sm" variant="outline" disabled={locked || !canMerge} title="같은 생산공장에 배정된 박스만 묶을 수 있습니다."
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
            <tbody>{issuedBatches.flatMap(batch => batch.rows.map((row, index) => {
              const product = productsByNameAndSku.get(row.key)
              const quantity = row.quantity.toLocaleString('ko-KR')
              return <tr key={JSON.stringify([batch.id, row.key])} className="shipment-file-issued-row" data-batch-start={index === 0}>
                <td><Lock className="shipment-file-issued-lock" aria-hidden="true" /></td>
                <td>{product && <BrandMark brand={brands.get(product.brandId)} />}</td>
                <td>{row.sku && <ProductPhoto sku={row.sku} imageUrl={product?.imageUrl} />}</td>
                <th scope="row" className="shipment-file-name">
                  {index === 0 && <span className="shipment-file-issued-batch">{batch.number}차 출력{batch.factory && ` · ${batch.factory.name}`}</span>}
                  {row.name}
                </th>
                <td className="shipment-file-divider">{quantity}</td>
                <td>{row.perBox?.toLocaleString('ko-KR') ?? '혼합'}</td>
                <td>{formatPurchaseQuantity(row.boxCount)}</td>
                <td>{quantity}개</td>
                <td className="shipment-file-sd" title={row.sdLabel}>{row.sdLabel}</td>
                <td>발행 완료</td>
              </tr>
            }))}{totals.map(({ line, product, name, packs, remaining, complete }) => {
              const { productId } = line
              const itemLabel = product?.sku ?? name
              const options = factoryOptions(line.manualName ? undefined : line.catalogProductId ?? line.productId)
              const factoryControl = <Select className="shipment-file-line-factory" aria-label={`${itemLabel} 생산공장`}
                value={line.factory?.id ?? ''} onChange={event => assignFactory(line, event.currentTarget.value)}>
                <option value="">공장 미배정</option>
                {line.factory && !options.some(option => option.id === line.factory?.id) && <option value={line.factory.id} disabled>{line.factory.name}</option>}
                {options.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
              </Select>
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
                  <td rowSpan={rowSpan}>{product && <BrandMark brand={brands.get(product.brandId)} />}</td>
                  {product ? <>
                    <th scope="row" rowSpan={rowSpan}><ProductPhoto sku={product.sku} imageUrl={product.imageUrl} /></th>
                    <td className="shipment-file-name" rowSpan={rowSpan}>{name}{factoryControl}</td>
                  </> : <>
                    <td rowSpan={rowSpan} />
                    <th scope="row" className="shipment-file-name" rowSpan={rowSpan}>{name}{factoryControl}</th>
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
    {outputMode && <WorkspaceTabOverlay>
      <ChinaShipmentOutputPreviewDialog model={issueLines.size ? issueModel : outputModel} busy={busy || printing}
        mode={outputMode} onModeChange={setOutputMode} canPreviewDraft={canPreviewDraft}
        hasIssuedSummary={hasIssuedSummary} onClose={() => setOutputMode(null)}
        error={feedback?.error ? feedback.message : undefined}
        management={<ChinaShipmentIssuedBoxes document={currentDocument} hasDraft={lines.length > 0}
          busy={busy || printing} onAction={persist} />}
        controls={<div className="shipment-file-issue-controls">
          {activeFactory ? <fieldset disabled={locked || Boolean(currentDocument.pendingLabelChange)}>
            <legend>{activeFactory.name} · 이번에 발행할 상품 선택</legend>
            {eligibleIssueLines.size === 0 && <p>납품수량과 포장수량이 맞는 상품을 먼저 입력해 주세요.</p>}
            {factoryItems.filter(item => item.ready).map(item => {
              const linked = [...(issueLinks.get(item.id) ?? [item.id])]
              const unavailable = linked.some(id => !eligibleIssueLines.has(id))
              return <label key={item.id}>
                <input type="checkbox" checked={issueLines.has(item.id)} disabled={unavailable}
                  onChange={() => toggleIssueLine(item.id)} />
                <span>{item.sku && `${item.sku} · `}{item.name}{linked.length > 1 && (unavailable ? ' · 합포장 수량 확인 필요' : ' · 합포장 상품 함께 선택')}</span>
              </label>
            })}
          </fieldset> : <p>발행하려면 생산공장을 선택해 주세요.</p>}
        </div>} footer={<div className="shipment-file-issue-footer">
          {currentDocument.pendingLabelChange && <p>교체한 라벨을 확인한 뒤 발행할 수 있습니다.</p>}
          {issueModel.boxCount > BigInt(SHIPMENT_LABEL_BATCH_LIMIT) && <p>한 번에 {formatPurchaseQuantity(SHIPMENT_LABEL_BATCH_LIMIT)}박스까지 발행할 수 있습니다.</p>}
          {issueModel.boxCount > 0n && <p>발행 번호 <strong>SD-{previousSd + 1n}{issueModel.boxCount > 1n ? ` ~ SD-${previousSd + issueModel.boxCount}` : ''}</strong></p>}
          <Button type="button" size="sm" disabled={!canIssue} onClick={() => void issueLabels()}>
            {busy ? '발행 중' : '라벨 발행 및 인쇄'}
          </Button>
        </div>} />
    </WorkspaceTabOverlay>}
  </section>
}
