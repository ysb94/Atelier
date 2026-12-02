import { WorkspaceFeedback } from '@/components/layout/WorkspaceFeedback'
import { useFeedbackRead } from '@/features/work-requests/use-feedback-read'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'
import { useCompanyBrandScope } from '@/components/layout/company-brand-scope'
import { useWorkspaceTabActivity } from '@/components/layout/workspace-tab-activity'
import { Button } from '@/components/ui/button'
import { PageHeader } from '@/components/layout/PageHeader'
import { FilterBar } from '@/components/ui/filter-bar'
import { FilterTabs } from '@/components/ui/filter-tabs'
import { Input } from '@/components/ui/input'
import '@/features/drafts/draft-board.css'
import { companyDraftSummaryKey, useCompanyDraftSummaries } from '@/features/drafts/use-draft-list'
import { DEFAULT_COMPANY_ID } from '@/lib/company/capabilities'
import { useRenderWatch } from '@/lib/diagnostics'
import { isLegacyColorSampleRound, resolveColorSampleRounds } from '@/lib/drafts/draft-flow'
import { CHINA_EXTERNAL_DESTINATION, sampleCountry, sampleSentToChinaTeam } from '@/lib/drafts/sample-receipt'
import { colorSampleLabel, sampleOrderLabel } from '@/lib/drafts/sample-registration'
import {
  draftHasSampleWorkOrder,
  filledSampleWorkOrders,
  previousSampleFailReason,
} from '@/lib/drafts/sample-work-order'
import { useAuth } from '@/lib/supabase/auth'
import { getMyChinaWorkOrders } from '@/lib/supabase/china-assigned-work-orders'
import { getSupabase } from '@/lib/supabase/client'
import { diagnosticQuery } from '@/lib/supabase/diagnostic-query'
import { readPollInterval, sharedReadPolicy } from '@/lib/query/shared-read-policy'
import { samplePackId } from '@/lib/supabase/sample-work-order-packs'
import type { ProductDraftSummary } from '@/lib/supabase/product-drafts'
import { emptyList, formatNumber } from '@/lib/utils'
import { ChinaWorkOrderTabs } from './ChinaWorkOrderTabs'
import { ChinaWorkOrderBoard } from './ChinaWorkOrderBoard'
import { ChinaAssignedWorkOrders } from './ChinaAssignedWorkOrders'
import { ChinaSampleOrderDetail, type ChinaSampleDetail, type ChinaSampleNoticeDetail } from './ChinaSampleOrderDetail'
import { useChinaSampleNotices } from './use-china-sample-notices'
import { chinaSampleRoundKey, type WorkOrderGroup, type WorkOrderRow } from './work-order-types'
import { chinaSampleOverview, chinaSampleRoundClosed, chinaSampleRoundLabel, classifyChinaSampleGroup, legacyChinaRoundHandedOff, type ChinaSampleView } from './china-sample-overview'

type WorkOrderTab = 'all' | 'open' | 'done'

const WORK_ORDER_TABS: { value: WorkOrderTab; label: string }[] = [
  { value: 'all', label: '전체' },
  { value: 'open', label: '샘플 요청' },
  { value: 'done', label: '종료' },
]

const SAMPLE_OVERVIEW_TABS: { value: ChinaSampleView; label: string }[] = [
  { value: 'all', label: '전체' },
  { value: 'active', label: '진행 중' },
  { value: 'unassigned', label: '새로운 지시서' },
]

function workOrderFileName(name: string) {
  return name.trim() || '샘플 작업 지시서'
}

function flattenDraftWorkOrders(draft: ProductDraftSummary): WorkOrderRow[] {
  const allSamples = filledSampleWorkOrders(draft.sampleWorkOrders)
  const isRecordedOnly = (originCountry?: string) => {
    const { code } = sampleCountry(originCountry?.trim() || draft.originCountry)
    return code === 'PROMO' || code === CHINA_EXTERNAL_DESTINATION.value
  }
  const samples = allSamples.filter(order => !isRecordedOnly(order.originCountry)).map((order) => ({
    china: sampleSentToChinaTeam(order.originCountry, draft.originCountry),
    row: {
      draft,
      kind: 'sample' as const,
      sampleStage: order.sampleStage,
      stageLabel: sampleOrderLabel(order, allSamples),
      rowId: order.id,
      url: order.url,
      legacyTransfer: !order.url?.trim() && order.sampleStage !== 'final' ? order.legacyTransfer : undefined,
      fileName: workOrderFileName(order.name),
      shipped: Boolean(order.shipped),
      shippedAt: order.shippedAt,
      returnedAt: order.returnedAt,
      receivedAt: order.receivedAt ?? null,
      passed: Boolean(order.passed),
      failReason: order.failReason?.trim() ?? '',
      focusReason: previousSampleFailReason(draft.sampleWorkOrders, order.id),
      colorName: '',
      sortRound: order.round,
      assigneeId: order.assigneeId,
      assigneeName: order.assigneeName,
      fileCheckedAt: order.fileCheckedAt,
      assigneeCheckedAt: order.assigneeCheckedAt ?? null,
    },
  }))
  const colors = resolveColorSampleRounds(draft).filter(round => !isRecordedOnly(round.originCountry)).map((round) => {
    const returned = Boolean(round.returnedAt)
    const legacyTransfer = isLegacyColorSampleRound(round) ? round.legacyTransfer : undefined
    return {
      china: sampleSentToChinaTeam(round.originCountry, draft.originCountry),
      row: {
        draft,
        kind: 'color' as const,
        stageLabel: colorSampleLabel(round.round),
        rowId: round.id,
        url: round.url,
        legacyTransfer,
        fileName: round.name.trim() || `${round.round}차 컬러 샘플 작업 지시서`,
        shipped: returned,
        shippedAt: round.shippedAt ?? (legacyTransfer ? null : draft.specs.colorSampleRequestedAt ?? null),
        returnedAt: round.returnedAt,
        receivedAt: round.receivedAt ?? null,
        passed: round.passed,
        failReason: '',
        focusReason: '',
        colorName: '',
        sortRound: round.round,
        assigneeId: round.assigneeId ?? null,
        assigneeName: round.assigneeName ?? '',
        fileCheckedAt: round.fileCheckedAt ?? null,
        assigneeCheckedAt: round.assigneeCheckedAt ?? null,
      },
    }
  })
  const rounds = [...samples, ...colors]
  if (!rounds.some((item) => item.china)) return []
  return rounds.filter((item) => item.china || chinaSampleRoundClosed(item.row)).map(({ row, china }) => ({ ...row, china }))
}

function matchesListTab(row: WorkOrderRow, tab: WorkOrderTab) {
  if (tab === 'all') return true
  return tab === 'done' ? chinaSampleRoundClosed(row) : !chinaSampleRoundClosed(row)
}

function groupWorkOrders(rows: readonly WorkOrderRow[]): WorkOrderGroup[] {
  const groups = new Map<string, WorkOrderGroup>()
  for (const row of rows) {
    const group = groups.get(row.draft.id)
    if (group) group.rows.push(row)
    else groups.set(row.draft.id, { draft: row.draft, rows: [row] })
  }
  for (const group of groups.values()) group.rows.sort((left, right) => {
    if (left.kind !== right.kind) return left.kind === 'sample' ? -1 : 1
    const stage = Number(left.sampleStage === 'final') - Number(right.sampleStage === 'final')
    return stage || left.sortRound - right.sortRound || left.rowId.localeCompare(right.rowId)
  })
  return [...groups.values()].sort((left, right) => right.draft.updatedAt.localeCompare(left.draft.updatedAt))
}

function assigneeUncheckedPlans(groups: readonly WorkOrderGroup[], workflow: boolean) {
  const counts = new Map<string, number>()
  for (const group of groups) {
    const assignment = group.draft.specs.chinaWorkAssignment
    if (group.draft.status === 'confirmed') continue
    const pending = new Set<string>()
    for (const row of group.rows) {
      if (!row.assigneeId || chinaSampleRoundClosed(row) || row.assigneeCheckedAt) continue
      if (row.legacyTransfer?.state === 'working' || (row.url && row.assigneeId === assignment?.assigneeId
        && (workflow || legacyChinaRoundHandedOff(row, assignment.assignedAt)))) pending.add(row.assigneeId)
    }
    for (const assigneeId of pending) counts.set(assigneeId, (counts.get(assigneeId) ?? 0) + 1)
  }
  return counts
}

function unreceivedWorkOrders(groups: readonly WorkOrderGroup[]) {
  return groups.reduce((sum, group) => sum + group.rows.filter(row => !chinaSampleRoundClosed(row) && Boolean(row.url) && !row.fileCheckedAt).length, 0)
}

function searchWorkOrders(group: WorkOrderGroup, keyword: string) {
  return !keyword || [group.draft.draftNo, group.draft.nameKo, group.draft.nameEn, group.draft.owner,
    ...group.rows.flatMap(row => [row.fileName, row.colorName]), ...group.draft.colors.map(color => color.name),
  ].some(value => value.toLowerCase().includes(keyword))
}

async function getChinaWorkOrdersWithTransfers() {
  try {
    return await diagnosticQuery<Awaited<ReturnType<typeof getMyChinaWorkOrders>>>('app', 'china_assigned_work_list',
      getSupabase().rpc('get_my_china_work_orders', { p_include_legacy: true }))
  } catch (error) {
    const code = (error as { cause?: { code?: string } }).cause?.code
    if (code === 'PGRST202' || code === '42883') return getMyChinaWorkOrders()
    throw error
  }
}

export function CompanySampleWorkOrderPage() {
  useRenderWatch('CompanySampleWorkOrderPage')
  const { profile, session } = useAuth()
  const { brandById } = useCompanyBrandScope()
  const active = useWorkspaceTabActivity()
  const [params, setParams] = useSearchParams()
  const noticeId = params.get('sampleNotice') ?? ''
  const accountId = session?.user.id
  const enabled = Boolean(accountId && profile?.id === accountId && profile.status === 'active')
  const screen = useQuery({
    queryKey: ['china-work-screen', accountId],
    queryFn: getChinaWorkOrdersWithTransfers,
    ...sharedReadPolicy,
    enabled,
    refetchInterval: readPollInterval(30_000, active && enabled),
  })
  const screenRead = useFeedbackRead()
  const retryScreen = () => { void screenRead.run(() => screen.refetch()) }
  const notices = useChinaSampleNotices(false, false, active && enabled && screen.data?.sampleWorkflowAvailable === true && Boolean(noticeId))
  const noticeDetail: ChinaSampleNoticeDetail | undefined = active && noticeId && screen.data?.sampleWorkflowAvailable ? {
    id: noticeId,
    notice: notices.rows?.find(row => row.id === noticeId && (row.audience === screen.data?.role || screen.data?.role === 'manager')),
    loading: notices.checking,
    loadError: Boolean(notices.error),
    retry: () => { void notices.refetch(); void screen.refetch() },
    onClose: () => setParams(previous => {
      const next = new URLSearchParams(previous)
      next.delete('sampleNotice')
      return next
    }, { replace: true }),
  } : undefined
  if (enabled && !screen.isError && screen.data?.role === 'manager') return <ChinaManagedWorkOrders key={accountId}
    screen={screen.data} noticeDetail={noticeDetail} />
  if (enabled && !screen.isError && accountId && screen.data?.role === 'worker') {
    return <ChinaAssignedWorkOrders key={accountId} accountId={accountId} orders={screen.data.orders} brandById={brandById}
      sampleWorkflow={screen.data.sampleWorkflowAvailable === true} noticeDetail={noticeDetail} />
  }
  return <div>
    <PageHeader title="중국 업무" />
    <WorkspaceFeedback
      loading={enabled && (screen.isLoading || screenRead.pending) && '중국 업무를 불러오는 중입니다.'}
      error={enabled && !screenRead.pending && (screen.isLoadingError || (screen.isError && screenRead.failedAt === screen.errorUpdatedAt)) && '중국 업무를 불러오지 못했습니다. 다시 조회해 주세요.'}
      errorKey={screenRead.attempt} onRetry={retryScreen}
    />
    {screen.isError ? <p role="alert" className="flex flex-wrap items-center gap-3 text-sm text-danger">
      중국 업무를 불러오지 못했습니다.
      <Button type="button" size="sm" variant="outline" onClick={retryScreen}>다시 조회</Button>
    </p> : <p role="status" className="text-sm text-muted-foreground">{screen.data?.role === 'denied' ? '중국 업무를 볼 수 있는 계정이 아닙니다.' : '중국 업무를 불러오는 중입니다.'}</p>}
  </div>
}

function managerDetail(row: WorkOrderRow, status: string): ChinaSampleDetail {
  return {
    draftId: row.draft.id, draftNo: row.draft.draftNo, productName: row.draft.nameKo || row.draft.nameEn,
    kind: row.kind, orderId: row.rowId, stageLabel: row.stageLabel, fileName: row.fileName,
    packId: samplePackId(row.url), legacyUrl: row.url, legacyTransfer: row.url ? undefined : row.legacyTransfer, managerRound: row,
    status, note: chinaSampleRoundClosed(row) ? row.failReason : row.focusReason,
  }
}

function ChinaManagedWorkOrders({ screen, noticeDetail }: { screen: Awaited<ReturnType<typeof getMyChinaWorkOrders>>; noticeDetail?: ChinaSampleNoticeDetail }) {
  useRenderWatch('ChinaManagedWorkOrders')
  const active = useWorkspaceTabActivity()
  const { revision, workloads, managerPendingRounds, managerInitialReceiptRounds, pendingAssignmentDraftIds } = screen
  const sampleWorkflow = screen.sampleWorkflowAvailable === true
  const { brandById } = useCompanyBrandScope()
  const { profile } = useAuth()
  const [search, setSearch] = useState('')
  const [listTab, setListTab] = useState<WorkOrderTab>('all')
  const [overviewView, setOverviewView] = useState<ChinaSampleView>('all')
  const [selectedRound, setSelectedRound] = useState<string | null>(null)
  const companyId = profile?.companyId ?? DEFAULT_COMPANY_ID
  const cache = useQueryClient()
  const previousRevision = useRef(revision)
  useEffect(() => {
    if (previousRevision.current === revision) return
    previousRevision.current = revision
    void cache.invalidateQueries({ queryKey: companyDraftSummaryKey(companyId, profile?.id), exact: true })
  }, [cache, companyId, profile?.id, revision])

  const draftsQuery = useCompanyDraftSummaries(companyId)
  const workOrdersRead = useFeedbackRead()
  const refreshWorkOrders = () => {
    void workOrdersRead.run(() => draftsQuery.refetch())
    void cache.invalidateQueries({ queryKey: ['china-work-screen'] })
  }
  const workOrderGroups = useMemo(() => {
    const pending = new Set(managerPendingRounds?.map(chinaSampleRoundKey))
    const awaitingFirst = new Set(managerInitialReceiptRounds?.map(chinaSampleRoundKey))
    return groupWorkOrders((draftsQuery.data ?? emptyList<ProductDraftSummary>()).filter(draft => draftHasSampleWorkOrder(draft) || draft.specs.colorSampleRounds?.length)
      .flatMap(flattenDraftWorkOrders).map(row => {
        if (!sampleWorkflow) return row
        const key = chinaSampleRoundKey({ draftId: row.draft.id, orderId: row.rowId, kind: row.kind })
        const initialReceipt = Boolean(row.url && !row.fileCheckedAt && awaitingFirst.has(key))
        return { ...row, managerPending: pending.has(key), initialReceipt }
      }))
  }, [draftsQuery.data, managerPendingRounds, managerInitialReceiptRounds, sampleWorkflow])
  const notice = noticeDetail?.notice
  const detailKey = noticeDetail ? notice ? chinaSampleRoundKey(notice) : null : selectedRound
  const unchecked = useMemo(() => assigneeUncheckedPlans(workOrderGroups, sampleWorkflow), [workOrderGroups, sampleWorkflow])
  const unreceived = sampleWorkflow ? new Set(managerPendingRounds?.map(chinaSampleRoundKey)).size : unreceivedWorkOrders(workOrderGroups)
  const visibleGroups = useMemo(() => {
    return workOrderGroups.flatMap(group => {
      if (group.draft.status === 'confirmed' && listTab !== 'done') return []
      const matched = group.rows.filter(row => matchesListTab(row, listTab))
      if (matched.length === 0) return []
      const rows = listTab === 'open'
        ? group.rows
        : matched
      return [{ ...group, rows }]
    })
  }, [workOrderGroups, listTab])
  const pendingAssignments = useMemo(() => new Set(pendingAssignmentDraftIds), [pendingAssignmentDraftIds])
  const legacyPendingDraftIds = useMemo(() => workOrderGroups.filter(group =>
    group.draft.status !== 'confirmed' && group.rows.some(row => row.legacyTransfer?.state === 'working' && !row.assigneeId && !chinaSampleRoundClosed(row)),
  ).map(group => group.draft.id), [workOrderGroups])
  const keyword = search.trim().toLowerCase()

  return (
    <div>
      <PageHeader
        title="중국 업무"
        description="같은 상품의 샘플 회차를 한 묶음으로 표시합니다. 발송하면 기획안 회차에 발송일이 남습니다."
      />

      <ChinaWorkOrderTabs workloads={workloads} unchecked={unchecked} unreceived={unreceived} sampleWorkflow={sampleWorkflow}
        pendingAssignmentDraftIds={pendingAssignmentDraftIds} legacyPendingDraftIds={legacyPendingDraftIds}
        sampleNoticeId={noticeDetail?.id} priceDrafts={draftsQuery.data} brandById={brandById}>
      {({ assigneeId, eligibleAssigneeIds, selfAssigneeId }) => {
      const overviewGroups = workOrderGroups.map(group => classifyChinaSampleGroup(group, sampleWorkflow, eligibleAssigneeIds, pendingAssignments.has(group.draft.id)))
      const detailRow = detailKey && notice?.event !== 'reassigned_away' ? overviewGroups
        .flatMap(group => group.rows).find(row => chinaSampleRoundKey({ draftId: row.draft.id, orderId: row.rowId, kind: row.kind }) === detailKey) : undefined
      const scopedGroups = (!assigneeId ? chinaSampleOverview(overviewGroups, overviewView) : visibleGroups.flatMap(group => {
        const assignment = group.draft.specs.chinaWorkAssignment
        const assignedTo = assignment?.assigneeId ?? ''
        if (sampleWorkflow) {
          const assigned = assignedTo && !pendingAssignments.has(group.draft.id)
            && (!eligibleAssigneeIds || eligibleAssigneeIds.has(assignedTo)) ? assignedTo : null
          const rows = group.rows.filter(row => row.legacyTransfer ? row.assigneeId === assigneeId : assigned === assigneeId)
          return rows.length ? [{ ...group, rows }] : []
        }
        const rows = group.rows.filter(row => row.legacyTransfer ? row.assigneeId === assigneeId
          : assignedTo === assigneeId && legacyChinaRoundHandedOff(row, assignment?.assignedAt))
        return rows.length ? [{ ...group, rows }] : []
      })).filter(group => searchWorkOrders(group, keyword))
      const currentDetailAssignment = detailRow?.draft.specs.chinaWorkAssignment?.assigneeId
      const canReassign = Boolean(sampleWorkflow && detailRow?.china && !detailRow.legacyTransfer
        && detailRow.draft.status !== 'confirmed' && currentDetailAssignment
        && (detailRow.overviewState === 'waiting' || detailRow.overviewState === 'working' || !pendingAssignments.has(detailRow.draft.id))
        && (!eligibleAssigneeIds || eligibleAssigneeIds.has(currentDetailAssignment)))
      const scopedRounds = scopedGroups.reduce((count, group) => count + group.rows.length, 0)
      return <>
      <FilterBar>
        <Input
          className="sm:max-w-xs"
          placeholder="PL번호, 이름, 파일명, 컬러 검색..."
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        {assigneeId ? <FilterTabs tabs={WORK_ORDER_TABS} value={listTab} onChange={setListTab} ariaLabel="작업 지시서 상태" />
          : <FilterTabs tabs={SAMPLE_OVERVIEW_TABS} value={overviewView} onChange={setOverviewView} ariaLabel="샘플 현황 보기" />}
        <div className="text-sm text-muted-foreground sm:ml-auto">
          {formatNumber(scopedGroups.length)}상품 · {formatNumber(scopedRounds)}회차
        </div>
        <Button type="button" variant="outline" size="sm" disabled={draftsQuery.isFetching} onClick={refreshWorkOrders}>새로고침</Button>
      </FilterBar>

      {draftsQuery.isError ? (
        <p className="mb-3 text-sm text-danger">
          작업 지시서를 불러오지 못했습니다.
        </p>
      ) : null}
      <ChinaWorkOrderBoard groups={scopedGroups} brandById={brandById} sampleWorkflow={sampleWorkflow} assignedTab={Boolean(assigneeId)} selfAssigneeId={selfAssigneeId}
        onOpenDetail={row => setSelectedRound(chinaSampleRoundKey({ draftId: row.draft.id, orderId: row.rowId, kind: row.kind }))}
        listLoading={draftsQuery.isLoading || workOrdersRead.pending}
        listError={!workOrdersRead.pending && (draftsQuery.isLoadingError || (draftsQuery.isError && workOrdersRead.failedAt === draftsQuery.errorUpdatedAt))}
        listAttempt={workOrdersRead.attempt} retryList={refreshWorkOrders} emptyMessage={
        draftsQuery.isLoading ? '불러오는 중...' : draftsQuery.isError ? '작업 지시서를 불러오지 못했습니다.' : keyword ? '조건에 맞는 상품이 없습니다.' : assigneeId ? '이 담당자에게 배정된 작업 지시서가 없습니다.'
          : overviewView === 'active' ? '진행 중인 작업지시서가 없습니다.' : overviewView === 'unassigned' ? '배정할 작업지시서가 없습니다.' : '등록된 작업지시서가 없습니다.'
      } />
      {active && (noticeDetail || selectedRound) && <ChinaSampleOrderDetail key={noticeDetail?.id ?? selectedRound}
        detail={detailRow ? managerDetail(detailRow, chinaSampleRoundLabel(detailRow)) : undefined} notice={notice} canReassign={canReassign}
        selfAssigneeId={selfAssigneeId}
        loading={noticeDetail?.loading || draftsQuery.isPending} loadError={noticeDetail?.loadError || draftsQuery.isError}
        retry={() => { refreshWorkOrders(); noticeDetail?.retry() }} onClose={noticeDetail?.onClose ?? (() => setSelectedRound(null))} />}
      </>
      }}
      </ChinaWorkOrderTabs>
    </div>
  )
}
