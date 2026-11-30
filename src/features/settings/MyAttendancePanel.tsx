import { HolidayWorkDetail } from '@/features/operations-support/HolidayWorkPanel'
import { HolidayWorkInput, type HolidaySave } from '@/features/operations-support/HolidayWorkEditor'
import { isHolidayCompensationPending, type HolidayWork } from '@/features/operations-support/holiday-work'
import { useHolidayWork } from '@/features/operations-support/use-holiday-work'
import { useSearchParams } from 'react-router-dom'
import { OffsiteGroupHistory, OffsiteStartEditor } from './OffsiteGroupFields'
import { useOffsiteGroups, refreshOffsiteQueries } from './offsite-group-state'
import { registerOffsiteGroup } from '@/lib/supabase/offsite-groups'
import { useMyHomeNotifications, useReadMyHomeNotification } from './use-my-home-notifications'
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Bell, CalendarDays, ChevronLeft, ChevronRight, Clock3, Search, Send, Settings2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input, Select, Textarea } from '@/components/ui/input'
import { StatTile } from '@/components/ui/stat-tile'
import { WorkspaceTabOverlay } from '@/components/layout/workspace-tab-overlay'
import { WorkspaceFeedback, workspaceReadError } from '@/components/layout/WorkspaceFeedback'
import { useQuietReadFailure, workspaceWriteError } from '@/features/home/workspace-request-feedback'
import { HireDateScrollField } from '@/features/org/HireDateScrollField'
import { LeaveTimeShortcuts, QuarterLeaveTime, RequestTimeField, TimeRangeSummary } from './RequestTimeFields'
import { useWorkspaceTabActivity } from '@/components/layout/workspace-tab-activity'
import { sharedReadPolicy, readPollInterval } from '@/lib/query/shared-read-policy'
import { useRenderWatch } from '@/lib/diagnostics'
import { diagnosticError, startWorkflow, tracedInput } from '@/lib/diagnostics/workflow-trace'
import { emptyList, formatNumber } from '@/lib/utils'
import { useAuth } from '@/lib/supabase/auth'
import { useHeadOfficeSelfService } from '@/lib/company/workforce-management-context'
import { listMyAttendanceClocks } from '@/lib/supabase/attendance-clocks'
import { useMyClockIn } from '@/features/home/use-my-clock-in'
import { useAttendanceEntry } from '@/features/home/attendance-entry-context'
import { OffsiteConnectionNotice } from '@/features/home/OffsiteStatus'
import { offsiteAction } from '@/lib/supabase/offsite-attendance'
import { OffsiteSettlementResult } from './OffsiteSettlementResult'
import { OffsiteDetailAttendance } from './OffsiteDetailAttendance'
import { OffsiteDateTimeFields } from './OffsiteDateTimeFields'
import { OffsiteWorkdayStartField } from './OffsiteWorkdayStartField'
import { getMyWorkdayBasis } from '@/lib/supabase/attendance-entry'
import { offsiteSubmission } from './offsite-form'
import { useLeaveRequests } from '@/features/operations-support/use-leave-requests'
import { useDepartmentApprovers } from '@/features/operations-support/use-department-approvers'
import { useOpsDirectory } from '@/features/operations-support/ops-directory'
import { hasKoreanHolidayCalendar, koreanHolidayLabel, koreanHolidayNames } from '@/features/operations-support/korean-holidays'
import { monthLabel, shiftMonth } from '@/features/operations-support/monthly-attendance'
import { DEFAULT_REMINDER_BASIS, REQUEST_KINDS, approvalTypeOf, canCancelOwnRequest, dateLabel, isAllDayRequest, isFullLeave, isLeaveRequest, isDirectRegistration, requiresDepartmentApproval, isSelfApprovedRequest, requestStatusLabel, isLocationRequest, isOfficialLeave, isPartialLeave, reminderPreview, requestLabel, requestedLeaveDays, validateRequest, type PersonalRequest, type RequestForm, type RequestKind } from './personal-requests'
import { uploadLeaveFile } from '@/lib/supabase/leave-requests'
import { attendanceMonthDates, buildMyAttendance, clockOutLabel, dayClock, koreaDateKey, validAttendanceMonth, type AttendanceClock } from './my-attendance'
import { readScheduleTodos, scheduleTodoError, scheduleTodoTime, type ScheduleTodo, type ScheduleTodoForm } from './personal-schedule-todos'
import { useScheduleTodos } from './use-schedule-todos'
import { listCompanyNotices } from '@/lib/supabase/company-notices'
import { visibleCompanyNotices, type CompanyNotice } from '@/lib/company/company-notices'
import './personal-requests.css'
import { MyLeaveAdvanceSummary } from './MyLeaveAdvanceSummary'
import { useLeaveAdvances } from '@/features/operations-support/use-leave-advances'
import { useMyScheduleMeetings } from './use-my-schedule-meetings'
import { MyScheduleMeetingLink } from './MyScheduleMeetingLink'
import { meetingKindLabel } from '@/features/meetings/meeting-kinds'
import { DepartmentScheduleBars, DepartmentScheduleList, DepartmentScheduleToolbar, useDepartmentSchedule } from './DepartmentSchedule'
import type { DepartmentDayAbsence } from './department-schedule'

const STATUS_LABELS = { pending: '승인 대기', approved: '승인', rejected: '반려', cancelled: '취소' }
const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토']
type Layer = 'clock' | 'leave' | 'work' | 'fix' | 'holiday' | 'closed'
const REMINDER_OPTIONS = [
  { key: 'arrival', label: '출근 전 알림', detail: '종일 휴가는 제외하고, 오전 휴가는 복귀 시각 기준으로 안내' },
  { key: 'departure', label: '퇴근 전 알림', detail: '오후 휴가와 승인된 야근 종료 시각을 반영' },
  { key: 'missing', label: '출퇴근 기록 누락', detail: '다음 날에도 남은 기록은 정정 신청으로 안내' },
  { key: 'decision', label: '신청 결과 알림', detail: '승인·반려 및 변경 결과 확인' },
] as const

function dayOfWeek(date: string) { return new Date(`${date}T12:00:00+09:00`).getUTCDay() }
function calendarCells(month: string) {
  const dates = attendanceMonthDates(month)
  const lead = dates.length ? dayOfWeek(dates[0]) : 0
  const cells: (string | null)[] = [...Array.from({ length: lead }, () => null), ...dates]
  while (cells.length % 7) cells.push(null)
  return cells
}
function requestLayer(kind: RequestKind) {
  return isLeaveRequest(kind) ? 'leave' : kind === 'correction' ? 'fix' : 'work'
}
function requestTime(item: PersonalRequest) { return isAllDayRequest(item.kind) ? '종일' : `${item.start}–${item.endNextDay ? '다음 날 ' : ''}${item.end}` }
function requestSpan(item: PersonalRequest) { return item.from === item.to ? dateLabel(item.from) : `${dateLabel(item.from)}–${dateLabel(item.to)}` }
function cancelEffect(item: PersonalRequest) {
  if (isLeaveRequest(item.kind)) return '취소하면 달력과 회의 가능 시간에서 빠지고, 차감된 연차는 원래 사용 기간에 맞춰 다시 계산됩니다. 이미 만료된 기본·추가·생일 연차는 현재 남은 연차로 돌아오지 않습니다.'
  if (item.kind === 'offsite') return '취소하면 외근과 남은 자동 퇴근 예약, 이 외근에 지정한 당일 출근 기준 변경이 해제됩니다. 이미 생성된 출퇴근 기록은 유지되며 실제와 다르면 정정 신청해 주세요.'
  return '승인 전 신청을 취소하면 달력의 대기 표시도 함께 빠집니다.'
}
type ScheduleDetail =
  | { type: 'request'; item: PersonalRequest; date: string }
  | { type: 'day'; date: string }
  | { type: 'work'; date: string }
  | { type: 'clock'; date: string; start: string; end: string; corrected: boolean; reported: boolean }

function linksHolidaySchedule(item: PersonalRequest, work: HolidayWork | undefined) {
  if (!work || work.state === 'cancelled') return false
  const source = item.kind === 'offsite' ? work.source.offsites : item.kind === 'overtime' ? work.source.overtimes : undefined
  return Boolean(source?.some(entry => entry.id === item.id))
}
function requestFacts(item: PersonalRequest) {
  const row = item as PersonalRequest & { decidedAt?: string | null; decidedByName?: string | null }
  const facts = [
    ['날짜', requestSpan(item)],
    [item.kind === 'offsite' ? '외근 예정시간' : '시간', requestTime(item)],
    ['상태', `${requestStatusLabel(item)}${isSelfApprovedRequest(row) ? ' · 본인 승인' : ''}`],
  ]
  if (item.place.trim()) facts.push(['장소', item.place.trim()])
  if (item.kind === 'offsite' && item.offsiteWorkStart) facts.push(['당일 출근 기준', `${item.offsiteWorkStart} · 외근 시작일에만 적용`])
  if (item.note.trim()) facts.push([item.kind === 'overtime' || item.kind === 'official' || item.kind === 'correction' ? '사유' : '메모', item.note.trim()])
  if (row.decidedByName) facts.push(['처리', `${row.decidedByName}${row.decidedAt ? ` · ${new Date(row.decidedAt).toLocaleString('ko-KR')}` : ''}`])
  if (item.decisionNote?.trim()) facts.push(['처리 메모', item.decisionNote.trim()])
  return facts
}
function clockText(start: string, end: string) {
  return start && end ? `${start}–${end}` : start ? `출근 ${start}` : end ? `퇴근 ${end}` : ''
}
function newForm(kind: RequestKind, day: string): RequestForm {
  return { kind, from: day, to: day, start: kind === 'overtime' ? '18:00' : '09:00', end: kind === 'half' ? '14:00' : kind === 'quarter' ? '11:00' : kind === 'overtime' ? '21:00' : '18:00', place: '', note: '' }
}

export function MyAttendancePanel() {
  useRenderWatch('MyAttendancePanel')
  const { session, profile } = useAuth()
  const selfService = useHeadOfficeSelfService()
  const userId = session?.user.id
  const allowed = Boolean(userId) && profile?.id === userId && profile?.status === 'active'
  const active = useWorkspaceTabActivity()
  const today = koreaDateKey()
  const clock = useMyClockIn()
  const attendanceEntry = useAttendanceEntry()
  const leave = useLeaveRequests()
  const advances = useLeaveAdvances()
  const advanceEmployee = advances.data?.employees[0]
  const operationsAdvance = advances.data?.ready === true && advances.data.approvalMode === 'operations' && !advances.isError
  const advanceBlock = advances.isPending ? '운영지원 승인 설정을 확인 중입니다.'
    : advances.isError ? '운영지원 승인 설정을 불러오지 못했습니다.'
    : !operationsAdvance ? '운영지원 선사용 승인 설정이 아직 연결되지 않았습니다.'
    : !advanceEmployee || advanceEmployee.needsReview ? '연차 발생 기준을 운영지원에 확인해 주세요.' : null
  const remainingLeave = advances.data?.ready && !advances.isError ? advanceEmployee?.remainingBalance ?? null : null
  const approvals = useDepartmentApprovers()
  const directory = useOpsDirectory()
  const companyNotices = useQuery({
    queryKey: ['company-notices', 'my-attendance', userId, profile?.companyId],
    queryFn: () => listCompanyNotices('my-attendance'),
    ...sharedReadPolicy,
    enabled: allowed && active,
  })
  useEffect(() => {
    if (companyNotices.error) console.warn('[company-notices] My Schedule 공지 조회 실패', companyNotices.error)
  }, [companyNotices.error])
  const postedNotices = visibleCompanyNotices(
    allowed ? companyNotices.data ?? emptyList<CompanyNotice>() : emptyList<CompanyNotice>(),
    today,
    profile?.departmentId ?? null,
  )
  const [month, setMonth] = useState(() => today.slice(0, 7))
  const holidayWork = useHolidayWork(month, 'mine')
  const holidayByDate = useMemo(() => new Map(holidayWork.rows.map(row => [row.date, row])), [holidayWork.rows])
  const meetings = useMyScheduleMeetings(userId, profile?.companyId ?? undefined, allowed && profile?.id === userId, active, month)
  const [selected, setSelected] = useState(today)
  const [query, setQuery] = useState('')
  const [showDepartment, setShowDepartment] = useState(true)
  const departmentSchedule = useDepartmentSchedule(month, allowed && showDepartment && selfService, active, query)
  const layers: Record<Layer, boolean> = { clock: selfService, leave: selfService, work: selfService, fix: selfService, holiday: true, closed: false }
  const [form, setForm] = useState<RequestForm | null>(null)
  const groupCache = useQueryClient()
  const groups = useOffsiteGroups()
  const [groupEnabled, setGroupEnabled] = useState(false)
  const [participants, setParticipants] = useState<string[]>(userId ? [userId] : [])
  const groupKey = useRef(crypto.randomUUID())
  const [groupBusy, setGroupBusy] = useState(false)
  const [officialFile, setOfficialFile] = useState<File | null>(null)
  const officialFileInput = useRef<HTMLInputElement>(null)
  const [formError, setFormError] = useState('')
  const leaveDays = form ? requestedLeaveDays(form) : null
  const advanceDays = leaveDays && remainingLeave !== null ? Math.max(leaveDays - Math.max(remainingLeave, 0), 0) : 0
  const balanceRejected = /^(?:총 )?남은 연차가 부족합니다\./.test(formError)
  const showAdvanceOption = Boolean(form?.advanceRequested || advanceDays > 0 || balanceRejected)
  const submitLabel = form?.advanceRequested
    ? '운영지원에 승인 요청'
    : form && isLeaveRequest(form.kind) ? '휴가 등록' : '신청하기'
  const [notice, setNotice] = useState('')
  const [openedDetail, setDetail] = useState<ScheduleDetail | null>(null)
  const detail = openedDetail?.type === 'request'
    ? { ...openedDetail, item: leave.requests.find(item => item.id === openedDetail.item.id) ?? openedDetail.item }
    : openedDetail
  const [routeParams, setRouteParams] = useSearchParams()
  const openedRequest = useRef<string | null>(null)
  const routedRequest = routeParams.get('request')
  const routedHoliday = routeParams.get('holidayWork')
  const routedHolidayMonth = routeParams.get('holidayMonth')
  const routedHolidayEvent = routeParams.get('holidayEvent')
  const openedHoliday = useRef<string | null>(null)
  useEffect(() => { openedHoliday.current = null; openedRequest.current = null; setDetail(null) }, [userId, profile?.companyId])
  useEffect(() => {
    if (!routedHoliday) { openedHoliday.current = null; return }
    const visit = `${routedHoliday}:${routedHolidayEvent ?? ''}`
    if (!allowed || !selfService || !active || openedHoliday.current === visit) return
    if (routedHolidayMonth && validAttendanceMonth(routedHolidayMonth) && routedHolidayMonth !== month) {
      setMonth(routedHolidayMonth)
      return
    }
    const row = holidayWork.rows.find(item => item.id === routedHoliday)
    if (!row || holidayWork.error) return
    openedHoliday.current = visit
    setSelected(row.date)
    setDetail({ type: 'work', date: row.date })
  }, [active, allowed, holidayWork.error, holidayWork.rows, month, routedHoliday, routedHolidayEvent, routedHolidayMonth, selfService])
  useEffect(() => {
    if (!selfService || !active || !routedRequest || leave.loading || leave.error || openedRequest.current === routedRequest) return
    const item = leave.requests.find(request => request.id === routedRequest)
    if (!item) return
    setDetail({ type: 'request', item, date: item.from })
    setMonth(item.from.slice(0, 7)); setSelected(item.from)
    openedRequest.current = routedRequest
  }, [active, routedRequest, leave.loading, leave.error, leave.requests, selfService])

  const noticeRead=useReadMyHomeNotification(detail?.type==='clock'?'checkout':'request',detail?.type==='request'?detail.item.id:detail?.type==='clock'?detail.date:undefined,detail?.type==='request'?`status:${detail.item.status}`:detail?.type==='clock'?'status:pending':undefined,selfService && (detail?.type==='request'||detail?.type==='clock'))
  const [basis, setBasis] = useState(DEFAULT_REMINDER_BASIS)
  const [showBasis, setShowBasis] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [addOpen, setAddOpen] = useState(false)
  const [todoForm, setTodoForm] = useState<ScheduleTodoForm | null>(null)
  const [todoError, setTodoError] = useState('')
  const [actionFeedback, setActionFeedback] = useState<{ message: string; key: number } | null>(null)
  const actionAttempt = useRef(0)
  const [readingClocks, setReadingClocks] = useState(false)
  const [clockReadAttempt, setClockReadAttempt] = useState(0)
  const todoStore = useScheduleTodos(userId, profile?.companyId ?? undefined, allowed && active, active, month)
  const legacyTodos = useMemo(() => userId ? readScheduleTodos(userId) : emptyList<ScheduleTodo>(), [userId])
  const todos = todoStore.data ?? legacyTodos
  const [reminders, setReminders] = useState({ arrival: true, departure: true, missing: true, decision: true })
  const addMenuRef = useRef<HTMLDivElement>(null)
  useEffect(() => { if (!selfService) { setForm(null); setSettingsOpen(false); setDetail(current => current?.type === 'day' ? current : null) } }, [selfService])
  const clocks = useQuery({
    queryKey: ['attendance-clock-ins', userId, 'month', month, allowed],
    ...sharedReadPolicy,
    queryFn: () => listMyAttendanceClocks(userId!, month), enabled: allowed && active && selfService,
    refetchInterval: readPollInterval(30_000, allowed && active && selfService),
  })
  useEffect(() => { if (clocks.error) console.warn('[my-attendance] 월별 출퇴근 조회 실패', { month, error: clocks.error }) }, [month, clocks.error])
  const clockReadError = useQuietReadFailure(`schedule:${month}:${clockReadAttempt}`, !readingClocks && clocks.isLoadingError && clocks.error, clocks.isSuccess)
  async function reloadClocks() {
    setActionFeedback(null)
    setReadingClocks(true)
    setClockReadAttempt(attempt => attempt + 1)
    try { await clocks.refetch() } finally { setReadingClocks(false) }
  }
  function reportWriteFailure(error: unknown, fallback: string) {
    const message = workspaceWriteError(error, fallback, 'My Schedule에서 기록을 다시 조회해 확인해 주세요.')
    if (message) setActionFeedback({ message, key: ++actionAttempt.current })
  }
  const clockRows = allowed && selfService ? clocks.data ?? emptyList<AttendanceClock>() : emptyList<AttendanceClock>()
  const days = useMemo(() => buildMyAttendance(month, clockRows, leave.requests, today), [month, clockRows, leave.requests, today])
  const dayIndex = useMemo(() => new Map(days.map(day => [day.date, day])), [days])
  const attendanceRequestsById = useMemo(() => new Map(leave.requests.map(item => [item.id, item])), [leave.requests])
  const cells = useMemo(() => calendarCells(month), [month])
  const clocksReady = allowed && !clocks.isPending && !clocks.error
  const recorded = days.filter(day => day.clockIn).length
  const completed = days.filter(day => day.clockOutAt).length
  const preview = form ? reminderPreview(form, isLeaveRequest(form.kind) ? DEFAULT_REMINDER_BASIS : basis).filter(text => (!text.startsWith('출근 기준') || reminders.arrival) && (!text.startsWith('퇴근 기준') || reminders.departure) && (!text.startsWith('퇴근 예정') || reminders.missing)) : []
  const formRecord = form?.kind === 'correction' ? dayIndex.get(form.from) : undefined
  const offsiteDetail = detail?.type === 'request' && detail.item.kind === 'offsite' ? detail : null
  const ownOffsiteDetail = offsiteDetail && allowed && active && selfService && !leave.error &&
    leave.requests.some(item => item.id === offsiteDetail.item.id && item.employeeId === userId) ? offsiteDetail : null
  const pendingCorrection = offsiteDetail && leave.requests.some(item => item.kind === 'correction' && item.from === offsiteDetail.date && item.status === 'pending')
  const canRequestCorrection = Boolean(offsiteDetail && offsiteDetail.date <= today && allowed && clocksReady && !leave.busy && !leave.loading && !leave.error && !pendingCorrection)
  const detailWork = detail ? holidayByDate.get(detail.date) : undefined
  const showHolidayWork = detail && selfService && holidayWork.enabled && (detail.type === 'day' || detail.type === 'work' ||
    detail.type === 'request' && linksHolidaySchedule(detail.item, detailWork))
  const canRegisterHoliday = Boolean(detail && detail.type === 'day' && hasKoreanHolidayCalendar(detail.date) &&
    ([0, 6].includes(dayOfWeek(detail.date)) || koreanHolidayNames(detail.date).length))
  const saveHoliday: HolidaySave = async (action, payload) => { await holidayWork.save.mutateAsync({ action, payload }) }
  function scheduleRequests(date: string) {
    const items = dayIndex.get(date)?.requests ?? emptyList<PersonalRequest>()
    const work = holidayByDate.get(date)
    if (!work || work.state === 'cancelled') return items
    const overnight = [...work.source.offsites, ...(work.source.overtimes ?? [])].flatMap(({ id }) => {
      const item = attendanceRequestsById.get(id)
      return item && item.to < date && !items.some(entry => entry.id === id) ? [item] : []
    })
    return [...items, ...overnight]
  }

  function shownRequest(item: PersonalRequest) {
    const text = query.trim().toLowerCase()
    if (text && !`${requestLabel(item.kind)} ${item.place} ${item.note}`.toLowerCase().includes(text)) return false
    if (!layers[requestLayer(item.kind)]) return false
    return item.status === 'pending' || item.status === 'approved' || layers.closed
  }
  function approvalRoute(kind: RequestKind) {
    if (approvals.loading || directory.loading) return '승인 담당자 확인 중…'
    if (approvals.error || directory.error) return '승인 담당자를 불러오지 못했습니다.'
    const setting = approvals.settings.find(item => item.departmentId === profile?.departmentId && item.type === approvalTypeOf(kind))
    const names = [setting?.approverId, setting?.substituteId].filter(Boolean)
      .map(id => id === leave.userId ? '나 · 본인 승인 가능' : directory.members.find(member => member.id === id)?.displayName).filter(Boolean)
    return names.length ? `부서 지정 승인자 · ${names.join(' / ')}` : '승인자 미지정 · 운영지원에 담당자 설정을 요청해 주세요.'
  }
  function formFor(kind: RequestKind, date: string): RequestForm {
    if (kind !== 'correction') return newForm(kind, date)
    const from = date > today ? today : date
    const record = dayIndex.get(from)
    return { ...newForm(kind, from), start: record?.clockIn || '', end: clockOutLabel(record?.clockOutAt ?? null),
      endNextDay: Boolean(record?.clockOutAt && koreaDateKey(new Date(record.clockOutAt)) > from) }
  }
  function openForm(kind: RequestKind, date = selected) { if (!selfService) return; setAddOpen(false); setGroupEnabled(false); setParticipants(userId ? [userId] : []); groupKey.current = crypto.randomUUID(); setForm(formFor(kind, date)); setOfficialFile(null); setFormError(''); setNotice('') }
  function requestOffsiteCorrection() {
    if (!offsiteDetail || !canRequestCorrection) return
    openForm('correction', offsiteDetail.date)
    setDetail(null)
  }
  function openTodo(date = selected, item?: ScheduleTodo) {
    setAddOpen(false); setTodoForm({ date, title:item?.title ?? '', start:item?.start ?? '', end:item?.end ?? '', important:item?.important ?? false, done:item?.done ?? false, id:item?.id }); setTodoError(''); setNotice('')
  }
  async function submitTodo(event: FormEvent) {
    event.preventDefault()
    if (!todoForm || todoStore.busy) return
    const problem = scheduleTodoError(todoForm)
    if (problem) { setTodoError(problem); return }
    setActionFeedback(null)
    try {
      await todoStore.change({ ...todoForm, id:todoForm.id ?? crypto.randomUUID(), title:todoForm.title.trim() },false,Boolean(todoForm.id))
      setMonth(todoForm.date.slice(0,7)); setSelected(todoForm.date); setTodoForm(null)
      setNotice(todoForm.important && !todoForm.done ? '중요 To-do를 저장했습니다. 지정한 시간은 회의 조율 시 개인 일정으로 표시됩니다.' : 'To-do를 저장했습니다. 근태·연차 기록은 변경되지 않습니다.')
    } catch (error) { console.warn('[schedule-todos] 저장 실패',error); setTodoError(error instanceof Error ? error.message : 'To-do를 저장하지 못했습니다.'); reportWriteFailure(error, 'To-do를 저장하지 못했습니다.') }
  }
  async function removeTodo() {
    if (!todoForm?.id || todoStore.busy) return
    setActionFeedback(null)
    try { await todoStore.change({ ...todoForm,id:todoForm.id },true); setTodoForm(null); setNotice('To-do를 삭제했습니다. 회의 조율의 개인 일정 표시에서도 제외됩니다.') }
    catch(error) { console.warn('[schedule-todos] 삭제 실패',error); setTodoError(error instanceof Error ? error.message : 'To-do를 삭제하지 못했습니다.'); reportWriteFailure(error, 'To-do를 삭제하지 못했습니다.') }
  }
  function patch(patch: Partial<RequestForm>) { groupKey.current = crypto.randomUUID(); setForm(current => current ? { ...current, ...patch } : null); setFormError('') }
  function changeRequestDates(from: string, to: string) {
    if (!form || (form.from === from && form.to === to)) return
    if (!form.advanceRequested) { patch({ from, to }); return }
    const days = requestedLeaveDays({ kind: form.kind, from, to })
    const fitsBalance = days !== null && remainingLeave !== null && days <= remainingLeave
    patch({ from, to, advanceRequested: days !== 0 && !fitsBalance })
  }
  function chooseMonth(next: string) {
    if (!validAttendanceMonth(next)) return
    setMonth(next)
    setSelected(next === today.slice(0, 7) ? today : `${next}-01`)
  }
  function pickDate(date: string) { setSelected(date); setMonth(date.slice(0, 7)) }
  function openDay(date: string) { pickDate(date); setDetail({ type: 'day', date }) }
  function closeDetail() {
    setDetail(null)
    if (!active || !routedHoliday) return
    setRouteParams(current => {
      const next = new URLSearchParams(current)
      for (const key of ['holidayWork', 'holidayMonth', 'holidayEvent']) next.delete(key)
      return next
    }, { replace: true })
  }
  function record(action: 'in' | 'out' | 'undo') {
    if (action === 'out' && attendanceEntry) { attendanceEntry.requestCheckout(); return }
    setActionFeedback(null)
    void (action === 'in' ? clock.clockIn() : action === 'out' ? clock.clockOut() : clock.undoClockOut()).catch(error => {
      console.warn('[my-attendance] 출퇴근 버튼 저장 실패', { action, error })
      reportWriteFailure(error, '출퇴근 기록을 변경하지 못했습니다.')
    })
  }
  useEffect(() => {
    setTodoForm(null); setTodoError('')
  }, [userId])
  useEffect(() => {
    if (!addOpen) return
    function close(event: PointerEvent) {
      if (event.target instanceof Node && addMenuRef.current?.contains(event.target)) return
      setAddOpen(false)
    }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [addOpen])
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!form || leave.busy || groupBusy) return
    setActionFeedback(null)
    const trace = startWorkflow(form.kind === 'offsite' ? 'offsite' : 'leave', 'submit', { kind: form.kind, group: groupEnabled, nextDay: Boolean(form.endNextDay), continuous: Boolean(form.offsiteContinuous) })
    if (form.advanceRequested && advanceBlock) { trace.block('advance_approval_unavailable'); setFormError(advanceBlock); return }
    trace.step('normalize_input')
    const normalized = offsiteSubmission(form)
    if (normalized.error || !normalized.request) { trace.block('invalid_date_range'); setFormError(normalized.error); return }
    const submission = groupEnabled && !participants.includes(userId!) ? { ...normalized.request, offsiteWorkStart: undefined } : normalized.request
    const workdayStarts: Record<string, string | null> = {}
    if (!groupEnabled && (submission.kind === 'annual' || submission.kind === 'offsite')) {
      const endDate = submission.endNextDay ? new Date(Date.parse(`${submission.to}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10) : submission.to
      const dates = submission.kind === 'annual' ? [submission.from] : [...new Set(leave.requests.filter(item => item.kind === 'annual' && item.from > submission.from && item.from <= endDate && ['pending', 'approved'].includes(item.status)).map(item => item.from))]
      try {
        await trace.run('load_workday_basis', context => Promise.all(dates.map(async date => { const dayBasis = await getMyWorkdayBasis(date, context); workdayStarts[date] = dayBasis.configured ? dayBasis.start : null })), { count: dates.length })
      } catch (failure) {
        trace.fail(failure)
        setFormError(failure instanceof Error ? failure.message : '출근 기준을 확인하지 못했습니다. 다시 시도해 주세요.')
        setActionFeedback({ message: workspaceReadError(failure, '출근 기준을 불러오지 못했습니다.'), key: ++actionAttempt.current })
        return
      }
    }
    trace.step('validate_conflicts', { count: groupEnabled ? 0 : leave.requests.length, configuredCount: Object.values(workdayStarts).filter(Boolean).length, missingCount: Object.values(workdayStarts).filter(value => !value).length })
    const error = validateRequest(submission, groupEnabled ? [] : leave.requests, isLeaveRequest(form.kind) ? DEFAULT_REMINDER_BASIS : basis, today, workdayStarts)
      || (isOfficialLeave(form.kind) && !officialFile ? '공가 서류를 첨부해 주세요.' : '')
    if (error) { trace.block('validation_failed', { ...diagnosticError(new Error(error)), missingCount: Object.values(workdayStarts).filter(value => !value).length }); setFormError(error); return }
    if (submission.kind === 'offsite' && groupEnabled) {
      if (!groups.isSuccess || !participants.length) { trace.block(!groups.isSuccess ? 'group_server_not_ready' : 'no_participants'); setFormError('서버 연결과 참여 직원을 확인해 주세요.'); return }
      setGroupBusy(true)
      try {
        await trace.run('register_group', context => registerOffsiteGroup(groupKey.current, participants, { ...submission, offsiteWorkStart: participants.includes(userId!) ? submission.offsiteWorkStart : undefined }, context), { count: participants.length })
        await trace.run('refresh_queries', async () => { await leave.refresh(); await refreshOffsiteQueries(groupCache) }, { writeOutcome: 'committed' })
        setMonth(form.from.slice(0, 7)); setSelected(form.from); setForm(null)
        setNotice('참여자별 외근을 등록하고 각자에게 알림을 보냈습니다.')
        trace.done({ writeOutcome: 'committed' })
      } catch (failure) { trace.fail(failure); setFormError(failure instanceof Error ? failure.message : '단체 외근 등록에 실패했습니다.'); reportWriteFailure(failure, '단체 외근을 등록하지 못했습니다.') }
      finally { setGroupBusy(false) }
      return
    }
    let createdId: string | null = null
    let saveStarted = false
    try {
      if (submission.kind === 'offsite' && submission.offsiteContinuous && !(await trace.run('check_continuous_support', context => offsiteAction('my_offsite_attendance', context))).continuousSupported) { trace.block('server_feature_unavailable'); throw new Error('여러 날 연속 외근의 서버 설정 적용 대기입니다. 입력 내용과 기존 기록은 유지됩니다.') }
      if (submission.kind === 'offsite' && submission.endNextDay && !(await trace.run('check_overnight_support', context => offsiteAction('my_offsite_attendance', context))).overnightSupported) { trace.block('server_feature_unavailable'); throw new Error('다음 날 종료 외근의 DB 설정 적용 대기입니다. 기존 외근·출퇴근 기록은 보존됩니다.') }
      if (submission.kind === 'offsite' && submission.offsiteWorkStart && !(await trace.run('check_start_override_support', context => getMyWorkdayBasis(submission.from, context))).offsiteWorkdayStartSupported) { trace.block('server_feature_unavailable'); throw new Error('당일 출근 기준 변경은 서버 적용 대기 중입니다.') }
      saveStarted = true
      const request = await trace.run('save_and_refresh', context => leave.create.mutateAsync(tracedInput(submission, context)))
      createdId = request.id
      if (isOfficialLeave(form.kind) && officialFile) await trace.run('upload_attachment', () => uploadLeaveFile(request.id, officialFile))
      setMonth(form.from.slice(0, 7)); setSelected(form.from)
      setForm(null); setOfficialFile(null)
      setNotice(form.advanceRequested ? '선사용을 요청했습니다. 달력에 승인 대기로 표시되며 운영지원 승인 후 휴가가 등록됩니다.' : isDirectRegistration(form.kind) && request.status === 'approved' ? form.kind === 'offsite' ? '외근을 등록했습니다. 승인 없이 달력에 반영됩니다.' : '휴가를 등록했습니다. 승인 없이 달력에 반영됩니다.' : isOfficialLeave(form.kind) ? '공가 신청을 저장했습니다. 운영지원이 서류를 확인한 뒤 처리합니다.' : form.kind === 'correction' ? '출퇴근 정정 신청을 저장했습니다. 승인되면 원본을 보존하고 달력과 야근 집계에 반영합니다.' : '신청을 저장했습니다. 부서 지정 승인자가 승인하면 달력에 반영됩니다.')
      trace.done({ writeOutcome: 'committed' })
    } catch (error) {
      if (createdId && isOfficialLeave(form.kind)) {
        try { await leave.transition.mutateAsync({ id: createdId, status: 'cancelled' }) }
        catch (cleanupError) { console.warn('[leave-requests] 서류 없는 공가 신청 취소 실패', cleanupError) }
      }
      trace.fail(error)
      setFormError(error instanceof Error ? error.message : '신청을 저장하지 못했습니다.')
      if (saveStarted) reportWriteFailure(error, '신청을 저장하지 못했습니다.')
    }
  }
  async function confirmCancel() {
    if (detail?.type !== 'request' || leave.busy) return
    const item = detail.item
    setActionFeedback(null)
    const trace = startWorkflow(item.kind === 'offsite' ? 'offsite' : 'leave', 'cancel', { kind: item.kind })
    try {
      await trace.run('cancel_and_refresh', context => leave.transition.mutateAsync(tracedInput({ id: item.id, status: 'cancelled' as const }, context)))
      setDetail(null)
      setNotice(isLeaveRequest(item.kind) ? '휴가를 취소하고 연차를 사용 기간에 맞춰 다시 계산했습니다. 이미 만료된 기본·추가·생일 연차는 현재 남은 연차로 돌아오지 않습니다.' : item.kind === 'offsite' ? '외근 등록을 취소했습니다.' : '신청을 취소했습니다.')
      trace.done({ writeOutcome: 'committed' })
    } catch (error) {
      trace.fail(error)
      setNotice(error instanceof Error ? error.message : '취소하지 못했습니다.')
      reportWriteFailure(error, '신청을 취소하지 못했습니다.')
    }
  }
  function requestBar(item: PersonalRequest, date: string) {
    const work = holidayByDate.get(date)
    const pending = work && linksHolidaySchedule(item, work) && isHolidayCompensationPending(work, today)
    const label = `${requestLabel(item.kind)}${item.advanceRequested ? ' · 선사용' : ''}${item.status === 'approved' ? '' : ` · ${STATUS_LABELS[item.status]}`}`
    return <button key={item.id} type="button" className={`agenda-bar is-${requestLayer(item.kind)} is-${item.status}${pending ? ' has-unsettled-work' : ''}`} title={`${label} · ${requestTime(item)}${pending ? ' · 보상 미완료' : ''}`} onClick={event => { event.stopPropagation(); pickDate(date); setDetail({ type: 'request', item, date }) }}>{label}{pending && <span className="agenda-work-pending">보상 미완료</span>}</button>
  }

  const span = form ? isAllDayRequest(form.kind) || (isLocationRequest(form.kind) && !form.endNextDay) : false
  const detailHolidayName = detail?.type === 'day' ? koreanHolidayLabel(koreanHolidayNames(detail.date)) : ''
  const detailTitle = detail?.type === 'request' ? `${requestLabel(detail.item.kind)}${detail.item.advanceRequested ? ' · 선사용' : ''}`
    : detail?.type === 'clock' ? '출퇴근 기록' : detail?.type === 'work' ? '근무' : detailHolidayName || '일정'
  const savingSchedule = clock.saving || leave.busy || groupBusy || todoStore.busy || holidayWork.save.isPending
  return <div className="personal-requests">
    {allowed && active && <WorkspaceFeedback
      loading={savingSchedule ? '일정에 반영하는 중입니다.' : (readingClocks || (selfService && !clockReadError && (clocks.isLoading || leave.loading))) && '일정을 불러오는 중입니다.'}
      error={!savingSchedule && (actionFeedback?.message || (selfService && Boolean(clockReadError) && !readingClocks && workspaceReadError(clockReadError, '출퇴근 기록을 불러오지 못했습니다.')))}
      errorKey={actionFeedback ? `schedule-action:${actionFeedback.key}` : `schedule-read:${month}:${clockReadAttempt}`}
      onRetry={actionFeedback ? undefined : reloadClocks} />}
    {selfService && <OffsiteGroupHistory />}
    <div className="personal-request-draft-row">
      {selfService ? <div className="personal-request-draft"><strong>근태 신청</strong><span>일반 연차·반차·반반차는 즉시 등록됩니다. 선사용은 운영지원 승인 후 등록됩니다. 공가는 사유와 서류를 첨부하면 운영지원이 확인한 뒤 처리합니다. 외근도 승인 없이 바로 등록됩니다. 야근·출퇴근 정정은 부서 지정 담당자가 승인합니다.</span></div> : <div className="personal-request-draft"><strong>내 일정</strong><span>할 일과 회의 일정을 확인하고 관리합니다.</span></div>}
      {selfService && <Button type="button" variant="outline" size="sm" className="personal-request-settings-button" aria-haspopup="dialog" aria-expanded={settingsOpen} onClick={() => setSettingsOpen(true)}><Settings2 size={14}/>알림 설정</Button>}
    </div>
    {selfService && postedNotices.map((item) => (
      <details key={item.id} className="mb-4 rounded-xl border border-border bg-muted/40 px-4 py-3 text-sm">
        <summary className="cursor-pointer font-medium">{item.title}</summary>
        <p className="mt-2 whitespace-pre-line text-muted-foreground">{item.body}</p>
        <p className="mt-2 text-muted-foreground">연차 부여 일수·입사일·연도 계산 기준은 보류 중입니다.</p>
      </details>
    ))}
    {selfService && <MyLeaveAdvanceSummary/>}
    {!allowed && <p role="status" className="personal-request-error">활성 직원 계정으로 로그인해 주세요.</p>}
    {selfService && <div className="personal-request-overview">
      <article className="personal-attendance-today">
        <Clock3 size={17}/><span>오늘 · {today.slice(5).replace('-', '.')} ({WEEKDAYS[dayOfWeek(today)]})</span>
        <div className="personal-attendance-today-times"><span>출근<b>{clock.loading || clock.queryError ? '—' : clock.todayClock || (clock.exempt ? '제외' : '미기록')}</b></span><span>퇴근<b>{clock.loading || clock.queryError ? '—' : clock.todayClockOut || (clock.exempt ? '제외' : '미기록')}</b></span></div>
        {clock.exempt ? <p className="personal-request-helper">출퇴근 제외자로 지정되어 지각·결근 관리에 포함되지 않습니다.</p> : (clock.needsClockIn || clock.needsClockOut || clock.todayClockOut) && <div className="personal-attendance-today-actions">
          {clock.needsClockIn && <Button size="sm" disabled={clock.saving} onClick={() => record('in')}>{clock.saving ? '저장 중…' : '출근하기'}</Button>}
          {clock.needsClockOut && <Button size="sm" disabled={clock.saving} onClick={() => record('out')}>{clock.saving ? '저장 중…' : '퇴근하기'}</Button>}
          {clock.todayRecord?.clockOutAt && <Button size="sm" variant="outline" disabled={clock.saving} onClick={() => record('undo')}>{clock.saving ? '저장 중…' : '퇴근 무르기'}</Button>}
        </div>}
      </article>
      <article><CalendarDays size={17}/><span>{monthLabel(month)} 출근 기록</span><strong>{clocksReady ? recorded : '—'}<small>일</small></strong><p>퇴근 기록 {clocksReady ? `${completed}일` : '—'}</p></article>
    </div>}
    {clock.error && <p role="alert" className="personal-request-error">{clock.error}</p>}
    {clock.queryError && <p role="alert" className="personal-request-error">오늘의 출퇴근 기록을 불러오지 못했습니다. <Button variant="outline" size="sm" onClick={() => void clock.refresh()}>다시 불러오기</Button></p>}
    {clocks.error && <p role="alert" className="personal-request-error">{monthLabel(month)} 출퇴근 기록을 불러오지 못했습니다. <Button variant="outline" size="sm" onClick={() => void reloadClocks()}>다시 불러오기</Button></p>}
    {leave.error && <p role="alert" className="personal-request-error">신청 목록을 불러오지 못했습니다. <Button variant="outline" size="sm" onClick={() => void leave.refresh()}>다시 불러오기</Button></p>}
    {noticeRead.error && <p role="alert" className="text-sm text-danger">{noticeRead.error}<Button type="button" size="sm" onClick={noticeRead.retry}>읽음 저장 재시도</Button></p>}
    {notice && <p className="personal-request-notice" role="status">{notice}</p>}
    {todoStore.readOnly && <p className="personal-request-helper">화면 미리보기에서는 실제 To-do를 저장하거나 회의 일정을 변경하지 않습니다.</p>}
    {todoStore.error && <p role="alert" className="personal-request-error">To-do를 공용 저장소에서 불러오지 못했습니다. 마지막으로 확인한 내용을 표시하며 기존 브라우저 기록도 삭제하지 않았습니다. {todoStore.error.message} <Button variant="outline" size="sm" onClick={()=>void todoStore.refetch()}>다시 불러오기</Button></p>}
    <section className="personal-request-board" aria-label="My Schedule">
      <header className="personal-request-toolbar">
        <div className="personal-request-toolbar-month">
          <Button variant="ghost" size="icon" aria-label="이전 달" onClick={() => chooseMonth(shiftMonth(month, -1))}><ChevronLeft size={16}/></Button>
          <strong>{monthLabel(month)}</strong>
          <Button variant="ghost" size="icon" aria-label="다음 달" onClick={() => chooseMonth(shiftMonth(month, 1))}><ChevronRight size={16}/></Button>
        </div>
        <label className="personal-request-search"><Search size={14}/><input aria-label="신청 검색" value={query} placeholder="신청 검색" onChange={event => setQuery(event.target.value)}/></label>
        <div className="personal-request-toolbar-actions">
          <Button type="button" variant="outline" size="sm" onClick={() => pickDate(today)}>오늘</Button>
          <div className="personal-request-add" ref={addMenuRef}>
            <Button type="button" size="sm" disabled={!allowed} aria-expanded={addOpen} aria-haspopup="menu" onClick={() => setAddOpen(open => !open)}>+추가</Button>
            {addOpen && <div className="personal-request-add-menu" role="menu" aria-label="신청 종류">{(['휴가', '근무'] as const).map(group => {
              const items = REQUEST_KINDS.filter(item => selfService && item.group === group && item.id !== 'overtime')
              if (!items.length) return null
              return <section key={group}><h3>{group}</h3>{items.map(item => <button key={item.id} type="button" role="menuitem" onClick={() => openForm(item.id)}>{item.label}</button>)}</section>
            })}<section><h3>할 일</h3><button type="button" role="menuitem" onClick={() => openTodo()}>Todo</button></section></div>}
          </div>
        </div>
      </header>
      {selfService && <DepartmentScheduleToolbar schedule={departmentSchedule} visible={showDepartment} onChange={setShowDepartment}/>}
      <div className="personal-request-shell">
        <div className="personal-request-month" role="group" aria-label={`${monthLabel(month)} 근태 달력`}>
          {WEEKDAYS.map((day, index) => <div key={day} aria-hidden="true" className={`personal-request-weekday${index === 0 || index === 6 ? ' is-off' : ''}`}>{day}</div>)}
          {cells.map((date, index) => {
            if (!date) return <div key={`blank-${index}`} className="agenda-day is-blank" aria-hidden="true"/>
            const day = dayIndex.get(date)!
            const holiday = koreanHolidayLabel(koreanHolidayNames(date))
            const time = dayClock(day)
            const timeText = layers.clock && clocksReady ? clockText(time.start, time.end) : ''
            const scheduled = scheduleRequests(date)
            const items = scheduled.filter(item => shownRequest(item) && !(layers.clock && item.id === day.correction?.id))
            const text = query.trim().toLowerCase()
            const dayTodos = todos.filter(todo => todo.date === date && (!text || todo.title.toLowerCase().includes(text)))
            const slots = Math.max(1, 3 - (layers.holiday && holiday ? 1 : 0) - (timeText ? 1 : 0))
            const dayMeetings = meetings.events.filter(meeting => meeting.date === date && (!text || `${meeting.title} ${meeting.hostName} ${meetingKindLabel(meeting.kind)}`.toLowerCase().includes(text)))
            const visibleMeetings = dayMeetings.slice(0, slots)
            const remainingSlots = slots - visibleMeetings.length
            const work = holidayByDate.get(date)
            const standaloneWork = work && work.state !== 'cancelled' && (!text || `근무 ${work.reason}`.toLowerCase().includes(text)) &&
              !scheduled.some(item => linksHolidaySchedule(item, work)) ? work : undefined
            const visibleWork = standaloneWork && remainingSlots > 0 ? standaloneWork : undefined
            const availableSlots = remainingSlots - Number(Boolean(visibleWork))
            const visibleItems = items.slice(0, dayTodos.length ? Math.max(0, availableSlots - 1) : availableSlots)
            const visibleTodos = dayTodos.slice(0, Math.max(0, availableSlots - visibleItems.length))
            const hidden = items.length - visibleItems.length + dayTodos.length - visibleTodos.length + dayMeetings.length - visibleMeetings.length + Number(Boolean(standaloneWork && !visibleWork))
            const pendingWork = visibleWork && isHolidayCompensationPending(visibleWork, today)
            const departmentItems = departmentSchedule.entries.get(date) ?? emptyList<DepartmentDayAbsence>()
            return <div key={date} className={`agenda-day${holiday || dayOfWeek(date) === 0 || dayOfWeek(date) === 6 ? ' is-off' : ''}${date === today ? ' is-today' : ''}${selected === date ? ' is-selected' : ''}`} onClick={event => { if (event.target === event.currentTarget) openDay(date) }}>
              <button type="button" className="agenda-num" aria-pressed={selected === date} aria-label={`${dateLabel(date)} (${WEEKDAYS[dayOfWeek(date)]}) ${holiday ? `${holiday} ` : ''}출근 ${time.start || '없음'} 퇴근 ${time.end || '없음'}${time.corrected ? ' 정정' : ''} 신청 ${items.length}건 Todo ${dayTodos.length}건`} onClick={() => openDay(date)}>{Number(date.slice(8))}</button>
              {layers.holiday && holiday && <button type="button" className="agenda-bar is-holiday" onClick={() => openDay(date)}>{holiday}</button>}
              {timeText && <button type="button" className={`agenda-clock${time.corrected ? ' is-corrected' : ''}`} onClick={event => { event.stopPropagation(); pickDate(date); setDetail({ type: 'clock', date, start: time.start, end: time.end, corrected: time.corrected, reported: !time.corrected && Boolean(day.clockOutReportedAt) }) }}>{timeText}{time.corrected && <b className="agenda-fix-tag">정정</b>}{!time.corrected && day.clockOutReportedAt && <b className="agenda-fix-tag">본인 확인 입력</b>}</button>}
              {visibleMeetings.map(meeting => <MyScheduleMeetingLink key={meeting.id} meeting={meeting} compact />)}
              {visibleWork && <button type="button" className={`agenda-bar is-work${pendingWork ? ' has-unsettled-work' : ''}`} onClick={() => { pickDate(date); setDetail({ type: 'work', date }) }}>근무{pendingWork && <span className="agenda-work-pending">보상 미완료</span>}</button>}
              {visibleItems.map(item => requestBar(item, date))}
              {visibleTodos.map(todo => <button key={todo.id} type="button" className={`agenda-bar is-todo${todo.important ? ' is-important' : ''}${todo.done ? ' is-done' : ''}`} title={`${todo.important ? '중요 · ' : ''}${scheduleTodoTime(todo)} · ${todo.title}`} onClick={event => { event.stopPropagation(); pickDate(date); openTodo(date,todo) }}>{todo.important ? '★ ' : ''}{todo.start ? todo.start+' ' : ''}{todo.title}</button>)}
              {hidden > 0 && <button type="button" className="agenda-more" onClick={() => openDay(date)}>+{hidden}개</button>}
              {selfService && <DepartmentScheduleBars items={departmentItems} onSelect={() => openDay(date)}/>}
            </div>
          })}
        </div>
      </div>
      {selfService && <p className="personal-request-footnote">출퇴근은 기록된 시각을, 승인된 출퇴근 정정은 정정 시각을 표시합니다. 원래 출퇴근 기록은 바뀌지 않으며, 미기록만으로 결근이나 연차 사용을 판단하지 않습니다.</p>}
      <p className="personal-request-footnote">회의는 호스트에게 일정 등록 후, 멤버에게 참석 가능 응답 후 표시합니다. 참석 응답이 없는 미팅은 등록되면 표시합니다.</p>
      {meetings.loading && <p role="status" className="px-3 pb-3 text-xs text-muted-foreground">내 회의 일정을 불러오고 있습니다.</p>}
      {meetings.error && <p role="alert" className="px-3 pb-3 text-sm text-danger">회의 일정을 불러오지 못했습니다. <Button type="button" variant="outline" size="sm" onClick={() => void meetings.refresh()}>회의 다시 조회</Button></p>}
    </section>
    {detail && (selfService || detail.type === 'day') && <WorkspaceTabOverlay>
      <RequestDialog labelledBy="personal-detail-title" onClose={() => { if (!leave.busy && !holidayWork.save.isPending) closeDetail() }}>
        <section className="personal-request-compose">
          <header>
            <div><span>{dateLabel(detail.date)} ({WEEKDAYS[dayOfWeek(detail.date)]})</span><h2 id="personal-detail-title">{detailTitle}</h2></div>
            <button type="button" aria-label="일정 내용 닫기" disabled={leave.busy || holidayWork.save.isPending} onClick={closeDetail}><X size={19}/></button>
          </header>
          <div className="personal-request-compose-body">
            {detail.type === 'request' && <dl className="personal-request-view">{requestFacts(detail.item).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>}
            {detail.type === 'clock' && <>
              <dl className="personal-request-view">
                <div><dt>출근</dt><dd>{detail.start || '미기록'}</dd></div>
                <div><dt>퇴근</dt><dd>{detail.end || '미기록'}</dd></div>
                <div><dt>표시</dt><dd>{detail.corrected ? '승인된 정정 시각' : detail.reported ? '본인 확인 입력' : '기록된 시각'}</dd></div>
              </dl>
              <p className="personal-request-helper">원래 출퇴근 기록은 보존하며 승인된 정정은 달력과 야근 집계에 반영합니다.</p>
            </>}
            {showHolidayWork && (detailWork || canRegisterHoliday || detail.type === 'work') && <ScheduleHolidayWork
              key={`${userId}:${detail.date}`} date={detail.date} work={holidayWork} row={detailWork} canRegister={canRegisterHoliday} today={today}
              save={saveHoliday} routedEvent={detail.type === 'work' && detailWork?.id === routedHoliday ? routedHolidayEvent : null}
            />}
            {ownOffsiteDetail && userId && <OffsiteDetailAttendance
              key={`${userId}:${ownOffsiteDetail.item.id}:${ownOffsiteDetail.date}`}
              request={ownOffsiteDetail.item} date={ownOffsiteDetail.date} userId={userId} requests={leave.requests}
              canAct={!clock.exempt && (!attendanceEntry || attendanceEntry.phase === 'ready') && !leave.busy}
            />}
            {detail.type === 'request' && canCancelOwnRequest(detail.item) && <p className="personal-request-helper">{cancelEffect(detail.item)}</p>}
            {offsiteDetail && offsiteDetail.item.status === 'approved' && <OffsiteStartEditor key={offsiteDetail.item.id} request={offsiteDetail.item} requests={leave.requests} onSaved={() => { setDetail(null); void leave.refresh() }} />}
            {offsiteDetail && <OffsiteSettlementResult requestId={offsiteDetail.item.id} />}
            {offsiteDetail && <p className="personal-request-helper">{dateLabel(offsiteDetail.date)} 출퇴근 정정 · {offsiteDetail.date > today ? '미래 날짜는 정정할 수 없습니다.' : pendingCorrection ? '이 날짜에 승인 대기 중인 정정 신청이 있습니다.' : '실제 출퇴근 시각을 신청하면 담당자 승인 후 달력과 야근 집계에 반영됩니다.'}</p>}
            {detail.type === 'day' && <>
              {meetings.events.filter(meeting => meeting.date === detail.date).map(meeting => <MyScheduleMeetingLink key={meeting.id} meeting={meeting} />)}
              {selfService && <DepartmentScheduleList items={departmentSchedule.entries.get(detail.date) ?? emptyList<DepartmentDayAbsence>()} dateLabel={dateLabel(detail.date)} department={departmentSchedule.department}/>}
              {selfService && scheduleRequests(detail.date).map(item => <button key={item.id} type="button"
                className="flex w-full flex-wrap justify-between gap-2 rounded-md border border-border p-3 text-left text-sm"
                onClick={() => setDetail({ type: 'request', item, date: detail.date })}>
                <span>{requestLabel(item.kind)}{item.advanceRequested ? ' · 선사용' : ''} · {requestTime(item)}</span>
                <span>{requestStatusLabel(item)}{linksHolidaySchedule(item, detailWork) && detailWork && isHolidayCompensationPending(detailWork, today) ? ' · 보상 미완료' : ''}</span>
              </button>)}
              {todos.filter(todo => todo.date === detail.date).map(todo => <button key={todo.id} type="button"
                className="flex w-full items-center gap-2 rounded-md border border-border p-2 text-left text-sm"
                onClick={() => { setDetail(null); openTodo(detail.date, todo) }}>
                <span>{todo.done ? '완료' : todo.important ? '★ 중요' : 'To-do'}</span>
                <span className="tabular-nums text-muted-foreground">{scheduleTodoTime(todo)}</span>
                <span className={todo.done ? 'line-through text-muted-foreground' : ''}>{todo.title}</span>
              </button>)}
            </>}
          </div>
          <footer>
            <Button type="button" variant="outline" disabled={leave.busy || holidayWork.save.isPending} onClick={closeDetail}>닫기</Button>
            {offsiteDetail && <Button type="button" variant="outline" disabled={!canRequestCorrection} onClick={requestOffsiteCorrection}>정정 신청</Button>}
            {detail.type === 'request' && canCancelOwnRequest(detail.item) && <Button type="button" disabled={leave.busy} onClick={() => void confirmCancel()}>{leave.busy ? '취소 중…' : '취소'}</Button>}
          </footer>
        </section>
      </RequestDialog>
    </WorkspaceTabOverlay>}
    {settingsOpen && <WorkspaceTabOverlay><RequestDialog className="is-settings" labelledBy="personal-reminder-title" onClose={() => setSettingsOpen(false)}><section className="personal-request-reminders personal-request-settings-card rounded-xl border border-border bg-card text-card-foreground shadow-sm" aria-label="My Schedule 알림 설정"><header><div><Bell size={16}/><h2 id="personal-reminder-title">My Schedule 알림</h2></div><button type="button" aria-label="알림 설정 닫기" onClick={() => setSettingsOpen(false)}><X size={17}/></button></header><p>등록된 휴가·외근과 승인된 야근 일정을 반영해 알려드립니다. 발송 연결 예정입니다.</p><div className="personal-request-reminder-list">{REMINDER_OPTIONS.map(item => <label key={item.key}><span><strong>{item.label}</strong><small>{item.detail}</small></span><input type="checkbox" checked={reminders[item.key]} onChange={event => setReminders(current => ({ ...current, [item.key]: event.target.checked }))}/></label>)}</div><div className="personal-request-reminder-time"><label htmlFor="personal-reminder-before">미리 알릴 시간</label><Select id="personal-reminder-before" value={basis.before} onChange={event => setBasis(current => ({ ...current, before: Number(event.target.value) }))}>{[5, 10, 15, 30].map(value => <option key={value} value={value}>{value}분 전</option>)}</Select></div></section></RequestDialog></WorkspaceTabOverlay>}
    {todoForm && <WorkspaceTabOverlay><RequestDialog labelledBy="personal-todo-title" onClose={() => { if(!todoStore.busy) setTodoForm(null) }}><section className="personal-request-compose"><header><div><span>개인 일정</span><h2 id="personal-todo-title">Todo</h2></div><button type="button" aria-label="Todo 작성 닫기" disabled={todoStore.busy} onClick={() => setTodoForm(null)}><X size={19}/></button></header><form onSubmit={event=>void submitTodo(event)}><fieldset disabled={todoStore.busy} className="min-w-0 border-0 p-0"><div className="personal-request-compose-body">
      <label>날짜<HireDateScrollField label="Todo 날짜" className="mt-[7px] w-full" value={todoForm.date} min="1950-01-01" max={`${Number(today.slice(0, 4)) + 5}-12-31`} clearable={false} onChange={value => { if (!value) return; setTodoForm(current => current ? { ...current, date: value } : null); setTodoError('') }}/></label>
      <label>할 일<Input autoFocus aria-label="Todo 내용" maxLength={160} value={todoForm.title} placeholder="할 일을 적어 주세요." onChange={event => { setTodoForm(current => current ? { ...current, title: event.target.value } : null); setTodoError('') }}/></label>
      <div className="personal-request-fields"><RequestTimeField label="Todo 시작 시각" value={todoForm.start} onChange={start=>setTodoForm(current=>current?{...current,start}:null)}/><RequestTimeField label="Todo 종료 시각" value={todoForm.end} onChange={end=>setTodoForm(current=>current?{...current,end}:null)}/></div>
      <Button type="button" size="sm" variant="outline" onClick={()=>setTodoForm(current=>current?{...current,start:'',end:'',important:false}:null)}>시간 지정 해제</Button>
      <label className="flex items-center gap-2"><input type="checkbox" aria-label="중요 작업으로 일정 점유" checked={todoForm.important} onChange={event=>setTodoForm(current=>current?{...current,important:event.target.checked}:null)}/>중요 작업 · 회의 조율에 개인 일정으로 표시</label>
      <label className="flex items-center gap-2"><input type="checkbox" aria-label="Todo 완료" checked={todoForm.done} onChange={event=>setTodoForm(current=>current?{...current,done:event.target.checked}:null)}/>완료</label>
      <p className="personal-request-helper">중요 작업은 시작·종료 시간이 필요합니다. 다른 직원에게는 제목 없이 개인 일정과 시간만 보입니다. 완료·삭제·중요 해제 시 일정 점유가 해제됩니다. 연차 차감이나 근태 승인은 발생하지 않습니다.</p>
      {todoError && <p role="alert" className="personal-request-error">{todoError}</p>}
    </div><footer>{todoForm.id && <Button type="button" variant="outline" onClick={()=>void removeTodo()}>삭제</Button>}<Button type="button" variant="outline" onClick={() => setTodoForm(null)}>닫기</Button><Button type="submit" disabled={!todoStore.isSuccess}>{todoStore.busy ? '저장 중…' : todoForm.id ? '저장' : '추가'}</Button></footer></fieldset></form></section></RequestDialog></WorkspaceTabOverlay>}
    {selfService && form && <WorkspaceTabOverlay><RequestDialog onClose={() => { if (!leave.busy) setForm(null) }}><section className="personal-request-compose"><header><div><span>개인 근태 신청</span><h2 id="personal-request-title">{requestLabel(form.kind)} 신청</h2></div><button type="button" aria-label="신청 작성 닫기" disabled={leave.busy} onClick={() => setForm(null)}><X size={19}/></button></header><form onSubmit={event => void submit(event)}><fieldset disabled={leave.busy || groupBusy} className={`min-w-0 border-0 p-0${isLeaveRequest(form.kind) ? ' personal-leave-form' : ''}`}>
      <div className="personal-request-compose-body">
        <label>신청 종류<Select autoFocus aria-label="개인 신청 종류" disabled={form.kind === 'correction'} value={form.kind} onChange={event => { setForm(formFor(event.target.value as RequestKind, form.from)); setOfficialFile(null); setFormError('') }}>{form.kind === 'correction' && <option value="correction">출퇴근 정정</option>}{REQUEST_KINDS.filter(item => item.id !== 'overtime').map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</Select></label>
        {form.kind === 'offsite' ? <><section className="space-y-2 rounded-xl border border-border p-3"><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={groupEnabled} disabled={!groups.isSuccess || groupBusy} onChange={event => setGroupEnabled(event.target.checked)}/>함께 외근할 직원 선택</label>{!groups.isSuccess && <p role="status" className="text-sm text-warning">{groups.error?.message ?? '단체 외근 서버 연결 확인 중…'}</p>}{groupEnabled && <><p className="text-xs text-muted-foreground">각자의 외근으로 즉시 등록됩니다. 취소·복귀·당일 출근 기준 변경은 본인만 할 수 있습니다.</p><div className="max-h-48 overflow-auto">{directory.members.map(member => <label key={member.id} className="flex items-center gap-2 py-1 text-sm"><input type="checkbox" checked={participants.includes(member.id)} disabled={groupBusy} onChange={event => { setParticipants(current => event.target.checked ? [...current, member.id] : current.filter(id => id !== member.id)); groupKey.current = crypto.randomUUID() }}/>{member.displayName}{member.id === userId ? ' · 나' : ''}</label>)}</div></>}</section><OffsiteDateTimeFields form={form} maxDate={`${Number(today.slice(0, 4)) + 5}-12-31`} onChange={patch} />{(!groupEnabled || participants.includes(userId!)) && <OffsiteWorkdayStartField form={form} requests={leave.requests} onChange={patch} />}{groupEnabled && <p className="text-xs text-muted-foreground">출근 기준은 각자가 본인 외근 상세에서 변경할 수 있습니다. 이 화면의 기준 변경은 본인에게만 적용됩니다.</p>}</> : <>
        <div className="personal-request-fields">
          <label>{span ? '시작일' : '신청일'}<HireDateScrollField label={span ? '개인 신청 시작일' : '개인 신청일'} className="mt-[7px] w-full" value={form.from} min="1950-01-01" max={form.kind === 'correction' ? today : `${Number(today.slice(0, 4)) + 5}-12-31`} clearable={false} onChange={value => { if (!value) return; changeRequestDates(value, !span || form.to < value ? value : form.to) }}/></label>
          {span && <label>종료일<HireDateScrollField label="개인 신청 종료일" className="mt-[7px] w-full" value={form.to} min={form.from || '1950-01-01'} max={`${Number(today.slice(0, 4)) + 5}-12-31`} clearable={false} onChange={value => { if (!value) return; changeRequestDates(form.from, value) }}/></label>}
        </div>
        {form.kind === 'half' && <><p className="personal-request-hours" role="status">반차는 4시간입니다.</p><LeaveTimeShortcuts kind="half" compact start={form.start} end={form.end} onChange={patch} /></>}
        {form.kind === 'quarter' && <><p className="personal-request-hours" role="status">반반차는 2시간입니다.</p><QuarterLeaveTime start={form.start} end={form.end} onChange={patch} /></>}
        {!isAllDayRequest(form.kind) && form.kind !== 'half' && form.kind !== 'quarter' && <>
          <div className="personal-request-fields request-time-fields">
            <RequestTimeField label={form.kind === 'correction' ? '실제 출근 시각' : isLocationRequest(form.kind) && !form.endNextDay ? '매일 시작 시각' : '시작 시각'} value={form.start} onChange={value => patch({ start: value })} />
            <RequestTimeField label={form.kind === 'correction' ? '실제 퇴근 시각' : isLocationRequest(form.kind) && !form.endNextDay ? '매일 종료 시각' : '종료 시각'} value={form.end} onChange={value => patch({ end: value })} />
          </div>
          {form.kind === 'correction' && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.endNextDay === true} onChange={event => patch({ endNextDay: event.target.checked })} />다음 날 퇴근</label>}
          <TimeRangeSummary start={form.start} end={form.end} endNextDay={form.endNextDay} leave={isPartialLeave(form.kind)} daily={isLocationRequest(form.kind)} />
        </>}
        </>}
        {isLeaveRequest(form.kind) && <div className="space-y-3">
          <LeaveRequestSummary remaining={remainingLeave} requested={leaveDays} advanceDays={advanceDays} balanceRejected={balanceRejected}/>
          {remainingLeave === null && <p role="status" className="text-xs text-muted-foreground">{advances.isPending ? '남은 연차를 확인 중입니다.' : advances.isError ? '남은 연차를 불러오지 못했습니다.' : '남은 연차를 확인할 수 없습니다.'}</p>}
          {showAdvanceOption && <>
            <label className="personal-leave-advance-option cursor-pointer rounded-lg border border-border bg-card px-3 py-2.5">
              <input type="checkbox" checked={form.advanceRequested === true} onChange={event => patch({ advanceRequested: event.target.checked })}/>
              {advanceDays > 0 ? `부족한 ${formatNumber(advanceDays)}일 선사용 요청` : '선사용 요청'}
            </label>
            {form.advanceRequested && advanceBlock && <p role="status" className="text-sm text-warning">{advanceBlock}{!operationsAdvance && !advances.isPending && <Button type="button" size="sm" variant="ghost" onClick={() => void advances.refetch()}>연결 다시 확인</Button>}</p>}
          </>}
        </div>}
        {form.kind === 'correction' && <p className="personal-request-helper">{formRecord ? `현재 기록 · 출근 ${formRecord.clockIn || '없음'} · 퇴근 ${clockOutLabel(formRecord.clockOutAt) || '없음'}. ` : ''}승인되면 원래 기록은 보존하고 정정 시각을 달력과 야근 집계에 반영합니다.</p>}
        {form.kind === 'offsite' && <OffsiteConnectionNotice overnight={offsiteSubmission(form).request?.endNextDay} />}
        {isLocationRequest(form.kind) && <label>{form.kind === 'offsite' ? '외근 장소 · 필수' : '근무 장소 · 선택'}<Input aria-label="개인 신청 근무 장소" maxLength={200} value={form.place} placeholder={form.kind === 'offsite' ? '방문할 거래처 또는 장소' : '재택 등'} onChange={event => patch({ place: event.target.value })}/></label>}
        {isOfficialLeave(form.kind) && <div className={`personal-request-file${officialFile ? ' is-selected' : ''}`}><label htmlFor="official-leave-file">증빙 서류 · 필수</label><div><input id="official-leave-file" ref={officialFileInput} className="personal-request-file-input" aria-label="공가 증빙 서류" type="file" accept=".pdf,.png,.jpg,.jpeg,.webp,.heic,.doc,.docx,.hwp,.hwpx" onChange={event => { setOfficialFile(event.target.files?.[0] ?? null); setFormError('') }}/><p>{officialFile ? officialFile.name : '예비군 통지서, 청첩장처럼 공가 사유를 확인할 서류를 올려 주세요.'}</p>{officialFile && <Button type="button" variant="outline" size="sm" onClick={() => { setOfficialFile(null); if (officialFileInput.current) officialFileInput.current.value = '' }}>지우기</Button>}<Button type="button" variant="outline" size="sm" onClick={() => officialFileInput.current?.click()}>{officialFile ? '다시 선택' : '서류 선택'}</Button></div></div>}
        <label>{form.advanceRequested ? '선사용 사유 · 필수' : form.kind === 'correction' || form.kind === 'overtime' || isOfficialLeave(form.kind) ? '신청 사유 · 필수' : '업무 인수인계·메모 · 선택'}<Textarea maxLength={2000} aria-label={form.advanceRequested ? '선사용 사유' : '개인 신청 메모'} aria-required={form.advanceRequested || undefined} value={form.note} rows={3} placeholder={form.advanceRequested ? '잔여 연차보다 더 필요한 사유를 적어 주세요.' : form.kind === 'correction' ? '기록 누락·보정 사유를 적어 주세요.' : form.kind === 'overtime' ? '예정된 야근 업무를 적어 주세요.' : isOfficialLeave(form.kind) ? '예비군, 결혼처럼 공가로 빠지는 사유를 적어 주세요.' : '업무 인수인계 등 필요한 내용만 적어 주세요.'} onChange={event => patch({ note: event.target.value })}/></label>
        {(form.advanceRequested || requiresDepartmentApproval(form.kind)) && <div className="personal-request-approval-route"><span>승인 경로</span><strong>{form.advanceRequested ? '운영지원' : approvalRoute(form.kind)}</strong><p>{form.advanceRequested ? '승인되면 휴가가 등록되고 부족분은 다음 기본 연차에서 정산됩니다.' : '지정 승인자·대체 승인자는 ‘승인할 신청’에서 본인 신청도 승인할 수 있습니다.'}</p></div>}
        {!isOfficialLeave(form.kind) && !isFullLeave(form.kind) && form.kind !== 'half' && form.kind !== 'quarter' && form.kind !== 'offsite' && form.kind !== 'correction' && <div className="personal-request-alert-preview"><header><strong><Bell size={14}/>승인 후 알림 미리보기</strong><button type="button" aria-expanded={showBasis} onClick={() => setShowBasis(value => !value)}>예시 기준 {showBasis ? '접기' : '보기'}</button></header>{preview.map(text => <p key={text}>{text}</p>)}{(!reminders.arrival || !reminders.departure) && <p>{!reminders.arrival ? '출근' : ''}{!reminders.arrival && !reminders.departure ? '·' : ''}{!reminders.departure ? '퇴근' : ''} 전 알림은 내 설정에서 꺼져 있습니다.</p>}<small>회사 근무 기준은 미연결입니다. 알림 시간은 예시이며 실제 발송되지 않습니다.</small>{showBasis && <div className="personal-request-basis">{([{ key: 'start', label: '예시 출근' }, { key: 'end', label: '예시 퇴근' }, { key: 'breakStart', label: '휴게 시작' }, { key: 'breakEnd', label: '휴게 종료' }] as const).map(item => <label key={item.key}>{item.label}<Input type="time" aria-label={item.label} value={basis[item.key]} onChange={event => setBasis(current => ({ ...current, [item.key]: event.target.value }))}/></label>)}</div>}</div>}
        {formError && <p role="alert" className="personal-request-error">{formError}</p>}
      </div>
      <footer><Button type="button" variant="outline" onClick={() => setForm(null)}>닫기</Button><Button type="submit" disabled={leave.busy || groupBusy || leave.loading || Boolean(leave.error) || Boolean(form.advanceRequested && advanceBlock)}><Send size={14}/>{leave.busy || groupBusy ? '저장 중…' : submitLabel}</Button></footer>
    </fieldset></form></section></RequestDialog></WorkspaceTabOverlay>}
  </div>
}

function ScheduleHolidayWork({ date, row, work, canRegister, today, save, routedEvent }: {
  date: string; row?: HolidayWork; work: ReturnType<typeof useHolidayWork>; canRegister: boolean; today: string
  save: HolidaySave; routedEvent: string | null
}) {
  const [editor, setEditor] = useState<'plan' | 'actual' | null>(null)
  const notices = useMyHomeNotifications()
  const events = notices.work.filter(event => event.entity_id === row?.id && event.event_type.startsWith('holiday-'))
  const event = routedEvent ? events.find(item => item.event_key === routedEvent) : events.reduce<(typeof events)[number] | undefined>(
    (latest, item) => !latest || item.created_at > latest.created_at ? item : latest, undefined)
  const confirmationWorkflow = work.data?.confirmationWorkflow === true
  const read = useReadMyHomeNotification('request', row?.id ?? undefined, event?.event_key,
    Boolean(row && work.data?.ready && !work.error && !editor && event && event.event_type !== 'holiday-confirmation-request' &&
      (!event.event_type.startsWith('holiday-confirmation-') || row.confirmation)))

  if (work.error) return <p role="alert" className="text-sm text-danger">휴일근무 정보를 불러오지 못했습니다. <Button size="sm" variant="outline" onClick={() => void work.refetch()}>다시 조회</Button></p>
  if (work.isPending) return <p role="status" className="text-sm text-muted-foreground">휴일근무 정보를 불러오는 중입니다.</p>
  if (!work.data?.ready) return <p role="status" className="text-sm text-muted-foreground">휴일근무 정보를 조회할 수 없습니다.</p>
  if (editor) return <HolidayWorkInput key={editor} row={row} planned={editor === 'plan'} month={date.slice(0, 7)} fixedDate={date} save={save} close={() => setEditor(null)} />

  return <>
    {row && row.state !== 'cancelled' ? <HolidayWorkDetail row={row} scope="mine" confirmationWorkflow={confirmationWorkflow}
      confirmedSettlement={work.data.confirmedSettlement === true} event={event?.note} save={save} edit={() => setEditor('actual')} canEdit={date <= today} />
      : canRegister && <div className="flex flex-wrap gap-2">
        {date >= today && <Button type="button" onClick={() => setEditor('plan')}>근무 예정 등록</Button>}
        {date <= today && <Button type="button" variant="outline" onClick={() => setEditor('actual')}>실제 시간 입력</Button>}
      </div>}
    {read.error && <p role="alert" className="text-sm text-danger">{read.error}<Button size="sm" variant="outline" onClick={read.retry}>읽음 저장 재시도</Button></p>}
  </>
}

function LeaveRequestSummary({ remaining, requested, advanceDays, balanceRejected }: {
  remaining: number | null
  requested: number | null
  advanceDays: number
  balanceRejected: boolean
}) {
  const needsAdvance = advanceDays > 0 || balanceRejected
  const after = remaining !== null && requested ? remaining - requested : null
  const outcome = needsAdvance ? advanceDays || null : after
  const amount = (days: number | null) => days === null ? '—' : `${formatNumber(days)}일`
  return <section aria-label="휴가 차감 요약" className="space-y-2">
    <div className="grid grid-cols-3 gap-2" aria-live="polite">
      <StatTile label="남은 연차" value={amount(remaining)} tone={remaining !== null && remaining < 0 ? 'danger' : 'default'} className="px-3 py-2.5 sm:px-3"/>
      <StatTile label="신청 일수" value={amount(requested)} className="px-3 py-2.5 sm:px-3"/>
      <StatTile label={needsAdvance ? '선사용 필요' : '예상 잔여'} value={amount(outcome)} tone={needsAdvance ? 'danger' : 'default'} className="px-3 py-2.5 sm:px-3"/>
    </div>
    <p className="text-xs text-muted-foreground">{requested === 0 ? '주말·공휴일을 제외한 근무일을 선택해 주세요.' : requested === null ? '선택한 날짜의 차감 일수를 확인할 수 없습니다.' : '주말·공휴일 제외 · 현재 잔여 기준'}</p>
  </section>
}

function RequestDialog({ children, onClose, className = '', labelledBy = 'personal-request-title' }: { children: ReactNode; onClose: () => void; className?: string; labelledBy?: string }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current
    if (dialog && !dialog.open) dialog.showModal()
    return () => { if (dialog?.open) dialog.close() }
  }, [])
  return <dialog ref={ref} aria-labelledby={labelledBy} className={`personal-request-overlay ${className}`} onCancel={event => { event.preventDefault(); onClose() }} onClick={event => { if (event.target === event.currentTarget) onClose() }}>{children}</dialog>
}
