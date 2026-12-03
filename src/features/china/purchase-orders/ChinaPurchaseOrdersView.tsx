import { useEffect, useId, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { Menu } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import {
  formatPurchaseQuantity, purchaseElapsedDays, purchaseIsOverdue, purchaseRemaining, purchaseShortDate,
  type ChinaPurchaseAudience, type ChinaPurchaseBrand, type ChinaPurchaseData,
  type ChinaPurchaseProduct, type ChinaPurchaseRound,
} from './china-purchase-model'
import './china-purchase-orders.css'

type Props = {
  data: ChinaPurchaseData
  today: string
  audience: ChinaPurchaseAudience
  settingsControl?: ReactNode
  factories?: readonly { id: string; name: string }[]
  factoryProducts?: ReadonlyMap<string, ReadonlySet<string>>
  unreadFolderIds: readonly string[]
  onUnreadFolderDisplayed?: (folderId: string) => void
  onOpenHistory: (product: ChinaPurchaseProduct, round?: ChinaPurchaseRound) => void
  onOpenPhoto: (product: ChinaPurchaseProduct) => void
  onRequest?: (product: ChinaPurchaseProduct, round: ChinaPurchaseRound) => void
  onComplete?: (product: ChinaPurchaseProduct, round: ChinaPurchaseRound) => void
}

type Totals = { ordered: number; remaining: number; overdue: number }
type FolderTotals = { remaining: number; fresh: boolean; productIds: Set<string> }
type Sort = { key: 'sku'; descending: boolean } | { key: 'date'; round: number; descending: boolean }
const firstRoundSort: Sort = { key: 'date', round: 1, descending: false }
const blankTotals = (): Totals => ({ ordered: 0, remaining: 0, overdue: 0 })
const numberFormat = formatPurchaseQuantity
const collator = new Intl.Collator('ko', { numeric: true })

function addRound(totals: Totals, round: ChinaPurchaseRound, today: string) {
  const remaining = openQuantity(round)
  totals.ordered += round.orderedQuantity
  totals.remaining += remaining
  if (purchaseIsOverdue(round, today)) totals.overdue += remaining
}

function openQuantity(round: ChinaPurchaseRound) {
  return round.closed ? 0 : purchaseRemaining(round)
}

function openDateLabel(date: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  return match ? `${match[1].slice(2)}년 ${Number(match[2])}월 ${Number(match[3])}일` : date
}

function BrandMark({ brand }: { brand?: ChinaPurchaseBrand }) {
  return <span className="china-po-mark" data-tone={brand?.tone ?? 'neutral'} title={brand?.name}>{brand?.code ?? '—'}</span>
}

export function ChinaPurchaseOrdersView({ data, today, audience, settingsControl, factories, factoryProducts,
  unreadFolderIds, onUnreadFolderDisplayed, onOpenHistory, onOpenPhoto, onRequest, onComplete }: Props) {
  const [mode, setMode] = useState<'all' | 'new'>('all')
  const [brandId, setBrandId] = useState('')
  const [folderId, setFolderId] = useState('')
  const [search, setSearch] = useState('')
  const [factoryId, setFactoryId] = useState('')
  const [newFirst, setNewFirst] = useState(false)
  const [sort, setSort] = useState<Sort>(firstRoundSort)
  const unreadDescriptionPrefix = useId()

  const brands = useMemo(() => new Map(data.brands.map(brand => [brand.id, brand])), [data.brands])
  const activeFolder = data.folders.find(folder => folder.id === folderId)
  const activeBrand = brands.get(brandId)
  const activeFactory = factories?.find(factory => factory.id === factoryId)
  const matchingFactoryProducts = activeFactory ? factoryProducts?.get(activeFactory.id) : undefined
  const unreadFolders = new Set(unreadFolderIds)
  const hasUnreadFolders = data.folders.some(folder => unreadFolders.has(folder.id))
  const displayedUnreadFolderId = activeFolder && unreadFolders.has(activeFolder.id) ? activeFolder.id : undefined
  const showSheet = Boolean(activeFolder) || !hasUnreadFolders

  useEffect(() => {
    if (displayedUnreadFolderId) onUnreadFolderDisplayed?.(displayedUnreadFolderId)
  }, [displayedUnreadFolderId, onUnreadFolderDisplayed])

  useEffect(() => {
    if (factoryId && factories && !activeFactory) setFactoryId('')
  }, [activeFactory, factories, factoryId])

  const { rows, all, fresh, folders } = useMemo(() => {
    const all = blankTotals()
    const fresh = blankTotals()
    const folders = new Map<string, FolderTotals>()
    const rows = data.products.map(product => {
      const isNew = product.rounds.some(round => round.number === 1 && round.source === 'planning')
      for (const round of product.rounds) {
        addRound(all, round, today)
        if (isNew) addRound(fresh, round, today)
        if (!round.folderId) continue
        const folder = folders.get(round.folderId) ?? { remaining: 0, fresh: false, productIds: new Set<string>() }
        folder.remaining += openQuantity(round)
        folder.fresh ||= round.source === 'planning'
        folder.productIds.add(product.id)
        folders.set(round.folderId, folder)
      }
      const openRounds = product.rounds.filter(round => openQuantity(round) > 0).sort((a, b) => a.number - b.number)
      return { product, openRounds, isNew }
    })
    return { rows, all, fresh, folders }
  }, [data.products, today])

  const visibleFolders = mode === 'all' || hasUnreadFolders ? data.folders : data.folders
    .filter(folder => folder.id === activeFolder?.id || folders.get(folder.id)?.fresh || Boolean(folder.plannedProductCount))
    .sort((a, b) => (b.openedOn ?? '').localeCompare(a.openedOn ?? ''))
  const { visibleRows, totals, roundCount } = useMemo(() => {
    const query = search.trim().toLocaleLowerCase()
    const totals = blankTotals()
    let roundCount = 4
    const visibleRows = rows.flatMap(row => {
      const { product } = row
      if (!activeFolder) {
        if ((!row.isNew && mode === 'new') || (activeBrand && product.brandId !== activeBrand.id)) return []
        if (activeFactory && !matchingFactoryProducts?.has(product.id)) return []
        if (query && !product.sku.toLocaleLowerCase().includes(query) && !product.name.toLocaleLowerCase().includes(query)) return []
      }
      const openRounds = activeFolder ? row.openRounds.filter(round => round.folderId === activeFolder.id) : row.openRounds
      if (!openRounds.length) return []
      const summary = blankTotals()
      for (const round of openRounds) {
        addRound(totals, round, today)
        addRound(summary, round, today)
      }
      roundCount = Math.max(roundCount, openRounds.length)
      const historyProduct = activeFolder
        ? { ...product, rounds: product.rounds.filter(round => round.folderId === activeFolder.id) }
        : product
      return [{ ...row, product: historyProduct, openRounds, summary }]
    })
    visibleRows.sort((left, right) => {
      if (!activeFolder && newFirst && left.isNew !== right.isNew) return left.isNew ? -1 : 1
      if (sort.key === 'sku') return collator.compare(left.product.sku, right.product.sku) * (sort.descending ? -1 : 1)
      const a = left.openRounds[sort.round - 1]?.orderedOn
      const b = right.openRounds[sort.round - 1]?.orderedOn
      if (!a || !b) return Number(!a) - Number(!b)
      return a.localeCompare(b) * (sort.descending ? -1 : 1)
    })
    return { visibleRows, totals, roundCount }
  }, [activeBrand, activeFactory, activeFolder, matchingFactoryProducts, mode, newFirst, rows, search, sort, today])

  const roundNumbers = Array.from({ length: roundCount }, (_, index) => index + 1)
  const label = activeFolder?.name ?? activeBrand?.name ?? 'ALL'

  function selectMode(next: 'all' | 'new') {
    setFolderId('')
    setMode(next)
  }

  function sortByRound(round: number) {
    setNewFirst(false)
    setSort(previous => ({ key: 'date', round, descending: previous.key === 'date' && previous.round === round && !previous.descending }))
  }

  return (
    <Card className="china-po" aria-label="중국팀 발주서" data-audience={audience}>
      <div className="china-po-folders">
        <div className="china-po-overview">
          <Button type="button" variant="outline" className="china-po-scope" disabled={hasUnreadFolders} aria-pressed={!hasUnreadFolders && !activeFolder && mode === 'all'} onClick={() => selectMode('all')}>ALL</Button>
          <span><strong>{numberFormat(all.remaining)}</strong> / <strong className="china-po-blue">{numberFormat(all.overdue)}</strong></span>
          <Button type="button" variant="outline" className="china-po-scope" disabled={hasUnreadFolders} aria-pressed={!hasUnreadFolders && !activeFolder && mode === 'new'} onClick={() => selectMode('new')}>신규발주</Button>
          <span><strong>{numberFormat(fresh.remaining)}</strong> / <strong className="china-po-blue">{numberFormat(fresh.overdue)}</strong></span>
        </div>
        <div className="china-po-folder-scroll" aria-label="발주서 폴더">
          {visibleFolders.map(folder => {
            const stats = folders.get(folder.id)
            const count = stats?.productIds.size ?? 0
            const planned = folder.plannedProductCount ?? 0
            const openingPassed = Boolean(folder.openedOn && purchaseElapsedDays(folder.openedOn, today) > 0)
            const unread = unreadFolders.has(folder.id)
            const selected = activeFolder?.id === folder.id
            const unreadDescriptionId = `${unreadDescriptionPrefix}-${folder.id}`
            return (
              <div className="china-po-folder" key={folder.id}>
                <span className="china-po-folder-note">
                  {(stats?.fresh || planned > 0) && '신규발주'}
                  {unread && <span id={unreadDescriptionId} className="china-po-folder-unread">안 읽음</span>}
                </span>
                <Button type="button" variant="outline" className="china-po-folder-button"
                  data-unread={unread} aria-pressed={selected} aria-describedby={unread ? unreadDescriptionId : undefined}
                  disabled={hasUnreadFolders && !unread && !selected} onClick={() => setFolderId(folder.id)}>
                  <BrandMark brand={brands.get(folder.brandId)} />
                  <span className="china-po-folder-label">
                    <strong>{folder.name}</strong>
                    <small className={openingPassed ? 'china-po-blue' : undefined}>
                      {numberFormat(stats?.remaining ?? 0)}
                      {count < planned && <em> ({numberFormat(count)} / {numberFormat(planned)})</em>}
                    </small>
                  </span>
                </Button>
                <span className="china-po-folder-note">{folder.openedOn && `오픈일 : ${openDateLabel(folder.openedOn)}`}</span>
              </div>
            )
          })}
        </div>
        {settingsControl}
      </div>

      {!activeFolder && !hasUnreadFolders && (
        <div className="china-po-brand-row">
          <div className="china-po-brands" aria-label="브랜드">
            <Button type="button" variant="ghost" className="china-po-brand" data-tone="neutral" aria-label="전체 브랜드" aria-pressed={!activeBrand} onClick={() => setBrandId('')}>ALL</Button>
            {data.brands.map(brand => (
              <Button key={brand.id} type="button" variant="ghost" className="china-po-brand" data-tone={brand.tone} aria-label={brand.name} title={brand.name} aria-pressed={activeBrand?.id === brand.id} onClick={() => setBrandId(brand.id)}>{brand.code}</Button>
            ))}
          </div>
          <Input type="search" aria-label="품번 또는 상품명 검색" placeholder="품번 · 상품명 검색" value={search} onChange={event => setSearch(event.target.value)} />
          {!!factories?.length && <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="생산공장 필터">
            <Button type="button" size="sm" variant={activeFactory ? 'outline' : 'default'}
              aria-pressed={!activeFactory} onClick={() => setFactoryId('')}>전체 공장</Button>
            {factories.map(factory => <Button key={factory.id} type="button" size="sm"
              variant={activeFactory?.id === factory.id ? 'default' : 'outline'}
              aria-pressed={activeFactory?.id === factory.id} onClick={() => setFactoryId(factory.id)}>{factory.name}</Button>)}
          </div>}
        </div>
      )}

      {showSheet && <div className="china-po-scroll" role="region" aria-label="발주서 표 가로 스크롤" tabIndex={0}>
        <div className="china-po-sheet" data-folder={Boolean(activeFolder)} style={{ '--china-po-rounds': roundCount } as CSSProperties} role="table" aria-label={`${label} 발주서`}>
          <div className="china-po-row" role="row">
            <div className="china-po-head china-po-summary" role="presentation">
              <div className="china-po-title" data-tone={!activeFolder ? activeBrand?.tone : undefined}>
                <span>{label}</span>
                <b>Total {numberFormat(totals.ordered)}개 ({numberFormat(totals.remaining)}개)</b>
              </div>
              <div className="china-po-columns china-po-summary-columns" role="presentation">
                {!activeFolder && <>
                  <div role="columnheader">
                    <Button type="button" variant="ghost" aria-label="신규 우선 정렬" aria-pressed={newFirst} onClick={() => { setNewFirst(!newFirst); setSort(firstRoundSort) }}><Menu size={11} /></Button>
                  </div>
                  <span role="columnheader">Brand</span>
                </>}
                <span role="columnheader">Photo</span>
                <div role="columnheader" aria-sort={sort.key === 'sku' ? (sort.descending ? 'descending' : 'ascending') : 'none'}>
                  <Button type="button" variant="ghost" aria-label="품번 정렬" onClick={() => { setNewFirst(false); setSort(previous => ({ key: 'sku', descending: previous.key === 'sku' && !previous.descending })) }}><Menu size={11} /></Button>
                </div>
                <span role="columnheader">Product Name</span>
                <span role="columnheader">남은 수량</span>
                <span role="columnheader">+ 60</span>
              </div>
            </div>
            {roundNumbers.map(number => (
              <div className="china-po-head" role="presentation" key={number}>
                <div className="china-po-title">{number} 차</div>
                <div className="china-po-columns china-po-round-columns" role="presentation">
                  <div role="columnheader" aria-sort={sort.key === 'date' && sort.round === number ? (sort.descending ? 'descending' : 'ascending') : 'none'}>
                    <Button type="button" variant="ghost" aria-label={`${number}차 발주일 정렬`} onClick={() => sortByRound(number)}>발주일 <Menu size={10} /></Button>
                  </div>
                  <span role="columnheader">발주수량</span>
                  <span role="columnheader">미입고</span>
                  <span role="columnheader" aria-label="작업" />
                </div>
              </div>
            ))}
          </div>
          {visibleRows.map(({ product, openRounds, isNew, summary }) => {
            return (
              <div className="china-po-row china-po-data" role="row" key={product.id}>
                <div className="china-po-summary china-po-summary-columns china-po-cells" role="presentation">
                  {!activeFolder && <>
                    <span className="china-po-new" role="cell" aria-label={isNew ? '신규발주' : undefined}>{isNew ? 'N' : ''}</span>
                    <span role="cell"><BrandMark brand={brands.get(product.brandId)} /></span>
                  </>}
                  <span role="cell">
                    {product.imageUrl ? <Button type="button" variant="ghost" className="china-po-cell-button" aria-label={`${product.sku} 사진 미리보기`} onClick={() => onOpenPhoto(product)}>
                      <img src={product.imageUrl} alt="" loading="lazy" />
                    </Button> : '—'}
                  </span>
                  <span className="china-po-sku" role="cell">{product.sku || '—'}</span>
                  <span className="china-po-name" role="cell">{product.name || '—'}</span>
                  <span className="china-po-stock" role="cell">
                    <Button type="button" variant="ghost" className="china-po-cell-button" aria-label={`${product.sku} 전체 남은 수량 ${numberFormat(summary.remaining)}`} onClick={() => onOpenHistory(product)}>{numberFormat(summary.remaining)}</Button>
                  </span>
                  <span className="china-po-blue" role="cell">{numberFormat(summary.overdue)}</span>
                </div>
                {roundNumbers.map(number => {
                  const round = openRounds[number - 1]
                  const remaining = round ? openQuantity(round) : 0
                  const overdue = round ? purchaseIsOverdue(round, today) : false
                  return (
                    <div className="china-po-round-columns china-po-cells" role="presentation" data-overdue={overdue} key={round?.id ?? `empty-${number}`}>
                      <span role="cell">{round?.orderedOn ? purchaseShortDate(round.orderedOn) : '—'}</span>
                      <span role="cell">{round ? numberFormat(round.orderedQuantity) : '—'}</span>
                      <span role="cell">
                        {round ? <Button type="button" variant="ghost" className="china-po-cell-button" aria-label={`${product.sku} ${round.number}차 미입고 ${numberFormat(remaining)}`} onClick={() => onOpenHistory(product, round)}>{numberFormat(remaining)}</Button> : '—'}
                      </span>
                      <div className="china-po-actions" role="cell">
                        {round && overdue && onComplete && <Button type="button" variant="outline" className="china-po-finish" onClick={() => onComplete(product, round)}>입고완료</Button>}
                        {round && overdue && onRequest && <Button type="button" variant="outline" className="china-po-ask" onClick={() => onRequest(product, round)}>확인요청</Button>}
                      </div>
                    </div>
                  )
                })}
              </div>
            )
          })}
        </div>
      </div>}
      {showSheet && !visibleRows.length && <p className="china-po-empty" role="status">
        {!activeFolder && activeFactory ? '선택한 공장에 해당하는 발주 상품이 없습니다.' : '해당 발주서가 없습니다.'}
      </p>}
      {!showSheet && <p className="china-po-empty" role="status">안 읽은 발주 폴더를 먼저 확인해 주세요.</p>}
    </Card>
  )
}
