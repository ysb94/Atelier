import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Download,
  Loader2,
  Package,
  Printer,
  RefreshCw,
  Warehouse,
  X,
} from 'lucide-react'
import { WorkspaceTabOverlay } from '@/components/layout/workspace-tab-overlay'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { CargoColumnOrderControl } from '@/features/logistics/CargoColumnOrderControl'
import {
  CARGO_LINE_LIST_COLUMNS,
  CARGO_WAREHOUSE_LINE_LIST_COLUMNS,
  CARGO_WAREHOUSE_PREVIEW_COLUMNS,
} from '@/features/logistics/cargo-line-list-columns'
import type { CargoLineListColumnKey } from '@/features/logistics/cargo-line-list-columns'
import {
  LogisticsProductPhoto,
  type LogisticsProductPhotoMatch,
  useLogisticsProductPhotos,
} from '@/features/logistics/logistics-product-photo'
import {
  getActiveWarehouseInventorySet,
  getCargoInboundTidyRows,
  listWarehouseLatestReceivedStockPositions,
  listWarehouseTidyPreviewStockPositions,
  refreshCargoInboundTidyRequestNotes,
  type CargoInboundTidyRow,
} from '@/lib/api'
import type {
  CargoInboundLineDraft,
  CargoInboundStage,
} from '@/lib/cargo/inbound'
import {
  cargoLineHasContent,
  formatCargoWarehouseNote,
  hasSavedCargoRequestNote,
  parseUnloadBoxCount,
  queueUnloadSplitRows,
  splitUnloadStackRows,
} from '@/lib/cargo/inbound'
import {
  formatCargoLineListCells,
  parseCargoLineListInteger,
  storedRowToCargoLineListValues,
  type CargoLineListCells,
  type CargoLineListValues,
} from '@/lib/cargo/line-list'
import {
  assignUnloadStowLabels,
  compareUnloadStowLabel,
  compareUnloadStyleNo,
} from '@/lib/cargo/unload-stow'
import {
  buildCargoLineListPrintLayout,
  CARGO_LINE_LIST_PRINT_LINE_HEIGHT,
  CARGO_LINE_LIST_PRINT_META_PT,
  CARGO_LINE_LIST_PRINT_TITLE_PT,
  formatCargoLineListPrintOptionLabel,
  resolveCargoLineListPrintOrientation,
  type CargoLineListPrintLayout,
} from '@/lib/cargo/line-list-print'
import { resolveWarehouseTidyShippedOn } from '@/lib/cargo/warehouse-tidy'
import { buildWarehouseTidyPreviewRows } from '@/lib/cargo/warehouse-tidy-preview'
import { useRenderWatch } from '@/lib/diagnostics'
import { normalizeStyleNo } from '@/lib/import/transform'
import { listWarehousePopularProductLabels } from '@/lib/supabase/warehouse-popular-product-labels'
import { cn, emptyList, formatNumber } from '@/lib/utils'
import { createLatestReceivedStockLookup } from '@/lib/warehouse/stock'
import { warehouseProductNameKey } from '@/lib/warehouse/fixed-location-styles'

export type CargoLineListPurpose = 'unload' | 'warehouse'

type CargoUnloadListDialogProps = {
  title: string
  brandId: string
  brandName: string
  shippedAt: string
  lines: CargoInboundLineDraft[]
  purpose?: CargoLineListPurpose
  shipmentId?: string
  stage?: CargoInboundStage
  tidySavedAt?: string | null
  incomingOnlyPreview?: boolean
  onSaveRows?: (rows: readonly CargoLineListValues[]) => Promise<void>
  onClose: () => void
}

type CargoListDisplayRow = {
  key: string
  values: CargoLineListValues
  cells: CargoLineListCells
}

type PrintOrientation = 'auto' | 'portrait' | 'landscape'

type CargoListSort = { key: CargoLineListColumnKey; direction: 'asc' | 'desc' }
const cargoListCollator = new Intl.Collator('ko-KR', { numeric: true, sensitivity: 'base' })

function cargoListSortValue(row: CargoListDisplayRow, key: CargoLineListColumnKey) {
  switch (key) {
    case 'qty': return row.values.quantity
    case 'perBox': return row.values.unitsPerBox
    case 'boxes': return row.values.boxCount
    case 'latestBoxes': return row.values.latestBoxCount
    // 사진은 모델명으로 연결하므로 같은 모델명 순서로 정렬한다.
    case 'photo': return row.cells.styleNo
    default: return row.cells[key].trim()
  }
}

function compareCargoListRows(left: CargoListDisplayRow, right: CargoListDisplayRow, sort: CargoListSort) {
  const a = cargoListSortValue(left, sort.key)
  const b = cargoListSortValue(right, sort.key)
  const aEmpty = a == null || a === ''
  const bEmpty = b == null || b === ''
  if (aEmpty || bEmpty) return aEmpty === bEmpty ? 0 : aEmpty ? 1 : -1
  const compared = typeof a === 'number' && typeof b === 'number'
    ? a - b
    : sort.key === 'stow'
      ? compareUnloadStowLabel(String(a), String(b))
      : sort.key === 'styleNo' || sort.key === 'photo'
        ? compareUnloadStyleNo(String(a), String(b))
        : cargoListCollator.compare(String(a), String(b))
  return sort.direction === 'asc' ? compared : -compared
}

const PURPOSE_COPY = {
  unload: {
    label: '하차용',
    closeLabel: '하차용 목록 닫기',
    titleId: 'cargo-unload-list-title',
    printClass: 'printing-cargo-unload-list',
    printStyleId: 'cargo-unload-list-print-style',
    printNodeClass: 'cargo-unload-list-print',
    printOrientationId: 'cargo-unload-print-orientation',
    watchName: 'CargoUnloadListDialog',
    queryKey: 'cargo-inbound-unload-stock',
  },
  warehouse: {
    label: '창고정리용',
    closeLabel: '창고정리용 목록 닫기',
    titleId: 'cargo-warehouse-tidy-title',
    printClass: 'printing-cargo-warehouse-tidy',
    printStyleId: 'cargo-warehouse-tidy-print-style',
    printNodeClass: 'cargo-warehouse-tidy-print',
    printOrientationId: 'cargo-warehouse-tidy-print-orientation',
    watchName: 'CargoWarehouseTidyDialog',
    queryKey: 'cargo-inbound-warehouse-tidy-stock',
  },
} as const

function formatTidySavedAt(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return new Intl.DateTimeFormat('ko-KR', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date)
}

function listCell(row: CargoListDisplayRow, key: CargoLineListColumnKey) {
  if (key === 'photo') return ''
  return row.cells[key]
}

async function waitForCargoPrintPhotos(root: HTMLElement, maxWaitMs = 15_000) {
  const deadline = performance.now() + maxWaitMs
  // Give failed images time to render the next source or the placeholder.
  let readyChecks = 0
  while (root.isConnected && performance.now() < deadline && readyChecks < 2) {
    const loading = root.querySelector('.photo-thumb[aria-busy="true"]') ||
      Array.from(root.querySelectorAll<HTMLImageElement>('td.photo img')).some((image) => !image.complete)
    readyChecks = loading ? 0 : readyChecks + 1
    if (readyChecks < 2) await new Promise<void>((resolve) => window.setTimeout(resolve, 80))
  }
}

function applyUnloadPrintMode(
  layout: CargoLineListPrintLayout,
  printClass: string,
  printStyleId: string,
  printNodeClass: string,
) {
  document.documentElement.classList.add(printClass)
  let style = document.getElementById(printStyleId)
  if (!style) {
    style = document.createElement('style')
    style.id = printStyleId
    document.head.appendChild(style)
  }
  const lineHeight = CARGO_LINE_LIST_PRINT_LINE_HEIGHT
  style.textContent = `
@page { size: ${layout.pageSize}; margin: ${layout.pageMargin}; }
@media screen {
  .${printNodeClass} { display: none !important; }
}
@media print {
  html.${printClass},
  html.${printClass} body {
    height: auto !important;
    overflow: visible !important;
    background: #fff !important;
  }
  html.${printClass} body > :not(.${printNodeClass}) {
    display: none !important;
  }
  html.${printClass} .${printNodeClass} {
    display: block !important;
    position: static !important;
    inset: auto !important;
    width: 100% !important;
    height: auto !important;
    max-height: none !important;
    overflow: visible !important;
    color: #111;
    background: #fff;
    font-family: sans-serif;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  html.${printClass} .${printNodeClass} .print-page + .print-page {
    break-before: page;
    page-break-before: always;
  }
  html.${printClass} .${printNodeClass} h1 {
    font-size: ${CARGO_LINE_LIST_PRINT_TITLE_PT}pt;
    line-height: 1.15;
    margin: 0 0 0.5mm;
    overflow-wrap: anywhere;
  }
  html.${printClass} .${printNodeClass} p {
    margin: 0 0 1mm;
    color: #555;
    font-size: ${CARGO_LINE_LIST_PRINT_META_PT}pt;
    line-height: 1.2;
  }
  html.${printClass} .${printNodeClass} table {
    width: 100% !important;
    height: ${layout.tableHeightMm}mm;
    table-layout: fixed;
    border-collapse: collapse;
    font-size: ${layout.fontPt}pt;
  }
  html.${printClass} .${printNodeClass} tbody tr:nth-child(even) td {
    background: #edf2f6 !important;
  }
  html.${printClass} .${printNodeClass} thead {
    display: table-header-group;
  }
  html.${printClass} .${printNodeClass} tr {
    break-inside: avoid;
    page-break-inside: avoid;
  }
  html.${printClass} .${printNodeClass} th,
  html.${printClass} .${printNodeClass} td {
    box-sizing: border-box;
    border: 0.2mm solid #9aa6b2;
    padding: 0 0.55mm;
    text-align: center;
    vertical-align: middle;
    overflow: hidden;
    line-height: ${lineHeight};
    white-space: nowrap;
  }
  html.${printClass} .${printNodeClass} th {
    height: ${layout.headerHeightMm}mm;
    background: #243447;
    color: #fff;
    font-size: ${layout.headerFontPt}pt;
    font-weight: 600;
    white-space: normal;
    word-break: keep-all;
  }
  html.${printClass} .${printNodeClass} td.style-no {
    font-weight: 700;
  }
  html.${printClass} .${printNodeClass} td.name {
    text-align: left;
    white-space: normal;
  }
  html.${printClass} .${printNodeClass} td.name .name-clamp {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: ${layout.nameLines};
    overflow: hidden;
    word-break: break-all;
    line-height: ${lineHeight};
    text-align: left;
  }
  html.${printClass} .${printNodeClass} td.note {
    text-align: left;
    white-space: pre-line;
    word-break: break-all;
  }
  html.${printClass} .${printNodeClass} td.photo img,
  html.${printClass} .${printNodeClass} td.photo .photo-thumb {
    width: ${layout.photoMm}mm !important;
    height: ${layout.photoMm}mm !important;
    object-fit: cover;
    display: block;
    margin: 0 auto;
  }
}
`
}

function clearUnloadPrintMode(printClass: string, printStyleId: string) {
  document.documentElement.classList.remove(printClass)
  document.getElementById(printStyleId)?.remove()
}

function safeExcelFileName(value: string) {
  const safe = value
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '_')
    .replace(/\s+/g, '_')
  return safe || '화물입고'
}

export function CargoLinePhoto({
  styleNo,
  name,
  product,
  productPending,
  loading = 'lazy',
  size = 36,
}: {
  styleNo: string
  name: string
  product?: LogisticsProductPhotoMatch
  productPending?: boolean
  loading?: 'lazy' | 'eager'
  size?: number
}) {
  return (
    <div className="flex items-center justify-center">
      <LogisticsProductPhoto
        styleNo={styleNo}
        product={product}
        productPending={productPending}
        alt={name || styleNo || '상품 사진'}
        loading={loading}
        size={size}
        className="photo-thumb"
      />
    </div>
  )
}

export function CargoUnloadListDialog({
  title,
  brandId,
  brandName,
  shippedAt,
  lines,
  purpose = 'unload',
  shipmentId = '',
  stage,
  tidySavedAt = null,
  incomingOnlyPreview = false,
  onSaveRows,
  onClose,
}: CargoUnloadListDialogProps) {
  const copy = PURPOSE_COPY[purpose]
  const previewOnly = purpose === 'warehouse' && incomingOnlyPreview
  const [columnOrder, setColumnOrder] = useState<CargoLineListColumnKey[]>(() => CARGO_WAREHOUSE_PREVIEW_COLUMNS.map(column => column.key))
  const listColumns = useMemo(() => {
    if (!previewOnly) return purpose === 'warehouse' ? CARGO_WAREHOUSE_LINE_LIST_COLUMNS : CARGO_LINE_LIST_COLUMNS
    const order = new Map(columnOrder.map((key, index) => [key, index]))
    return [...CARGO_WAREHOUSE_PREVIEW_COLUMNS].sort((a, b) => (order.get(a.key) ?? Infinity) - (order.get(b.key) ?? Infinity))
  }, [previewOnly, purpose, columnOrder])
  useRenderWatch(copy.watchName)
  const queryClient = useQueryClient()
  const [openedAt] = useState(() => Date.now())
  const [listSource, setListSource] = useState<'saved' | 'live'>(() =>
    !previewOnly && purpose === 'warehouse' && tidySavedAt ? 'saved' : 'live',
  )
  const [listPersisted, setListPersisted] = useState(false)
  const [savingList, setSavingList] = useState(false)
  const [preparingPrint, setPreparingPrint] = useState(false)
  const printRootRef = useRef<HTMLDivElement>(null)
  const [refreshingRequests, setRefreshingRequests] = useState(false)
  const [requestRefreshStatus, setRequestRefreshStatus] = useState<string | null>(null)
  const [listError, setListError] = useState<string | null>(null)
  const [printOrientation, setPrintOrientation] =
    useState<PrintOrientation>(previewOnly ? 'auto' : 'portrait')
  const [downloadingExcel, setDownloadingExcel] = useState(false)
  const [excelError, setExcelError] = useState<string | null>(null)
  const [uncheckedKeys, setUncheckedKeys] = useState<Set<string>>(
    () => new Set(),
  )
  const [sort, setSort] = useState<CargoListSort>({ key: 'styleNo', direction: 'asc' })
  const [printLabel, setPrintLabel] = useState<string>(copy.label)
  const outputLabel = previewOnly ? printLabel.trim().replace(/\s+/g, ' ') || copy.label : copy.label
  const printHeading = `${title} ${outputLabel}`

  useEffect(() => {
    const afterPrint = () =>
      clearUnloadPrintMode(copy.printClass, copy.printStyleId)
    window.addEventListener('afterprint', afterPrint)
    return () => {
      window.removeEventListener('afterprint', afterPrint)
      clearUnloadPrintMode(copy.printClass, copy.printStyleId)
    }
  }, [copy.printClass, copy.printStyleId])

  const savedQuery = useQuery({
    queryKey: ['cargo-inbound-tidy', brandId, shipmentId],
    queryFn: () => getCargoInboundTidyRows(brandId, shipmentId),
    enabled:
      !previewOnly && purpose === 'warehouse' && Boolean(brandId && shipmentId && tidySavedAt),
  })
  const savedData = savedQuery.data ?? emptyList<CargoInboundTidyRow>()
  const stockQuery = useQuery({
    queryKey: [copy.queryKey, brandId, openedAt, previewOnly ? 'preview' : 'live'],
    queryFn: async ({ signal }) => {
      const activeSet = await getActiveWarehouseInventorySet(brandId)
      if (!activeSet) return null
      return previewOnly
        ? { kind: 'preview' as const, positions: await listWarehouseTidyPreviewStockPositions(brandId, activeSet.id, signal) }
        : { kind: 'live' as const, positions: await listWarehouseLatestReceivedStockPositions(brandId, activeSet.id, signal) }
    },
    enabled: listSource === 'live' && Boolean(brandId),
  })
  const stock = stockQuery.data
  const popularQuery = useQuery({
    queryKey: ['warehouse-popular-product-labels', brandId],
    queryFn: ({ signal }) => listWarehousePopularProductLabels(brandId, signal),
    enabled: purpose === 'warehouse' && Boolean(brandId),
    retry: false,
  })
  const popularLabelsLoading = purpose === 'warehouse' && popularQuery.isLoading
  const previewStockUnavailable = previewOnly && (!stockQuery.isSuccess || stockQuery.data === null)
  const loading =
    listSource === 'saved'
      ? savedQuery.isLoading
      : Boolean(brandId) && stockQuery.isLoading
  const savedSlotCount = useMemo(
    () => savedData.filter((row) => row.warehouseSlot.trim()).length,
    [savedData],
  )

  const productCount = useMemo(
    () => lines.filter(cargoLineHasContent).length,
    [lines],
  )
  const liveRows = useMemo(() => {
    if (previewOnly) {
      const positions = stock?.kind === 'preview' ? stock.positions : []
      return buildWarehouseTidyPreviewRows(lines, positions, shippedAt, !previewStockUnavailable)
        .map(row => ({ ...row, cells: formatCargoLineListCells(row.values) }))
    }
    const includedLines = lines.filter(cargoLineHasContent)
    const positions = stock?.kind === 'live' ? stock.positions : []
    const latestStock = createLatestReceivedStockLookup(positions, includedLines.map(line => line.styleNo))
    const splitGroups = includedLines
      .map((line, index) => {
        const styleNo = line.styleNo.trim()
        const stock = latestStock(styleNo)
        const incomingBoxes = parseUnloadBoxCount(line.boxes)
        const latestBoxes = stock.found ? stock.totalBoxes : 0
        const latestSlot = stock.found ? stock.locationLabel ?? '' : ''
        const parts = splitUnloadStackRows(incomingBoxes, latestBoxes)
        const latestFull =
          incomingBoxes > 0 && parts[0]?.incomingBoxes === 0
        return parts.map((part, partIndex) => {
          if (latestFull && partIndex === 0) return null
          const first = partIndex === 0
          const firstVisible = latestFull ? partIndex === 1 : partIndex === 0
          const boxSum = part.incomingBoxes + part.latestBoxes
          return {
            key: `${styleNo || line.name || 'line'}-${index}-${partIndex}`,
            lineId: line.id,
            partIndex,
            no: line.no.trim() || String(index + 1),
            name: line.name.trim(),
            styleNo,
            quantity: parseCargoLineListInteger(line.qty),
            unitsPerBox: parseCargoLineListInteger(line.perBox),
            boxCount: part.incomingBoxes > 0 ? part.incomingBoxes : null,
            note:
              purpose === 'warehouse'
                ? formatCargoWarehouseNote(line.note, line.requestNote)
                : firstVisible
                  ? line.note.trim()
                  : '',
            shippedAt:
              purpose === 'warehouse'
                ? resolveWarehouseTidyShippedOn({
                    shippedAt,
                    boxSum,
                    partIndex,
                    partCount: parts.length,
                  })
                : '',
            latestSlot: first ? latestSlot.trim() || 'NEW' : '+NEW',
            latestBoxCount:
              first && part.latestBoxes > 0 ? part.latestBoxes : null,
            incomingBoxes: part.incomingBoxes,
            boxSum,
          }
        })
      })
    const built = queueUnloadSplitRows(splitGroups).map((row) => row.value)
    const stowByKey = assignUnloadStowLabels(
      built.map((row) => ({
        key: row.key,
        styleNo: row.styleNo,
        boxSum: row.boxSum,
        incomingBoxes: row.incomingBoxes,
      })),
    )
    return built
      .map((row) => {
        const values: CargoLineListValues = {
          lineId: row.lineId,
          partIndex: row.partIndex,
          no: row.no,
          name: row.name,
          styleNo: row.styleNo,
          quantity: row.quantity,
          unitsPerBox: row.unitsPerBox,
          boxCount: row.boxCount,
          stow: stowByKey.get(row.key) ?? '',
          note: row.note,
          shippedAt: row.shippedAt,
          latestSlot: row.latestSlot,
          latestBoxCount: row.latestBoxCount,
          warehouseSlot: '',
        }
        return {
          key: row.key,
          values,
          cells: formatCargoLineListCells(values),
        }
      })
      .sort((left, right) => {
        if (purpose === 'warehouse') {
          const byStow = compareUnloadStowLabel(left.cells.stow, right.cells.stow)
          if (byStow !== 0) return byStow
        }
        return compareUnloadStyleNo(left.cells.styleNo, right.cells.styleNo)
      })
  }, [lines, stock, purpose, shippedAt, previewOnly, previewStockUnavailable])
  const savedRows = useMemo(
    () =>
      savedData.map((row) => {
        const values = storedRowToCargoLineListValues(row)
        return {
          key: row.id,
          values,
          cells: formatCargoLineListCells(values),
        }
      }),
    [savedData],
  )
  const sourceRows = listSource === 'saved' ? savedRows : liveRows
  const styleNos = useMemo(() => sourceRows.map((row) => row.cells.styleNo), [sourceRows])
  const photos = useLogisticsProductPhotos(brandId, 'style_no', styleNos)
  const rows = useMemo(
    () => previewOnly ? [...sourceRows].sort((left, right) => compareCargoListRows(left, right, sort)) : sourceRows,
    [previewOnly, sourceRows, sort],
  )
  const popularRowKeys = useMemo(() => {
    const keys = new Set<string>()
    if (purpose !== 'warehouse' || !popularQuery.data?.length) return keys
    const styles = new Set(popularQuery.data.map(row => normalizeStyleNo(row.style_no)).filter(Boolean))
    const names = new Set(popularQuery.data.map(row => warehouseProductNameKey(row.product_name)).filter(Boolean))
    for (const row of rows) {
      const style = normalizeStyleNo(row.cells.styleNo)
      if (style ? styles.has(style) : names.has(warehouseProductNameKey(row.cells.name))) keys.add(row.key)
    }
    return keys
  }, [rows, purpose, popularQuery.data])
  const printRows = useMemo(
    () => rows.filter(row => !uncheckedKeys.has(row.key)).map(row => {
      if (!popularRowKeys.has(row.key)) return row
      // Include the label in the measured print text and the exported cell.
      return { ...row, cells: { ...row.cells, name: `${row.cells.name} [인기상품]`.trim() } }
    }),
    [rows, uncheckedKeys, popularRowKeys],
  )
  const printCells = useMemo(
    () => printRows.map((row) => row.cells),
    [printRows],
  )
  const portraitPrintLayout = useMemo(
    () =>
      buildCargoLineListPrintLayout(
        printCells,
        'portrait',
        listColumns,
      ),
    [listColumns, printCells],
  )
  const landscapePrintLayout = useMemo(
    () =>
      buildCargoLineListPrintLayout(
        printCells,
        'landscape',
        listColumns,
      ),
    [listColumns, printCells],
  )
  const autoPrintOrientation = resolveCargoLineListPrintOrientation(
    portraitPrintLayout,
    landscapePrintLayout,
  )
  const printLayout =
    printOrientation === 'landscape' ||
    (printOrientation === 'auto' && autoPrintOrientation === 'landscape')
      ? landscapePrintLayout
      : portraitPrintLayout
  const printDirectionLabel =
    printLayout.orientation === 'landscape' ? '가로' : '세로'
  const autoPrintLayout =
    autoPrintOrientation === 'landscape'
      ? landscapePrintLayout
      : portraitPrintLayout
  const printPhotoPx = Math.round((printLayout.photoMm * 96) / 25.4)
  const allPrintSelected = rows.length > 0 && printRows.length === rows.length
  const somePrintSelected = printRows.length > 0 && !allPrintSelected

  function togglePrintRow(key: string) {
    setUncheckedKeys((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  function toggleAllPrintRows(checked: boolean) {
    setUncheckedKeys(checked ? new Set() : new Set(rows.map((row) => row.key)))
  }

  function toggleSort(key: CargoLineListColumnKey) {
    setSort(previous => ({ key, direction: previous.key === key && previous.direction === 'asc' ? 'desc' : 'asc' }))
  }

  function showCurrentStock() {
    setListSource('live')
    setListPersisted(false)
    setUncheckedKeys(new Set())
    setListError(null)
    setRequestRefreshStatus(null)
  }

  async function handleRefreshRequestNotes() {
    if (previewOnly) return
    if (refreshingRequests || savingList || loading) return
    setRefreshingRequests(true)
    setListError(null)
    setRequestRefreshStatus(null)
    try {
      const count = await refreshCargoInboundTidyRequestNotes(brandId, shipmentId)
      await queryClient.invalidateQueries({
        queryKey: ['cargo-inbound-tidy', brandId, shipmentId],
      })
      setRequestRefreshStatus(
        count > 0
          ? `현재 요청 사항을 ${formatNumber(count)}행에 반영했습니다.`
          : '현재 요청 사항이 이미 반영되어 있습니다.',
      )
    } catch (error) {
      console.warn('[cargo-inbound] 현재 요청 사항 불러오기 실패', { shipmentId, error })
      setListError(error instanceof Error ? error.message : '현재 요청 사항을 불러오지 못했습니다.')
      // 일부 행까지 반영된 경우에도 화면은 실제 저장본을 표시한다.
      await queryClient.invalidateQueries({
        queryKey: ['cargo-inbound-tidy', brandId, shipmentId],
      })
    } finally {
      setRefreshingRequests(false)
    }
  }

  async function ensureWarehouseListSaved() {
    if (previewOnly) return true
    if (
      purpose !== 'warehouse' ||
      stage !== 'scheduled' ||
      listSource !== 'live' ||
      listPersisted
    ) {
      return true
    }
    if (!onSaveRows) {
      setListError('목록을 저장할 수 없습니다.')
      return false
    }
    if (tidySavedAt) {
      const message =
        savedSlotCount > 0
          ? `저장된 목록을 바꿉니다. 입력한 창고자리 ${savedSlotCount}개도 지워집니다.`
          : '저장된 목록을 현재 재고 목록으로 바꿉니다.'
      if (!window.confirm(message)) return false
    }
    setSavingList(true)
    setListError(null)
    try {
      await onSaveRows(rows.map((row) => row.values))
      setListPersisted(true)
      return true
    } catch (error) {
      console.warn('[cargo-inbound] 창고정리용 목록 저장 실패', {
        shipmentId,
        error,
      })
      setListError(
        error instanceof Error
          ? error.message
          : '창고정리용 목록을 저장하지 못했습니다.',
      )
      return false
    } finally {
      setSavingList(false)
    }
  }

  function requestNotesReady() {
    if (previewOnly) return true
    if (purpose !== 'warehouse' || listSource === 'saved') return true
    if (hasSavedCargoRequestNote(lines)) return true
    setListError('요청 사항을 먼저 저장한 뒤 출력하세요.')
    return false
  }

  async function handlePrint() {
    if (previewStockUnavailable || loading || popularLabelsLoading || savingList || refreshingRequests || preparingPrint || printRows.length === 0) return
    if (!requestNotesReady()) return
    setPreparingPrint(true)
    try {
      if (!await ensureWarehouseListSaved()) return
      const printRoot = printRootRef.current
      if (!printRoot) return
      await waitForCargoPrintPhotos(printRoot)
      if (!printRoot.isConnected) return
      applyUnloadPrintMode(printLayout, copy.printClass, copy.printStyleId, copy.printNodeClass)
      await new Promise<void>((resolve) => {
        window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve()))
      })
      if (printRoot.isConnected) window.print()
    } finally {
      setPreparingPrint(false)
    }
  }

  async function handleDownloadExcel() {
    if (previewStockUnavailable || loading || popularLabelsLoading || downloadingExcel || savingList || refreshingRequests || printRows.length === 0) return
    if (!requestNotesReady()) return
    const saved = await ensureWarehouseListSaved()
    if (!saved) return
    setDownloadingExcel(true)
    setExcelError(null)
    try {
      const XLSX = await import('xlsx')
      const headers = listColumns.map((column) =>
        column.key === 'photo' ? '사진 URL' : column.label,
      )
      const body = printRows.map((row) =>
        listColumns.map((column) => listCell(row, column.key)),
      )
      const sheet = XLSX.utils.aoa_to_sheet([headers, ...body])
      sheet['!cols'] = listColumns.map(column => ({ wch: column.excelWidth }))
      if (sheet['!ref']) {
        sheet['!autofilter'] = { ref: sheet['!ref'] }
      }
      const workbook = XLSX.utils.book_new()
      XLSX.utils.book_append_sheet(
        workbook,
        sheet,
        purpose === 'warehouse' ? '창고정리용' : '하차용',
      )
      XLSX.writeFile(
        workbook,
        `${safeExcelFileName(title)}_${safeExcelFileName(outputLabel)}.xlsx`,
      )
    } catch (error) {
      console.warn('[cargo-inbound] 목록 엑셀 다운로드 실패', {
        purpose,
        title,
        error,
      })
      setExcelError(
        error instanceof Error
          ? error.message
          : '엑셀을 만들지 못했습니다.',
      )
    } finally {
      setDownloadingExcel(false)
    }
  }

  return createPortal(
    <WorkspaceTabOverlay>
      <>
      <div className="fixed inset-0 z-[70] flex items-center justify-center p-3 sm:p-4">
        <button
          type="button"
          aria-label={copy.closeLabel}
          className="absolute inset-0 bg-black/60 backdrop-blur-[2px]"
          onClick={onClose}
        />
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby={copy.titleId}
          className="relative z-10 flex max-h-[92vh] w-full max-w-[min(96vw,90rem)] flex-col overflow-hidden rounded-xl border border-border bg-card shadow-lg"
        >
          <div className="flex items-start justify-between gap-3 border-b border-border px-4 py-3">
            <div>
              <h2
                id={copy.titleId}
                className="text-base font-semibold tracking-tight"
              >
                {copy.label}
              </h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {previewOnly ? (
                  <>이번 입고 박스만 품목별로 16박스씩 나눕니다. 각 행의 박스 수에 따라 9~16은 A, 5~8은 C, 1~4는 B로 표시합니다. 기존 재고가 없거나 0이면 NEW, 남아 있으면 기존으로 표시합니다.</>
                ) : <>
                박스 합 9~16은 A(1종류), 5~8은 C(2종류), 그 이하는 B(4종류)로
                적재합니다. 박스수가 비면 섞여 온 것이라 적재방식은 비웁니다.
                최신자리가 이미 16박스면 바로 +NEW로 보냅니다.
                {listSource === 'saved'
                  ? ' 이 목록은 인쇄할 때 저장한 내용입니다.'
                  : ''}
                </>}
              </p>
            </div>
            <Button type="button" size="icon" variant="ghost" aria-label={copy.closeLabel} onClick={onClose}>
              <X className="size-4" />
            </Button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="muted">{brandName}</Badge>
              <Badge variant="outline">{title}</Badge>
              {previewOnly && <Badge variant="outline">미리보기 · 저장 안 함</Badge>}
              <Badge variant={productCount > 0 ? 'success' : 'muted'}>
                {formatNumber(productCount)}종
              </Badge>
              <Badge variant={printRows.length > 0 ? 'outline' : 'muted'}>
                인쇄 {formatNumber(printRows.length)}행
              </Badge>
              {listSource === 'saved' && tidySavedAt ? (
                <Badge variant="outline">
                  저장된 목록 · {formatTidySavedAt(tidySavedAt)}
                </Badge>
              ) : null}
              {listPersisted ? (
                <Badge variant="success">이 목록을 저장했습니다</Badge>
              ) : null}
              {!previewOnly && purpose === 'warehouse' &&
              stage === 'scheduled' &&
              listSource === 'live' &&
              !listPersisted ? (
                <Badge variant="warning">인쇄하면 이 목록이 저장됩니다</Badge>
              ) : null}
              {listSource === 'live' && stockQuery.isError ? (
                <span role="alert" className="text-xs text-danger">
                  {previewOnly ? '기존 재고를 불러오지 못했습니다. 입고 구분을 확인해 주세요.' : '최신 자리를 불러오지 못했습니다.'}
                </span>
              ) : null}
              {previewOnly && stockQuery.isSuccess && stockQuery.data === null && (
                <span role="status" className="text-xs text-warning">연결된 창고 재고표가 없어 입고 구분을 확인할 수 없습니다.</span>
              )}
              {listSource === 'saved' && savedQuery.isError ? (
                <span className="text-xs text-danger">
                  저장된 목록을 불러오지 못했습니다.
                </span>
              ) : null}
              {listError ? (
                <span className="text-xs text-danger">{listError}</span>
              ) : null}
              {requestRefreshStatus ? (
                <span role="status" className="text-xs text-muted-foreground">
                  {requestRefreshStatus}
                </span>
              ) : null}
              {excelError ? (
                <span className="text-xs text-danger">{excelError}</span>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <label
                className="sr-only"
                htmlFor={copy.printOrientationId}
              >
                인쇄 방향
              </label>
              <select
                id={copy.printOrientationId}
                value={printOrientation}
                onChange={(event) =>
                  setPrintOrientation(event.target.value as PrintOrientation)
                }
                className="h-8 min-w-44 rounded-md border border-border bg-card px-2 text-xs text-foreground outline-none focus:ring-2 focus:ring-ring"
                title="인쇄 방향 선택"
              >
                <option value="portrait">
                  {formatCargoLineListPrintOptionLabel('세로', portraitPrintLayout)}
                </option>
                <option value="landscape">
                  {formatCargoLineListPrintOptionLabel('가로', landscapePrintLayout)}
                </option>
                <option value="auto">
                  {`자동 (${autoPrintOrientation === 'landscape' ? '가로' : '세로'})${
                    autoPrintLayout.pages.length > 1
                      ? ` · ${autoPrintLayout.pages.length}장`
                      : ''
                  }`}
                </option>
              </select>
              {previewOnly && (
                <Button type="button" size="sm" variant="outline" disabled={stockQuery.isFetching} onClick={() => void stockQuery.refetch()}>
                  <RefreshCw className="size-3.5" />재고 다시 확인
                </Button>
              )}
              {!previewOnly && purpose === 'warehouse' &&
              stage === 'scheduled' &&
              tidySavedAt &&
              listSource === 'saved' ? (
                <>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={
                      !savedQuery.isSuccess || refreshingRequests || savingList ||
                      downloadingExcel || rows.length === 0
                    }
                    onClick={() => void handleRefreshRequestNotes()}
                    title="저장된 목록의 비고에 현재 저장된 요청 사항만 반영합니다."
                  >
                    {refreshingRequests ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="size-3.5" />
                    )}
                    {refreshingRequests ? '불러오는 중...' : '현재 요청 사항만 불러오기'}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={!savedQuery.isSuccess || refreshingRequests || savingList || downloadingExcel}
                    onClick={showCurrentStock}
                  >
                    <RefreshCw className="size-3.5" />
                    현재 재고로 다시 만들기
                  </Button>
                </>
              ) : null}
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={previewStockUnavailable || loading || popularLabelsLoading || savingList || refreshingRequests || preparingPrint || printRows.length === 0}
                onClick={() => void handlePrint()}
              >
                {savingList || preparingPrint ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <Printer className="size-3.5" />
                )}
                {savingList ? '저장 중...' : preparingPrint ? '인쇄 준비 중...' : previewOnly ? '미리보기 인쇄' : '인쇄'}
              </Button>
              {purpose === 'warehouse' ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={
                    previewStockUnavailable || loading || popularLabelsLoading ||
                    savingList ||
                    refreshingRequests ||
                    downloadingExcel ||
                    printRows.length === 0
                  }
                  onClick={() => void handleDownloadExcel()}
                >
                  {downloadingExcel ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <Download className="size-3.5" />
                  )}
                  {downloadingExcel ? '엑셀 생성 중...' : previewOnly ? '미리보기 엑셀' : '엑셀 다운로드'}
                </Button>
              ) : null}
            </div>
          </div>

          {purpose === 'warehouse' && popularQuery.isError && (
            <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2 text-sm" role="status">
              <span>인기상품 표시를 불러오지 못했습니다.</span>
              <Button type="button" size="sm" variant="outline" disabled={popularQuery.isFetching} onClick={() => void popularQuery.refetch()}>다시 조회</Button>
            </div>
          )}
          {previewOnly && (
            <div className="space-y-2 border-b border-border bg-muted/30 px-4 py-2">
              <div className="flex flex-wrap items-center gap-2">
                <label htmlFor={`${copy.titleId}-print-label`} className="text-xs font-medium">인쇄 제목</label>
                <Input
                  id={`${copy.titleId}-print-label`}
                  className="h-8 w-full text-xs sm:w-60"
                  value={printLabel}
                  onChange={event => setPrintLabel(event.target.value)}
                  maxLength={40}
                  placeholder="예: 입고 확인용, 상품별 목록"
                />
                <Button type="button" size="sm" variant="outline" onClick={() => setPrintLabel(copy.label)} disabled={printLabel === copy.label}>
                  기본 제목
                </Button>
                <span className="min-w-0 break-all text-xs text-muted-foreground">출력 제목: {printHeading}</span>
              </div>
              <CargoColumnOrderControl columns={listColumns} defaults={CARGO_WAREHOUSE_PREVIEW_COLUMNS} onChange={setColumnOrder} />
              <p className="text-xs text-muted-foreground">
                헤더를 누르면 정렬되며 화면 순서대로 인쇄·엑셀에 반영됩니다. 기존 저장 목록과 입력된 창고자리는 변경하지 않습니다.
              </p>
            </div>
          )}

          <div className="min-h-0 flex-1 overflow-auto">
            {loading ? (
              <div className="flex min-h-[16rem] flex-col items-center justify-center gap-3 px-4 py-10">
                <Loader2 className="size-8 animate-spin text-foreground" />
                <p className="text-sm text-muted-foreground">
                  {listSource === 'saved'
                    ? '저장된 목록을 불러오는 중...'
                    : previewOnly ? '기존 재고를 확인하는 중...' : '최신 자리와 박스 수를 불러오는 중...'}
                </p>
              </div>
            ) : listSource === 'saved' && savedQuery.isError ? (
              <p className="px-4 py-10 text-center text-sm text-danger">
                저장된 목록을 불러오지 못했습니다.
              </p>
            ) : rows.length === 0 ? (
              <p className="px-4 py-10 text-center text-sm text-muted-foreground">
                {listSource === 'saved'
                  ? '저장된 창고정리용 목록이 없습니다.'
                  : previewOnly ? '정리할 상품이 없습니다.' : '하차할 상품이 없습니다.'}
              </p>
            ) : (
              <table className="w-full min-w-[74rem] table-fixed border-separate border-spacing-0 text-sm">
                <colgroup>
                  <col className="w-10" />
                  {listColumns.map((column) => (
                    <col key={column.key} className={column.widthClass} />
                  ))}
                </colgroup>
                <thead className="sticky top-0 z-20">
                  <tr>
                    <th className={cn('border-b border-r border-border px-1 py-1.5 text-center', previewOnly ? 'bg-primary' : 'bg-foreground')}>
                      <input
                        type="checkbox"
                        className="size-3.5 accent-primary"
                        aria-label="인쇄할 행 전체 선택"
                        checked={allPrintSelected}
                        ref={(element) => {
                          if (element) element.indeterminate = somePrintSelected
                        }}
                        onChange={(event) =>
                          toggleAllPrintRows(event.target.checked)
                        }
                      />
                    </th>
                    {listColumns.map((column) => (
                      <th
                        key={column.key}
                        aria-sort={previewOnly ? sort.key === column.key ? sort.direction === 'asc' ? 'ascending' : 'descending' : 'none' : undefined}
                        className={cn(
                          'whitespace-nowrap border-b border-r border-border bg-foreground px-1 py-1.5 text-center text-[13px] font-semibold text-background last:border-r-0',
                          previewOnly && 'bg-primary p-0 text-primary-foreground',
                          column.align === 'left' && 'text-left',
                        )}
                      >
                        {previewOnly ? (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className={cn('h-auto w-full gap-1 rounded-none px-1 py-1.5 text-[13px] font-semibold text-primary-foreground hover:bg-primary-foreground/10 focus-visible:ring-primary-foreground', column.align === 'left' && 'justify-start')}
                            aria-label={`${column.label} ${sort.key === column.key && sort.direction === 'asc' ? '내림차순' : '오름차순'} 정렬`}
                            title={column.key === 'photo' ? '사진은 연결된 모델명 기준으로 정렬합니다.' : undefined}
                            onClick={() => toggleSort(column.key)}
                          >
                            {column.label}
                            {sort.key === column.key
                              ? sort.direction === 'asc' ? <ArrowUp aria-hidden className="size-3 shrink-0" /> : <ArrowDown aria-hidden className="size-3 shrink-0" />
                              : <ArrowUpDown aria-hidden className="size-3 shrink-0 opacity-60" />}
                          </Button>
                        ) : column.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => {
                    const printSelected = !uncheckedKeys.has(row.key)
                    return (
                    <tr
                      key={row.key}
                      className="odd:bg-card even:bg-muted/20"
                    >
                      <td className="h-11 border-b border-r border-border px-1 text-center align-middle">
                        <input
                          type="checkbox"
                          className="size-3.5 accent-primary"
                          aria-label={`${row.cells.no} ${row.cells.name || row.cells.styleNo} 인쇄 선택`}
                          checked={printSelected}
                          onChange={() => togglePrintRow(row.key)}
                        />
                      </td>
                      {listColumns.map((column) => {
                        if (column.key === 'photo') {
                          return (
                            <td
                              key={`${row.key}-photo`}
                              className="h-11 border-b border-r border-border px-0.5 align-middle last:border-r-0"
                            >
                              <CargoLinePhoto
                                styleNo={row.cells.styleNo}
                                name={row.cells.name}
                                product={photos.matches?.get(row.cells.styleNo)}
                                productPending={photos.pending}
                              />
                            </td>
                          )
                        }

                        const value = listCell(row, column.key)
                        const isNote = column.key === 'note'
                        const showPopular = column.key === 'name' && popularRowKeys.has(row.key)
                        return (
                          <td
                            key={`${row.key}-${column.key}`}
                            className={cn(
                              'border-b border-r border-border px-1 align-middle text-sm leading-tight text-foreground last:border-r-0',
                              isNote
                                ? 'min-h-11 whitespace-pre-line'
                                : showPopular
                                  ? 'h-11 whitespace-normal break-words'
                                  : 'h-11 overflow-hidden whitespace-nowrap',
                              column.align === 'left'
                                ? 'text-left'
                                : 'text-center',
                              column.key === 'no' && 'text-muted-foreground',
                              column.key === 'name' && 'font-medium',
                              column.key === 'styleNo' && 'font-bold',
                              [
                                'qty',
                                'perBox',
                                'boxes',
                                'latestBoxes',
                              ].includes(column.key) && 'tabular-nums',
                            )}
                            title={value || undefined}
                          >
                            {previewOnly && column.key === 'latestSlot'
                              ? <Badge variant={value === 'NEW' ? 'default' : value === '확인 필요' ? 'warning' : 'muted'}>{value}</Badge>
                              : (
                                <>
                                  {value}
                                  {showPopular && <> <Badge className="whitespace-nowrap px-1.5 py-0 align-middle">인기상품</Badge></>}
                                </>
                              )}
                          </td>
                        )
                      })}
                    </tr>
                    )
                  })}
                </tbody>
              </table>
            )}
          </div>

          <div className="flex justify-end border-t border-border px-4 py-3">
            <Button type="button" variant="outline" onClick={onClose}>
              닫기
            </Button>
          </div>
        </div>
      </div>
      <div ref={printRootRef} className={`${copy.printNodeClass} hidden`} aria-hidden>
        {printLayout.pages.map((page, pageIndex) => (
          <section className="print-page" key={`print-page-${page.start}`}>
            <h1>
              {printHeading}
            </h1>
            <p>
              {brandName} · {title} · {formatNumber(printRows.length)}행 ·{' '}
              {printDirectionLabel}
              {printLayout.pages.length > 1
                ? ` · ${pageIndex + 1}/${printLayout.pages.length}장`
                : ''}
            </p>
            <table>
              <colgroup>
                {listColumns.map((column) => (
                  <col
                    key={`print-col-${page.start}-${column.key}`}
                    style={{
                      width: `${
                        printLayout.columns.find((item) => item.key === column.key)
                          ?.widthPercent ?? 0
                      }%`,
                    }}
                  />
                ))}
              </colgroup>
              <thead>
                <tr>
                  {listColumns.map((column) => (
                    <th key={`print-h-${page.start}-${column.key}`}>
                      {column.printLabel}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {printRows.slice(page.start, page.end).map((row, rowIndex) => (
                  <tr
                    key={`print-${page.start}-${row.key}`}
                    style={{ height: `${page.rowHeightsMm[rowIndex] ?? 0}mm` }}
                  >
                    {listColumns.map((column) => {
                      if (column.key === 'photo') {
                        return (
                          <td key={`print-${row.key}-photo`} className="photo">
                            {row.cells.styleNo ? (
                              <CargoLinePhoto
                                styleNo={row.cells.styleNo}
                                name={row.cells.name}
                                product={photos.matches?.get(row.cells.styleNo)}
                                productPending={photos.pending}
                                loading={preparingPrint ? 'eager' : 'lazy'}
                                size={printPhotoPx}
                              />
                            ) : (
                              '—'
                            )}
                          </td>
                        )
                      }
                      const text = listCell(row, column.key)
                      return (
                        <td
                          key={`print-${row.key}-${column.key}`}
                          className={
                            column.key === 'styleNo'
                              ? 'style-no'
                              : column.align === 'left'
                                ? column.key === 'name'
                                  ? 'name'
                                  : 'note'
                                : undefined
                          }
                        >
                          {column.key === 'name' ? (
                            <div className="name-clamp">{text}</div>
                          ) : (
                            text
                          )}
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ))}
      </div>
      </>
    </WorkspaceTabOverlay>,
    document.body,
  )
}

function CargoLineListButton({
  title,
  brandId,
  brandName,
  shippedAt,
  lines,
  purpose,
  shipmentId,
  stage,
  tidySavedAt,
  incomingOnlyPreview = false,
  buttonLabel,
  onSaveRows,
  beforeOpen,
}: {
  title: string
  brandId: string
  brandName: string
  shippedAt: string
  lines: CargoInboundLineDraft[]
  purpose: CargoLineListPurpose
  shipmentId?: string
  stage?: CargoInboundStage
  tidySavedAt?: string | null
  incomingOnlyPreview?: boolean
  buttonLabel?: string
  onSaveRows?: (rows: readonly CargoLineListValues[]) => Promise<void>
  beforeOpen?: () => boolean
}) {
  const [open, setOpen] = useState(false)
  const copy = PURPOSE_COPY[purpose]
  const Icon = purpose === 'warehouse' ? Warehouse : Package
  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={() => {
          if (beforeOpen && !beforeOpen()) return
          setOpen(true)
        }}
      >
        <Icon className="size-3.5" />
        {buttonLabel ?? copy.label}
      </Button>
      {open ? (
        <CargoUnloadListDialog
          title={title}
          brandId={brandId}
          brandName={brandName}
          shippedAt={shippedAt}
          lines={lines}
          purpose={purpose}
          shipmentId={shipmentId}
          stage={stage}
          tidySavedAt={tidySavedAt}
          incomingOnlyPreview={incomingOnlyPreview}
          onSaveRows={incomingOnlyPreview ? undefined : onSaveRows}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  )
}

export function CargoUnloadListButton({
  title,
  brandId,
  brandName,
  shippedAt,
  lines,
}: {
  title: string
  brandId: string
  brandName: string
  shippedAt: string
  lines: CargoInboundLineDraft[]
}) {
  return (
    <CargoLineListButton
      title={title}
      brandId={brandId}
      brandName={brandName}
      shippedAt={shippedAt}
      lines={lines}
      purpose="unload"
    />
  )
}

export function CargoWarehouseTidyButton({
  title,
  brandId,
  brandName,
  shippedAt,
  lines,
  shipmentId,
  stage,
  tidySavedAt,
  incomingOnlyPreview,
  buttonLabel,
  onSaveRows,
  beforeOpen,
}: {
  title: string
  brandId: string
  brandName: string
  shippedAt: string
  lines: CargoInboundLineDraft[]
  shipmentId: string
  stage: CargoInboundStage
  tidySavedAt: string | null
  incomingOnlyPreview?: boolean
  buttonLabel?: string
  onSaveRows?: (rows: readonly CargoLineListValues[]) => Promise<void>
  beforeOpen?: () => boolean
}) {
  return (
    <CargoLineListButton
      title={title}
      brandId={brandId}
      brandName={brandName}
      shippedAt={shippedAt}
      lines={lines}
      purpose="warehouse"
      shipmentId={shipmentId}
      stage={stage}
      tidySavedAt={tidySavedAt}
      incomingOnlyPreview={incomingOnlyPreview}
      buttonLabel={buttonLabel}
      onSaveRows={onSaveRows}
      beforeOpen={beforeOpen}
    />
  )
}
