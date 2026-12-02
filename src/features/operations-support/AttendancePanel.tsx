import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useWorkspaceTabActivity } from '@/components/layout/workspace-tab-activity'
import { WorkspaceFeedback, workspaceReadError } from '@/components/layout/WorkspaceFeedback'
import { useInitialReadFailure, useOperationRefresh } from './operation-feedback'
import { MyHomeNotificationBadge } from '@/features/settings/MyHomeNotificationList'
import { Check, ChevronLeft, ChevronRight, Download, Printer, Search, Settings2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { FilterTabs, type FilterTab } from '@/components/ui/filter-tabs'
import { InfoNote } from '@/components/ui/info-note'
import { ScopeCards, departmentScopeCards } from '@/components/ui/scope-cards'
import { StatusPill } from '@/components/ui/status-pill'
import { Input, Select } from '@/components/ui/input'
import { hasPermission } from '@/lib/company/permissions'
import { useRenderWatch } from '@/lib/diagnostics'
import { interactionContext } from '@/lib/diagnostics/perf-watch'
import { useAuth } from '@/lib/supabase/auth'
import { useAttendanceIncidentAdjustments } from '@/lib/supabase/attendance-incident-adjustments'
import { listCompanyAttendanceClocks, type CompanyAttendanceClock } from '@/lib/supabase/attendance-clocks'
import { countLateStatementsAwaitingHr } from '@/lib/supabase/late-arrival-statements'
import { listLeaveRequests, type LeaveRequest } from '@/lib/supabase/leave-requests'
import { emptyList, formatNumber } from '@/lib/utils'
import { buildAttendanceRecords } from './attendance-records'
import { loadCompanyLunch } from '@/lib/supabase/company-work-hours'
import { attendanceTrackingStart } from './attendance-period'
import { AttendanceCalendar } from './AttendanceCalendar'
import { AttendanceCheckPanel, type CheckView } from './AttendanceCheckPanel'
import { AttendanceOvertimePanel } from './AttendanceOvertimePanel'
import { AttendanceOffsitePanel } from './AttendanceOffsitePanel'
import { HolidayWorkPanel } from './HolidayWorkPanel'
import { useAttendanceDirectory } from './use-attendance-directory'
import { useAttendanceStartSettings } from './use-attendance-start-settings'
import { operationsSectionHref } from './operations-support-sections'
import { useAttendanceStartOptions } from './use-attendance-start-options'
import { attendanceStartIndex, resolveAttendanceStart, type AttendanceStartSetting } from './attendance-start-settings'
import { exportAttendance, type AttendanceRow } from './attendance-export'
import { memberLabel, OpsPanelFrame } from './OpsStat'
import { useOpsDirectory } from './ops-directory'
import { koreanHolidayNames } from './korean-holidays'
import { EMPTY_ATTENDANCE, EMPTY_SCHEDULE, formatTime, isWorkday, localDateKey, monthDates, monthLabel, monthlyAttendance, recordTiming, shiftMonth, type AttendanceRecords, type AttendanceSchedule, type WorkdayOverrides } from './monthly-attendance'
import { AttendanceStrip, AttendanceStripLegend } from './AttendanceStrip'
import './monthly-attendance.css'

const PAGE_SIZE = 25
function timeAttendanceWork<T>(fn: () => T): T {
  const started = performance.now()
  const result = fn()
  const elapsed = Math.round(performance.now() - started)
  if (elapsed >= 200) console[elapsed >= 1000 ? 'warn' : 'info'](`[attendance-work] monthly-summary ${elapsed}ms`, interactionContext())
  return result
}

type AttendanceView = 'all' | 'check' | 'overtime' | 'offsite' | 'holiday'
const ATTENDANCE_VIEWS: readonly AttendanceView[] = ['all', 'check', 'overtime', 'offsite', 'holiday']

export function AttendancePanel() {
  const { source, directory } = useAttendanceDirectory()
  const { profile } = useAuth()
  const saved = useAttendanceStartSettings()
  const awaitingHr = useQuery({ queryKey: ['late-statements-awaiting-hr'], queryFn: countLateStatementsAwaitingHr })
  const active = useWorkspaceTabActivity()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const [localPart, setLocalPart] = useState<AttendanceView>('all')
  const [localCheck, setLocalCheck] = useState<CheckView>('late')
  const requested = params.get('attendanceView') ?? localPart
  // 예전 지각·결근(late)·퇴근 미처리(missed) 보기는 확인 필요 안의 항목으로 연다.
  const legacyCheck: CheckView | null = requested === 'late' || requested === 'missed' ? requested : null
  // 출근시간·제외자는 회사 설정으로 옮겼다. 알 수 없는 보기는 월별 근태로 연다.
  const part = legacyCheck ? 'check' : ATTENDANCE_VIEWS.find(view => view === requested) ?? 'all'
  const requestedCheck = legacyCheck ?? params.get('checkView') ?? localCheck
  const checkView: CheckView = requestedCheck === 'missed' ? 'missed' : 'late'
  function writeParams(update: (next: URLSearchParams) => void) {
    if (active) setParams(previous => { const next = new URLSearchParams(previous); update(next); return next }, { replace: true })
  }
  function setPart(value: AttendanceView) {
    setLocalPart(value)
    writeParams(next => { next.set('attendanceView',value); next.delete('checkView'); next.delete('holidayWork'); next.delete('holidayEvent'); next.delete('holidayMonth') })
  }
  function setCheckView(value: CheckView) {
    setLocalPart('check')
    setLocalCheck(value)
    writeParams(next => { next.set('attendanceView','check'); next.set('checkView',value) })
  }
  const tabs: FilterTab<AttendanceView>[] = [
    { value: 'all', label: '월별 근태' },
    { value: 'check', label: '확인 필요', ...(awaitingHr.data ? { aboveCount: awaitingHr.data } : {}) },
    { value: 'overtime', label: '야근' },
    { value: 'offsite', label: '외근' },
    { value: 'holiday', label: '주말·공휴일 근무', trailing: <MyHomeNotificationBadge tab="holiday-work" /> },
  ]
  return <div className="space-y-5">
    <FilterTabs tabs={tabs} value={part} onChange={setPart} ariaLabel="근태 업무" variant="underline" size="large" />
    <div hidden={part !== 'all'}><AttendanceWorkspace directory={directory} canEdit={hasPermission(profile, 'attendance.manage')} savedSettings={saved.settings} settingsLoading={saved.loading} settingsError={Boolean(saved.error)} settingsInitialError={saved.initialError} refreshSettings={saved.refresh} monthlyViewVisible={part === 'all'} onEditStart={(id,month) => navigate(settingsStartHref(id, month))} onOpenCheck={() => setCheckView('late')}/></div>
    {part === 'check' && <AttendanceCheckPanel view={checkView} onViewChange={setCheckView} directory={directory} schedules={saved} />}
    {part === 'overtime' && <AttendanceOvertimePanel directory={source} schedules={saved} />}
    {part === 'offsite' && <AttendanceOffsitePanel directory={source} schedules={saved} />}
    {part === 'holiday' && <HolidayWorkPanel key={profile?.id} scope="operations" />}
  </div>
}

const CHECK_STATUS_LABEL: Partial<Record<string, string>> = { 'half-am': '오전 반차', 'half-pm': '오후 반차', official: '예비군·공가', absent: '결근' }

type RowFilter = 'all' | 'pending' | 'missing' | 'complete'
type FilterRow = { summary: { pending: number; missingDates: string[] }; complete: boolean }
/** 월별 근태 칩 필터. 칩의 건수와 표가 같은 조건을 쓴다. */
const ROW_FILTERS: Record<RowFilter, (row: FilterRow) => boolean> = {
  all: () => true,
  pending: row => row.summary.pending > 0,
  missing: row => row.summary.missingDates.length > 0,
  complete: row => row.complete,
}

function settingsStartHref(employeeId: string, month: string) {
  const params = new URLSearchParams({ settingsView: 'hours', startEmployee: employeeId, startMonth: month })
  return `${operationsSectionHref('settings')}?${params}`
}

export function AttendanceWorkspace({ directory, canEdit, today = localDateKey(new Date()), initialMonth, initialRecords = {}, initialSchedules = {}, savedSettings, settingsLoading = false, settingsError = false, settingsInitialError, refreshSettings, monthlyViewVisible = true, onEditStart, onOpenCheck }: {
  directory: ReturnType<typeof useOpsDirectory>; canEdit: boolean; today?: string; initialMonth?: string
  initialRecords?: AttendanceRecords; initialSchedules?: Record<string, AttendanceSchedule>
  savedSettings?: AttendanceStartSetting[]; settingsLoading?: boolean; settingsError?: boolean; settingsInitialError?: unknown
  refreshSettings?: ReturnType<typeof useAttendanceStartSettings>['refresh']; monthlyViewVisible?: boolean; onEditStart?: (id: string,month: string) => void
  /** 개인 달력의 확인 필요 날짜를 누르면 근태 > 확인 필요 탭을 연다. */
  onOpenCheck?: () => void
}) {
  useRenderWatch('AttendanceWorkspace')
  const tabActive = useWorkspaceTabActivity()
  // Keep the monthly editor mounted for its local input and filters, but pause its reads off-screen.
  const workspaceVisible = monthlyViewVisible && tabActive
  const { options: startOptions } = useAttendanceStartOptions(workspaceVisible)
  const { members, departmentName } = directory
  const [month, setMonth] = useState(initialMonth ?? today.slice(0, 7))
  const [departmentId, setDepartmentId] = useState('all')
  const [search, setSearch] = useState('')
  const [rowFilter, setRowFilter] = useState<RowFilter>('all')
  const [view, setView] = useState<'summary' | 'report'>('summary')
  const [page, setPage] = useState(1)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const monthOk = /^\d{4}-(0[1-9]|1[0-2])$/.test(month)
  const dates = useMemo(() => monthOk ? monthDates(month) : emptyList<string>(), [month, monthOk])
  const presetRecords = Object.keys(initialRecords).length > 0 ? initialRecords : null
  const readRecords = workspaceVisible && monthOk && !presetRecords
  const clocks = useQuery({
    queryKey: ['company-attendance-clocks', month],
    queryFn: () => listCompanyAttendanceClocks(month),
    enabled: readRecords,
  })
  const leaves = useQuery({
    queryKey: ['company-leave-cover', month],
    queryFn: () => listLeaveRequests(undefined, false, { from: dates[0], to: dates[dates.length - 1] }),
    enabled: readRecords && dates.length > 0,
  })
  const lunch = useQuery({ queryKey: ['company-work-hours'], queryFn: loadCompanyLunch, enabled: readRecords })
  const incidentAdjustments = useAttendanceIncidentAdjustments(dates[0], dates[dates.length - 1], undefined, readRecords)
  const clockRows = clocks.data ?? emptyList<CompanyAttendanceClock>()
  const leaveRows = leaves.data ?? emptyList<LeaveRequest>()
  const records = useMemo(() => presetRecords ?? timeAttendanceWork(() => buildAttendanceRecords(dates, clockRows, leaveRows, lunch.data, incidentAdjustments.data?.rows)), [presetRecords, dates, clockRows, leaveRows, lunch.data, incidentAdjustments.data])
  const [schedules, setSchedules] = useState<Record<string, AttendanceSchedule>>(initialSchedules)
  const savedIndex = useMemo(() => attendanceStartIndex(savedSettings ?? []), [savedSettings])
  const [overrides, setOverrides] = useState<WorkdayOverrides>({})
  const [reviews, setReviews] = useState<Record<string, boolean>>({})
  const [workdaySettings, setWorkdaySettings] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState('')
  const { refresh, refreshing, refreshError } = useOperationRefresh('월별 근태를 다시 불러오지 못했습니다.')
  const needle = search.trim().toLocaleLowerCase('ko')
  const rows = useMemo(() => timeAttendanceWork(() => members.map(member => {
    const schedule = savedSettings ? resolveAttendanceStart(savedIndex, member.id, member.departmentId, month) : schedules[member.id] ?? EMPTY_SCHEDULE
    const summary = monthlyAttendance(member.id, month, records, schedule, overrides, today, attendanceTrackingStart(member.hireDate, member.attendanceTrackedFrom))
    return { member, team: departmentName(member.departmentId), schedule, summary, complete: Boolean(reviews[`${month}:${member.id}`]) && summary.pending === 0 }
  }).sort((a, b) => a.team.localeCompare(b.team, 'ko') || memberLabel(a.member.displayName).localeCompare(memberLabel(b.member.displayName), 'ko'))), [members, departmentName, month, records, schedules, overrides, today, reviews, savedSettings, savedIndex])
  const scopeRows = useMemo(() => rows.filter(row => (departmentId === 'all' || (departmentId === 'unassigned' ? !row.member.departmentId : row.member.departmentId === departmentId)) && (!needle || [memberLabel(row.member.displayName), row.team, row.member.position, row.member.jobGrade].join(' ').toLocaleLowerCase('ko').includes(needle))), [rows, departmentId, needle])
  const visible = useMemo(() => scopeRows.filter(row => ROW_FILTERS[rowFilter](row)), [scopeRows, rowFilter])
  const totals = useMemo(() => ({ pending: scopeRows.filter(ROW_FILTERS.pending).length, missingPeople: scopeRows.filter(ROW_FILTERS.missing).length, missing: scopeRows.reduce((sum, row) => sum + row.summary.missingDates.length, 0), complete: scopeRows.filter(ROW_FILTERS.complete).length }), [scopeRows])
  const selected = rows.find(row => row.member.id === selectedId)
  // 개인 달력 아래 확인 필요 날짜의 사유와 색. monthlyAttendance의 pendingDates 판정과 같은 순서다.
  function checkLabel(date: string, row: (typeof rows)[number]) {
    if (row.summary.missingDates.includes(date)) return '미기록'
    const record = records[date]?.[row.member.id] ?? EMPTY_ATTENDANCE
    if (recordTiming(record, row.schedule).exceeded) return '기준 초과'
    return CHECK_STATUS_LABEL[record.status] ?? '확인 필요'
  }
  function checkTone(date: string, row: (typeof rows)[number]) {
    const label = checkLabel(date, row)
    return label === '미기록' || label === '결근' ? 'danger' as const : label === '기준 초과' ? 'warning' as const : 'muted' as const
  }
  const pageSize = view === 'report' ? 8 : PAGE_SIZE
  const pages = Math.max(1, Math.ceil(visible.length / pageSize))
  const currentPage = Math.min(page, pages)
  const pageRows = visible.slice((currentPage - 1) * pageSize, currentPage * pageSize)
  const recordsLoading = !presetRecords && (clocks.isPending || leaves.isPending || lunch.isPending || incidentAdjustments.isLoading)
  const recordsError = !presetRecords && (clocks.isError || leaves.isError || lunch.isError || incidentAdjustments.isError)
  const unavailable = directory.loading || Boolean(directory.error) || settingsLoading || settingsError || recordsLoading || recordsError
  const initialError = useInitialReadFailure(directory.initialError || settingsInitialError || (!presetRecords && (
    (clocks.isLoadingError && clocks.error) || (leaves.isLoadingError && leaves.error)
    || (lunch.isLoadingError && lunch.error) || (incidentAdjustments.isLoadingError && incidentAdjustments.error)
  )), !unavailable, month)
  function refreshAttendance() {
    if (!workspaceVisible) return
    return refresh(() => Promise.all([
      directory.refetch(), clocks.refetch(), leaves.refetch(), lunch.refetch(),
      settingsError ? refreshSettings?.() : undefined,
      incidentAdjustments.isError ? incidentAdjustments.refetch() : undefined,
    ]))
  }
  // 부서 카드: 인원과 확인 필요 인원. 검색어는 반영하지 않고 부서 범위만 보인다.
  const deptCards = useMemo(() => departmentScopeCards({
    items: rows, departments: directory.departments, departmentOf: row => row.member.departmentId, unavailable,
    detail: { label: '확인', count: scoped => scoped.filter(ROW_FILTERS.pending).length },
  }), [rows, directory.departments, unavailable])

  function chooseMonth(next: string) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(next)) return
    setMonth(next); setPage(1); setWorkdaySettings(false)
  }
  function updateSchedule(patch: Partial<AttendanceSchedule>) {
    if (!selected || !canEdit) return
    const id = selected.member.id
    setSchedules(current => ({ ...current, [id]: { ...(current[id] ?? EMPTY_SCHEDULE), ...patch } }))
    setReviews(current => Object.fromEntries(Object.entries(current).map(([key, value]) => [key, key.endsWith(`:${id}`) ? false : value])))
  }
  function toggleWorkday(date: string) {
    if (!canEdit) return
    setOverrides(current => ({ ...current, [date]: !isWorkday(date, current) }))
    setReviews(current => Object.fromEntries(Object.entries(current).map(([key, value]) => [key, key.startsWith(`${month}:`) ? false : value])))
  }
  function selectEmployee(row: AttendanceRow) {
    setSelectedId(row.member.id)
  }
  async function download() {
    setExporting(true); setExportError('')
    try { await exportAttendance(month, visible, records) }
    catch (error) { console.warn('[attendance-work] 월별 근태 내보내기 실패', { error, month, ...interactionContext() }); setExportError('엑셀을 만들지 못했습니다. 다시 시도해 주세요.') }
    finally { setExporting(false) }
  }

  return <OpsPanelFrame className="monthly-attendance">
    {monthlyViewVisible && <WorkspaceFeedback
      loading={exporting ? '근태 엑셀을 만드는 중…' : refreshing ? '월별 근태를 다시 불러오는 중…'
        : (!initialError && !directory.error && !settingsError && !recordsError && (directory.loading || settingsLoading || recordsLoading) && '월별 근태를 불러오는 중…')}
      error={!refreshing && !exporting && (exportError || refreshError || (Boolean(initialError) && workspaceReadError(initialError, '월별 근태를 불러오지 못했습니다.')))}
      errorKey={exportError || refreshError ? undefined : `attendance:${month}`}
      onRetry={!exportError && (refreshError || initialError) ? () => void refreshAttendance() : undefined}
    />}
    <InfoNote label="월별 근태 집계 기준">
      <p>출근 기준은 출근시간 설정의 월별 저장값을 사용합니다. 출퇴근 기록과 승인·대기 중인 휴가·외근·재택 신청을 반영합니다. 2026년 11월 2일과 본인 입사일 중 늦은 날부터 집계합니다. 월 검토와 근무일 수정은 이 화면에만 남습니다.</p>
      <p>공휴일·대체공휴일·선거일·임시공휴일은 국가 달력 기준으로 휴무입니다. 출근 기록일은 실제 근무일·급여 계산값과 다르며, 근무시간·연장근무 집계에는 퇴근 기록과 별도 기준이 필요합니다.</p>
    </InfoNote>
    <div className="attendance-topbar">
      <div className="attendance-month-picker"><Button variant="outline" size="icon" aria-label="이전 월" onClick={() => chooseMonth(shiftMonth(month, -1))}><ChevronLeft size={15} /></Button><Input aria-label="근태 월" type="month" value={month} onChange={event => chooseMonth(event.target.value)} /><Button variant="outline" size="icon" aria-label="다음 월" onClick={() => chooseMonth(shiftMonth(month, 1))}><ChevronRight size={15} /></Button><Button variant="ghost" size="sm" onClick={() => chooseMonth(today.slice(0, 7))}>이번 달</Button></div>
      <div className="attendance-export-actions"><Button variant="outline" size="sm" disabled={unavailable || !visible.length || exporting} onClick={() => void download()}><Download size={14} />{exporting ? '엑셀 만드는 중…' : '엑셀 내보내기'}</Button><Button variant="outline" size="sm" disabled={view !== 'report' || unavailable || !visible.length} title={view !== 'report' ? '월간 보고서 보기에서 인쇄할 수 있습니다.' : '현재 보고서 페이지를 인쇄합니다.'} onClick={() => window.print()}><Printer size={14} />인쇄</Button></div>
    </div>
    <ScopeCards ariaLabel="근태 부서" value={departmentId} onChange={next => { setDepartmentId(next); setPage(1); setSelectedId(null) }} cards={deptCards} />
    <div className="attendance-filters"><div className="attendance-search"><Search size={15} /><Input aria-label="근태 직원 검색" placeholder="직원 이름, 부서, 직책 검색" value={search} onChange={event => { setSearch(event.target.value); setPage(1) }} /></div><Button variant="ghost" size="sm" onClick={() => setWorkdaySettings(value => !value)} aria-expanded={workdaySettings}><Settings2 size={14} />근무일 설정</Button></div>
    {workdaySettings && <div className="attendance-workdays"><div><strong>{monthLabel(month)} 공통 근무일</strong><p>공휴일, 대체공휴일, 선거일과 임시공휴일은 국가 달력 기준으로 이미 휴무입니다. 회사 휴무만 선택을 해제하고, 휴일 근무는 선택해 주세요.</p></div><div className="attendance-workday-buttons">{dates.map(date => { const names = koreanHolidayNames(date); const weekday = ['일','월','화','수','목','금','토'][new Date(`${date}T12:00:00`).getDay()]; const work = isWorkday(date, overrides); return <button key={date} type="button" aria-label={`${date} ${[weekday, ...names].join(' ')} ${work ? '근무일' : '휴무'}`} title={names.join(' · ') || undefined} aria-pressed={work} disabled={!canEdit} onClick={() => toggleWorkday(date)}>{Number(date.slice(-2))}<small>{weekday}</small></button> })}</div></div>}
    <FilterTabs<RowFilter>
      ariaLabel="월별 근태 직원 구분"
      value={rowFilter}
      onChange={next => { setRowFilter(next); setPage(1) }}
      tabs={[
        { value: 'all', label: `${monthLabel(month)} 전체`, ...(unavailable ? {} : { count: scopeRows.length }) },
        { value: 'pending', label: '확인 필요', ...(unavailable ? {} : { count: totals.pending }) },
        { value: 'missing', label: '미기록 있음', ...(unavailable ? {} : { count: totals.missingPeople, subtitle: `${formatNumber(totals.missing)}일` }) },
        { value: 'complete', label: '월 검토 완료', ...(unavailable ? {} : { count: totals.complete }) },
      ]}
    />
    <div className="attendance-results-bar"><FilterTabs<'summary' | 'report'> ariaLabel="근태 보기 방식" value={view} onChange={next => { setView(next); setPage(1); if (next === 'report') setSelectedId(null) }} tabs={[{ value: 'summary', label: '월별 요약' }, { value: 'report', label: '월간 보고서' }]} /><span role="status">{unavailable ? '직원 정보를 확인하는 중' : `${visible.length}명 표시 · 직원 이름을 누르면 개인 달력이 열립니다.`}</span></div>
    {exportError && <p role="alert" className="text-sm text-danger">{exportError}</p>}
    <div className={`attendance-workspace${selected && view === 'summary' ? ' has-detail' : ''}`}>
      <div className="attendance-results">
        {unavailable ? <div className="attendance-empty"><p>{directory.loading || settingsLoading || recordsLoading ? '직원, 출근시간과 근태 기록을 불러오고 있습니다.' : recordsError ? '출퇴근 기록 또는 휴가 신청을 불러오지 못했습니다.' : '직원 또는 출근시간을 불러오지 못했습니다.'}</p>{(directory.error || recordsError || (settingsError && refreshSettings)) && <Button variant="outline" size="sm" onClick={() => void refreshAttendance()}>다시 불러오기</Button>}</div> : !visible.length ? <div className="attendance-empty"><p>{rowFilter !== 'all' ? '현재 조건에 해당하는 직원이 없습니다.' : '표시할 직원이 없습니다.'}</p><Button variant="ghost" size="sm" onClick={() => { setSearch(''); setDepartmentId('all'); setRowFilter('all') }}>전체 직원 보기</Button></div> : view === 'summary' ? <div className="attendance-table-scroll"><table className="attendance-summary-table"><caption className="attendance-sr-only">{monthLabel(month)} 직원별 근태 요약</caption><thead><tr><th scope="col">직원·부서</th><th scope="col">출근 기준</th><th scope="col">{Number(month.slice(5, 7))}월 출근 기록</th><th scope="col">정시 이후</th><th scope="col">기준 초과</th><th scope="col">연차·반차</th><th scope="col">미기록</th><th scope="col">확인 필요</th><th scope="col">월 검토</th></tr></thead><tbody>{pageRows.map(row => <tr key={row.member.id} className={selectedId === row.member.id ? 'is-selected' : ''}><th scope="row"><div className="attendance-person"><span className="attendance-avatar" aria-hidden data-initial={memberLabel(row.member.displayName).charAt(0)} /><div><button type="button" onClick={() => selectEmployee(row)}>{memberLabel(row.member.displayName)}</button><small>{row.team} · {[row.member.position, row.member.jobGrade].filter(Boolean).join(' / ') || '직책 미설정'}</small></div></div></th><td>{row.schedule.start || <span className="attendance-muted">미설정</span>}<small>{row.schedule.start ? `+${row.schedule.grace}분 기준` : savedSettings ? 'My home에서 지정' : '개인 달력에서 설정'}</small></td><td><AttendanceStrip month={month} memberId={row.member.id} records={records} schedule={row.schedule} overrides={overrides} today={today} trackingStart={attendanceTrackingStart(row.member.hireDate, row.member.attendanceTrackedFrom)} /><small>근무일 {row.summary.dueDays}일 중 {row.summary.records}일 출근{row.summary.average != null ? ` · 평균 ${formatTime(row.summary.average)}` : ''}</small></td><td className={row.summary.after ? 'attendance-after-text' : ''}>{row.schedule.start ? `${row.summary.after}회` : '—'}</td><td className={row.summary.exceeded ? 'attendance-exceeded-text' : ''}>{row.schedule.start ? `${row.summary.exceeded}회` : '—'}</td><td>연차 {row.summary.annual}일<small>반차 {row.summary.half}회</small></td><td>{row.summary.missingDates.length ? <button type="button" className="attendance-count-link" onClick={() => selectEmployee(row)}>{row.summary.missingDates.length}건</button> : '—'}</td><td><button type="button" className={row.summary.pending ? 'attendance-count-link' : 'attendance-muted'} onClick={() => selectEmployee(row)}>{row.summary.pending ? `${row.summary.pending}건` : '없음'}</button></td><td><StatusPill tone={row.complete ? 'success' : row.summary.pending ? 'danger' : 'muted'}>{row.complete ? '검토 완료' : row.summary.pending ? '확인 필요' : '검토 전'}</StatusPill></td></tr>)}</tbody></table></div> : <div className="attendance-print-target"><header className="attendance-report-heading"><h2>{monthLabel(month)} 출근 기록</h2><p>{departmentId === 'all' ? '전체 부서' : directory.departmentName(departmentId)} · 출퇴근 기록·신청 반영 · {currentPage}/{pages} 페이지</p></header><div className="attendance-report-grid">{pageRows.map(row => <article key={row.member.id} className="attendance-report-card"><header><h3>{memberLabel(row.member.displayName)} <span>{row.schedule.start ? `${row.schedule.start} 출근` : '출근 기준 미설정'}</span></h3><small>{row.team}</small></header><AttendanceCalendar month={month} memberId={row.member.id} records={records} schedule={row.schedule} overrides={overrides} today={today} trackingStart={attendanceTrackingStart(row.member.hireDate, row.member.attendanceTrackedFrom)} /><dl><div><dt>출근 기록일수</dt><dd>{row.summary.records}일</dd></div><div><dt>평균 출근 시각</dt><dd>{formatTime(row.summary.average)}</dd></div><div><dt>기준 초과 / 정시 이후</dt><dd>{row.schedule.start ? `${row.summary.exceeded}회 / ${row.summary.after}회` : '미설정'}</dd></div><div><dt>가장 이른 / 늦은 출근</dt><dd>{formatTime(row.summary.earliest)} / {formatTime(row.summary.latest)}</dd></div><div><dt>연차 / 반차</dt><dd>{row.summary.annual}일 / {row.summary.half}회</dd></div></dl></article>)}</div></div>}
        {!unavailable && visible.length > 0 && view === 'summary' && <div className="px-4 pb-3"><AttendanceStripLegend /></div>}
        {!unavailable && visible.length > 0 && <nav className="attendance-pagination" aria-label="근태 페이지 이동"><span>{(currentPage - 1) * pageSize + 1}–{Math.min(currentPage * pageSize, visible.length)} / {visible.length}명</span><div><Button variant="outline" size="icon" aria-label="이전 직원 페이지" disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}><ChevronLeft size={14} /></Button><span>{currentPage} / {pages}</span><Button variant="outline" size="icon" aria-label="다음 직원 페이지" disabled={currentPage === pages} onClick={() => setPage(currentPage + 1)}><ChevronRight size={14} /></Button></div></nav>}
      </div>
      {selected && view === 'summary' && <aside className="attendance-detail" aria-label={`${memberLabel(selected.member.displayName)} 월별 근태 상세`}>
        <header><div><span>{selected.team} · {monthLabel(month)}</span><h2>{memberLabel(selected.member.displayName)}</h2></div><button type="button" aria-label="개인 달력 닫기" onClick={() => setSelectedId(null)}><X size={18} /></button></header>
        <div className="attendance-detail-body">
          <div className="attendance-schedule">{savedSettings ? <div><p className="text-sm">저장된 출근 기준 · {selected.schedule.start || '미설정'} · 초과 +{selected.schedule.grace}분</p><Button variant="outline" size="sm" className="mt-2" onClick={() => onEditStart?.(selected.member.id,month)}>출근시간 확인</Button></div> : <><label>출근 기준<Select aria-label="직원 출근 기준" value={selected.schedule.start} disabled={!canEdit} onChange={event => updateSchedule({ start: event.target.value })}><option value="">미설정</option>{[...startOptions, ...(selected.schedule.start && !startOptions.includes(selected.schedule.start) ? [selected.schedule.start] : [])].map(item => <option key={item} value={item}>{item}</option>)}</Select></label><label>초과 기준<Input type="number" aria-label="출근 초과 기준 분" min={0} max={60} value={selected.schedule.grace} disabled={!canEdit} onChange={event => updateSchedule({ grace: Math.max(0, Math.min(60, Number(event.target.value) || 0)) })} /></label></>}</div>
          <p className="attendance-detail-hint">토요일은 파란색, 일요일과 공휴일은 빨간색, 미기록 근무일은 주황색입니다. 정시 이후는 분홍색, 출근 기준 +{selected.schedule.grace}분 초과는 더 진한 빨간색입니다. 미래 날짜와 근태 집계 시작일 이전은 집계에서 제외합니다. 집계 시작일: {attendanceTrackingStart(selected.member.hireDate, selected.member.attendanceTrackedFrom)}.</p>
          <AttendanceCalendar month={month} memberId={selected.member.id} records={records} schedule={selected.schedule} overrides={overrides} today={today} trackingStart={attendanceTrackingStart(selected.member.hireDate, selected.member.attendanceTrackedFrom)} />
          <dl className="attendance-person-stats"><div><dt>평균 출근</dt><dd>{formatTime(selected.summary.average)}</dd></div><div><dt>가장 이른 출근</dt><dd>{formatTime(selected.summary.earliest)}</dd></div><div><dt>가장 늦은 출근</dt><dd>{formatTime(selected.summary.latest)}</dd></div><div><dt>예비군·공가 / 결근</dt><dd>{selected.summary.official}일 / {selected.summary.absent}일</dd></div></dl>
          {selected.summary.pendingDates.length > 0 && <div className="attendance-check-list" aria-label={`${memberLabel(selected.member.displayName)} 확인 필요 날짜`}>
            <strong className="text-xs">확인 필요 {selected.summary.pendingDates.length}건</strong>
            {selected.summary.pendingDates.map(date => <button key={date} type="button" onClick={() => onOpenCheck?.()} disabled={!onOpenCheck}><StatusPill tone={checkTone(date, selected)}>{checkLabel(date, selected)}</StatusPill><span>{Number(date.slice(5, 7))}/{Number(date.slice(8))}</span><span>{onOpenCheck ? '확인 필요 탭에서 보기 ›' : ''}</span></button>)}
          </div>}
          <div className="attendance-review-footer"><p>{selected.summary.scheduleMissing ? '출근 기준을 설정해 주세요.' : selected.summary.pending > 0 ? `확인할 항목이 ${selected.summary.pending}건 남아 있습니다.` : selected.summary.dueDays === 0 ? '아직 검토할 근무일이 없습니다.' : '입력한 월별 기록을 검토 완료로 표시할 수 있습니다.'}</p><Button size="sm" disabled={!canEdit || selected.summary.pending > 0 || selected.summary.dueDays === 0} variant={selected.complete ? 'outline' : 'default'} onClick={() => setReviews(current => ({ ...current, [`${month}:${selected.member.id}`]: !selected.complete }))}><Check size={14} />{selected.complete ? '검토 완료 해제' : '월 검토 완료'}</Button></div>
          {!canEdit && <p className="attendance-detail-hint">조회 화면입니다. 운영지원팀 화면에서는 입력·검토할 수 있습니다.</p>}
        </div>
      </aside>}
    </div>
  </OpsPanelFrame>
}
