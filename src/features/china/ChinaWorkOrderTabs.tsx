import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Settings2, UserPlus } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { FilterTabs, type FilterTab } from '@/components/ui/filter-tabs'
import { WorkspaceTabOverlay } from '@/components/layout/workspace-tab-overlay'
import { WorkspaceFeedback } from '@/components/layout/WorkspaceFeedback'
import { useFeedbackRead } from '@/features/work-requests/use-feedback-read'
import type { ChinaAssigneeWorkload } from '@/lib/supabase/china-assigned-work-orders'
import { listChinaWorkAssignees, saveChinaWorkAssigneeOrder } from '@/lib/supabase/china-work-assignees'
import { draftPriceError } from '@/lib/supabase/draft-price-requests'
import type { ProductDraftSummary } from '@/lib/supabase/product-drafts'
import { cn, emptyList, formatNumber } from '@/lib/utils'
import { ChinaAssigneeManager, useChinaAssigneeDirectory } from './ChinaAssigneeManager'
import { ChinaMaterialRequests } from './ChinaMaterialRequests'
import { ChinaPriceRequests, type DraftPriceInputs } from './ChinaPriceRequests'
import { useDraftPriceRequests } from '@/features/drafts/useDraftPriceRequests'
import { useMaterialRequests } from '@/features/planning/useMaterialRequests'
import { materialAwaitingAssignment } from './china-material-workload'
import { chinaAssigneeSampleCounts } from './china-assignee-sample-counts'
import { classifyChinaSampleGroup } from './china-sample-overview'
import type { WorkOrderGroup } from './work-order-types'
import { ChinaPurchaseWorkspace } from './purchase-orders/ChinaPurchaseWorkspace'
import { CHINA_PURCHASE_PREVIEW_AVAILABLE, CHINA_PURCHASE_PREVIEW_TABS, type ChinaPurchaseTab } from './purchase-orders/china-purchase-model'

type WorkTab = 'orders' | 'materials' | 'prices' | ChinaPurchaseTab
const NEW_ASSIGNEE = 'new'
const COMPLETED_MATERIALS = 'completed'

function insertionSide(tab: HTMLButtonElement, clientX: number) {
  const bounds = tab.getBoundingClientRect()
  return clientX < bounds.left + bounds.width / 2 ? 'before' : 'after'
}

const workTabs: FilterTab<WorkTab>[] = [
  { value: 'orders', label: '작업 지시서' },
  { value: 'materials', label: '자재요청' },
  { value: 'prices', label: '단가요청' },
  ...(CHINA_PURCHASE_PREVIEW_AVAILABLE ? CHINA_PURCHASE_PREVIEW_TABS : []),
]

export function ChinaWorkOrderTabs({ children, workloads, unchecked, unreceived, sampleWorkflow, workOrderGroups, pendingAssignmentDraftIds, legacyPendingDraftIds, sampleNoticeId, priceDrafts, brandById }: {
  children: (scope: { assigneeId: string | null; eligibleAssigneeIds: ReadonlySet<string> | null; selfAssigneeId: string | null; overviewGroups: readonly WorkOrderGroup[] }) => ReactNode
  workloads?: readonly ChinaAssigneeWorkload[]
  unchecked: ReadonlyMap<string, number>
  unreceived: number
  sampleWorkflow: boolean
  workOrderGroups?: readonly WorkOrderGroup[]
  pendingAssignmentDraftIds?: readonly string[]
  legacyPendingDraftIds?: readonly string[]
  sampleNoticeId?: string
  priceDrafts?: readonly ProductDraftSummary[]
  brandById?: ReadonlyMap<string, { name: string }>
}) {
  const { self, query: membersQuery, names, activeIds } = useChinaAssigneeDirectory()
  const [workTab, setWorkTab] = useState<WorkTab>('orders')
  const [purchaseRequestCount, setPurchaseRequestCount] = useState(0)
  const [unreadPurchaseCount, setUnreadPurchaseCount] = useState(0)
  const [assigneeTab, setAssigneeTab] = useState(NEW_ASSIGNEE)
  const [materialAssigneeTab, setMaterialAssigneeTab] = useState(NEW_ASSIGNEE)
  const [priceInputs, setPriceInputs] = useState<DraftPriceInputs>({})
  const prices = useDraftPriceRequests('china')
  const priceRead = useFeedbackRead()
  const [priceReplyCount, setPriceReplyCount] = useState(0)
  const [priceReplyError, setPriceReplyError] = useState('')
  const retryPrices = () => { setPriceReplyError(''); void priceRead.run(() => prices.query.refetch()) }
  const pendingPrices = prices.requests.filter(request => !request.answeredAt).length
  const { requests: materialRequests } = useMaterialRequests('china', { refreshMs: 30_000 })
  const [managerMode, setManagerMode] = useState<'add' | 'manage' | null>(null)
  const dragged = useRef<string | null>(null)
  const [dropTarget, setDropTarget] = useState<{ id: string; side: 'before' | 'after' } | null>(null)
  const cache = useQueryClient()
  const assigneesQuery = useQuery({ queryKey: ['china-work-assignees'], queryFn: listChinaWorkAssignees })
  const assignees = assigneesQuery.data ?? emptyList<{ profileId: string; sortOrder: number }>()
  const move = useMutation({
    mutationFn: ({ from, to }: { from: number; to: number }) => {
      const expected = assignees.map(row => row.profileId)
      const ordered = expected.slice()
      const [profileId] = ordered.splice(from, 1)
      ordered.splice(to, 0, profileId)
      return saveChinaWorkAssigneeOrder(expected, ordered)
    },
    onSettled: () => cache.invalidateQueries({ queryKey: ['china-work-assignees'] }),
  })
  const activeAssigneeIds = membersQuery.isSuccess ? activeIds : null
  const workloadsById = new Map(workloads?.map(workload => [workload.profileId, workload]))
  const materialUnchecked = new Map<string, number>()
  const assigneeIds = useMemo(() => new Set(assignees.map(row => row.profileId)), [assignees])
  const selfAssigneeId = self && assigneesQuery.isSuccess && assigneeIds.has(self.id) ? self.id : null
  const eligibleAssigneeIds = useMemo(() => assigneesQuery.isSuccess && activeAssigneeIds
    ? new Set([...assigneeIds].filter(id => activeAssigneeIds.has(id))) : null, [activeAssigneeIds, assigneeIds, assigneesQuery.isSuccess])
  const pendingAssignments = useMemo(() => new Set(pendingAssignmentDraftIds), [pendingAssignmentDraftIds])
  const overviewGroups = useMemo(() => (workOrderGroups ?? []).map(group =>
    classifyChinaSampleGroup(group, sampleWorkflow, eligibleAssigneeIds, pendingAssignments.has(group.draft.id)),
  ), [eligibleAssigneeIds, pendingAssignments, sampleWorkflow, workOrderGroups])
  const sampleCounts = useMemo(() => chinaAssigneeSampleCounts(priceDrafts ?? [], overviewGroups), [overviewGroups, priceDrafts])
  let newMaterials = 0
  let unreadMaterials = 0
  let completedMaterials = 0
  for (const request of materialRequests) {
    if (request.status === '완료') {
      completedMaterials += 1
      continue
    }
    if (request.rounds.some(round => !round.reviewedAt && !round.shippedAt)) unreadMaterials += 1
    if (request.rounds.some(round => materialAwaitingAssignment(round, assigneeIds, activeAssigneeIds))) newMaterials += 1
    const unreadAssignees = new Set<string>()
    for (const round of request.rounds) {
      if (!round.assigneeId || !assigneeIds.has(round.assigneeId)
        || materialAwaitingAssignment(round, assigneeIds, activeAssigneeIds)) continue
      if (!round.shippedAt && !round.assigneeRead) unreadAssignees.add(round.assigneeId)
    }
    for (const person of unreadAssignees) {
      materialUnchecked.set(person, (materialUnchecked.get(person) ?? 0) + 1)
    }
  }
  const isMaterials = workTab === 'materials'
  const isPrices = workTab === 'prices'
  const showAssignees = workTab === 'orders' || isMaterials
  const sampleOverviewCount = sampleWorkflow ? new Set([...(pendingAssignmentDraftIds ?? []), ...(legacyPendingDraftIds ?? [])]).size
    : unreceived + new Set(legacyPendingDraftIds).size
  const workTabItems = workTabs.map(tab => {
    if (tab.value === 'purchaseRequests' && purchaseRequestCount > 0) return { ...tab, trailing: (
      <Badge title="미확인 건수" className="absolute left-1/2 top-0.5 h-[15px] min-w-[15px] -translate-x-1/2 justify-center border-0 bg-primary px-1 py-0 text-[10px] font-semibold tabular-nums text-primary-foreground">
        {formatNumber(purchaseRequestCount)}
      </Badge>
    ) }
    const unread = tab.value === 'orders' ? unreceived : tab.value === 'materials' ? unreadMaterials : tab.value === 'prices' ? pendingPrices
      : tab.value === 'purchase' ? unreadPurchaseCount : 0
    return unread > 0 ? { ...tab, aboveCount: unread } : tab
  })
  const assigneeTabs: FilterTab<string>[] = [
    { value: NEW_ASSIGNEE, label: isMaterials ? '새로운 자재요청' : '샘플 현황',
      parenCount: isMaterials ? newMaterials : sampleOverviewCount },
    ...assignees.filter(row => isMaterials || !sampleWorkflow || !eligibleAssigneeIds || eligibleAssigneeIds.has(row.profileId)).map(row => {
      const pending = (isMaterials ? materialUnchecked : unchecked).get(row.profileId) ?? 0
      const label = names.get(row.profileId) || '담당자'
      const counts = workloadsById.get(row.profileId)
      const samples = sampleCounts.get(row.profileId)
      const workload = isMaterials ? counts && {
        open: counts.materialOpen,
        resting: counts.materialResting,
        title: '진행 중 / 완료 대기',
      } : priceDrafts && {
        open: samples?.awaitingShipment ?? 0,
        resting: samples?.incomplete ?? 0,
        title: '중국 샘플 발송 전 / 컬러샘플 완료 전',
      }
      return { value: row.profileId, label, ...(pending > 0 ? { aboveCount: pending } : {}), workload }
    }),
    ...(isMaterials ? [{ value: COMPLETED_MATERIALS, label: '완료 이력', parenCount: completedMaterials }] : []),
  ]
  const currentAssignee = assigneeTabs.find(tab => tab.value === (isMaterials ? materialAssigneeTab : assigneeTab)) ?? assigneeTabs[0]
  const showHistory = currentAssignee.value === COMPLETED_MATERIALS
  const selectedAssigneeId = currentAssignee.value === NEW_ASSIGNEE || showHistory ? null : currentAssignee.value

  function endDrag() {
    dragged.current = null
    setDropTarget(null)
  }

  async function replyPrice(requestId: string, amounts: Record<string, number>) {
    setPriceReplyCount(count => count + 1)
    setPriceReplyError('')
    try {
      await prices.change({ action: 'reply', requestId, amounts })
    } catch (error) {
      setPriceReplyError('단가 회신 결과를 확인하지 못했습니다. 요청 목록을 다시 조회해 반영 여부를 확인해 주세요.')
      throw error
    } finally {
      setPriceReplyCount(count => count - 1)
    }
    setPriceInputs(current => {
      const next = { ...current }
      delete next[requestId]
      return next
    })
  }

  useEffect(() => {
    if (assigneesQuery.error) console.warn('[china-assignees] 담당자 목록 조회 실패', { code: 'query' })
  }, [assigneesQuery.error])
  useEffect(() => {
    if (!assignees.some(row => row.profileId === assigneeTab) && assigneeTab !== NEW_ASSIGNEE) setAssigneeTab(NEW_ASSIGNEE)
  }, [assignees, assigneeTab])
  useEffect(() => { if (sampleNoticeId) setWorkTab('orders') }, [sampleNoticeId])

  return <>
    <div className="mb-5">
      <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center sm:gap-4">
        <FilterTabs tabs={workTabItems} value={workTab} onChange={setWorkTab} ariaLabel="중국팀 업무" variant="underline" size="large" className="flex-1"
          tabInteraction={value => value === 'purchaseRequests' ? { className: 'relative ml-auto font-semibold text-foreground' } : undefined} />
      </div>
      {showAssignees && (
        <div className="mt-2 flex min-w-0 items-stretch border-b border-border">
          <FilterTabs tabs={assigneeTabs} value={currentAssignee.value} onChange={isMaterials ? setMaterialAssigneeTab : setAssigneeTab} ariaLabel={isMaterials ? '자재요청 담당자' : '작업지시서 담당자'} variant="underline" className="min-w-0 flex-1 border-b-0"
            tabInteraction={profileId => {
              if (profileId === NEW_ASSIGNEE || profileId === COMPLETED_MATERIALS || assignees.length < 2 || managerMode || move.isPending) return
              const index = assignees.findIndex(row => row.profileId === profileId)
              return {
                draggable: true,
                title: '끌어서 순서 변경 · 키보드 Alt + 좌우 방향키',
                className: cn(
                  'relative cursor-grab active:cursor-grabbing',
                  dropTarget?.id === profileId && 'after:pointer-events-none after:absolute after:inset-y-1 after:z-10 after:w-0.5 after:rounded-full after:bg-primary',
                  dropTarget?.id === profileId && (dropTarget.side === 'before' ? 'after:left-0' : 'after:right-0'),
                ),
                onDragStart: event => {
                  dragged.current = profileId
                  event.dataTransfer.effectAllowed = 'move'
                  event.dataTransfer.setData('text/plain', names.get(profileId) ?? '담당자')
                },
                onDragOver: event => {
                  if (!dragged.current || dragged.current === profileId) return
                  event.preventDefault()
                  event.dataTransfer.dropEffect = 'move'
                  const side = insertionSide(event.currentTarget, event.clientX)
                  setDropTarget(current => current?.id === profileId && current.side === side ? current : { id: profileId, side })
                },
                onDragLeave: event => {
                  if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return
                  setDropTarget(current => current?.id === profileId ? null : current)
                },
                onDrop: event => {
                  if (!dragged.current) return
                  event.preventDefault()
                  const from = assignees.findIndex(row => row.profileId === dragged.current)
                  const boundary = index + (insertionSide(event.currentTarget, event.clientX) === 'after' ? 1 : 0)
                  const to = boundary - Number(from < boundary)
                  endDrag()
                  if (from >= 0 && from !== to) move.mutate({ from, to })
                },
                onDragEnd: endDrag,
                onKeyDown: event => {
                  if (!event.altKey || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return
                  event.preventDefault()
                  const to = index + (event.key === 'ArrowLeft' ? -1 : 1)
                  if (to >= 0 && to < assignees.length) move.mutate({ from: index, to })
                },
              }
            }} />
          <button type="button" aria-label="담당자 추가" disabled={move.isPending} onClick={() => setManagerMode('add')} className="inline-flex shrink-0 items-center gap-1 border-b-2 border-transparent px-3 py-3 text-sm text-muted-foreground hover:text-foreground">
            <UserPlus className="size-4" aria-hidden="true" />
            추가
          </button>
          <button type="button" aria-label="담당자 삭제 관리" title="담당자 삭제 관리" disabled={move.isPending} onClick={() => setManagerMode('manage')} className="inline-flex shrink-0 items-center px-3 text-muted-foreground hover:text-foreground">
            <Settings2 className="size-4" aria-hidden="true" />
          </button>
        </div>
      )}
      {showAssignees && move.error && <p role="alert" className="mt-2 text-sm text-danger">{move.error.message}</p>}
    </div>
    {managerMode && <WorkspaceTabOverlay>
      <ChinaAssigneeManager assignees={assignees} mode={managerMode} workloads={workloadsById} onClose={() => setManagerMode(null)} />
    </WorkspaceTabOverlay>}
    {workTab === 'orders' ? children({ assigneeId: selectedAssigneeId, eligibleAssigneeIds, selfAssigneeId, overviewGroups }) : workTab === 'materials'
      ? <ChinaMaterialRequests key={currentAssignee.value} selectedAssigneeId={selectedAssigneeId} selfAssigneeId={selfAssigneeId} showHistory={showHistory} activeAssigneeIds={assigneesQuery.isSuccess ? activeAssigneeIds : null}
        assignees={assignees.map(row => ({ id: row.profileId, name: names.get(row.profileId) || '담당자' }))} />
      : isPrices ? <><WorkspaceFeedback
        loading={priceReplyCount > 0 ? '단가 회신을 저장하는 중입니다.' :
          (prices.query.isLoading || priceRead.pending) && '단가요청을 불러오는 중입니다.'}
        error={!managerMode && (priceReplyError || (!priceRead.pending && (prices.query.isLoadingError || (prices.query.isError && priceRead.failedAt === prices.query.errorUpdatedAt)) &&
          '단가요청을 불러오지 못했습니다. 다시 조회해 주세요.'))}
        errorKey={priceRead.attempt} onRetry={retryPrices}
      /><ChinaPriceRequests requests={prices.requests} drafts={priceDrafts ?? emptyList<ProductDraftSummary>()} brandById={brandById} inputs={priceInputs}
        loading={prices.query.isPending} error={prices.query.error ? draftPriceError(prices.query.error, '단가요청을 불러오지 못했습니다.') : ''}
        onRetry={retryPrices} onReply={replyPrice}
        onEdit={(requestId, colorId, value) => setPriceInputs(current => ({ ...current, [requestId]: { ...current[requestId], [colorId]: value } }))} /></>
      : null}
    {CHINA_PURCHASE_PREVIEW_AVAILABLE && <ChinaPurchaseWorkspace tab={workTab === 'orders' || workTab === 'materials' || workTab === 'prices' ? undefined : workTab}
      audience="manager" onRequestCountChange={setPurchaseRequestCount} onUnreadPurchaseCountChange={setUnreadPurchaseCount} />}
  </>
}
