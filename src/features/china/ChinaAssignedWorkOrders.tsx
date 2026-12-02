import { WorkspaceFeedback } from '@/components/layout/WorkspaceFeedback'
import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Check, Download, FileText, Send } from 'lucide-react'
import { useWorkspaceTabActivity } from '@/components/layout/workspace-tab-activity'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { FilterTabs, type FilterTab } from '@/components/ui/filter-tabs'
import { DraftPhoto } from '@/features/drafts/DraftSheetRow'
import { SampleWorkOrderPackDetails } from '@/features/drafts/SampleWorkOrderPackDetails'
import { startWorkflow } from '@/lib/diagnostics/workflow-trace'
import { colorSampleLabel, sampleOrderLabel } from '@/lib/drafts/sample-registration'
import { sampleElapsedDays, sampleTripSpanDays, sampleWorkOrderStartDate } from '@/lib/drafts/sample-work-order'
import { cn, formatNumber } from '@/lib/utils'
import { checkMyChinaWorkOrder, getMyChinaWorkOrderFile, shipMyChinaWorkOrder } from '@/lib/supabase/china-assigned-work-orders'
import { downloadLegacySampleWorkOrder, receiveSamplePack } from '@/lib/supabase/sample-work-order-packs'
import { useSamplePackDownload } from '@/features/drafts/useSamplePackDownload'
import { ChinaMaterialRequests } from './ChinaMaterialRequests'
import { ChinaWorkHeader } from './ChinaWorkHeader'
import { useMaterialRequests } from '@/features/planning/useMaterialRequests'
import { workerMaterialGroups } from './china-material-workload'
import { ChinaSampleOrderDetail, type ChinaSampleNoticeDetail } from './ChinaSampleOrderDetail'
import { chinaSampleNoticesKey } from './use-china-sample-notices'
import { chinaSampleRoundKey, type ChinaAssignedSampleOrder } from './work-order-types'
import { ChinaPurchaseWorkspace } from './purchase-orders/ChinaPurchaseWorkspace'
import { CHINA_PURCHASE_PREVIEW_AVAILABLE, CHINA_PURCHASE_PREVIEW_TABS, type ChinaPurchaseTab } from './purchase-orders/china-purchase-model'

type WorkTab = 'orders' | 'materials' | ChinaPurchaseTab

const workTabs: FilterTab<WorkTab>[] = [
  { value: 'orders', label: '작업 지시서' },
  { value: 'materials', label: '자재요청' },
  ...(CHINA_PURCHASE_PREVIEW_AVAILABLE ? CHINA_PURCHASE_PREVIEW_TABS : []),
]
const dateFormat = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })

function legacyTransfer(order: ChinaAssignedSampleOrder) {
  if (order.packId || order.fileName?.trim()) return undefined
  const isTransferRound = order.kind === 'color' ? order.round === 0 : order.sampleStage !== 'final'
  return isTransferRound ? order.legacyTransfer : undefined
}

function orderClosed(order: ChinaAssignedSampleOrder) {
  const transfer = legacyTransfer(order)
  return order.closed || transfer?.state === 'received' || Boolean(transfer && order.kind === 'color' && order.passed)
}

function orderStatus(order: ChinaAssignedSampleOrder, sampleWorkflow: boolean) {
  const transfer = legacyTransfer(order)
  const transferReceived = transfer?.state === 'received' || Boolean(transfer && order.kind === 'color' && order.passed)
  if (transferReceived && !order.receivedAt) return '본사 수령 완료'
  const timestamp = order.receivedAt ?? order.returnedAt
  if (!timestamp && transfer && !orderClosed(order)) return order.assigneeCheckedAt ? '작업 중' : '기존 지시서 확인 대기'
  if (!timestamp) return orderClosed(order) ? '처리 완료' : sampleWorkflow ? order.assigneeCheckedAt ? '작업 중' : '파일 받기 대기' : !order.assigneeCheckedAt ? '지시서 받기 대기'
    : order.packId && !order.managerChecked ? '총괄 받기 대기' : '발송 대기'
  const date = new Date(timestamp)
  const label = order.receivedAt ? '본사 수령 완료' : '발송 · 본사로 이동 중'
  return Number.isNaN(date.getTime()) ? label : `${dateFormat.format(date)} ${label}`
}

export function ChinaAssignedWorkOrders({ orders, brandById, accountId, sampleWorkflow, noticeDetail }: {
  orders: readonly ChinaAssignedSampleOrder[]
  brandById: ReadonlyMap<string, { name: string }>
  accountId: string
  sampleWorkflow: boolean
  noticeDetail?: ChinaSampleNoticeDetail
}) {
  const cache = useQueryClient()
  const active = useWorkspaceTabActivity()
  const [tab, setTab] = useState<WorkTab>('orders')
  const [purchaseRequestCount, setPurchaseRequestCount] = useState(0)
  const [unreadPurchaseCount, setUnreadPurchaseCount] = useState(0)
  const [busy, setBusy] = useState(false)
  const inFlight = useRef(false)
  const [error, setError] = useState('')
  const [selectedRound, setSelectedRound] = useState<string | null>(null)
  const [action, setAction] = useState<'download' | 'check' | 'ship' | null>(null)
  const bulk = useSamplePackDownload()
  const materials = useMaterialRequests('china', { refreshMs: 30_000 })
  const materialGroups = workerMaterialGroups(materials.requests, accountId)
  const materialOpen = materialGroups.filter(({ rounds }) => rounds.some(round => !round.shippedAt)).length
  const materialUnread = materialGroups.filter(({ rounds }) => rounds.some(round => !round.shippedAt && !round.assigneeRead)).length
  const groups = new Map<string, ChinaAssignedSampleOrder[]>()
  for (const order of orders) {
    const group = groups.get(order.draftId)
    if (group) group.push(order)
    else groups.set(order.draftId, [order])
  }
  const activeCount = [...groups.values()].filter(rows => rows.some(order => !orderClosed(order))).length
  const uncheckedPlans = new Set(orders.filter(order => !orderClosed(order) && !order.assigneeCheckedAt).map(order => order.draftId)).size
  const notice = noticeDetail?.notice
  const detailKey = noticeDetail ? notice ? chinaSampleRoundKey(notice) : null : selectedRound
  const detailOrder = detailKey && notice?.event !== 'reassigned_away' ? orders.find(order => chinaSampleRoundKey(order) === detailKey) : undefined
  const showDetail = active && Boolean(noticeDetail || selectedRound)
  const noticeId = noticeDetail?.id
  useEffect(() => { if (noticeId) setTab('orders') }, [noticeId])

  function refreshOrders() {
    return Promise.all([
      cache.invalidateQueries({ queryKey: ['china-work-screen', accountId] }),
      cache.invalidateQueries({ queryKey: ['product-drafts'] }),
      ...(sampleWorkflow ? [cache.invalidateQueries({ queryKey: chinaSampleNoticesKey(accountId) })] : []),
    ])
  }

  function canShip(order: ChinaAssignedSampleOrder) {
    return !orderClosed(order) && Boolean(order.assigneeCheckedAt) && (!order.packId || sampleWorkflow || Boolean(order.managerChecked))
  }

  async function handleOrder(order: ChinaAssignedSampleOrder, action: 'download' | 'check' | 'ship') {
    const transfer = legacyTransfer(order)
    if (inFlight.current || (action === 'ship' && !canShip(order)) || (action === 'download' && transfer)
      || (action === 'check' && (transfer?.state !== 'working' || orderClosed(order) || order.assigneeCheckedAt))) return
    inFlight.current = true
    const trace = startWorkflow('app', action === 'ship' ? 'china_work_ship' : 'china_assigned_work_file')
    trace.step('validate_input')
    setBusy(true)
    setAction(action)
    setError('')
    try {
      if (action === 'download') {
        if (order.packId) {
          const saved = await trace.run('get_file', () => bulk.download(order.packId!, `${order.draftNo} ${order.fileName || '작업지시서'}`))
          if (!saved) { trace.done({ writeOutcome: 'none' }); return }
        } else {
          await trace.run('get_file', async () => downloadLegacySampleWorkOrder(await getMyChinaWorkOrderFile(order), order.fileName || '작업 지시서', sampleWorkflow))
        }
        const shouldCheck = !order.assigneeCheckedAt && (!order.closed || (!sampleWorkflow && !order.packId))
        if (shouldCheck) {
          await trace.run('save', context => order.packId ? receiveSamplePack(order.packId, order.revision, context) : checkMyChinaWorkOrder(order, context))
          await trace.run('refresh', refreshOrders, { writeOutcome: 'committed' })
        }
        trace.done({ writeOutcome: shouldCheck ? 'committed' : 'none' })
      } else {
        await trace.run('save', context => action === 'check' ? checkMyChinaWorkOrder(order, context) : shipMyChinaWorkOrder(order, context))
        await trace.run('refresh', refreshOrders, { writeOutcome: 'committed' })
        trace.done({ writeOutcome: 'committed' })
      }
    } catch (cause) {
      trace.fail(cause)
      setError(cause instanceof Error ? cause.message : '작업을 처리하지 못했습니다.')
      void cache.invalidateQueries({ queryKey: ['china-work-screen', accountId] })
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  return <div>
    <ChinaWorkHeader />
    {tab === 'orders' && !showDetail && <WorkspaceFeedback
      loading={busy && !bulk.dialog && (action === 'ship' ? '발송 처리를 저장하는 중입니다.' : action === 'check' ? '기존 지시서 확인을 저장하는 중입니다.' : '작업 지시서를 받는 중입니다.')}
      error={error && '작업을 완료하지 못했습니다. 업무 목록에서 파일 확인 또는 발송 반영 여부를 확인해 주세요.'}
    />}
    <div className="mb-5 flex flex-wrap items-center gap-4">
      <FilterTabs tabs={workTabs.map(item => {
        if (item.value === 'orders') return { ...item, ...(uncheckedPlans > 0 ? { aboveCount: uncheckedPlans } : {}), workload: { open: activeCount, resting: groups.size - activeCount } }
        if (item.value === 'materials' && materials.query.isSuccess) return {
          ...item, ...(materialUnread > 0 ? { aboveCount: materialUnread } : {}),
          workload: { open: materialOpen, resting: materialGroups.length - materialOpen, title: '발송 전 자재요청 / 발송 후 완료 대기 자재요청' },
        }
        if (item.value === 'purchase' && unreadPurchaseCount > 0) return { ...item, aboveCount: unreadPurchaseCount }
        if (item.value === 'purchaseRequests' && purchaseRequestCount > 0) return { ...item, trailing: (
          <Badge title="미확인 건수" className="absolute left-1/2 top-0.5 h-[15px] min-w-[15px] -translate-x-1/2 justify-center border-0 bg-primary px-1 py-0 text-[10px] font-semibold tabular-nums text-primary-foreground">
            {formatNumber(purchaseRequestCount)}
          </Badge>
        ) }
        return item
      })} value={tab} onChange={setTab} ariaLabel="중국팀 업무" variant="underline" size="large" className="flex-1"
        tabInteraction={value => value === 'purchaseRequests' ? { className: 'relative ml-auto font-semibold text-foreground' } : undefined} />
    </div>
    {error && <p role="alert" className="mb-3 text-sm text-danger">{error}</p>}
    {bulk.dialog}
    {tab === 'orders' ? <Card className="overflow-x-auto">
      <table className="w-full min-w-[820px] table-fixed border-collapse text-sm">
        <colgroup><col className="w-[30%]" /><col className="w-[22%]" /><col className="w-[48%]" /></colgroup>
        <thead className="bg-primary text-primary-foreground">
          <tr>{['상품', '샘플차수', '파일'].map(label => <th key={label} scope="col" className="px-4 py-5 text-center font-medium">{label}</th>)}</tr>
        </thead>
        {orders.length === 0 && <tbody><tr><td colSpan={3} className="p-10 text-center text-muted-foreground">배정된 작업 지시서가 없습니다.</td></tr></tbody>}
        {[...groups.values()].map(rows => {
          const samples = rows.filter(order => order.kind === 'sample').map(order => ({ id: order.orderId, round: order.round, sampleStage: order.sampleStage }))
          const draft = rows[0]
          return <tbody key={draft.draftId} className="border-b border-border last:border-b-0">
            {rows.map((order, index) => {
              const transfer = legacyTransfer(order)
              const closed = orderClosed(order)
              const hideDays = Boolean(closed && transfer)
              const days = closed
                ? sampleTripSpanDays(order.shippedAt ?? null, order.returnedAt || order.receivedAt)
                : sampleElapsedDays(sampleWorkOrderStartDate(order.shippedAt, transfer))
              return <tr key={`${order.kind}:${order.orderId}`} className="border-t border-border first:border-t-0">
              {index === 0 && <td rowSpan={rows.length} className="border-r border-border p-4 align-middle">
                <div className="flex items-center gap-3 [&>.draft-sheet-photo]:aspect-square [&>.draft-sheet-photo]:w-[44%] [&>.draft-sheet-photo]:shrink-0">
                  <DraftPhoto src={draft.imageUrl} name={draft.nameKo || draft.nameEn || draft.draftNo} />
                  <div className="min-w-0 space-y-1 break-words">
                    <p className="font-semibold">{draft.brandId ? brandById.get(draft.brandId)?.name ?? '브랜드 미정' : '브랜드 미정'}</p>
                    <p className="text-xs text-muted-foreground">Designer {draft.owner || '미정'}</p>
                    <p className="font-semibold">No. {draft.draftNo}</p>
                    <p className="text-primary">{draft.nameKo}</p>
                    {draft.nameEn && <p className="text-primary">{draft.nameEn}</p>}
                  </div>
                </div>
              </td>}
              <td className="border-r border-border px-4 py-3 align-middle">
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                  <strong className="font-medium">{order.kind === 'color' ? colorSampleLabel(order.round) : sampleOrderLabel({ id: order.orderId, round: order.round, sampleStage: order.sampleStage }, samples)}</strong>
                  {!hideDays && <span className={cn('shrink-0 whitespace-nowrap font-semibold tabular-nums',
                    days == null ? 'text-xs text-muted-foreground' : closed ? 'text-base text-foreground' : 'text-base text-primary')}>
                    {days == null ? '기간 미등록' : `${closed ? '' : '+ '}${formatNumber(days)} days`}
                  </span>}
                </div>
              </td>
              <td className="px-4 py-3">
                <div className={cn('grid items-center gap-3', transfer ? 'grid-cols-[auto_minmax(0,1fr)_8rem_7.25rem]' : 'grid-cols-[auto_minmax(0,1fr)_4.75rem_7.25rem]')}>
                  <FileText className="size-5 text-muted-foreground" aria-hidden="true" />
                  <div className="min-w-0">
                    <p className="break-words">{transfer ? '기존 방식으로 전달' : order.fileName?.trim() || '작업 지시서'}</p>
                    {transfer?.assigneeName && <p className="mt-1 text-xs text-muted-foreground">이관 당시 담당자 · {transfer.assigneeName}</p>}
                    <p className="mt-1 text-xs text-muted-foreground">{orderStatus(order, sampleWorkflow)}</p>
                  </div>
                  {transfer ? !closed && !order.assigneeCheckedAt
                    ? <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void handleOrder(order, 'check')}>기존 지시서 확인</Button>
                    : <span aria-hidden="true" /> : order.assigneeCheckedAt
                    ? <Button type="button" variant="secondary" size="sm" className="w-full text-muted-foreground" disabled={busy} onClick={() => void handleOrder(order, 'download')}><Check className="size-3.5" aria-hidden="true" />{order.packId ? '전체 받기' : '받기'}</Button>
                    : <Button type="button" variant="outline" size="sm" className="w-full text-primary" disabled={busy} onClick={() => void handleOrder(order, 'download')}><Download className="size-3.5" aria-hidden="true" />{order.packId ? '전체 받기' : '받기'}</Button>}
                  {closed ? <Badge variant="muted" className="h-8 w-full justify-center"><Check className="mr-1 size-3.5" aria-hidden="true" />{order.returnedAt || order.receivedAt ? '발송 완료' : '완료'}</Badge>
                    : <Button type="button" variant="outline" size="sm" className="w-full text-primary" disabled={busy || !canShip(order)} onClick={() => void handleOrder(order, 'ship')}><Send className="size-3.5" aria-hidden="true" />발송 하기</Button>}
                </div>
                {order.packId && <SampleWorkOrderPackDetails id={order.packId} label={order.fileName || '작업지시서'} />}
                {(sampleWorkflow || transfer) && <Button type="button" variant="ghost" size="sm" onClick={() => setSelectedRound(chinaSampleRoundKey(order))}>상세</Button>}
              </td>
              </tr>
            })}
          </tbody>
        })}
      </table>
    </Card> : tab === 'materials' ? <ChinaMaterialRequests accountId={accountId} />
      : null}
    {CHINA_PURCHASE_PREVIEW_AVAILABLE && <ChinaPurchaseWorkspace tab={tab === 'orders' || tab === 'materials' ? undefined : tab}
      audience="worker" onRequestCountChange={setPurchaseRequestCount} onUnreadPurchaseCountChange={setUnreadPurchaseCount} />}
    {showDetail && <ChinaSampleOrderDetail key={noticeDetail?.id ?? selectedRound} notice={notice}
      loading={noticeDetail?.loading} loadError={noticeDetail?.loadError} retry={() => { void refreshOrders(); noticeDetail?.retry() }}
      onClose={noticeDetail?.onClose ?? (() => setSelectedRound(null))}
      onReceive={detailOrder && !legacyTransfer(detailOrder) ? () => void handleOrder(detailOrder, 'download') : undefined}
      onCheck={detailOrder && legacyTransfer(detailOrder)?.state === 'working' && !orderClosed(detailOrder) && !detailOrder.assigneeCheckedAt
        ? () => void handleOrder(detailOrder, 'check') : undefined}
      onShip={detailOrder && !orderClosed(detailOrder) ? () => void handleOrder(detailOrder, 'ship') : undefined}
      canShip={detailOrder && canShip(detailOrder)} workerAction={busy ? action : null} receiveError={error} detail={detailOrder ? {
        ...detailOrder, productName: detailOrder.nameKo || detailOrder.nameEn,
        stageLabel: detailOrder.kind === 'color' ? colorSampleLabel(detailOrder.round) : sampleOrderLabel({ id: detailOrder.orderId, round: detailOrder.round, sampleStage: detailOrder.sampleStage },
          groups.get(detailOrder.draftId)?.filter(order => order.kind === 'sample').map(order => ({ id: order.orderId, round: order.round, sampleStage: order.sampleStage })) ?? []),
        fileName: detailOrder.fileName || '작업지시서', status: orderStatus(detailOrder, sampleWorkflow),
        legacyTransfer: legacyTransfer(detailOrder),
        readLegacyUrl: legacyTransfer(detailOrder) ? undefined : () => getMyChinaWorkOrderFile(detailOrder),
      } : undefined} />}
  </div>
}
