import { WorkspaceFeedback } from '@/components/layout/WorkspaceFeedback'
import { useFeedbackRead } from './use-feedback-read'
import { createPortal } from 'react-dom'
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowDownUp, ChevronDown, ChevronUp, Filter, Plus, Search, TriangleAlert, X } from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { useWorkspaceTabActivity } from '@/components/layout/workspace-tab-activity'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input, Textarea } from '@/components/ui/input'
import { StatTile } from '@/components/ui/stat-tile'
import { FilterTabs } from '@/components/ui/filter-tabs'
import { StatusPill } from '@/components/ui/status-pill'
import { Badge } from '@/components/ui/badge'
import { useAuth } from '@/lib/supabase/auth'
import { getSupabase } from '@/lib/supabase/client'
import { listCompanyNotices, saveCompanyNotice } from '@/lib/supabase/company-notices'
import { visibleCompanyNotices } from '@/lib/company/company-notices'
import { hasPermission } from '@/lib/company/permissions'
import { useRenderWatch } from '@/lib/diagnostics'
import { readPollInterval } from '@/lib/query/shared-read-policy'
import { cn, emptyList } from '@/lib/utils'
import { clearWorkFilters, DEPARTMENT_WORK_STAGES, departmentWorkAssigneeFilterValues, filterDepartmentWork, inDepartmentWorkScope, inDepartmentWorkStage, inVisualDepartmentWorkStage, needsVisualReceipt, visualDepartmentWorkStatuses, type DepartmentWork, type DepartmentWorkScope, type DepartmentWorkStage, type WorkFilters } from './department-work'
import { isWorkRequestDepartmentMember, ownerFromDepartment, WORK_REQUEST_CONFIG, WORK_REQUEST_DEPARTMENT_IDS, type WorkRequestOwner } from './work-request-form-config'
import { isClosedStatus, STATUS_META } from './work-request-types'
import { visualFinalPending, visualSummaryApprover, workRequestStatusMeta } from './visual-final-approval'
import { VisualWorkStatusPill } from './VisualWorkStatusPill'
import { orderedVisualCategoryLabels, visualWorkDate, type VisualCategoryLabels } from './visual-work-detail'
import { VISUAL_WORK_STATUS_META, VISUAL_WORK_STATUS_ORDER, visualWorkStatusForCategoryInRequest, type VisualCategorySummary, type VisualWorkStatus } from './visual-work-status'

type BoardScope = DepartmentWorkScope | 'receipt' | 'final' | 'deleted'
type ColumnFilterOption = [id: string, name: string, visualStatus?: VisualWorkStatus]

const visualStatusOptions = VISUAL_WORK_STATUS_ORDER.map((id): ColumnFilterOption => [id, VISUAL_WORK_STATUS_META[id].label, id])
const visualStages = [
  DEPARTMENT_WORK_STAGES[0],
  ...VISUAL_WORK_STATUS_ORDER.map(value => ({ value, label: VISUAL_WORK_STATUS_META[value].label })),
]

type VisualBoardCategory = { id: string; label: string; summary: VisualCategorySummary; status?: VisualWorkStatus }

function VisualPeopleSummary({ ids, memberName, empty }: {
  ids: (string | null | undefined)[]
  memberName: (id: string) => string
  empty: string
}) {
  const names = [...new Set(ids.filter((id): id is string => Boolean(id)))].map(memberName)
  if (!names.length) return <span className={empty === '—' ? 'text-muted-foreground' : 'text-danger'}>{empty}</span>
  return <span className="flex min-w-0 items-center gap-1" title={names.join(', ')}>
    <span className="min-w-0 truncate">{names[0]}</span>
    {names.length > 1 && <span className="shrink-0 text-xs text-muted-foreground">외 {names.length - 1}명</span>}
  </span>
}

function VisualStatusSummary({ categories }: { categories: VisualBoardCategory[] }) {
  const totals = new Map<VisualWorkStatus, number>()
  for (const { status } of categories) if (status) totals.set(status, (totals.get(status) ?? 0) + 1)
  const statuses = VISUAL_WORK_STATUS_ORDER.filter(status => totals.has(status))
  const description = statuses.map(status => `${VISUAL_WORK_STATUS_META[status].label} ${totals.get(status)}개`).join(', ')
  const featured = statuses.slice(0, 2)
  const largerBadges = featured.some(status => totals.get(status)! >= 10)
    || featured.reduce((length, status) => length + VISUAL_WORK_STATUS_META[status].label.length, 0) > 8
  const showSecond = largerBadges ? 'hidden @min-[176px]:inline-flex' : 'hidden @min-[144px]:inline-flex'
  const hideWhenSecond = largerBadges ? '@min-[176px]:hidden' : '@min-[144px]:hidden'
  return <span className="@container min-w-0 flex-1 whitespace-nowrap" title={description}>
    <span className="sr-only">{description}</span>
    <span aria-hidden="true" className="inline-flex items-center gap-0.5">
      {featured.map((status, index) => <span key={status} className={cn(
        'shrink-0 items-center gap-0.5 [&>span:first-child]:h-5 [&>span:first-child]:w-auto [&>span:first-child]:px-0.5 [&>span:first-child]:text-[11px]',
        index === 0 ? 'inline-flex' : showSecond,
      )}>
        <VisualWorkStatusPill status={status} />
        <span className="text-[11px] text-muted-foreground">×{totals.get(status)}</span>
      </span>)}
      {statuses.length > 1 && <span className={cn('shrink-0 text-[11px] font-medium text-muted-foreground', hideWhenSecond)}>+{statuses.length - 1}</span>}
      {statuses.length > 2 && <span className={cn('shrink-0 text-[11px] font-medium text-muted-foreground', showSecond)}>+{statuses.length - 2}</span>}
    </span>
  </span>
}

function VisualCategoryPopover({ id, title, anchor, categories, memberName, fallbackStatus, close }: {
  id: string
  title: string
  anchor: HTMLButtonElement
  categories: VisualBoardCategory[]
  memberName: (id: string) => string
  fallbackStatus: ReturnType<typeof workRequestStatusMeta>
  close: () => void
}) {
  const popup = useRef<HTMLDivElement>(null)
  const dismiss = useCallback(() => {
    close()
    anchor.focus({ preventScroll: true })
  }, [anchor, close])
  useLayoutEffect(() => {
    const element = popup.current
    if (!element) return
    const position = () => {
      const trigger = anchor.getBoundingClientRect()
      const { width, height } = element.getBoundingClientRect()
      const below = trigger.bottom + 6
      const above = trigger.top - height - 6
      const bottomLimit = window.innerHeight - height - 8
      element.style.left = `${Math.max(8, Math.min(trigger.left, window.innerWidth - width - 8))}px`
      element.style.top = `${Math.max(8, Math.min(below <= bottomLimit ? below : above, bottomLimit))}px`
    }
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !anchor.contains(event.target) && !element.contains(event.target)) close()
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      dismiss()
    }
    position()
    element.focus({ preventScroll: true })
    const resize = new ResizeObserver(position)
    resize.observe(element)
    window.addEventListener('resize', position)
    window.addEventListener('scroll', position, true)
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      resize.disconnect()
      window.removeEventListener('resize', position)
      window.removeEventListener('scroll', position, true)
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [anchor, close, dismiss])
  return createPortal(<div id={id} ref={popup} role="dialog" aria-label={`${title} 분류별 현황`} tabIndex={-1}
    onClick={event => event.stopPropagation()}
    onBlur={event => {
      const next = event.relatedTarget
      if (next instanceof Node && next !== anchor && !event.currentTarget.contains(next)) close()
    }}
    style={{ width: 'min(30rem, calc(100vw - 16px))', maxHeight: 'calc(100dvh - 16px)' }}
    className="fixed z-[60] flex flex-col overflow-hidden rounded-xl border border-border bg-card text-foreground shadow-lg outline-none">
    <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-3 py-2">
      <h3 className="min-w-0 truncate text-sm font-semibold" title={title}>{title}</h3>
      <Button type="button" variant="ghost" size="icon" className="size-7 shrink-0" aria-label="분류별 현황 닫기" onClick={dismiss}><X className="size-4" /></Button>
    </div>
    <div className="min-h-0 overflow-auto" tabIndex={0} role="region" aria-label="분류별 현황 표">
      <table aria-label="분류별 담당자와 상태" className="w-full table-fixed text-left text-xs">
        <thead className="sticky top-0 bg-muted text-foreground">
          <tr>{['분류', '중간 관리자', '작업자', '상태'].map(label =>
            <th key={label} scope="col" className="wrap-anywhere px-2 py-2 font-medium">{label}</th>)}</tr>
        </thead>
        <tbody>{categories.map(({ id: categoryId, label, summary, status }) => <tr key={categoryId} className="border-t border-border align-middle">
          <th scope="row" className="wrap-anywhere px-2 py-2 font-medium">{label}</th>
          <td className="wrap-anywhere px-2 py-2">{summary.middleManagerId ? memberName(summary.middleManagerId) : '미지정'}</td>
          <td className="wrap-anywhere px-2 py-2">{summary.workerId ? memberName(summary.workerId) : '—'}</td>
          <td className="px-2 py-2 [&>span]:h-auto [&>span]:max-w-full [&>span]:w-auto [&>span]:whitespace-normal [&>span]:px-1.5 [&>span]:text-xs">
            {status ? <VisualWorkStatusPill status={status} description={summary.state === 'confirmed' ? '분류 완료' : undefined} />
              : <StatusPill tone={fallbackStatus.variant}>{fallbackStatus.label}</StatusPill>}
          </td>
        </tr>)}</tbody>
      </table>
    </div>
  </div>, document.body)
}

function ColumnFilter({ label, options, selected, onApply }: { label: string; options: ColumnFilterOption[]; selected: string[]; onApply: (value: string[]) => void }) {
  const descriptionId = useId()
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState(selected)
  const host = useRef<HTMLDivElement>(null)
  const popup = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState({ left: 0, top: 0, width: 224, maxHeight: 360 })
  const visualStatuses = options.some(([, , status]) => status !== undefined)
  function toggle() {
    const rect = host.current?.getBoundingClientRect()
    if (rect) {
      const width = Math.min(visualStatuses ? 336 : 224, window.innerWidth - 16)
      const maxHeight = Math.min(visualStatuses ? 420 : 360, window.innerHeight - 16)
      setPosition({
        left: Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8)),
        top: Math.max(8, Math.min(rect.bottom + 8, window.innerHeight - maxHeight - 8)),
        width,
        maxHeight,
      })
    }
    setDraft(selected)
    setOpen(!open)
  }
  useEffect(() => {
    if (!open) return
    function close(event: globalThis.PointerEvent) { if (!host.current?.contains(event.target as Node) && !popup.current?.contains(event.target as Node)) setOpen(false) }
    function escape(event: globalThis.KeyboardEvent) { if (event.key === 'Escape') setOpen(false) }
    document.addEventListener('pointerdown', close); document.addEventListener('keydown', escape)
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', escape) }
  }, [open])
  return <div ref={host} className="relative"><button type="button" aria-expanded={open} aria-label={`${label} 필터`} className="inline-flex items-center gap-1" onClick={toggle}>{label}<Filter className="size-3" />{selected.length ? ` ${selected.length}` : ''}</button>
    {open ? createPortal(<div ref={popup} style={position} role="dialog" aria-label={`${label} 필터 선택`}
      className="fixed z-[60] flex flex-col overflow-hidden rounded-xl border border-border bg-card p-3 text-left text-foreground shadow-sm">
      <div className="mb-3 flex shrink-0 justify-between"><span>필터 선택</span><button type="button" className="text-xs text-muted-foreground" onClick={() => setDraft([])}>초기화</button></div>
      <div className={cn('min-h-0 overflow-auto', !visualStatuses && 'max-h-56')}>{options.map(([id, name, visualStatus]) => {
        const optionDescriptionId = visualStatus ? `${descriptionId}-${id}` : undefined
        return <label key={id} className="flex gap-2 py-1 text-sm">
          <input type="checkbox" checked={draft.includes(id)} className={visualStatus ? 'shrink-0 self-center' : undefined}
            aria-label={visualStatus ? name : undefined} aria-describedby={optionDescriptionId}
            onChange={() => setDraft(current => current.includes(id) ? current.filter(value => value !== id) : [...current, id])} />
          {visualStatus ? <span className="flex min-w-0 items-center gap-2">
            <VisualWorkStatusPill status={visualStatus} />
            <span id={optionDescriptionId} className="text-xs text-muted-foreground">{VISUAL_WORK_STATUS_META[visualStatus].description}</span>
          </span> : name}
        </label>
      })}</div>
      <Button type="button" size="sm" className="mt-3 w-full shrink-0" onClick={() => { onApply(draft); setOpen(false) }}>선택한 {draft.length}개 필터 적용</Button>
    </div>, document.body) : null}</div>
}

export function DepartmentWorkBoard({ owner, activeSupervisorIds, finalApprovalEnabled, directoryMembers, visualCategories, feedbackEnabled = true }: {
  owner: WorkRequestOwner
  activeSupervisorIds: readonly string[]
  finalApprovalEnabled: boolean
  directoryMembers: readonly { id: string; displayName?: string | null }[]
  visualCategories?: VisualCategoryLabels
  feedbackEnabled?: boolean
}) {
  useRenderWatch('DepartmentWorkBoard')
  const { profile, session } = useAuth()
  const activeSession = profile?.status === 'active' && session?.user.id === profile.id
  const actor = profile?.id ?? ''
  const visual = owner === 'design'
  const tabActive = useWorkspaceTabActivity()
  const client = useQueryClient()
  const location = useLocation()
  const navigate = useNavigate()
  const query = useQuery({ queryKey: ['department-work', actor, owner], enabled: activeSession, retry: false,
    ...(visual && {
      refetchInterval: readPollInterval(30_000, tabActive),
      refetchOnWindowFocus: tabActive,
    }),
    queryFn: async () => {
      const { data, error } = await getSupabase().rpc('list_department_work', { p_owner: owner })
      if (error) { console.warn('[department-work] 목록 조회 실패', error); throw new Error(error.message) }
      return data as DepartmentWork[]
    },
  })
  const notices = useQuery({ queryKey: ['department-work-notices', actor, owner], queryFn: () => listCompanyNotices('department'), enabled: activeSession })
  const listRead = useFeedbackRead()
  const retryList = () => { void listRead.run(() => query.refetch()) }
  useEffect(() => {
    if (!activeSession) return
    const refresh = () => { void client.invalidateQueries({ queryKey: ['department-work', actor, owner] }) }
    const channel = getSupabase().channel(`department-work:${actor}:${owner}`).on('postgres_changes', { event: '*', schema: 'public', table: 'work_requests', filter: `owner=eq.${owner}` }, refresh).subscribe(status => { if (status === 'SUBSCRIBED') refresh(); if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') console.warn('[department-work] 실시간 연결 실패', { status, owner }) })
    window.addEventListener('online', refresh)
    return () => { window.removeEventListener('online', refresh); void getSupabase().removeChannel(channel) }
  }, [activeSession, actor, owner, client])
  const [filters, setFilters] = useState<WorkFilters>(clearWorkFilters)
  const [search, setSearch] = useState('')
  const categoryPopoverId = useId()
  const [openCategory, setOpenCategory] = useState<{ rowId: string; anchor: HTMLButtonElement } | null>(null)
  const closeCategories = useCallback(() => setOpenCategory(null), [])
  const [noticeDraft, setNoticeDraft] = useState<{title: string; body: string} | null>(null)
  const [noticeError, setNoticeError] = useState('')
  const [noticeSaving, setNoticeSaving] = useState(false)
  const [noticesExpanded, setNoticesExpanded] = useState(true)
  async function registerNotice() {
    if (!noticeDraft || !noticeDraft.title.trim() || !noticeDraft.body.trim() || noticeSaving) return
    setNoticeSaving(true); setNoticeError('')
    try { await saveCompanyNotice({slot:'department',departmentId:WORK_REQUEST_DEPARTMENT_IDS[owner],title:noticeDraft.title,body:noticeDraft.body,published:true,startsOn:null,endsOn:null}); setNoticeDraft(null); await notices.refetch() }
    catch(error) { console.warn('[department-work] 팀 공지 저장 실패',error); setNoticeError(error instanceof Error ? error.message : '공지를 저장하지 못했습니다.') }
    finally { setNoticeSaving(false) }
  }
  const [selectedScope, setScope] = useState<BoardScope>('team')
  const [stage, setStage] = useState<DepartmentWorkStage>('all')
  useEffect(() => { setScope('team'); setStage('all'); setFilters(clearWorkFilters()); setSearch('') }, [actor, owner])
  const [sort, setSort] = useState<{ field: 'createdAt' | 'dueDate'; direction: number }>({ field: 'dueDate', direction: 1 })
  const rows = (activeSession ? query.data : undefined) ?? emptyList<DepartmentWork>()
  const regularRows = visual ? rows.filter(row => row.status !== 'cancelled') : rows
  const deletedRows = visual ? rows.filter(row => row.status === 'cancelled') : []
  const supervisor = visual && activeSupervisorIds.includes(actor)
  const assignmentKey = visual ? 'visualMiddleManagerIds' : 'assigneeIds'
  const unassignedLabel = visual ? '미지정' : '미정'
  const hasAssignmentSummary = !visual || rows.some(row => row.visualCategorySummaries?.length || row.visualMiddleManagerIds != null)
  const names = useMemo(() => new Map(directoryMembers.map(member => [member.id, member.displayName?.trim() || '기존 직원'])), [directoryMembers])
  const visualMemberName = (id?: string | null) => id ? names.get(id) || '기존 직원' : '미지정'
  const active = rows.filter(row => inDepartmentWorkStage(row.status, 'all'))
  const supervisorRows = supervisor ? active.filter(row => {
    const approver = visualSummaryApprover(row, activeSupervisorIds)
    return !approver || approver === actor
  }) : emptyList<DepartmentWork>()
  const receiptQueue = supervisorRows.filter(needsVisualReceipt)
  const receiptQueueEmpty = query.data != null && receiptQueue.length === 0
  const scopeUnavailable = (!visual && selectedScope === 'deleted') ||
    (selectedScope === 'receipt' && (!supervisor || receiptQueueEmpty)) ||
    (selectedScope === 'final' && !supervisor)
  const scope = scopeUnavailable ? 'team' : selectedScope
  useEffect(closeCategories, [actor, closeCategories, filters, location.key, owner, query.isError, scope, search, sort, stage, tabActive])
  useEffect(() => {
    if (selectedScope !== 'receipt' || !receiptQueueEmpty) return
    setScope('team')
    setStage('all')
    setFilters(current => ({ ...current, status: [] }))
  }, [selectedScope, receiptQueueEmpty])
  const showSupervisorColumn = visual && scope !== 'team'
  const columnWidths = visual
    ? showSupervisorColumn ? [22, 10, 11, 11, 8, 13, 8, 8, 9] : [25, 11, 12, 9, 16, 9, 9, 9]
    : [34, 11, 12, 11, 10, 10, 12]
  const tableWidth = showSupervisorColumn ? 'min-w-[1180px]' : visual ? 'min-w-[1050px]' : 'min-w-[1000px]'
  const finalQueue = supervisorRows.filter(row => row.visualCategoryReview?.pending ?? visualFinalPending(row))
  const pendingSupervisorIds = new Set([...receiptQueue, ...finalQueue].map(row => row.id))
  const myRows = regularRows.filter(row => inDepartmentWorkScope(row, 'mine', actor) || pendingSupervisorIds.has(row.id))
  const options = useMemo(() => {
    const requester = new Map<string, string>()
    const assignee = new Map<string, string>([['unassigned', unassignedLabel]])
    const brand = new Map<string, string>([['undecided', '브랜드 미정']])
    for (const row of rows) {
      requester.set(row.requesterId, `${row.requesterName} · ${row.requesterDepartment || '부서 미정'}`)
      departmentWorkAssigneeFilterValues(row, assignmentKey).forEach((id, index) => {
        if (id !== 'unassigned') assignee.set(id, visual ? names.get(id) || '기존 직원' : row.assigneeNames[index] || '직원')
      })
      if (row.brandId) brand.set(row.brandId, row.brandName)
    }
    return { requester: [...requester], assignee: [...assignee], brand: [...brand], status: visual ? visualStatusOptions
      : Object.entries(STATUS_META).map(([id, meta]): ColumnFilterOption => [id, meta.label]) }
  }, [rows, assignmentKey, names, visual, unassignedLabel])
  const scoped = { team: regularRows, mine: myRows, receipt: receiptQueue, final: finalQueue, deleted: deletedRows }[scope]
  const showRejected = visual && filters.status.includes('rejected')
  const stages = visual ? visualStages : DEPARTMENT_WORK_STAGES
  const visible = filterDepartmentWork(scoped, filters, search, assignmentKey, scope === 'deleted', stage).sort((a, b) => {
    const left = visual && sort.field === 'dueDate' ? visualWorkDate(a.dueDate)?.isoDate : a[sort.field]
    const right = visual && sort.field === 'dueDate' ? visualWorkDate(b.dueDate)?.isoDate : b[sort.field]
    return (!left ? (right ? 1 : 0) : !right ? -1 : left.localeCompare(right) * sort.direction) || a.id.localeCompare(b.id)
  })
  const openRowMissing = !!openCategory && !visible.some(row => row.id === openCategory.rowId && (row.visualCategorySummaries?.length ?? 0) > 1)
  useEffect(() => {
    if (openRowMissing) closeCategories()
  }, [closeCategories, openRowMissing])
  const departmentLabel = (name: string) => {
    const department = ownerFromDepartment(name)
    return department === 'design' ? 'Visual' : department ? WORK_REQUEST_CONFIG[department].teamName : name.trim() || '부서 미정'
  }
  const groups = new Map<string, DepartmentWork[]>()
  for (const row of rows) {
    const key = departmentLabel(row.requesterDepartment)
    if (!groups.has(key)) groups.set(key, [])
  }
  const ordered = new Map<string, DepartmentWork[]>()
  for (const name of ['Visual', 'MD', '기획', '물류']) if (groups.has(name)) ordered.set(name, groups.get(name)!)
  for (const [name, items] of groups) if (!ordered.has(name)) ordered.set(name, items)
  for (const row of visible) ordered.get(departmentLabel(row.requesterDepartment))!.push(row)
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' })
  const dueSoon = scoped.filter(row => {
    const dueDate = visual ? visualWorkDate(row.dueDate)?.isoDate : row.dueDate
    return inDepartmentWorkStage(row.status, 'all') && dueDate && new Date(dueDate + 'T23:59:59+09:00').getTime() - Date.now() < 3 * 86400000
  }).length
  const departmentId = WORK_REQUEST_DEPARTMENT_IDS[owner]
  const canWriteNotice = hasPermission(profile, 'notice.department.write', 'department', departmentId) || hasPermission(profile, 'notice.department.write', 'company', profile?.companyId)
  const teamNotices = visibleCompanyNotices(notices.data ?? emptyList(), today, departmentId).filter(notice => notice.departmentId === departmentId)
  const toggleSort = (field: 'createdAt' | 'dueDate') => setSort(current => ({ field, direction: current.field === field ? -current.direction : 1 }))
  return <div className="space-y-5">
    {feedbackEnabled && <WorkspaceFeedback
      loading={noticeSaving ? '팀 공지를 저장하는 중입니다.' : activeSession && (query.isLoading || listRead.pending) && '부서 업무를 불러오는 중입니다.'}
      error={noticeError ? '공지 저장 결과를 확인하지 못했습니다. 공지 목록을 다시 조회해 반영 여부를 확인해 주세요.' :
        activeSession && !listRead.pending && (query.isLoadingError || (query.isError && listRead.failedAt === query.errorUpdatedAt)) &&
        '부서 업무를 불러오지 못했습니다. 연결 상태를 확인한 뒤 다시 조회해 주세요.'}
      errorKey={noticeError ? undefined : listRead.attempt}
      onRetry={noticeError ? () => { void notices.refetch() } : retryList}
    />}
    {noticeDraft ? <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/30 p-4"><form role="dialog" aria-modal="true" aria-label="팀 공지 등록" className="w-full max-w-lg space-y-4 rounded-xl border border-border bg-card p-5 shadow-sm" onSubmit={event => { event.preventDefault(); void registerNotice() }}><h2 className="font-semibold">팀 공지 등록</h2><label className="block">제목<Input required value={noticeDraft.title} onChange={event => setNoticeDraft({...noticeDraft,title:event.target.value})} /></label><label className="block">내용<Textarea required value={noticeDraft.body} onChange={event => setNoticeDraft({...noticeDraft,body:event.target.value})} /></label>{noticeError ? <p role="alert" className="text-danger">{noticeError}</p> : null}<div className="flex justify-end gap-2"><Button type="button" variant="outline" disabled={noticeSaving} onClick={() => setNoticeDraft(null)}>취소</Button><Button disabled={noticeSaving}>등록</Button></div></form></div> : null}
    <PageHeader title={`${WORK_REQUEST_CONFIG[owner].teamName} 부서 업무`} description="받은 요청과 부서 자체 업무를 함께 확인합니다." actions={<Link to={`?aux=1`}><Button variant="outline">일정표·업무 처리</Button></Link>} />
    <section aria-labelledby="department-notices-title" className="pt-2">
      <div className="mb-4 flex items-center gap-3">
        <h2 id="department-notices-title" className="text-lg font-medium"><button type="button" aria-expanded={noticesExpanded} aria-controls="department-notices-list" aria-label={noticesExpanded ? '팀 공지 접기' : '팀 공지 펼치기'} className="inline-flex items-center gap-2" onClick={() => setNoticesExpanded(value => !value)}>팀 공지{noticesExpanded ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}</button></h2>
        {canWriteNotice ? <Button size="sm" variant="ghost" className="h-6 gap-1 bg-muted px-2 text-xs text-muted-foreground" onClick={() => { setNoticeError(''); setNoticeDraft({title:'',body:''}) }}><Plus className="size-3" />공지 등록</Button> : null}
      </div>
      <div id="department-notices-list" hidden={!noticesExpanded} className="border-t border-border/60">
        {notices.isError ? <p role="alert" className="py-5 text-sm">공지를 불러오지 못했습니다.<button type="button" className="ml-2 underline" onClick={() => void notices.refetch()}>다시 조회</button></p> : notices.isPending ? <p role="status" className="py-5 text-sm text-muted-foreground">공지를 불러오는 중...</p> : teamNotices.map(notice => <details key={notice.id} className="border-b border-border/60 py-5"><summary className="cursor-pointer list-none text-sm [&::-webkit-details-marker]:hidden">{notice.title}</summary><p className="mt-3 whitespace-pre-wrap text-sm text-muted-foreground">{notice.body}</p></details>)}
        {!teamNotices.length && !notices.isError && !notices.isPending ? <p className="border-b border-border/60 py-5 text-sm text-muted-foreground">등록된 팀 공지가 없습니다.</p> : null}
      </div>
    </section>
    <section aria-label="업무 현황" className="border-b border-border/60 pb-5 pt-8 sm:pt-16">
      <div className="mb-6"><FilterTabs<BoardScope> ariaLabel="업무 범위" value={scope} onChange={value => {
        setScope(value)
        if (value === 'receipt' || value === 'final' || value === 'deleted' || scope === 'deleted') { setStage('all'); setFilters(current => ({ ...current, status: [] })) }
      }} tabs={[
        { value: 'mine', label: '내 업무', count: myRows.filter(row => inDepartmentWorkStage(row.status, 'all')).length },
        { value: 'team', label: '팀 업무', count: active.length },
        ...(supervisor ? [
          ...(receiptQueue.length ? [{ value: 'receipt' as const, label: '총괄 확인 대기', count: receiptQueue.length }] : []),
          { value: 'final' as const, label: '최종 승인 대기', count: finalQueue.length },
        ] : []),
        ...(visual ? [{ value: 'deleted' as const, label: '삭제 이력', count: deletedRows.length }] : []),
      ]} /></div>
      {scope !== 'deleted' && <div role="group" aria-label="업무 상태" className={`grid grid-cols-2 gap-1 ${visual ? 'sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-9' : 'sm:grid-cols-5'}`}>{stages.map(({value, label}) => <button type="button" key={value} aria-pressed={stage === value} onClick={() => { setStage(value); setFilters(current => ({...current,status:[]})) }}><StatTile layout="value-first" label={label} value={scoped.filter(row => visual ? inVisualDepartmentWorkStage(row, value) : inDepartmentWorkStage(row.status, value)).length} className={`min-h-[88px] items-center rounded-lg shadow-none ${stage === value ? 'border-border/60 bg-card' : 'border-transparent bg-transparent'}`} /></button>)}</div>}
      {dueSoon ? <p className="mt-5 flex items-center gap-1 text-xs"><TriangleAlert aria-hidden="true" className="size-3 text-danger" />마감 임박·초과 {dueSoon}건</p> : null}
    </section>
    <section aria-labelledby="department-work-list-title" className="space-y-6 pt-8 sm:pt-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h2 id="department-work-list-title" className="text-lg font-medium">{{ team: '팀 업무 목록', mine: '내 업무 목록', receipt: '총괄 확인 대기 목록', final: '총괄 승인 목록', deleted: '삭제 업무 이력' }[scope]}</h2>
          {activeSession && isWorkRequestDepartmentMember(profile, owner) && <Link to="?mode=new"><Button size="sm" variant="ghost" className="h-6 gap-1 bg-muted px-2 text-xs text-muted-foreground"><Plus className="size-3" />업무 등록</Button></Link>}
        </div>
        <div className="flex max-w-full items-center gap-2">
          <div className="relative w-64 max-w-full"><Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" /><Input className="pl-9" aria-label="업무 검색" placeholder="업무 검색" value={search} onChange={event => setSearch(event.target.value)} /></div>
          {visual && scoped.some(row => row.status === 'rejected') && <Button variant={showRejected ? 'outline' : 'ghost'} size="sm" aria-pressed={showRejected} onClick={() => {
            setStage('all')
            setFilters(current => ({ ...current, status: showRejected ? [] : ['rejected'] }))
          }}>반려 이력</Button>}
          <Button variant="ghost" size="sm" onClick={() => { setFilters(clearWorkFilters()); setSearch(''); setScope('team'); setStage('all') }}><X className="size-4" />초기화</Button>
        </div>
      </div>
      {query.isError ? <Card className="p-5"><p role="alert">{query.error.message}</p><p className="mt-2 text-sm text-muted-foreground">부서 업무 조회 연결을 확인해 주세요.</p><Button onClick={retryList}>다시 조회</Button></Card> : query.isPending ? <p role="status">업무를 불러오는 중...</p> : <>
        {!visible.length ? <p role="status" className="text-sm text-muted-foreground">조건에 맞는 업무가 없습니다.</p> : null}
        <Card className="overflow-x-auto rounded-none border-0 bg-transparent shadow-none">
          <table aria-label="부서별 팀 업무 목록" className={`w-full table-fixed text-left text-sm ${tableWidth}`}>
            <colgroup>{columnWidths.map((width, index) => <col key={index} style={{ width: `${width}%` }} />)}</colgroup>
            <thead className="border-b border-border bg-transparent text-xs font-normal text-muted-foreground">
              <tr>
                <th scope="col" className="py-5 pr-4 font-normal">업무명</th>
                <th scope="col" className="px-3 py-5 font-normal"><ColumnFilter label="요청자" options={options.requester} selected={filters.requester} onApply={requester => setFilters(current => ({ ...current, requester }))} /></th>
                {showSupervisorColumn && <th scope="col" className="px-3 py-5 font-normal">총괄 관리자</th>}
                <th scope="col" className="px-3 py-5 font-normal">{hasAssignmentSummary
                  ? <ColumnFilter label={visual ? '중간 관리자' : '담당자'} options={options.assignee} selected={filters.assignee} onApply={assignee => setFilters(current => ({ ...current, assignee }))} />
                  : '중간 관리자'}</th>
                {visual && <th scope="col" className="px-3 py-5 font-normal">작업자</th>}
                <th scope="col" className="px-3 py-5 font-normal">{scope === 'deleted' ? '상태' : <ColumnFilter label="상태" options={options.status} selected={showRejected ? [] : filters.status} onApply={status => { setStage('all'); setFilters(current => ({ ...current, status })) }} />}</th>
                {(['createdAt', 'dueDate'] as const).map((field, index) => <th scope="col" className="px-3 py-5 font-normal" key={field}><button type="button" onClick={() => toggleSort(field)} className="inline-flex items-center gap-1">{['요청 날짜', '마감 날짜'][index]}<ArrowDownUp className="size-3" />{sort.field === field ? sort.direction === 1 ? '↑' : '↓' : ''}</button></th>)}
                <th scope="col" className="py-5 pl-3 font-normal"><ColumnFilter label="브랜드" options={options.brand} selected={filters.brand} onApply={brand => setFilters(current => ({ ...current, brand }))} /></th>
              </tr>
            </thead>
            {[...ordered].filter(([, items]) => items.length > 0).map(([department, items]) => <tbody key={department} aria-label={`${department} 요청 업무`}>
              <tr className="hover:bg-transparent"><th scope="rowgroup" colSpan={columnWidths.length} className="border-b border-border pb-3 pt-14 text-base font-semibold">{department}</th></tr>
              {items.map(row => {
                const rowStatus = row.status
                const approverId = showSupervisorColumn ? visualSummaryApprover(row, activeSupervisorIds) : undefined
                const showApproval = Boolean(row.visualFinalApproval) || (finalApprovalEnabled && !isClosedStatus(row.status))
                const assignees = visual ? row.visualMiddleManagerIds?.map(id => names.get(id) || '기존 직원') : row.assigneeNames
                const assigneeLabel = assignees == null ? '—' : assignees.join(', ') || unassignedLabel
                const summaries = visual && row.visualCategorySummaries?.length
                  ? new Map(row.visualCategorySummaries.map(summary => [summary.categoryId, summary])) : undefined
                const categories = summaries ? orderedVisualCategoryLabels(
                  [...summaries.values()].map(summary => ({
                    id: summary.categoryId, savedLabel: summary.categoryLabel, fallbackLabel: summary.categoryFallbackLabel,
                  })),
                  visualCategories ?? [],
                ).map(({ id, displayLabel }): VisualBoardCategory => {
                  const summary = summaries.get(id)!
                  return {
                    id, label: displayLabel, summary,
                    status: rowStatus === 'rejected' || rowStatus === 'cancelled' ? undefined
                      : visualWorkStatusForCategoryInRequest(rowStatus, summary),
                  }
                }) : emptyList<VisualBoardCategory>()
                const multiple = categories.length > 1
                const single = categories[0]
                const open = multiple && openCategory?.rowId === row.id
                const status = visual && needsVisualReceipt(row) ? { label: '총괄 접수 대기', variant: 'warning' as const } : workRequestStatusMeta(row)
                const requestedDate = visual ? visualWorkDate(row.createdAt)?.isoDate : row.createdAt.slice(0, 10)
                const dueDate = visual ? visualWorkDate(row.dueDate)?.isoDate : row.dueDate
                const detail = `?${new URLSearchParams({ requestId: row.id })}`
                return <tr key={row.id} className={cn('border-b border-border/60 align-middle',
                  visual && 'cursor-pointer hover:bg-muted/50 focus-within:bg-muted/50', multiple && '[&>td]:whitespace-nowrap')}
                  onClick={visual ? event => {
                    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || window.getSelection()?.toString()
                      || (event.target instanceof Element && event.target.closest('a,button,input,select,textarea,summary'))) return
                    navigate(detail)
                  } : undefined}>
                  <td className="py-6 pr-4">
                    <div className={multiple ? 'flex min-w-0 items-center gap-2' : undefined}>
                      <Link className={cn('break-words hover:underline focus-visible:underline', multiple && 'min-w-0 truncate')} title={multiple ? row.title : undefined} to={detail}>{row.title}</Link>
                      {row.kind === 'internal' ? <Badge className={multiple ? 'shrink-0' : 'ml-2'} variant="muted">자체 업무</Badge> : null}
                      {multiple && <Button type="button" size="sm" variant="outline" className="h-6 shrink-0 gap-1 px-1.5"
                        aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? categoryPopoverId : undefined}
                        title="분류별 중간 관리자, 작업자, 상태 보기" onClick={event => {
                          event.stopPropagation()
                          setOpenCategory(open ? null : { rowId: row.id, anchor: event.currentTarget })
                        }}>분류 {categories.length}개<ChevronDown aria-hidden="true" className="size-3" /></Button>}
                    </div>
                    {open && openCategory && <VisualCategoryPopover id={categoryPopoverId} title={row.title}
                      anchor={openCategory.anchor} categories={categories} memberName={visualMemberName}
                      fallbackStatus={scope === 'deleted' ? { label: '삭제', variant: 'muted' } : status} close={closeCategories} />}
                  </td>
                  <td className={cn('break-words px-3 py-6', multiple && 'truncate')} title={multiple ? row.requesterName : undefined}>{row.requesterName}</td>
                  {showSupervisorColumn && <td className={cn('break-words px-3 py-6', multiple && 'truncate')}>{approverId ? names.get(approverId) || '기존 직원' : showApproval ? '미지정' : '—'}</td>}
                  <td className="break-words px-3 py-6">{multiple
                    ? <VisualPeopleSummary ids={categories.map(({ summary }) => summary.middleManagerId)} memberName={visualMemberName} empty="미지정" />
                    : single ? <span className={single.summary.middleManagerId ? undefined : 'text-danger'}>{visualMemberName(single.summary.middleManagerId)}</span>
                    : <span className={assignees?.length === 0 ? 'text-danger' : undefined}>{assigneeLabel}</span>}</td>
                  {visual && <td className="break-words px-3 py-6">{multiple
                    ? <VisualPeopleSummary ids={categories.map(({ summary }) => summary.workerId)} memberName={visualMemberName} empty="—" />
                    : single?.summary.workerId ? visualMemberName(single.summary.workerId) : <span className="text-muted-foreground">—</span>}</td>}
                  <td className={cn('py-6', multiple ? 'px-2.5' : 'px-3')}><div className={cn('flex items-center gap-1', multiple ? 'overflow-hidden' : 'flex-wrap')}>{scope === 'deleted' ? <StatusPill tone="muted">삭제</StatusPill>
                    : visual && rowStatus !== 'rejected' && rowStatus !== 'cancelled' ? multiple
                      ? <VisualStatusSummary categories={categories} />
                      : single?.status ? <VisualWorkStatusPill status={single.status} description={single.summary.state === 'confirmed' ? '분류 완료' : undefined} />
                      : visualDepartmentWorkStatuses(row).map(status => <VisualWorkStatusPill key={status} status={status} />)
                    : <StatusPill tone={status.variant}>{status.label}</StatusPill>}{row.cancellation?.state==='requested'&&!isClosedStatus(row.status)?<Badge variant="warning" title={visual ? '삭제 요청 중' : '취소 요청 중'} className={multiple ? 'block min-w-0 truncate' : undefined}>{visual ? '삭제 요청 중' : '취소 요청 중'}</Badge>:null}</div></td>
                  <td className="px-3 py-6">{requestedDate ?? '미정'}</td>
                  <td className={`px-3 py-6 ${dueDate && dueDate < today && !isClosedStatus(row.status) ? 'text-danger' : ''}`}>{dueDate || '미정'}</td>
                  <td className={cn('break-words py-6 pl-3', multiple && 'truncate')} title={multiple ? row.brandName : undefined}>{row.brandName || '브랜드 미정'}</td>
                </tr>
              })}
            </tbody>)}
          </table>
        </Card>
      </>}
    </section>
  </div>
}
