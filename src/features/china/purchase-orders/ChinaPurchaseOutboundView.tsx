import { useEffect, useId, useLayoutEffect, useRef, useState, type ChangeEvent, type ReactNode } from 'react'
import { ArrowDown, ArrowDownUp, ArrowUp, ImageOff, Minus, Plus, RefreshCw, Search } from 'lucide-react'
import { Link } from 'react-router-dom'
import { WorkspaceTabOverlay } from '@/components/layout/workspace-tab-overlay'
import { useWorkspaceTabActivity } from '@/components/layout/workspace-tab-activity'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input, Select } from '@/components/ui/input'
import { useAuth } from '@/lib/supabase/auth'
import { useProductRepresentativeImage, useProductRepresentativeUrl } from '@/lib/supabase/product-representative-images'
import { chinaOutboundWriteErrorCode, type ChinaOutboundBoxQuantities, type ChinaOutboundEditor, type ChinaOutboundProductSettings } from '@/lib/supabase/china-outbound-purchases'
import { chinaSavedShipmentPreviewHref, chinaShipmentPreviewBrowserIdentity, chinaShipmentPreviewTitle } from '@/lib/workspace/china-shipment-preview-navigation'
import { ChinaPurchaseFactoryDirectoryDialog } from './ChinaPurchaseFactoryDirectoryDialog'
import { ChinaPurchaseFactoryFilters } from './ChinaPurchaseFactoryFilters'
import { ChinaPurchaseBrandMark } from './ChinaPurchaseBrandMark'
import { useChinaPurchaseBrands } from './use-china-purchase-brand-logos'
import { ChinaShipmentStartDialog } from './ChinaShipmentStartDialog'
import { ChinaShipmentRegionDirectoryDialog } from './ChinaShipmentRegionDirectoryDialog'
import { readLocalShipmentRegions, saveLocalShipmentRegions, shipmentRegionDirectoryKey } from './china-outbound-local-shipment-regions'
import { outboundFactoryDirectoryKey, readOutboundFactories, saveOutboundFactories, type OutboundFactory } from './china-outbound-local-factories'
import { outboundLocalImportKey, readOutboundLocalImport, saveOutboundLocalImport } from './china-outbound-local-import'
import { CHINA_PURCHASE_PREVIEW_AVAILABLE, purchaseHasOpenFirstPlanningRound, type ChinaPurchaseBrand, type ChinaPurchaseData,
  type ChinaPurchaseProduct, type ChinaShipmentStart } from './china-purchase-model'
import './china-purchase-orders.css'
import { useChinaOutboundPurchasePhoto } from './use-china-outbound-catalog'
import type { ShipmentDocumentSummary } from './china-shipment-document-storage'

const exampleBoxQuantities = [['150', '130'], ['100', ''], ['50', '48']] as const
const sortableColumns = [
  ['brand', 'Brand'], ['sku', 'Photo / 품번'], ['productName', 'Product Name'],
  ['chineseName', '중국어 이름'], [null, 'Box 당 수량'], ['factories', '생산공장 등록'],
] as const
const sortCollator = new Intl.Collator('ko', { numeric: true, sensitivity: 'base' })
const pageSize = 80
const previewImportBrands: Record<'M' | 'V', ChinaPurchaseBrand> = {
  M: { id: 'mas', code: 'MAS', name: 'Masmarulez', tone: 'mas' },
  V: { id: 'voy', code: 'VOY', name: 'Voyatton', tone: 'voy' },
}

type SortKey = NonNullable<(typeof sortableColumns)[number][0]>
type Sort = { key: SortKey; direction: 'ascending' | 'descending' }
type FactoryField = { id: number; factoryId: string }
type ProductFields = { chineseName: string; boxes: readonly [string, string]; factories: FactoryField[] }
type ProductDraft = { fields: ProductFields; original: ProductFields; revision: string | null }
type SaveState = { kind: 'saving' | 'saved' | 'error' | 'conflict'; message: string }
type OutboundData = Omit<ChinaPurchaseData, 'products'> & {
  products: readonly (ChinaPurchaseProduct & {
    photoAvailable?: boolean
    chineseName?: string | null
    boxQuantities?: ChinaOutboundBoxQuantities
    factoryIds?: readonly string[]
    settingsRevision?: string | null
  })[]
}
const emptyBoxes = ['', ''] as const

function factoryFields(ids: readonly string[] | undefined): FactoryField[] {
  return (ids?.length ? ids : ['']).map((factoryId, id) => ({ factoryId, id }))
}

function sameFields(left: ProductFields, right: ProductFields) {
  return left.chineseName === right.chineseName
    && left.boxes.every((box, index) => box === right.boxes[index])
    && sameFactories(left, right)
}

function sameFactories(left: ProductFields, right: ProductFields) {
  return left.factories.map(field => field.factoryId).join(',') === right.factories.map(field => field.factoryId).join(',')
}

function boxQuantity(value: string) {
  const text = value.trim()
  if (!text) return null
  const number = Number(text)
  return /^[0-9]+$/.test(text) && number > 0 && number <= 2_147_483_647 ? number : undefined
}

function compareOutboundRows(
  left: { missingRequired: boolean; sortValues: Record<SortKey, string> },
  right: { missingRequired: boolean; sortValues: Record<SortKey, string> },
  sort: Sort | null,
) {
  if (left.missingRequired !== right.missingRequired) return left.missingRequired ? -1 : 1
  if (!sort) return 0
  const order = sortCollator.compare(left.sortValues[sort.key], right.sortValues[sort.key])
  return sort.direction === 'ascending' ? order : -order
}

type OutboundViewProps = {
  data: OutboundData
  preview: boolean
  loading: boolean
  catalogError?: string
  editor?: ChinaOutboundEditor
  notice?: ReactNode
  shipmentDate?: string
  onStartShipment?: (selection: ChinaShipmentStart) => void
  savedShipments?: SavedShipments
}

type SavedShipments = {
  documents?: readonly ShipmentDocumentSummary[]
  loading: boolean
  error: boolean
  onRefresh: () => void
}

export function ChinaPurchaseOutboundView(props: OutboundViewProps) {
  const { profile, session } = useAuth()
  const actorId = profile?.status === 'active' && profile.id === session?.user.id ? profile.id : undefined
  const companyId = profile?.companyId ?? ''
  const localIdentity = import.meta.env.DEV && actorId
    ? outboundLocalImportKey(window.location.hostname, companyId, actorId)
    : undefined
  const previewIdentity = CHINA_PURCHASE_PREVIEW_AVAILABLE ? chinaShipmentPreviewBrowserIdentity(companyId, actorId, localIdentity) : undefined
  const localImportKey = props.preview ? localIdentity : undefined
  const editor = !props.preview && actorId && companyId ? props.editor : undefined
  return <OutboundProductPanel key={localImportKey ?? JSON.stringify([props.preview, companyId, actorId])}
    {...props} editor={editor} localImportKey={localImportKey}
    factoryStorageKey={props.preview && previewIdentity ? outboundFactoryDirectoryKey(previewIdentity) : undefined}
    regionStorageKey={previewIdentity ? shipmentRegionDirectoryKey(previewIdentity) : undefined} />
}

function OutboundProductPanel({
  data, preview, loading, catalogError, editor, notice, shipmentDate, onStartShipment, localImportKey, factoryStorageKey, regionStorageKey,
  savedShipments,
}: OutboundViewProps & { localImportKey?: string; factoryStorageKey?: string; regionStorageKey?: string }) {
  const [showSaved, setShowSaved] = useState(false)
  const showShipmentList = Boolean(showSaved && savedShipments)
  const [shipmentDialogOpen, setShipmentDialogOpen] = useState(false)
  const [regionDirectoryOpen, setRegionDirectoryOpen] = useState(false)
  const [shipmentRegions, setShipmentRegions] = useState(() => readLocalShipmentRegions(regionStorageKey))
  const [factoryDialogOpen, setFactoryDialogOpen] = useState(false)
  const [localFactories, setLocalFactories] = useState(() => readOutboundFactories(factoryStorageKey))
  const [sort, setSort] = useState<Sort | null>(null)
  const [productDrafts, setProductDrafts] = useState<Record<string, ProductDraft>>({})
  const [savedSettings, setSavedSettings] = useState<Record<string, { previousRevision: string | null; settings: ChinaOutboundProductSettings }>>({})
  const [saveStates, setSaveStates] = useState<Record<string, SaveState>>({})
  const savingRows = useRef(new Set<string>())
  const [localImport, setLocalImport] = useState(() => readOutboundLocalImport(localImportKey))
  const [importing, setImporting] = useState(false)
  const [importError, setImportError] = useState('')
  const [search, setSearch] = useState('')
  const [factoryFilter, setFactoryFilter] = useState('')
  const [visibleLimit, setVisibleLimit] = useState(pageSize)
  const importInput = useRef<HTMLInputElement>(null)
  const focusBeforeEdit = useRef<HTMLElement | null>(null)
  const panelId = useId()
  const brands = new Map(data.brands.map(brand => [brand.id, brand]))
  const companyBrands = useChinaPurchaseBrands()
  const factories = preview ? localFactories : editor?.factories ?? []
  const factoryNames = new Map(factories.map(factory => [factory.id, factory.name]))
  const activeFactoryId = factoryNames.has(factoryFilter) ? factoryFilter : ''
  const selectedFactoryIds = new Set(Object.values(productDrafts).flatMap(draft =>
    draft.fields.factories.map(field => field.factoryId).filter(Boolean)))
  const importBrandIds = {
    M: data.brands.find(brand => brand.code === 'MAS')?.id ?? previewImportBrands.M.id,
    V: data.brands.find(brand => brand.code === 'VOY')?.id ?? previewImportBrands.V.id,
  }
  const registeredKeys = new Set(data.products.map(product => `${product.brandId}:${product.sku}`))
  const importedNames = new Map<string, string>()
  const addedProducts: OutboundData['products'][number][] = []
  for (const imported of localImport.rows) {
    const prefix = imported.sku.startsWith('M') ? 'M' : 'V'
    const brandId = importBrandIds[prefix]
    const key = `${brandId}:${imported.sku}`
    importedNames.set(key, imported.chineseName)
    if (registeredKeys.has(key)) continue
    if (!brands.has(brandId)) brands.set(brandId, previewImportBrands[prefix])
    addedProducts.push({ id: `local-outbound:${key}`, brandId, sku: imported.sku, name: '', rounds: [] })
  }
  const searchable = !preview || Boolean(localImportKey)
  const searchLabel = !preview ? '품번, 상품명 또는 중국어 이름 검색'
    : localImportKey ? '품번 또는 중국어 이름 검색' : '품번 또는 상품명 검색'
  const query = searchable ? search.normalize('NFKC').trim().toLocaleLowerCase() : ''
  const rows = [...data.products, ...addedProducts].map((product, sourceIndex) => {
    const brand = brands.get(product.brandId)
    const serverRevision = product.settingsRevision ?? null
    const saved = savedSettings[product.id]
    const loadedSettings = saved?.previousRevision === serverRevision ? saved.settings : product
    const revision = loadedSettings.settingsRevision ?? null
    const chineseName = preview ? importedNames.get(`${product.brandId}:${product.sku}`) : loadedSettings.chineseName
    const initialFields: ProductFields = {
      chineseName: chineseName ?? '',
      boxes: preview ? exampleBoxQuantities[sourceIndex] ?? emptyBoxes
        : [loadedSettings.boxQuantities?.[0]?.toString() ?? '', loadedSettings.boxQuantities?.[1]?.toString() ?? ''],
      factories: factoryFields(preview ? undefined : loadedSettings.factoryIds),
    }
    const draft = productDrafts[product.id]
    const fields = draft?.fields ?? initialFields
    // Draft input stays in place during live search and sorting until it is saved.
    const listed = preview ? fields : initialFields
    const missingRequired = (preview || Boolean(editor)) && listed.factories.some(field => !factoryNames.has(field.factoryId))
    return {
      product, brand, fields, initialFields, revision, draft, listed, missingRequired,
      sortValues: {
        brand: brand?.name ?? '',
        sku: product.sku,
        productName: product.name.trim(),
        chineseName: listed.chineseName.trim(),
        factories: listed.factories.map(field => factoryNames.get(field.factoryId)).filter(Boolean).join(' · '),
      },
    }
  }).filter(({ product, listed }) =>
    (!activeFactoryId || listed.factories.some(field => field.factoryId === activeFactoryId))
    && (!query || [product.sku, product.name, listed.chineseName].some(value =>
      value.normalize('NFKC').toLocaleLowerCase().includes(query))))
    .sort((left, right) => compareOutboundRows(left, right, sort))
  const visibleRows = searchable ? rows.slice(0, visibleLimit) : rows
  const totalProducts = data.products.length + addedProducts.length

  useEffect(() => {
    if (factoryFilter && !activeFactoryId) {
      setFactoryFilter('')
      setVisibleLimit(pageSize)
    }
  }, [activeFactoryId, factoryFilter])

  useLayoutEffect(() => {
    const previous = focusBeforeEdit.current
    focusBeforeEdit.current = null
    if (previous?.isConnected && document.activeElement === document.body) previous.focus({ preventScroll: !preview })
  }, [productDrafts, preview])

  function updateFields(productId: string, initialFields: ProductFields, revision: string | null, update: (fields: ProductFields) => ProductFields) {
    const active = document.activeElement
    focusBeforeEdit.current = active instanceof HTMLElement ? active : null
    setProductDrafts(current => {
      const draft = current[productId] ?? { fields: initialFields, original: initialFields, revision }
      const fields = update(draft.fields)
      if (!preview && sameFields(fields, draft.original)) {
        const next = { ...current }
        delete next[productId]
        return next
      }
      return { ...current, [productId]: { ...draft, fields } }
    })
    setSaveStates(current => {
      if (!current[productId] || current[productId].kind === 'conflict') return current
      const next = { ...current }
      delete next[productId]
      return next
    })
  }

  async function saveProduct(productId: string, draft: ProductDraft) {
    if (!editor || savingRows.current.has(productId)) return
    const setStatus = (status: SaveState) => setSaveStates(current => ({ ...current, [productId]: status }))
    const [firstBox, secondBox] = draft.fields.boxes.map(boxQuantity)
    if (firstBox === undefined || secondBox === undefined) {
      return setStatus({ kind: 'error', message: '박스당 수량은 비워 두거나 1 이상의 정수를 입력해 주세요.' })
    }
    const factoryIds = draft.fields.factories.map(field => field.factoryId)
    if (!factoryIds.length || factoryIds.some(id => !factoryNames.has(id))) {
      return setStatus({ kind: 'error', message: '모든 생산공장 칸을 선택하거나 빈 칸을 제거해 주세요.' })
    }
    if (new Set(factoryIds).size !== factoryIds.length) {
      return setStatus({ kind: 'error', message: '같은 공장을 두 번 선택할 수 없습니다.' })
    }
    savingRows.current.add(productId)
    setStatus({ kind: 'saving', message: '저장 중…' })
    try {
      const saved = await editor.saveProduct({
        id: productId, expectedRevision: draft.revision, chineseName: draft.fields.chineseName.trim(),
        boxQuantities: [firstBox, secondBox], factoryIds,
      })
      setSavedSettings(current => ({ ...current, [productId]: { previousRevision: draft.revision, settings: saved } }))
      setProductDrafts(current => {
        const next = { ...current }
        delete next[productId]
        return next
      })
      setStatus({ kind: 'saved', message: '저장됨' })
    } catch (error) {
      const code = chinaOutboundWriteErrorCode(error)
      setStatus({
        kind: code === 'PT409' ? 'conflict' : 'error',
        message: code === 'PT409' ? '다른 곳에서 상품 설정이 변경됐습니다. 입력값을 남겨 두었습니다.'
          : code === '42501' || code === 'PGRST301' ? '이 상품을 수정할 권한이 없습니다.'
          : code === '22023' ? '공장 선택과 박스당 수량을 확인해 주세요.'
          : '저장 결과를 확인하지 못했습니다. 입력값을 유지했습니다.',
      })
    } finally {
      savingRows.current.delete(productId)
    }
  }

  function reviewLatest(productId: string, draft: ProductDraft, latest: ProductFields, revision: string | null) {
    const { fields, original } = draft
    const merged: ProductFields = {
      chineseName: fields.chineseName === original.chineseName ? latest.chineseName : fields.chineseName,
      boxes: [
        fields.boxes[0] === original.boxes[0] ? latest.boxes[0] : fields.boxes[0],
        fields.boxes[1] === original.boxes[1] ? latest.boxes[1] : fields.boxes[1],
      ],
      factories: sameFactories(fields, original) ? latest.factories : fields.factories,
    }
    setProductDrafts(current => {
      const next = { ...current }
      if (sameFields(merged, latest)) delete next[productId]
      else next[productId] = { fields: merged, original: latest, revision }
      return next
    })
    setSaveStates(current => {
      const next = { ...current }
      delete next[productId]
      return next
    })
  }

  async function importSkus(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (!file || !localImportKey) return
    setImporting(true)
    setImportError('')
    try {
      setLocalImport(saveOutboundLocalImport(localImportKey, await file.text()))
      setSearch('')
      setVisibleLimit(pageSize)
    } catch (error) {
      setImportError(error instanceof Error && error.name === 'Error'
        ? error.message : '브라우저에 품번을 저장하지 못했습니다.')
    } finally {
      setImporting(false)
    }
  }

  return <>
    <div role="group" aria-label="출고작업 보기" className="mb-3 flex flex-wrap items-center gap-2">
      <div className="flex items-center gap-2">
        <Button type="button" size="sm" variant={showShipmentList ? 'outline' : 'default'}
          aria-controls={panelId} aria-pressed={!showShipmentList} onClick={() => setShowSaved(false)}>ALL PRODUCT</Button>
        <span aria-hidden="true" className="h-4 w-px bg-primary" />
      </div>
      {savedShipments && <Button type="button" size="sm" variant={showShipmentList ? 'default' : 'outline'}
        aria-controls={panelId + '-saved'} aria-pressed={showShipmentList} onClick={() => setShowSaved(true)}>저장된 납품서</Button>}
      {shipmentDate && onStartShipment && <div className="flex items-center gap-2">
        <Button type="button" size="sm" aria-haspopup="dialog" onClick={() => setShipmentDialogOpen(true)}>
          <Plus aria-hidden="true" />출고장 추가
        </Button>
        <span aria-hidden="true" className="h-4 w-px bg-primary" />
      </div>}
    </div>
    {!showShipmentList && notice}
    {savedShipments && <div id={panelId + '-saved'} hidden={!showShipmentList}>
      {showShipmentList && <SavedShipmentList {...savedShipments} />}
    </div>}
    <div id={panelId} hidden={showShipmentList}>
      <section aria-label={preview ? '전체 출고 품목 시안' : '전체 출고 품목'} className="min-w-0 space-y-3">
        {preview && <div className="flex flex-wrap items-center gap-2 text-sm">
          <span>진행률 <strong className="tabular-nums text-primary">21.7%</strong></span>
          <div role="progressbar" aria-label="예시 출고 진행률" aria-valuemin={0} aria-valuemax={100} aria-valuenow={21.7}
            className="h-2.5 w-28 overflow-hidden rounded-full bg-muted sm:w-36">
            <div className="h-full rounded-full bg-primary" style={{ width: '21.7%' }} />
          </div>
        </div>}
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex max-w-full flex-wrap items-center gap-2">
            <div className="whitespace-nowrap text-sm">총 상품 수 <strong className="tabular-nums">
              {loading || catalogError ? '—' : `${totalProducts.toLocaleString('ko-KR')}개`}
            </strong></div>
            <div className="relative w-52 max-w-full sm:w-60">
              <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-2.5 size-4 text-muted-foreground" />
              <Input type="search" aria-label={searchable ? searchLabel : searchLabel + ' 시안'}
                placeholder="상품 검색" className="pl-9"
                {...(searchable ? { value: search, onChange: (event: ChangeEvent<HTMLInputElement>) => {
                  setSearch(event.currentTarget.value)
                  setVisibleLimit(pageSize)
                } } : {})} />
            </div>
          </div>
          <ChinaPurchaseFactoryFilters factories={[...factories].sort((left, right) => sortCollator.compare(left.name, right.name))}
            activeId={activeFactoryId} onChange={id => {
              setFactoryFilter(id)
              setVisibleLimit(pageSize)
            }} />
          {localImportKey && <div className="flex sm:ml-auto">
            <input ref={importInput} type="file" accept=".tsv,.txt,text/tab-separated-values,text/plain" hidden onChange={importSkus} />
            <Button type="button" variant="outline" size="sm" disabled={importing} onClick={() => importInput.current?.click()}>
              {importing ? '가져오는 중…' : '기존 품번 가져오기'}
            </Button>
          </div>}
        </div>
        {localImport.lastSkuCount > 0 && <p role="status" className="text-sm text-muted-foreground">
          가져온 품번 {localImport.lastSkuCount.toLocaleString('ko-KR')}개 · 중국어 이름 {localImport.lastNameCount.toLocaleString('ko-KR')}개
        </p>}
        {importError && <p role="alert" className="text-sm text-danger">{importError}</p>}
        {catalogError && <p role="alert" className="text-sm text-danger">{catalogError}</p>}
        <Card className="overflow-hidden rounded-xl p-0">
          <div className="overflow-x-auto" role="region" aria-label="출고 품목 표 가로 스크롤" tabIndex={0}>
          <table className="w-full min-w-[800px] text-sm">
            <caption className="sr-only">전체 출고 품목</caption>
            <thead className="bg-muted-foreground text-background">
              <tr>
                <th colSpan={5} className="border-b border-background/30 px-3 py-2 text-center">ALL</th>
                <th className="border-b border-background/30 px-3 py-2 text-center">
                  <Button type="button" variant="outline" size="icon" title="공장 목록 관리" aria-label="공장 목록 관리"
                    aria-haspopup="dialog" disabled={!factoryStorageKey && !editor}
                    onClick={() => setFactoryDialogOpen(true)}><Plus aria-hidden="true" /></Button>
                </th>
              </tr>
              <tr>
                {sortableColumns.map(([key, label]) => {
                  const direction = key && sort?.key === key ? sort.direction : undefined
                  const SortIcon = direction === 'ascending' ? ArrowUp : direction === 'descending' ? ArrowDown : ArrowDownUp
                  return <th key={label} scope="col" aria-sort={direction} className="whitespace-nowrap px-3 py-2 text-left font-semibold">
                    {key ? <button type="button" className="inline-flex items-center gap-1 rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2"
                      onClick={() => setSort(current => ({
                        key,
                        direction: current?.key === key && current.direction === 'ascending' ? 'descending' : 'ascending',
                      }))}>
                      {label}<SortIcon aria-hidden="true" className="size-3.5" />
                    </button> : label}
                  </th>
                })}
              </tr>
            </thead>
            <tbody>
              {visibleRows.map(({ product, brand, fields, initialFields, revision, draft, missingRequired }) => {
                const savedState = saveStates[product.id]
                const status = savedState?.kind === 'conflict' && !draft ? undefined : savedState
                const saving = status?.kind === 'saving'
                const differentRevision = !preview && draft && draft.revision !== revision
                const conflict = status?.kind === 'conflict' || differentRevision
                const canEdit = (preview || Boolean(editor)) && !saving
                return <tr key={product.id} className={`border-t border-border${missingRequired ? ' bg-warning/15' : ''}`}>
                  <td className="px-3 py-2"><div className="china-po china-po-outbound-brand">
                    {purchaseHasOpenFirstPlanningRound(product) && <span className="china-po-new" role="img" aria-label="신규발주">N</span>}
                    <ChinaPurchaseBrandMark brand={brand} companyBrand={companyBrands.get(product.brandId)} />
                  </div></td>
                  <th scope="row" className="px-3 py-2 text-left">
                    <div className="flex items-center gap-2">
                      <OutboundProductPhoto productId={product.id} imageUrl={product.imageUrl}
                        representativeImagePath={preview ? undefined : product.representativeImagePath}
                        canLoad={!preview && product.photoAvailable === true} />
                      <span className="font-semibold text-primary">{product.sku}</span>
                    </div>
                  </th>
                  <td className="min-w-44 px-3 py-2">{product.name}</td>
                  <td className="min-w-36 px-3 py-2">
                    <Input aria-label={`${product.sku} 중국어 이름`} placeholder={preview ? '중국어 이름' : undefined}
                      value={fields.chineseName} readOnly={!canEdit} className="read-only:bg-muted/40"
                      onChange={canEdit ? event => {
                        const chineseName = event.currentTarget.value
                        updateFields(product.id, initialFields, revision, current => ({ ...current, chineseName }))
                      } : undefined} />
                  </td>
                  <td className="w-36 px-3 py-2"><div className="grid w-28 grid-cols-2 gap-2">
                    {([0, 1] as const).map(box => <Input key={box} inputMode="numeric" className="px-2 text-right tabular-nums read-only:bg-muted/40"
                      aria-label={`${product.sku} Box 당 수량 ${box + 1}`} value={fields.boxes[box]} readOnly={!canEdit}
                      onChange={canEdit ? event => {
                        const value = event.currentTarget.value
                        updateFields(product.id, initialFields, revision, current => ({
                          ...current, boxes: box === 0 ? [value, current.boxes[1]] : [current.boxes[0], value],
                        }))
                      } : undefined} />)}
                  </div></td>
                  <td className="px-3 py-2">
                    <ProductFactoryFields sku={product.sku} editable={canEdit} unique={!preview} fields={fields.factories} factories={factories}
                      onChange={update => updateFields(product.id, initialFields, revision, current => ({ ...current, factories: update(current.factories) }))} />
                    {!preview && (draft || status) && <div className="mt-2 flex flex-wrap items-center gap-2">
                      {draft && editor && <Button type="button" size="sm" aria-label={`${product.sku} 설정 저장`} disabled={saving || conflict}
                        onClick={() => void saveProduct(product.id, draft)}>{saving ? '저장 중…' : '저장'}</Button>}
                      {status && !saving && <span className={`text-xs ${status.kind === 'saved' ? 'text-muted-foreground' : 'text-danger'}`}
                        role={status.kind === 'saved' ? 'status' : 'alert'}>{status.message}</span>}
                      {differentRevision && !status && <span className="text-xs text-danger" role="alert">
                        다른 곳에서 상품 설정이 변경됐습니다. 입력값을 남겨 두었습니다.
                      </span>}
                      {draft && editor && conflict && revision !== draft.revision && <Button type="button" variant="outline" size="sm"
                        onClick={() => reviewLatest(product.id, draft, initialFields, revision)}>최신 값과 내 입력 합치기</Button>}
                    </div>}
                  </td>
                </tr>
              })}
              {visibleRows.length === 0 && <tr><td colSpan={6} className="px-3 py-6 text-center text-muted-foreground">
                {loading ? '품목을 불러오는 중입니다.' : query ? '검색 결과가 없습니다.'
                  : activeFactoryId ? '선택한 공장에 해당하는 품목이 없습니다.' : '표시할 품목이 없습니다.'}
              </td></tr>}
            </tbody>
          </table>
          </div>
        </Card>
        {rows.length > visibleRows.length && <Button type="button" variant="outline" size="sm" onClick={() => setVisibleLimit(limit => limit + pageSize)}>
          품목 더 보기 ({visibleRows.length.toLocaleString('ko-KR')} / {rows.length.toLocaleString('ko-KR')})
        </Button>}
      </section>
    </div>
    {shipmentDialogOpen && shipmentDate && onStartShipment && <WorkspaceTabOverlay>
      <ChinaShipmentStartDialog initialDate={shipmentDate} regions={shipmentRegions}
        onManageRegions={regionStorageKey ? () => setRegionDirectoryOpen(true) : undefined}
        onClose={() => {
          setRegionDirectoryOpen(false)
          setShipmentDialogOpen(false)
        }} onConfirm={onStartShipment} />
    </WorkspaceTabOverlay>}
    {shipmentDialogOpen && regionStorageKey && regionDirectoryOpen && <WorkspaceTabOverlay>
      <ChinaShipmentRegionDirectoryDialog regions={shipmentRegions} onClose={() => setRegionDirectoryOpen(false)}
        onSave={next => {
          saveLocalShipmentRegions(regionStorageKey, next)
          setShipmentRegions(next)
        }} />
    </WorkspaceTabOverlay>}
    {factoryDialogOpen && <WorkspaceTabOverlay>
      <ChinaPurchaseFactoryDirectoryDialog factories={factories} selectedFactoryIds={selectedFactoryIds}
        editor={editor} onSave={factoryStorageKey ? next => {
          saveOutboundFactories(factoryStorageKey, next)
          setLocalFactories(next)
        } : undefined} onClose={() => setFactoryDialogOpen(false)} />
    </WorkspaceTabOverlay>}
  </>
}

function SavedShipmentList({ documents, loading, error, onRefresh }: SavedShipments) {
  return <Card className="overflow-hidden" aria-label="저장된 납품서 목록">
    <div className="flex items-center justify-end gap-2 px-3 py-2">
      {error && <p role="alert" className="mr-auto text-sm text-danger">저장된 납품서 목록을 불러오지 못했습니다.</p>}
      <Button type="button" variant="outline" size="sm" disabled={loading} onClick={onRefresh}>
        <RefreshCw aria-hidden="true" /> 새로고침
      </Button>
    </div>
    {!documents?.length ? (loading || !error) && <p className="px-3 py-5 text-sm text-muted-foreground" role="status">
      {loading ? '저장된 납품서를 불러오는 중입니다.' : '저장된 납품서가 없습니다.'}
    </p> : <div className="overflow-x-auto" aria-busy={loading}>
      <table className="w-full whitespace-nowrap text-left text-sm">
        <thead className="bg-primary text-primary-foreground"><tr>
          {['제목', '출고 지역', '선적일', '상태'].map(label => <th key={label} scope="col" className="px-3 py-2">{label}</th>)}
        </tr></thead>
        <tbody>
          {documents.map(shipment => {
            const href = chinaSavedShipmentPreviewHref(shipment)
            const title = chinaShipmentPreviewTitle(shipment)
            const status = shipment.finalizedAt ? '확정 완료' : shipment.pendingLabelChange ? '라벨 확인 대기'
              : shipment.boxCount > 0 ? '라벨 발급' : '작성 중'
            return <tr key={shipment.fileId} className="border-t border-border">
              <td className="px-3 py-2 font-medium">
                {href ? <Link to={href} className="text-primary underline-offset-2 hover:underline focus-visible:underline">{title}</Link> : title}
              </td>
              <td className="px-3 py-2">{shipment.shipmentRegion}</td>
              <td className="px-3 py-2 tabular-nums">{shipment.shippedOn}</td>
              <td className="px-3 py-2">{status}</td>
            </tr>
          })}
        </tbody>
      </table>
    </div>}
  </Card>
}

const photoVisibility = new WeakMap<Element, (visible: boolean) => void>()
let photoObserver: IntersectionObserver | undefined

type OutboundPhotoProps = {
  productId: string
  imageUrl?: string
  representativeImagePath?: string
  canLoad: boolean
}

function OutboundProductPhoto({ productId, imageUrl, representativeImagePath, canLoad }: OutboundPhotoProps) {
  const active = useWorkspaceTabActivity()
  const deferred = representativeImagePath || (!imageUrl && canLoad)
  return <span className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-md bg-muted text-muted-foreground">
    {deferred && active
      ? <DeferredOutboundProductPhoto productId={productId} imageUrl={imageUrl} representativeImagePath={representativeImagePath} canLoad={canLoad} />
      : <OutboundPhotoImage imageUrl={representativeImagePath ? undefined : imageUrl} />}
  </span>
}

function DeferredOutboundProductPhoto({ productId, imageUrl, representativeImagePath, canLoad }: OutboundPhotoProps) {
  const anchor = useRef<HTMLSpanElement>(null)
  const [nearby, setNearby] = useState(false)

  useEffect(() => {
    const element = anchor.current
    if (!element || typeof IntersectionObserver === 'undefined') return
    const observer = photoObserver ??= new IntersectionObserver(entries => {
      for (const entry of entries) photoVisibility.get(entry.target)?.(entry.isIntersecting)
    }, { rootMargin: '96px' })
    photoVisibility.set(element, setNearby)
    observer.observe(element)
    return () => {
      observer.unobserve(element)
      photoVisibility.delete(element)
    }
  }, [])

  return <span ref={anchor} className="grid size-full place-items-center">
    {nearby
      ? representativeImagePath
        ? <RepresentativeOutboundProductPhoto path={representativeImagePath} productId={productId} imageUrl={imageUrl} canLoad={canLoad} />
        : <LegacyOutboundProductPhoto productId={productId} imageUrl={imageUrl} canLoad={canLoad} />
      : <OutboundPhotoImage />}
  </span>
}

function RepresentativeOutboundProductPhoto({ path, productId, imageUrl, canLoad }: Omit<OutboundPhotoProps, 'representativeImagePath'> & { path: string }) {
  const { url, pending } = useProductRepresentativeImage(path)
  const [failedUrl, setFailedUrl] = useState<string>()
  if (url && url !== failedUrl) {
    return <img src={url} alt="" loading="lazy" decoding="async" className="size-full object-cover"
      onError={() => setFailedUrl(url)} />
  }
  return pending
    ? <OutboundPhotoImage />
    : <LegacyOutboundProductPhoto productId={productId} imageUrl={imageUrl} canLoad={canLoad} />
}

function LegacyOutboundProductPhoto({ productId, imageUrl, canLoad }: Omit<OutboundPhotoProps, 'representativeImagePath'>) {
  return imageUrl || !canLoad
    ? <OutboundPhotoImage imageUrl={imageUrl} />
    : <QueriedOutboundProductPhoto productId={productId} />
}

function QueriedOutboundProductPhoto({ productId }: { productId: string }) {
  const { data: imageUrl } = useChinaOutboundPurchasePhoto(productId, true)
  return <OutboundPhotoImage imageUrl={imageUrl} />
}

function OutboundPhotoImage({ imageUrl }: { imageUrl?: string | null }) {
  const src = useProductRepresentativeUrl(imageUrl)
  return src
    ? <img src={src} alt="" loading="lazy" decoding="async" className="size-full object-cover" />
    : <ImageOff aria-hidden="true" className="size-4" />
}

function ProductFactoryFields({ sku, editable, unique, fields, factories, onChange }: {
  sku: string
  editable: boolean
  unique: boolean
  fields: FactoryField[]
  factories: readonly OutboundFactory[]
  onChange: (update: (fields: FactoryField[]) => FactoryField[]) => void
}) {
  const firstFactory = useRef<HTMLSelectElement>(null)

  function addField() {
    onChange(current => [...current, { id: (current.at(-1)?.id ?? 0) + 1, factoryId: '' }])
  }

  function removeField(id: number) {
    firstFactory.current?.focus()
    onChange(current => current.filter(field => field.id !== id))
  }

  return (
    <div className="min-w-48 space-y-2">
      {fields.map(({ id, factoryId }, index) => (
        <div key={id} className="flex items-center gap-2">
          <Select ref={id === 0 ? firstFactory : undefined} className="min-w-0 flex-1"
            aria-label={`${sku} 생산공장 ${index + 1}`} value={factoryId} required disabled={!editable}
            onChange={event => {
              const factoryId = event.currentTarget.value
              onChange(current => current.map(field => field.id === id ? { ...field, factoryId } : field))
            }}>
            <option value="">공장 선택</option>
            {factories.map(factory => <option key={factory.id} value={factory.id}
              disabled={unique && fields.some(field => field.id !== id && field.factoryId === factory.id)}>{factory.name}</option>)}
          </Select>
          <span aria-hidden="true" className="shrink-0 text-xs text-danger">필수</span>
          {id === 0
            ? <Button type="button" variant="outline" size="icon" className="shrink-0"
                aria-label={`${sku} 공장 선택칸 추가`} title="이 상품에 공장 선택칸 추가" disabled={!editable} onClick={addField}>
                <Plus aria-hidden="true" />
              </Button>
            : <Button type="button" variant="outline" size="icon" className="shrink-0"
                aria-label={`${sku} 공장 선택칸 ${index + 1} 제거`} title="공장 선택칸 제거" disabled={!editable} onClick={() => removeField(id)}>
                <Minus aria-hidden="true" />
              </Button>}
        </div>
      ))}
    </div>
  )
}
