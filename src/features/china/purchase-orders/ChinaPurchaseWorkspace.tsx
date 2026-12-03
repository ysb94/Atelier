import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ImageOff, MessageSquare, SendHorizontal, X } from 'lucide-react'
import { useWorkspaceTabActivity } from '@/components/layout/workspace-tab-activity'
import { WorkspaceTabOverlay } from '@/components/layout/workspace-tab-overlay'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Textarea } from '@/components/ui/input'
import { usePagePreview } from '@/lib/company/page-preview-context'
import { CHINA_DEPARTMENT_ID, verifiedDepartmentWorkParents, workDepartmentId } from '@/lib/company/workforce-management'
import { chatDateKey, formatChatClock } from '@/lib/inbox/format'
import { useAuth } from '@/lib/supabase/auth'
import { cn } from '@/lib/utils'
import { ChinaWorkSettingsButton, type ChinaPurchaseSettings } from '../ChinaWorkHeader'
import { ChinaPurchaseDeliveryForm } from './ChinaPurchaseDeliveryForm'
import { ChinaPurchaseOutboundView } from './ChinaPurchaseOutboundView'
import { ChinaPurchaseHistoryDialog, ChinaPurchasePhotoDialog } from './ChinaPurchaseHistoryDialog'
import { ChinaPurchaseOrdersView } from './ChinaPurchaseOrdersView'
import {
  CHINA_PURCHASE_PREVIEW_AVAILABLE,
  formatPurchaseQuantity,
  PURCHASE_OVERDUE_DAYS,
  purchaseElapsedDays,
  purchaseRemaining,
  purchaseShortDate,
  validPurchaseShippingDate,
  type ChinaPurchaseAudience,
  type ChinaPurchaseData,
  type ChinaPurchaseDeliveryDraft,
  type ChinaPurchaseProduct,
  type ChinaPurchaseReceipt,
  type ChinaPurchaseRequest,
  type ChinaPurchaseRound,
  type ChinaPurchaseTab,
  type ChinaShipmentStart,
  type ChinaShipmentRegion,
} from './china-purchase-model'
import { useChinaOutboundCatalog, useChinaOutboundEditor, useChinaOutboundFactories } from './use-china-outbound-catalog'
import { purchaseProductsByFactory } from './china-purchase-factory-filter'

const emptyData: ChinaPurchaseData = { brands: [], folders: [], products: [], requests: [] }
const emptyUnreadFolders: readonly string[] = []
const seoulDateFormat = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' })
const previewDate = '2026-12-02'

function emptyDelivery(shippedOn: string): ChinaPurchaseDeliveryDraft {
  return { shippedOn, trackingNumber: '', items: [{ key: 'first', roundId: '', quantity: '' }] }
}

type Selection = {
  kind: 'history' | 'photo' | 'request' | 'complete'
  productId: string
  roundId?: string
  roundIds?: string[]
  actorId?: string
}

type OpenPurchaseRequest = {
  request: ChinaPurchaseRequest
  product: ChinaPurchaseProduct
  round: ChinaPurchaseRound
}

type WorkspaceProps = {
  tab?: ChinaPurchaseTab
  audience: ChinaPurchaseAudience
  onRequestCountChange?: (count: number) => void
  onUnreadPurchaseCountChange?: (count: number) => void
}

export function ChinaPurchaseWorkspace({ tab, audience, onRequestCountChange, onUnreadPurchaseCountChange }: WorkspaceProps) {
  const { profile, session } = useAuth()
  const workspaceActive = useWorkspaceTabActivity()
  const pagePreview = usePagePreview()
  const [params] = useSearchParams()
  const preview = CHINA_PURCHASE_PREVIEW_AVAILABLE && params.get('purchasePreview') === '1'
  const today = preview ? previewDate : seoulDateFormat.format(new Date())
  const [previewState, setPreviewState] = useState<ChinaPurchaseData>()
  const [previewUnreadFolders, setPreviewUnreadFolders] = useState<readonly string[]>()
  const [previewRequestReadVersions, setPreviewRequestReadVersions] = useState<ReadonlyMap<string, ReadonlyMap<string, number>>>(() => new Map())
  const [previewError, setPreviewError] = useState(false)
  const [delivery, setDelivery] = useState<ChinaPurchaseDeliveryDraft>(() => emptyDelivery(today))
  const [deliveryNumber, setDeliveryNumber] = useState(1)
  const [deliveryMessage, setDeliveryMessage] = useState('')
  const [selection, setSelection] = useState<Selection | null>(null)
  const [settings, setSettings] = useState<ChinaPurchaseSettings>({ recipientIds: [], completionHandlerIds: [] })
  const data = preview ? previewState ?? emptyData : emptyData
  const unreadFolderIds = preview ? previewUnreadFolders ?? emptyUnreadFolders : emptyUnreadFolders
  const actorId = profile?.status === 'active' && session?.user.id === profile.id ? profile.id : undefined
  const companyId = profile?.companyId ?? undefined
  const liveOutbound = workspaceActive && tab === 'outbound' && !preview && !pagePreview?.active
  const readOrderFactories = CHINA_PURCHASE_PREVIEW_AVAILABLE && workspaceActive && tab === 'purchase'
    && !pagePreview?.active && (!preview || previewUnreadFolders !== undefined) && unreadFolderIds.length === 0
  const outboundCatalog = useChinaOutboundCatalog(companyId, actorId, liveOutbound || readOrderFactories && data.products.length > 0)
  const outboundEditor = useChinaOutboundEditor(companyId, actorId, liveOutbound)
  const orderFactories = useChinaOutboundFactories(companyId, actorId, readOrderFactories)
  const factoryProducts = useMemo(() => purchaseProductsByFactory(data, outboundCatalog.data, preview), [data, outboundCatalog.data, preview])
  const departmentId = workDepartmentId(profile?.departmentId, verifiedDepartmentWorkParents(profile))
  const canChangeSettings = actorId && audience === 'manager' && departmentId !== CHINA_DEPARTMENT_ID
  const canComplete = actorId && audience === 'manager' && settings.completionHandlerIds.includes(actorId)
  const openRequests = useMemo(() => {
    const byRound = new Map(data.products.flatMap(product => product.rounds.map(round => [round.id, { product, round }] as const)))
    return data.requests.flatMap(request => {
      const match = byRound.get(request.roundId)
      return request.status !== 'completed' && match && !match.round.closed ? [{ request, ...match }] : []
    })
  }, [data])
  const readVersions = actorId ? previewRequestReadVersions.get(actorId) : undefined
  const requestCount = openRequests.filter(({ request }) => readVersions?.get(request.roundId) !== purchaseRequestVersion(request)).length
  const selectedProduct = data.products.find(product => product.id === selection?.productId)
  const selectedRound = selectedProduct?.rounds.find(round => round.id === selection?.roundId)
  const selectedHistoryProduct = selectedProduct && selection?.roundIds
    ? { ...selectedProduct, rounds: selectedProduct.rounds.filter(round => selection.roundIds?.includes(round.id)) }
    : selectedProduct

  useEffect(() => {
    if (!preview) return
    let active = true
    void import('./china-purchase-preview').then(module => {
      if (active) {
        setPreviewError(false)
        setPreviewState(current => current ?? module.purchasePreviewData)
        setPreviewUnreadFolders(current => current ?? module.purchasePreviewUnreadFolderIds)
      }
    }).catch(() => {
      if (active) setPreviewError(true)
    })
    return () => { active = false }
  }, [preview])

  useEffect(() => {
    onRequestCountChange?.(requestCount)
  }, [onRequestCountChange, requestCount])

  useEffect(() => {
    onUnreadPurchaseCountChange?.(unreadFolderIds.length)
  }, [onUnreadPurchaseCountChange, unreadFolderIds.length])

  const markPreviewFolderRead = useCallback((folderId: string) => {
    if (!preview || !workspaceActive || tab !== 'purchase') return
    setPreviewUnreadFolders(current => current?.includes(folderId) ? current.filter(id => id !== folderId) : current)
  }, [preview, tab, workspaceActive])

  const selectionActorId = selection?.actorId
  const markPreviewRequestRead = useCallback((roundId: string, version: number) => {
    if (!preview || !workspaceActive || !actorId || actorId !== selectionActorId) return
    setPreviewRequestReadVersions(current => {
      const versions = current.get(actorId)
      if ((versions?.get(roundId) ?? -1) >= version) return current
      return new Map(current).set(actorId, new Map(versions).set(roundId, version))
    })
  }, [actorId, preview, selectionActorId, workspaceActive])

  function select(kind: Selection['kind'], product: ChinaPurchaseProduct, round?: ChinaPurchaseRound) {
    setSelection({
      kind, productId: product.id, roundId: round?.id, actorId,
      roundIds: kind === 'history' && !round ? product.rounds.map(item => item.id) : undefined,
    })
  }

  function changeDelivery(next: ChinaPurchaseDeliveryDraft) {
    setDelivery(next)
    setDeliveryMessage('')
  }

  function startShipment(selection: ChinaShipmentStart) {
    setDelivery(current => ({ ...current, ...selection }))
    setDeliveryMessage('')
  }

  function updateShipmentRegions(regions: readonly ChinaShipmentRegion[]) {
    setDelivery(current => {
      if (!current.shipmentRegion) return current
      const selected = regions.find(region => region.id === current.shipmentRegion?.id)
      return selected === current.shipmentRegion ? current : { ...current, shipmentRegion: selected }
    })
  }

  function registerDelivery(next: ChinaPurchaseDeliveryDraft) {
    if (!preview || !previewState) return
    const { shippedOn, shipmentRegion } = next
    const rounds = new Map(data.products.flatMap(product => product.rounds.map(round => [round.id, round] as const)))
    if (!validPurchaseShippingDate(shippedOn) || !shipmentRegion || !next.items.length || next.items.some(item =>
      !rounds.get(item.roundId) || rounds.get(item.roundId)?.closed ||
      !Number.isSafeInteger(Number(item.quantity)) || Number(item.quantity) < 1
    )) {
      setDeliveryMessage('선적일과 출고 지역, 각 품목의 발주 차수·납품 수량을 확인해 주세요.')
      return
    }
    const documentNo = 'DN-' + next.shippedOn.slice(2).replaceAll('-', '') + '-' + String(deliveryNumber).padStart(2, '0')
    const trackingNumber = next.trackingNumber.trim() || undefined
    const receipts = new Map<string, ChinaPurchaseReceipt[]>()
    for (const item of next.items) {
      const receipt = { id: documentNo + '-' + item.key, shippedOn, shipmentRegion: { ...shipmentRegion }, documentNo, trackingNumber, quantity: Number(item.quantity) }
      const group = receipts.get(item.roundId)
      if (group) group.push(receipt)
      else receipts.set(item.roundId, [receipt])
    }
    setPreviewState({
      ...previewState,
      products: previewState.products.map(product => ({
        ...product,
        rounds: product.rounds.map(round => {
          const added = receipts.get(round.id)
          return added ? { ...round, receipts: [...round.receipts, ...added] } : round
        }),
      })),
    })
    setDelivery(emptyDelivery(next.shippedOn))
    setDeliveryNumber(number => number + 1)
    setDeliveryMessage(`예시 납품서를 등록했습니다. ${shippedOn} · ${shipmentRegion.name}. 발주서에서 차수별 남은 수량과 납품 이력을 확인할 수 있습니다.`)
  }

  function handleRoundAction(body: string) {
    if (!preview || !previewState || !selectedRound) return
    const roundId = selectedRound.id
    if (selection?.kind === 'complete' && canComplete) {
      setPreviewState(current => current && ({
        ...current,
        requests: updatePurchaseRequest(current.requests, roundId, 'completed'),
        products: current.products.map(product => product.id !== selectedProduct?.id ? product : {
          ...product,
          rounds: product.rounds.map(round => round.id === selectedRound.id ? { ...round, closed: true } : round),
        }),
      }))
      setSelection(null)
    } else if (selection?.kind === 'request') {
      if (!body || selectedRound.closed) return
      const comment = {
        authorName: profile?.displayName?.trim() || '이름 미등록',
        createdAt: new Date().toISOString(),
        body,
      }
      setPreviewState(current => {
        if (!current) return current
        const previous = current.requests.find(request => request.roundId === roundId)
        if (previous?.status === 'completed' || (audience === 'worker' && !previous)) return current
        const status = audience === 'manager' ? 'pending' : 'answered'
        const comments = [...(previous?.comments ?? []), comment]
        return { ...current, requests: updatePurchaseRequest(current.requests, roundId, status, comments) }
      })
    }
  }

  const closeSelection = () => setSelection(null)
  const canPreviewActions = preview && previewState !== undefined
  const canManage = canPreviewActions && audience === 'manager'
  const activeRequest = data.requests.find(request => request.roundId === selectedRound?.id)

  if (!tab || (tab !== 'outbound' && !CHINA_PURCHASE_PREVIEW_AVAILABLE)) return null

  const previewNotice = preview && <div className="mb-2 flex min-h-5 items-center gap-2">
    <Badge variant="muted">예시 데이터</Badge>
    {previewError && <span role="status" className="text-sm text-danger">예시 발주서를 불러오지 못했습니다.</span>}
  </div>

  return (
    <div className="min-w-0">
      {tab !== 'outbound' && previewNotice}
      {tab === 'purchase' && (!preview || previewState) && <ChinaPurchaseOrdersView key={JSON.stringify([companyId, actorId])}
        data={data} today={today} audience={audience}
        unreadFolderIds={unreadFolderIds} onUnreadFolderDisplayed={markPreviewFolderRead}
        factories={readOrderFactories && actorId && companyId && (data.products.length === 0 || outboundCatalog.data) ? orderFactories.data : undefined}
        factoryProducts={factoryProducts}
        settingsControl={canChangeSettings && <ChinaWorkSettingsButton actorId={actorId} settings={settings} onSave={setSettings} />}
        onOpenHistory={(product, round) => select('history', product, round)}
        onOpenPhoto={product => select('photo', product)}
        onRequest={canManage ? (product, round) => select('request', product, round) : undefined}
        onComplete={canPreviewActions && canComplete ? (product, round) => select('complete', product, round) : undefined} />}
      {tab === 'outbound' && <ChinaPurchaseOutboundView data={preview ? data : outboundCatalog.data ?? emptyData} preview={preview}
        loading={preview ? !previewState && !previewError : outboundCatalog.loading} notice={previewNotice}
        catalogError={outboundCatalog.error} editor={outboundEditor} shipment={delivery} onStartShipment={startShipment}
        onShipmentRegionsChange={updateShipmentRegions}>
        {CHINA_PURCHASE_PREVIEW_AVAILABLE && <ChinaPurchaseDeliveryForm data={data} draft={delivery}
          referenceNumber={canPreviewActions ? 'DN-' + delivery.shippedOn.slice(2).replaceAll('-', '') + '-' + String(deliveryNumber).padStart(2, '0') : undefined}
          onChange={changeDelivery} onRegister={canPreviewActions ? registerDelivery : undefined} message={deliveryMessage} />}
      </ChinaPurchaseOutboundView>}
      {tab === 'purchaseRequests' && <ChinaPurchaseRequests brands={data.brands} requests={openRequests} today={today}
        onSelect={canPreviewActions ? (product, round) => select('request', product, round) : undefined} />}
      {selection && selectedProduct && <WorkspaceTabOverlay>
        {selection.kind === 'history' && selectedHistoryProduct && <ChinaPurchaseHistoryDialog product={selectedHistoryProduct} roundId={selection.roundId}
          today={today} onClose={closeSelection} />}
        {selection.kind === 'photo' && <ChinaPurchasePhotoDialog product={selectedProduct} onClose={closeSelection} />}
        {(selection.kind === 'request' || selection.kind === 'complete') && selectedRound &&
          <ChinaPurchaseActionDialog key={selectedRound.id + selection.kind} kind={selection.kind}
            audience={audience} product={selectedProduct} round={selectedRound} request={activeRequest}
            onClose={closeSelection} onConfirm={handleRoundAction} onRequestDisplayed={markPreviewRequestRead} />}
      </WorkspaceTabOverlay>}
    </div>
  )
}

function purchaseRequestVersion(request?: ChinaPurchaseRequest) {
  return request?.comments?.length ?? 0
}

function updatePurchaseRequest(
  requests: ChinaPurchaseData['requests'],
  roundId: string,
  status: ChinaPurchaseData['requests'][number]['status'],
  comments?: ChinaPurchaseData['requests'][number]['comments'],
) {
  const previous = requests.find(request => request.roundId === roundId)
  const next = { roundId, status, comments: comments ?? previous?.comments }
  return previous ? requests.map(request => request === previous ? next : request) : [...requests, next]
}

function PurchaseRequestPhoto({ product }: { product: ChinaPurchaseProduct }) {
  const [failedSource, setFailedSource] = useState<string>()
  const src = product.imageUrl?.trim()

  return <div className="grid size-14 shrink-0 place-items-center overflow-hidden rounded-md border border-border bg-muted">
    {src && failedSource !== src
      ? <img src={src} alt={`${product.name || product.sku} 상품 사진`} loading="lazy" className="size-full object-contain"
          onError={() => setFailedSource(src)} />
      : <span role="img" aria-label="상품 사진 없음"><ImageOff className="size-5 text-muted-foreground" aria-hidden="true" /></span>}
  </div>
}

function ChinaPurchaseRequests({ brands, requests, today, onSelect }: {
  brands: ChinaPurchaseData['brands']
  requests: readonly OpenPurchaseRequest[]
  today: string
  onSelect?: (product: ChinaPurchaseProduct, round: ChinaPurchaseRound) => void
}) {
  const brandCodes = new Map(brands.map(brand => [brand.id, brand.code]))
  return <section aria-label="발주 확인요청" className="space-y-2">
    <h2 className="text-base font-semibold">확인요청</h2>
    {requests.length === 0
      ? <Card className="px-4 py-8 text-center text-sm text-muted-foreground">확인요청이 없습니다.</Card>
      : requests.map(({ request, product, round }) => {
        const orderedOn = purchaseShortDate(round.orderedOn)
        const elapsed = orderedOn === '—' || purchaseShortDate(today) === '—'
          ? null
          : purchaseElapsedDays(round.orderedOn, today)
        return <Card key={round.id} className="flex flex-col gap-3 p-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-start gap-3">
            <PurchaseRequestPhoto product={product} />
            <div className="min-w-0 space-y-0.5">
              <p className="wrap-anywhere text-sm font-semibold">{brandCodes.get(product.brandId)} {product.sku} · {round.number}차 발주</p>
              <p className="wrap-anywhere text-sm text-muted-foreground">{product.name || '—'}</p>
              <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground tabular-nums">
                <span>발주일 {orderedOn === '—' ? orderedOn : <time dateTime={round.orderedOn}>{orderedOn}</time>}</span>
                <span>경과 <strong className={cn('font-semibold text-foreground',
                  elapsed !== null && elapsed > PURCHASE_OVERDUE_DAYS && 'text-blue-700 [.dark_&]:text-blue-300')}>
                  {elapsed === null ? '—' : `+${elapsed}일`}
                </strong></span>
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2 self-end sm:shrink-0 sm:self-auto">
            {!!request.comments?.length && <Badge variant="muted">댓글 {request.comments.length}</Badge>}
            {onSelect && <Button type="button" variant="outline" size="sm" onClick={() => onSelect(product, round)}>상세</Button>}
          </div>
        </Card>
      })}
  </section>
}

function ChinaPurchaseActionDialog({ kind, audience, product, round, request, onClose, onConfirm, onRequestDisplayed }: {
  kind: 'request' | 'complete'
  audience: ChinaPurchaseAudience
  product: ChinaPurchaseProduct
  round: ChinaPurchaseRound
  request?: ChinaPurchaseData['requests'][number]
  onClose: () => void
  onConfirm: (body: string) => void
  onRequestDisplayed: (roundId: string, version: number) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const thread = useRef<HTMLDivElement>(null)
  const titleId = useId()
  const [comment, setComment] = useState('')
  const complete = kind === 'complete'
  const completed = round.closed || request?.status === 'completed'
  const canComment = !complete && !completed && (audience === 'manager' || Boolean(request))
  const commentCount = purchaseRequestVersion(request)
  const remaining = formatPurchaseQuantity(purchaseRemaining(round))
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal()
  }, [])
  useEffect(() => {
    if (thread.current) thread.current.scrollTop = thread.current.scrollHeight
  }, [commentCount])
  const requestExists = Boolean(request)
  useEffect(() => {
    if (!complete && !completed && requestExists && dialog.current?.matches(':modal')) {
      onRequestDisplayed(round.id, commentCount)
    }
  }, [commentCount, complete, completed, onRequestDisplayed, requestExists, round.id])

  return <dialog ref={dialog} aria-labelledby={titleId} onClose={onClose}
    className={cn(
      'rounded-xl border border-border bg-card p-0 text-card-foreground shadow-lg backdrop:bg-black/35',
      complete ? 'fixed inset-0 m-auto h-fit max-h-[calc(100dvh_-_2rem)] w-[min(26rem,calc(100%_-_2rem))] overflow-y-auto'
        : 'fixed inset-0 m-auto max-h-[calc(100dvh_-_2rem)] w-[min(42rem,calc(100%_-_2rem))] flex-col open:flex',
    )}>
    <div className={cn('flex shrink-0 items-center justify-between bg-primary px-4 text-primary-foreground', complete ? 'py-2' : 'py-3 sm:px-5')}>
      <h2 id={titleId} className="flex items-center gap-2 text-sm font-semibold">
        {!complete && <MessageSquare className="size-4" aria-hidden="true" />}
        {complete ? '입고완료' : '확인요청'}
      </h2>
      <button type="button" aria-label="닫기" onClick={onClose} className="rounded p-1 focus-visible:ring-2 focus-visible:ring-current"><X className="size-4" aria-hidden="true" /></button>
    </div>
    {complete ? (
      <div className="grid gap-3 p-4 text-sm">
        <div><p className="font-semibold">{product.sku} · {round.number}차 발주</p><p className="text-muted-foreground">{product.name} · 남은 {remaining}개</p></div>
        <p>정말 입고완료 처리하시겠습니까?</p>
        {completed && <p role="status">입고완료 처리된 차수입니다.</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>닫기</Button>
          <Button type="button" onClick={() => onConfirm('')}>입고완료</Button>
        </div>
      </div>
    ) : (
      <div className="flex min-h-0 flex-col overflow-y-auto">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border bg-background px-4 py-3 sm:px-5">
          <div className="min-w-0">
            <p className="text-sm font-semibold">{product.sku} · {round.number}차 발주</p>
            <p className="text-xs break-words text-muted-foreground">{product.name}</p>
          </div>
          {completed ? <Badge variant="muted">입고완료</Badge> : <Badge variant="outline">남은 {remaining}개</Badge>}
        </div>
        <div className="flex items-center gap-2 border-b border-border px-4 py-2.5 text-sm sm:px-5">
          <h3 className="font-semibold">댓글</h3>
          <span aria-live="polite" className="tabular-nums text-muted-foreground">{commentCount}</span>
        </div>
        <div ref={thread} className="min-h-20 max-h-[min(19rem,36dvh)] overflow-y-auto px-4 sm:px-5">
          {request?.comments?.length ? (
            <ol aria-label="이전 댓글" className="divide-y divide-border">
              {request.comments.map(({ authorName, createdAt, body }, index) => <li key={index} className="flex gap-3 py-3">
                <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-full bg-muted text-xs font-semibold text-muted-foreground">{authorName.slice(0, 1)}</span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                    <span className="text-sm break-words font-semibold">{authorName}</span>
                    <time dateTime={createdAt} className="text-xs text-muted-foreground">{chatDateKey(createdAt)} {formatChatClock(createdAt)}</time>
                  </div>
                  <p className="mt-1.5 text-sm leading-relaxed break-words whitespace-pre-wrap">{body}</p>
                </div>
              </li>)}
            </ol>
          ) : (
            <div className="flex min-h-24 items-center justify-center gap-2 py-4 text-sm text-muted-foreground">
              <MessageSquare aria-hidden="true" className="size-4" /> 아직 댓글이 없습니다.
            </div>
          )}
        </div>
        {canComment && <form className="shrink-0 border-t border-border bg-background px-4 py-3 sm:px-5" onSubmit={event => {
          event.preventDefault()
          const body = comment.trim()
          if (!body) return
          onConfirm(body)
          setComment('')
        }}>
          <label className="block">
            <span className="sr-only">댓글</span>
            <Textarea value={comment} onChange={event => setComment(event.target.value)} rows={5} placeholder="이 발주 건에 댓글을 남기세요." className="block resize-y bg-card px-3 py-2.5 shadow-none" />
          </label>
          <div className="mt-2.5 flex justify-end">
            <Button type="submit" size="sm" disabled={!comment.trim()}><SendHorizontal className="size-3.5" aria-hidden="true" /> 댓글 등록</Button>
          </div>
        </form>}
      </div>
    )}
  </dialog>
}
