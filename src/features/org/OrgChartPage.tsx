import { RosterChoiceSettings } from './RosterChoiceSettings'
import { WorkforceManagementPanel } from './WorkforceManagementPanel'
import { useWorkforceManagement } from '@/lib/company/workforce-management-context'
import { NewEmployeesPanel } from './NewEmployeesPanel'
import { WorkspaceFeedback, workspaceReadError } from '@/components/layout/WorkspaceFeedback'
import { operationWriteFeedback } from '@/features/operations-support/operation-feedback'
import { useRosterChoiceSettings } from './use-roster-choice-settings'
import { isRosterChoiceKey, rosterChoiceValues } from '@/lib/company/roster-choices'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  UserPlus,
  Users,
  Network,
  Search,
  Settings2,
  SlidersHorizontal,
  Pencil,
  CircleAlert,
  Check,
  ChevronDown,
  ChevronUp,
  X,
} from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input, Select } from '@/components/ui/input'
import { useRenderWatch } from '@/lib/diagnostics'
import { isPersonnelMember } from '@/lib/company/workforce-management'
import { useWorkspaceTabActivity } from '@/components/layout/workspace-tab-activity'
import { useEmployeeRoster } from '@/features/operations-support/use-employee-roster'
import { OVERTIME_ROSTER_EMPLOYEE_PARAM } from '@/features/operations-support/operations-support-sections'
import {
  canEditOrgAssignment,
  OPERATIONS_SUPPORT_DEPARTMENT,
} from '@/lib/company/capabilities'
import { useAuth } from '@/lib/supabase/auth'
import { useBasicWorkAccess } from '@/lib/supabase/basic-work-access'
import {
  emptyRoster,
  listRosterColumns,
  listRosterHeaderSettings,
  ROSTER_BASE_HEADERS,
  FIXED_OVERTIME_PLANS,
  type RosterHeaderSetting,
  listRosterColumnValues,
  ROSTER_FIELDS,
  saveEmployeeRosterField,
  saveRosterColumnValue,
  type EmployeeRoster,
  type RosterColumn,
  type RosterFieldKey,
  type RosterWriteFieldKey,
} from '@/lib/supabase/employee-roster'
import {
  deletePersonnelTitle,
  listDepartments,
  listOrgChartMembers,
  listEmployeeLoginEmails,
  listPersonnelTitles,
  renamePersonnelTitle,
  createPersonnelTitle,
  todayDateKey,
  updateOrgAssignment,
  type Department,
  type OrgChartMember,
  type PersonnelTitle,
  type PersonnelTitleKind,
} from '@/lib/supabase/profiles'
import { cn, emptyList, formatNumber } from '@/lib/utils'
import { RosterHeaderDialog } from './RosterHeaderDialog'
import { OrgDirectory } from './OrgDirectory'
import { departmentGroups, departmentLabels, type OrganizationDepartment } from '@/lib/company/department-organization'
import { HireDateScrollField } from './HireDateScrollField'

const TEAM_TONES = [
  'bg-[#f1e7d6] text-[#7a5a2b]',
  'bg-[#e1ece4] text-[#2f6b4f]',
  'bg-[#e3e7f2] text-[#3d4a78]',
  'bg-[#f3e1e0] text-[#9a3f3c]',
  'bg-[#ebe3f1] text-[#5d4a7a]',
  'bg-[#dfecee] text-[#2d6470]',
] as const
const UNASSIGNED_TONE = 'bg-muted text-muted-foreground'
type OrgView = 'chart' | 'members' | 'new' | 'titles' | 'workforce'
type TeamGroup = OrganizationDepartment & {
  id: string
  name: string
  tone: string
  members: OrgChartMember[]
}

function titleOrder(name: string | null, order: ReadonlyMap<string, number>) {
  const key = name?.trim()
  return key ? order.get(key) ?? 900 : 1000
}
function memberName(member: OrgChartMember) {
  return member.displayName?.trim() || '이름 없음'
}

function addCalendarMonths(date: string, months: number) {
  const [year, month, day] = date.split('-').map(Number)
  const next = new Date(year, month - 1 + months, day)
  if (next.getDate() !== day) next.setDate(0)
  const y = next.getFullYear()
  const m = String(next.getMonth() + 1).padStart(2, '0')
  const d = String(next.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function isProbation(hireDate: string | null, today: string) {
  if (!hireDate || hireDate > today) return false
  return today < addCalendarMonths(hireDate, 3)
}
type AssignmentSortKey = 'name' | 'department' | 'duty' | 'grade' | 'hire' | 'accruedAnnualLeave' | RosterWriteFieldKey | `column:${string}`

function isCustomColumnSortKey(key: AssignmentSortKey): key is `column:${string}` {
  return key.startsWith('column:')
}

function assignmentSortValue(
  member: OrgChartMember,
  key: AssignmentSortKey,
  departmentName: (departmentId: string | null) => string,
  roster: EmployeeRoster | undefined,
  custom = '',
) {
  if (isCustomColumnSortKey(key)) return custom
  if (key === 'name') return memberName(member)
  if (key === 'department') return member.departmentId ? departmentName(member.departmentId) : ''
  if (key === 'duty') return member.position?.trim() ?? ''
  if (key === 'grade') return member.jobGrade?.trim() ?? ''
  if (key === 'hire') return member.hireDate ?? ''
  if (key === 'accruedAnnualLeave') return roster?.accruedAnnualLeave == null ? '' : String(roster.accruedAnnualLeave)
  if (key === 'remainingAnnualLeave') return roster?.remainingAnnualLeave == null ? '' : String(roster.remainingAnnualLeave)
  if (key === 'inclusiveOvertimeHours') return roster?.inclusiveOvertimeHours == null ? '' : String(roster.inclusiveOvertimeHours)
  return roster?.[key]?.trim() ?? ''
}

function sortNumber(value: string) {
  const normalized = value.replaceAll(',', '').trim()
  if (!/^-?\d+(\.\d+)?$/.test(normalized)) return null
  const number = Number(normalized)
  return Number.isFinite(number) ? number : null
}

function compareAssignmentValue(left: string, right: string) {
  if (!left && !right) return 0
  if (!left) return 1
  if (!right) return -1
  const leftNumber = sortNumber(left)
  const rightNumber = sortNumber(right)
  if (leftNumber !== null && rightNumber !== null && leftNumber !== rightNumber) return leftNumber < rightNumber ? -1 : 1
  return left.localeCompare(right, 'ko', { numeric: true })
}

function compareMembers(
  left: OrgChartMember,
  right: OrgChartMember,
  dutyOrder: ReadonlyMap<string, number>,
  gradeOrder: ReadonlyMap<string, number>,
) {
  return (
    titleOrder(left.position, dutyOrder) -
      titleOrder(right.position, dutyOrder) ||
    titleOrder(left.jobGrade, gradeOrder) -
      titleOrder(right.jobGrade, gradeOrder) ||
    memberName(left).localeCompare(memberName(right), 'ko')
  )
}

export function OrgChartPage({
  mode = 'chart',
  showHeading = true,
}: {
  mode?: 'chart' | 'manage'
  showHeading?: boolean
} = {}) {
  useRenderWatch(mode === 'manage' ? 'OrgChartManage' : 'OrgChartPage')
  const { profile } = useAuth()
  const [searchParams, setSearchParams] = useSearchParams()
  const tabActive = useWorkspaceTabActivity()
  const queryClient = useQueryClient()
  const { access } = useBasicWorkAccess()
  const canEdit = mode === 'manage' && (canEditOrgAssignment(profile) || access?.domains.includes('operations') === true)
  const [view, setView] = useState<OrgView>(() => {
    const initial = searchParams.get('orgView')
    return mode !== 'manage' ? 'chart' : initial === 'new' || initial === 'titles' || initial === 'workforce' ? initial : 'members'
  })
  useEffect(() => {
    if (mode !== 'manage' || !tabActive) return
    const next = searchParams.get('orgView')
    setView(next === 'new' || next === 'titles' || next === 'workforce' ? next : 'members')
  }, [mode, tabActive, searchParams])
  function selectView(next: OrgView) {
    if (!tabActive) return
    setView(next)
    setSearchParams(previous => {
      const params = new URLSearchParams(previous)
      if (next === 'members') params.delete('orgView')
      else params.set('orgView', next)
      params.delete(OVERTIME_ROSTER_EMPLOYEE_PARAM)
      return params
    }, { replace: true })
  }
  const [search, setSearch] = useState('')
  const [departmentFilter, setDepartmentFilter] = useState('all')
  const [editingId, setEditingId] = useState<string | null>(null)
  const departmentsQuery = useQuery({
    queryKey: ['departments', 'active'],
    queryFn: () => listDepartments(true),
  })
  const membersQuery = useQuery({
    queryKey: ['orgChartMembers'],
    queryFn: () => listOrgChartMembers(),
  })
  const titlesQuery = useQuery({
    queryKey: ['personnelTitles'],
    queryFn: () => listPersonnelTitles(),
  })
  const departments = departmentsQuery.data ?? emptyList<Department>()
  const workforce = useWorkforceManagement()
  const sourceRows = membersQuery.data ?? emptyList<OrgChartMember>()
  const sourceMembers = useMemo(() => workforce ? sourceRows.map(workforce.decorate) : sourceRows, [sourceRows, workforce])
  const members = useMemo(() => mode === 'manage' ? workforce?.error ? emptyList<OrgChartMember>() : sourceMembers.filter(isPersonnelMember) : sourceMembers, [sourceMembers, mode, workforce?.error])
  const titles = titlesQuery.data ?? emptyList<PersonnelTitle>()

  useEffect(() => {
    if (departmentsQuery.error)
      console.warn('[org-chart] 부서 목록 조회 실패', departmentsQuery.error)
  }, [departmentsQuery.error])
  useEffect(() => {
    if (membersQuery.error)
      console.warn('[org-chart] 직원 목록 조회 실패', membersQuery.error)
  }, [membersQuery.error])
  useEffect(() => {
    if (titlesQuery.error)
      console.warn('[org-chart] 직책·직급 목록 조회 실패', titlesQuery.error)
  }, [titlesQuery.error])

  const departmentNames = useMemo(
    () => departmentLabels(departments),
    [departments],
  )
  const organizationGroups = useMemo(() => departmentGroups(departments), [departments])
  const displayDepartments = useMemo(() => departments.map(department => ({ ...department, name: departmentNames.get(department.id) ?? department.name })), [departments, departmentNames])
  const departmentName = (id: string | null) =>
    (id && departmentNames.get(id)) || '소속 없음'
  const duties = useMemo(
    () => titles.filter((t) => t.kind === 'duty'),
    [titles],
  )
  const grades = useMemo(
    () => titles.filter((t) => t.kind === 'grade'),
    [titles],
  )
  const dutyOrder = useMemo(
    () => new Map(duties.map((t) => [t.name, t.sortOrder])),
    [duties],
  )
  const gradeOrder = useMemo(
    () => new Map(grades.map((t) => [t.name, t.sortOrder])),
    [grades],
  )
  const { staffed, unsetMembers } = useMemo(() => {
    const activeIds = new Set(departments.map((dept) => dept.id))
    const byDepartment = new Map<string, OrgChartMember[]>()
    const unassigned: OrgChartMember[] = []
    const unset: OrgChartMember[] = []
    for (const member of members) {
      const hasDepartment =
        member.departmentId && activeIds.has(member.departmentId)
      if (hasDepartment && member.departmentId) {
        const list = byDepartment.get(member.departmentId) ?? []
        list.push(member)
        byDepartment.set(member.departmentId, list)
      } else unassigned.push(member)
      if (
        !hasDepartment ||
        (!member.position?.trim() && !member.jobGrade?.trim())
      )
        unset.push(member)
    }
    const teams: TeamGroup[] = departments.map((dept, index) => ({
      id: dept.id,
      name: dept.name,
      organizationGroup: dept.organizationGroup,
      organizationPart: dept.organizationPart,
      tone: TEAM_TONES[index % TEAM_TONES.length] ?? UNASSIGNED_TONE,
      members: (byDepartment.get(dept.id) ?? []).sort((a, b) =>
        compareMembers(a, b, dutyOrder, gradeOrder),
      ),
    }))
    const populated = teams.filter(
      (team) =>
        team.members.length > 0 ||
        mode === 'chart',
    )
    if (unassigned.length)
      populated.push({
        id: 'unassigned',
        name: '소속 없음',
        tone: UNASSIGNED_TONE,
        members: unassigned.sort((a, b) =>
          compareMembers(a, b, dutyOrder, gradeOrder),
        ),
      })
    return {
      staffed: populated,
      unsetMembers: unset,
    }
  }, [departments, members, dutyOrder, gradeOrder, mode])

  const needle = search.trim().toLocaleLowerCase('ko')
  const { visibleMembers } = useMemo(() => {
    const selectedGroup = organizationGroups.find(group => `group:${group.key}` === departmentFilter)
    const selectedParts = new Set(selectedGroup?.parts.map(part => part.record.id))
    const matches = (member: OrgChartMember, teamName: string) =>
      [memberName(member), member.position, member.jobGrade, teamName]
        .filter(Boolean)
        .join(' ')
        .toLocaleLowerCase('ko')
        .includes(needle)
    const filteredTeams = staffed
      .filter(
        (team) => departmentFilter === 'all' || departmentFilter === team.id || team.id === selectedGroup?.root?.id || selectedParts.has(team.id),
      )
      .map((team) => ({
        ...team,
        members: team.members.filter((member) => matches(member, `${departmentNames.get(team.id) ?? ''} ${team.name}`)),
      }))
      .filter((team) => {
        if (team.members.length > 0) return true
        if (
          mode !== 'chart' ||
          team.name.trim() !== OPERATIONS_SUPPORT_DEPARTMENT
        ) {
          return false
        }
        return !needle || team.name.toLocaleLowerCase('ko').includes(needle)
      })
    return {
      visibleTeams: filteredTeams,
      visibleMembers: filteredTeams
        .flatMap((team) => team.members)
        .sort((a, b) => compareMembers(a, b, dutyOrder, gradeOrder)),
    }
  }, [staffed, departmentFilter, departmentNames, organizationGroups, needle, dutyOrder, gradeOrder, mode])
  const editingMember =
    members.find((member) => member.id === editingId) ?? null
  const activeView = mode === 'chart' ? 'chart' : view
  const overtimeEmployee = activeView === 'members' ? searchParams.get(OVERTIME_ROSTER_EMPLOYEE_PARAM) : null
  const assignmentMembers = overtimeEmployee ? members.filter(member => member.id === overtimeEmployee) : visibleMembers
  const loading =
    departmentsQuery.isPending ||
    membersQuery.isPending ||
    titlesQuery.isPending || (mode === 'manage' && Boolean(workforce?.loading))
  const directoryError = departmentsQuery.error || membersQuery.error || (mode === 'manage' ? workforce?.error : null)
  const organizationReadError = (departmentsQuery.isLoadingError && departmentsQuery.error)
    || (membersQuery.isLoadingError && membersQuery.error) || (titlesQuery.isLoadingError && titlesQuery.error)
  function retryOrganization() {
    if (departmentsQuery.isLoadingError) void departmentsQuery.refetch()
    if (membersQuery.isLoadingError) void membersQuery.refetch()
    if (titlesQuery.isLoadingError) void titlesQuery.refetch()
  }
  const organizationFeedback = <WorkspaceFeedback
    loading={!organizationReadError && (departmentsQuery.isLoading || membersQuery.isLoading || titlesQuery.isLoading) && '조직도와 직원 목록을 불러오는 중…'}
    error={Boolean(organizationReadError) && workspaceReadError(organizationReadError, '조직도와 직원 정보를 불러오지 못했습니다.')}
    errorKey="organization-directory"
    onRetry={retryOrganization}
  />
  const hasFilter = Boolean(needle) || departmentFilter !== 'all'
  function clearOvertimeEmployee() {
    if (!tabActive) return
    setSearchParams(previous => {
      const params = new URLSearchParams(previous)
      params.delete(OVERTIME_ROSTER_EMPLOYEE_PARAM)
      return params
    }, { replace: true })
  }
  async function refreshAssignments() {
    setEditingId(null)
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['orgChartMembers'] }),
      queryClient.invalidateQueries({ queryKey: ['personnelTitles'] }),
    ])
  }

  if (mode === 'chart') {
    return (
      <>
      {organizationFeedback}
      <OrgDirectory
        teams={staffed}
        loading={loading}
        failed={Boolean(directoryError)}
        titlesFailed={Boolean(titlesQuery.error)}
        onRetry={() => {
          void departmentsQuery.refetch()
          void membersQuery.refetch()
        }}
        onRetryTitles={() => { void titlesQuery.refetch() }}
      />
      </>
    )
  }

  return (
    <div className="space-y-5">
      {view !== 'new' && organizationFeedback}
      {showHeading ? (
        <PageHeader
          title={mode === 'manage' ? '운영지원' : '조직도'}
          description={
            mode === 'manage'
              ? '운영지원팀의 직원 배치와 직책·직급을 관리합니다.'
              : 'E&J의 부서와 직원 배치를 한눈에 확인합니다.'
          }
        />
      ) : null}
      {mode === 'manage' ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <OrgStat
            icon={<Users className="size-4" />}
            label="전체 직원"
            value={
              loading || membersQuery.isError
                ? '—'
                : `${formatNumber(members.length)}명`
            }
            detail="재직 중인 직원"
          />
          <OrgStat
            icon={<Network className="size-4" />}
            label="직원이 있는 부서"
            value={
              loading || directoryError
                ? '—'
                : `${formatNumber(
                    staffed.filter((t) => t.id !== 'unassigned').length,
                  )}개`
            }
            detail={`전체 ${formatNumber(departments.length)}개 부서`}
          />
          <OrgStat
            icon={<SlidersHorizontal className="size-4" />}
            label="설정 확인"
            value={
              loading || directoryError
                ? '—'
                : `${formatNumber(unsetMembers.length)}명`
            }
            detail="소속 또는 직책·직급 확인"
            className="col-span-2 sm:col-span-1"
          />
        </div>
      ) : null}

      {mode === 'manage' ? (
        <nav
          aria-label="운영지원 보기 방식"
          className="flex flex-wrap gap-1 rounded-xl border border-border bg-muted/60 p-1"
        >
          {(
            [
              { id: 'members', label: '직원 배치', icon: Users },
              { id: 'new', label: '신규직원', icon: UserPlus },
              { id: 'titles', label: '드롭다운 설정', icon: Settings2 },
              { id: 'workforce', label: '본사 관리 대상', icon: Users },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={activeView === item.id}
              onClick={() => selectView(item.id)}
              className={cn(
                'flex min-h-10 items-center gap-2 rounded-lg px-4 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
                activeView === item.id
                  ? 'bg-card text-foreground shadow-sm'
                  : 'text-muted-foreground hover:bg-card/60 hover:text-foreground',
              )}
            >
              <item.icon className="size-4" />
              {item.label}
            </button>
          ))}
          <span className="ml-auto hidden items-center px-3 text-xs text-muted-foreground lg:flex">
            {activeView === 'new'
              ? '가입 승인과 신규직원의 입사 정보·서류를 확인합니다'
              : canEdit
              ? '배치와 직책·직급을 수정할 수 있습니다'
              : '조회만 할 수 있습니다'}
          </span>
        </nav>
      ) : null}

      {directoryError ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-danger/20 bg-danger/5 p-4 text-sm"
        >
          <span className="flex items-center gap-2 text-danger">
            <CircleAlert className="size-4" />
            조직 정보를 불러오지 못했습니다.
          </span>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              void departmentsQuery.refetch()
              void membersQuery.refetch()
            }}
          >
            다시 불러오기
          </Button>
        </div>
      ) : null}
      {titlesQuery.error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warning/30 bg-warning/5 p-4 text-sm"
        >
          <span>
            직책·직급 목록을 불러오지 못했습니다. 설정은 목록을 불러온 뒤 변경할
            수 있습니다.
          </span>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              void titlesQuery.refetch()
            }}
          >
            목록 다시 불러오기
          </Button>
        </div>
      ) : null}

      {mode === 'manage' && activeView === 'members' && !overtimeEmployee ? (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <div className="relative min-w-0 flex-1 sm:max-w-sm">
            <Search
              aria-hidden
              className="pointer-events-none absolute top-3 left-3 size-4 text-muted-foreground"
            />
            <Input
              aria-label="직원·부서 검색"
              placeholder="이름, 부서, 직책으로 검색"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              className="h-10 rounded-lg pl-10 pr-10"
            />
            {search ? (
              <button
                type="button"
                aria-label="검색어 지우기"
                onClick={() => setSearch('')}
                className="absolute top-2 right-2 rounded-md p-1 text-muted-foreground hover:bg-muted"
              >
                <X className="size-4" />
              </button>
            ) : null}
          </div>
          <Select
            aria-label="부서 필터"
            value={departmentFilter}
            onChange={(event) => setDepartmentFilter(event.target.value)}
            className="h-10 rounded-lg sm:w-48"
          >
            <option value="all">전체 부서</option>
            {organizationGroups.map(group => group.parts.length ? <optgroup key={group.key} label={group.name}>
              <option value={`group:${group.key}`}>{group.name} 전체</option>
              {group.root && <option value={group.root.id}>공통</option>}
              {group.parts.map(part => <option key={part.record.id} value={part.record.id}>{part.name}</option>)}
            </optgroup> : group.root && <option key={group.root.id} value={group.root.id}>{group.name}</option>)}
            {staffed.some((team) => team.id === 'unassigned') ? (
              <option value="unassigned">소속 없음</option>
            ) : null}
          </Select>
          <p
            aria-live="polite"
            className="text-xs text-muted-foreground sm:ml-auto"
          >
            {loading
              ? '불러오는 중…'
              : directoryError
              ? '조회를 다시 시도해 주세요'
              : `직원 ${formatNumber(visibleMembers.length)}명${
                  hasFilter ? ' 검색됨' : ''
                }`}
          </p>
        </div>
      ) : null}

      {activeView === 'members' ? (
        <div className="space-y-4">
          {overtimeEmployee && <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card px-4 py-2">
            <p role="status" className="text-sm">
              {!loading && !directoryError && assignmentMembers.length === 0 ? '직원 배치에서 해당 직원을 찾을 수 없습니다.'
                : !canEdit ? '약정 연장근로시간을 입력하려면 직원 배치 수정 권한이 필요합니다.'
                : '약정 연장근로시간(포괄임금) 입력'}
            </p>
            <Button type="button" size="sm" variant="outline" onClick={clearOvertimeEmployee}>전체 직원 보기</Button>
          </div>}
          {!overtimeEmployee && !loading && !directoryError ? (
            <AssignmentStatus
              members={unsetMembers}
              onEdit={
                canEdit && !titlesQuery.isError ? setEditingId : undefined
              }
            />
          ) : null}
          <MemberAssignmentTable
            loading={loading}
            members={directoryError ? [] : assignmentMembers}
            departments={departments}
            duties={duties}
            grades={grades}
            departmentName={departmentName}
            onSaved={refreshAssignments}
            canChange={canEdit && !directoryError && !titlesQuery.isError}
            filtered={hasFilter || Boolean(overtimeEmployee)}
            overtimeEmployee={overtimeEmployee}
          />
        </div>
      ) : activeView === 'workforce' ? (
        <WorkforceManagementPanel members={sourceMembers} departments={displayDepartments} canEdit={canEdit && membersQuery.isSuccess && departmentsQuery.isSuccess} />
      ) : activeView === 'new' ? (
        <NewEmployeesPanel
          departments={displayDepartments}
          duties={duties.map(title => title.name)}
          grades={grades.map(title => title.name)}
        />
      ) : (
        <section className="space-y-4">
          <div className="rounded-xl border border-border bg-card px-5 py-4 shadow-sm">
            <h2 className="text-base font-semibold">직책·직급과 드롭다운 관리</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              직책·직급과 은행명·근무지 등 직원 배치에서 선택할
              항목을 관리합니다.
            </p>
          </div>
          {!titlesQuery.isError ? (
            <div className="grid items-start gap-4 lg:grid-cols-2">
              <TitleCatalog
                kind="duty"
                title="직책"
                titles={duties}
                loading={titlesQuery.isPending}
                canEdit={canEditOrgAssignment(profile) && mode === 'manage' && !titlesQuery.isError}
                onChanged={refreshAssignments}
              />
              <TitleCatalog
                kind="grade"
                title="직급"
                titles={grades}
                loading={titlesQuery.isPending}
                canEdit={canEditOrgAssignment(profile) && mode === 'manage' && !titlesQuery.isError}
                onChanged={refreshAssignments}
              />
            </div>
          ) : null}
          <article className="rounded-xl border border-border bg-card p-4 shadow-sm"><h3 className="font-medium">고정OT 설계</h3><div className="my-3 flex flex-wrap gap-2">{FIXED_OVERTIME_PLANS.map(value=><Badge key={value} variant="outline">{value}</Badge>)}</div><p className="text-sm text-muted-foreground">현재 업무 기준인 유형 1·유형 2를 사용합니다. 직원별 약정 연장근로시간은 직원 배치에서 별도로 입력합니다.</p></article>
          <RosterChoiceSettings canEdit={canEdit} />
        </section>
      )}

      {canEdit && editingMember ? (
        <AssignmentEditor
          key={editingMember.id}
          member={editingMember}
          departments={departments}
          duties={duties}
          grades={grades}
          onClose={() => setEditingId(null)}
          onSaved={refreshAssignments}
        />
      ) : null}
    </div>
  )
}

function OrgStat({
  icon,
  label,
  value,
  detail,
  className,
}: {
  icon: ReactNode
  label: string
  value: string
  detail: string
  className?: string
}) {
  return (
    <div
      className={cn(
        'rounded-xl border border-border bg-card px-4 py-4 sm:px-5',
        className,
      )}
    >
      <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
        <span className="shrink-0">{icon}</span>
        <span className="break-keep">{label}</span>
      </div>
      <div className="mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <p className="text-2xl font-semibold tracking-tight tabular-nums">
          {value}
        </p>
        <p className="text-xs text-muted-foreground">{detail}</p>
      </div>
    </div>
  )
}

function AssignmentStatus({
  members,
  onEdit,
}: {
  members: OrgChartMember[]
  onEdit?: (id: string) => void
}) {
  return (
    <div
      className={cn(
        'rounded-xl border px-4 py-3',
        members.length
          ? 'border-warning/25 bg-warning/5'
          : 'border-success/15 bg-success/5',
      )}
    >
      <div className="flex items-center gap-2 text-sm font-medium">
        {members.length ? (
          <CircleAlert className="size-4 text-warning" />
        ) : (
          <Check className="size-4 text-success" />
        )}
        {members.length
          ? `배치 확인이 필요한 직원 ${formatNumber(members.length)}명`
          : '배치 확인이 필요한 직원이 없습니다'}
      </div>
      {members.length ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {members.map((member) => (
            <Button
              key={member.id}
              variant="outline"
              size="sm"
              disabled={!onEdit}
              onClick={() => onEdit?.(member.id)}
            >
              {memberName(member)}
              <Pencil className="size-3" />
            </Button>
          ))}
        </div>
      ) : null}
      <p className="mt-1 text-xs text-muted-foreground">
        소속 부서가 없거나 직책과 직급이 모두 비어 있는 직원을 확인합니다.
      </p>
    </div>
  )
}

function departmentChoices(
  departments: Department[],
  member: OrgChartMember,
  departmentName: (departmentId: string | null) => string,
) {
  const options = departments.map((dept) => ({
    value: dept.id,
    label: departmentName(dept.id),
  }))
  if (
    member.departmentId &&
    !options.some((option) => option.value === member.departmentId)
  ) {
    return [
      {
        value: member.departmentId,
        label: departmentName(member.departmentId),
      },
      ...options,
    ]
  }
  return options
}

function titleChoices(titles: PersonnelTitle[], current: string | null) {
  return optionsWithCurrent(titles, current?.trim() ?? '').map((name) => ({
    value: name,
    label: name,
  }))
}

function MemberAssignmentTable({
  loading,
  members,
  departments,
  duties,
  grades,
  departmentName,
  onSaved,
  canChange,
  filtered,
  overtimeEmployee,
}: {
  loading: boolean
  members: OrgChartMember[]
  departments: Department[]
  duties: PersonnelTitle[]
  grades: PersonnelTitle[]
  departmentName: (departmentId: string | null) => string
  onSaved: () => Promise<void>
  canChange: boolean
  filtered: boolean
  overtimeEmployee?: string | null
}) {
  const { profile } = useAuth()
  const queryClient = useQueryClient()
  const [error, setError] = useState<string | null>(null)
  const [sort, setSort] = useState<{ key: AssignmentSortKey; direction: 'asc' | 'desc' } | null>(null)
  const [headersOpen, setHeadersOpen] = useState(false)
  const active = useWorkspaceTabActivity()
  const rosterSnapshot = useEmployeeRoster(canChange)
  const rosterQuery = { ...rosterSnapshot, data: rosterSnapshot.data?.rosters }
  const loginEmailsQuery = useQuery({
    queryKey: ['employee-login-emails', profile?.id],
    queryFn: listEmployeeLoginEmails,
    enabled: canChange,
    refetchInterval: canChange && active ? 30_000 : false,
  })
  const loginEmails = useMemo(() => new Map(loginEmailsQuery.data?.map(row => [row.id, row.email])), [loginEmailsQuery.data])
  const rosters = useMemo(() => {
    const map = new Map<string, EmployeeRoster>()
    for (const row of rosterQuery.data ?? emptyList<EmployeeRoster>()) {
      map.set(row.profileId, row)
    }
    return map
  }, [rosterQuery.data])
  const columnQuery = useQuery({
    queryKey: ['employee-roster-columns'],
    queryFn: listRosterColumns,
    enabled: canChange,
  })
  const columnValueQuery = useQuery({
    queryKey: ['employee-roster-column-values'],
    queryFn: listRosterColumnValues,
    enabled: canChange,
  })
  const choiceSettingsQuery=useRosterChoiceSettings(canChange)
  const choiceSettings=useMemo(()=>new Map(choiceSettingsQuery.data?.settings.map(row=>[row.key,row.options])),[choiceSettingsQuery.data])
  const allExtraColumns = columnQuery.data ?? emptyList<RosterColumn>()
  const headerSettingsQuery = useQuery({ queryKey: ['employee-roster-header-settings'], queryFn: listRosterHeaderSettings, enabled: profile?.status === 'active', retry: false })
  const headerSettings = headerSettingsQuery.data?.settings ?? emptyList<RosterHeaderSetting>()
  const headerSettingsMap = useMemo(() => new Map(headerSettings.map(setting => [setting.key, setting])), [headerSettings])
  const showHeader = (key: string) => (key === 'inclusiveOvertimeHours' && Boolean(overtimeEmployee)) || !headerSettingsMap.get(key)?.hidden
  const headerLabel = (key: string, fallback: string) => headerSettingsMap.get(key)?.label ?? fallback
  const extraColumns = allExtraColumns.filter(column => showHeader(`column:${column.id}`))
  const visibleRosterFields = ROSTER_FIELDS.filter(field => showHeader(field.key))
  const columnValues = useMemo(() => {
    const map = new Map<string, string>()
    for (const row of columnValueQuery.data ?? emptyList<{ columnId: string; profileId: string; value: string }>()) {
      map.set(`${row.columnId}:${row.profileId}`, row.value)
    }
    return map
  }, [columnValueQuery.data])
  const columnCount = Math.max(1, ROSTER_BASE_HEADERS.filter(header => (canChange || ['name','department','duty','grade','hire'].includes(header.key)) && showHeader(header.key)).length + (canChange ? extraColumns.length : 0))
  const anyHeaderVisible = ROSTER_BASE_HEADERS.some(header => (canChange || ['name','department','duty','grade','hire'].includes(header.key)) && showHeader(header.key)) || (canChange && extraColumns.length > 0)
  const sortedMembers = useMemo(() => {
    if (!sort) return members
    const direction = sort.direction === 'asc' ? 1 : -1
    const custom = (memberId: string) => sort.key.startsWith('column:') ? columnValues.get(`${sort.key.slice('column:'.length)}:${memberId}`) ?? '' : ''
    return [...members].sort((left, right) => {
      const leftValue = assignmentSortValue(left, sort.key, departmentName, rosters.get(left.id), custom(left.id))
      const rightValue = assignmentSortValue(right, sort.key, departmentName, rosters.get(right.id), custom(right.id))
      if (!leftValue || !rightValue) return !leftValue && !rightValue ? 0 : leftValue ? -1 : 1
      return direction * compareAssignmentValue(leftValue, rightValue)
    })
  }, [columnValues, departmentName, members, rosters, sort])

  function toggleSort(key: AssignmentSortKey) {
    setSort((current) => current?.key === key && current.direction === 'asc'
      ? { key, direction: 'desc' }
      : { key, direction: 'asc' })
  }

  const mutation = useMutation({
    mutationFn: (input: {
      memberId: string
      departmentId: string | null
      position: string | null
      jobGrade: string | null
      hireDate: string | null
    }) =>
      updateOrgAssignment(input.memberId, {
        departmentId: input.departmentId,
        position: input.position,
        jobGrade: input.jobGrade,
        hireDate: input.hireDate,
      }),
    onSuccess: async () => {
      setError(null)
      await onSaved()
    },
    onError: (err) => {
      console.warn('[org-chart] 직원 배치 저장 실패', err)
      setError(err instanceof Error ? err.message : '저장하지 못했습니다.')
    },
  })

  const rosterMutation = useMutation({
    mutationFn: (input: {
      profileId: string
      field: RosterWriteFieldKey
      value: string
    }) => saveEmployeeRosterField(input.profileId, input.field, input.value),
    onSuccess: async (_result, input) => {
      setError(null)
      await queryClient.invalidateQueries({ queryKey: ['employee-roster'] })
      if (input.field === 'inclusiveOvertimeHours') await queryClient.invalidateQueries({ queryKey: ['employee-roster-overtime'] })
      if (input.field === 'remainingAnnualLeave') await Promise.all(['my-attendance-basis', 'my-extra-leave', 'employee-extra-leave', 'employee-leave-advances', 'leave-notice-management'].map(key => queryClient.invalidateQueries({ queryKey: [key] })))
    },
    onError: (err) => {
      console.warn('[org-chart] 근로자 명부 저장 실패', err)
      setError(err instanceof Error ? err.message : '명부를 저장하지 못했습니다.')
    },
  })
  const columnValueMutation = useMutation({
    mutationFn: (input: { profileId: string; columnId: string; value: string }) => saveRosterColumnValue(input.profileId, input.columnId, input.value),
    onSuccess: async () => {
      setError(null)
      await queryClient.invalidateQueries({ queryKey: ['employee-roster-column-values'] })
    },
    onError: (err) => {
      console.warn('[org-chart] 추가 헤더 값 저장 실패', err)
      setError(err instanceof Error ? err.message : '헤더 값을 저장하지 못했습니다.')
    },
  })

  function commit(
    member: OrgChartMember,
    field: 'department' | 'duty' | 'grade' | 'hire',
    value: string,
  ) {
    const departmentId = member.departmentId ?? ''
    const position = member.position?.trim() ?? ''
    const jobGrade = member.jobGrade?.trim() ?? ''
    const hireDate = member.hireDate ?? ''
    const nextDepartment = field === 'department' ? value : departmentId
    const nextPosition = field === 'duty' ? value : position
    const nextGrade = field === 'grade' ? value : jobGrade
    const nextHire = field === 'hire' ? value : hireDate
    if (
      nextDepartment === departmentId &&
      nextPosition === position &&
      nextGrade === jobGrade &&
      nextHire === hireDate
    ) {
      return
    }
    setError(null)
    mutation.mutate({
      memberId: member.id,
      departmentId: nextDepartment || null,
      position: nextPosition || null,
      jobGrade: nextGrade || null,
      hireDate: nextHire || null,
    })
  }

  return (
    <article className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
      <div className="px-5 pt-5">
        <h2 className="flex items-center gap-2 text-base font-semibold">
          직원 배치
          <span className="rounded-md bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
            {members.length}명
          </span>
        </h2>
        <p className="mt-1 text-xs text-muted-foreground">
          부서·직책·직급·입사일과 명부 항목을 바꾸면 바로 저장됩니다. 입사일이
          없는 직원은 비워 두면 됩니다.
        </p>
        {canChange&&choiceSettingsQuery.isError&&<p role="alert" className="my-2 text-sm text-danger">선택 목록을 불러오지 못했습니다. 드롭다운 설정에서 다시 확인해 주세요.</p>}
        {canChange ? <Button type="button" size="sm" variant="outline" className="mt-3" onClick={() => setHeadersOpen(true)}><Settings2 className="size-4" />헤더 관리</Button> : null}
        {canChange && headersOpen ? <RosterHeaderDialog columns={allExtraColumns} settings={headerSettings} settingsReady={headerSettingsQuery.data?.ready ?? false} settingsLoading={headerSettingsQuery.isPending} loading={columnQuery.isPending} failed={columnQuery.isError || headerSettingsQuery.isError} onClose={() => setHeadersOpen(false)} onRemoved={() => setSort(null)} onRetry={() => { void columnQuery.refetch(); void headerSettingsQuery.refetch() }} /> : null}
        {columnQuery.isError ? <p className="mt-2 text-sm text-danger">추가 헤더를 불러오지 못했습니다.</p> : null}
        {rosterQuery.isError ? (
          <p className="mt-2 text-sm text-danger">
            근로자 명부를 불러오지 못했습니다.
          </p>
        ) : null}
        {error ? <p className="mt-2 text-sm text-danger">{error}</p> : null}
      </div>
      <div className="mt-3 max-h-[min(36rem,calc(100dvh-32rem))] overflow-auto">
        <table className="w-max min-w-full text-left text-sm [&_td+td]:border-l [&_td+td]:border-border/70 [&_th+th]:border-l [&_th+th]:border-primary-foreground/30">
          <thead className="sticky top-0 z-20 border-y border-border bg-primary text-xs text-primary-foreground">
            <tr>
              <AssignmentSortHeader hidden={!showHeader('name')} label={headerLabel('name', '이름')} column="name" sort={sort} onSort={toggleSort} />
              <AssignmentSortHeader hidden={!showHeader('department')} label={headerLabel('department', '부서')} column="department" sort={sort} onSort={toggleSort} />
              <AssignmentSortHeader hidden={!showHeader('duty')} label={headerLabel('duty', '직책')} column="duty" sort={sort} onSort={toggleSort} />
              <AssignmentSortHeader hidden={!showHeader('grade')} label={headerLabel('grade', '직급')} column="grade" sort={sort} onSort={toggleSort} />
              <AssignmentSortHeader hidden={!showHeader('hire')} label={headerLabel('hire', '입사일')} column="hire" sort={sort} onSort={toggleSort} />
              {canChange ? <AssignmentSortHeader hidden={!showHeader('fixedOvertimePlan')} label={headerLabel('fixedOvertimePlan', '고정OT 설계')} column="fixedOvertimePlan" sort={sort} onSort={toggleSort} hint="고정OT 설계 유형을 선택합니다. 약정 연장근로시간은 오른쪽에서 별도로 관리합니다." /> : null}
              {canChange ? <AssignmentSortHeader hidden={!showHeader('inclusiveOvertimeHours')} label={headerLabel('inclusiveOvertimeHours', '약정 연장근로시간(포괄임금)')} column="inclusiveOvertimeHours" sort={sort} onSort={toggleSort} hint="포괄임금에 포함된 월 연장근로시간입니다. 비우면 미등록이며, 추가 근무가 이 시간을 넘으면 추가수당 대상입니다." /> : null}
              {canChange ? <AssignmentSortHeader hidden={!showHeader('accruedAnnualLeave')} label={headerLabel('accruedAnnualLeave', '발생일수')} column="accruedAnnualLeave" sort={sort} onSort={toggleSort} hint="해당 연차 기간의 발생일수입니다. 남은 연차에는 사용 내역과 조정값이 반영됩니다." /> : null}
              {canChange && showHeader('additionalAnnualLeave') ? <th className="whitespace-nowrap px-4 py-2.5 font-medium" title="사용 기한이 남은 추가 연차의 미사용 일수입니다. 연차관리에서 추가·수정·삭제합니다.">{headerLabel('additionalAnnualLeave', '추가 연차')}</th> : null}
              {canChange ? <AssignmentSortHeader hidden={!showHeader('remainingAnnualLeave')} label={headerLabel('remainingAnnualLeave', '남은 연차')} column="remainingAnnualLeave" sort={sort} onSort={toggleSort} hint="등록된 잔여 일수입니다. 새 연차·반차·반반차 등록 시 자동 차감되며, 직접 수정하면 잔여 일수를 보정합니다." /> : null}
              {canChange
                ? visibleRosterFields.map((field) => (
                    <AssignmentSortHeader key={field.key} label={headerLabel(field.key, field.label)} column={field.key} sort={sort} onSort={toggleSort} />
                  ))
                : null}
              {canChange && showHeader('loginEmail') ? <th className="whitespace-nowrap px-4 py-2.5 font-medium">{headerLabel('loginEmail', '로그인 아이디(구글)')}</th> : null}
              {canChange ? extraColumns.map((column) => (
                <AssignmentSortHeader key={column.id} label={headerLabel(`column:${column.id}`, column.label)} column={`column:${column.id}`} sort={sort} onSort={toggleSort} hint={column.kind === 'money' ? '금액입니다. 숫자는 천 단위 쉼표로 보입니다.' : column.kind === 'number' ? '숫자만 입력합니다.' : '텍스트를 입력합니다.'} />
              )) : null}
            </tr>
          </thead>
          <tbody>
            {!anyHeaderVisible ? <tr><td colSpan={columnCount} className="px-4 py-8 text-center text-muted-foreground">표시할 헤더가 없습니다. 헤더 관리에서 복원할 수 있습니다.</td></tr> : loading ? (
              <tr>
                <td
                  colSpan={columnCount}
                  className="px-4 py-8 text-center text-muted-foreground"
                >
                  불러오는 중...
                </td>
              </tr>
            ) : members.length === 0 ? (
              <tr>
                <td
                  colSpan={columnCount}
                  className="px-4 py-8 text-center text-muted-foreground"
                >
                  {filtered
                    ? '검색 조건에 맞는 직원이 없습니다.'
                    : '표시할 직원이 없습니다.'}
                </td>
              </tr>
            ) : (
              sortedMembers.map((member) => (
                <tr
                  key={member.id}
                  className="border-b border-border/70 transition-colors last:border-0 hover:bg-muted/25"
                >
                  <td hidden={!showHeader('name')} className="sticky left-0 z-10 whitespace-nowrap border-r border-border bg-card px-4 py-3 font-medium">
                    <span className="flex items-center gap-2 whitespace-nowrap">
                      {memberName(member)}
                      {isProbation(member.hireDate, todayDateKey()) ? (
                        <Badge variant="warning">수습</Badge>
                      ) : null}
                    </span>
                  </td>
                  <td hidden={!showHeader('department')} className="whitespace-nowrap px-4 py-2">
                    <AssignmentSelect
                      label={`${memberName(member)} 부서`}
                      value={member.departmentId ?? ''}
                      disabled={mutation.isPending || !canChange}
                      options={departmentChoices(
                        departments,
                        member,
                        departmentName,
                      )}
                      onChange={(value) => commit(member, 'department', value)}
                    />
                  </td>
                  <td hidden={!showHeader('duty')} className="whitespace-nowrap px-4 py-2">
                    <AssignmentSelect
                      label={`${memberName(member)} 직책`}
                      value={member.position?.trim() ?? ''}
                      disabled={mutation.isPending || !canChange}
                      options={titleChoices(duties, member.position)}
                      onChange={(value) => commit(member, 'duty', value)}
                    />
                  </td>
                  <td hidden={!showHeader('grade')} className="whitespace-nowrap px-4 py-2">
                    <AssignmentSelect
                      label={`${memberName(member)} 직급`}
                      value={member.jobGrade?.trim() ?? ''}
                      disabled={mutation.isPending || !canChange}
                      options={titleChoices(grades, member.jobGrade)}
                      onChange={(value) => commit(member, 'grade', value)}
                    />
                  </td>
                  <td hidden={!showHeader('hire')} className="whitespace-nowrap px-4 py-2">
                    <HireDateScrollField
                      label={`${memberName(member)} 입사일`}
                      value={member.hireDate ?? ''}
                      min="1950-01-01"
                      max={todayDateKey()}
                      disabled={mutation.isPending || !canChange}
                      className={cn('w-40', !member.hireDate && 'border-warning bg-warning/10 font-medium text-warning')}
                      onChange={(value) => commit(member, 'hire', value)}
                    />
                  </td>
                  {canChange && showHeader('fixedOvertimePlan') ? <td className="whitespace-nowrap px-4 py-2" aria-label={`${memberName(member)} 고정OT 설계`}>
                    {rosterQuery.isPending ? '불러오는 중…' : rosterQuery.isError ? '조회 실패' : <AssignmentSelect
                      label={`${memberName(member)} 고정OT 설계 선택`} value={rosters.get(member.id)?.fixedOvertimePlan ?? ''}
                      disabled={rosterMutation.isPending} options={FIXED_OVERTIME_PLANS.map(value => ({ value, label: value }))}
                      onChange={value => {
                        if (value === (rosters.get(member.id)?.fixedOvertimePlan ?? '')) return
                        setError(null)
                        rosterMutation.mutate({ profileId: member.id, field: 'fixedOvertimePlan', value })
                      }} />}
                  </td> : null}
                  {canChange && showHeader('inclusiveOvertimeHours') ? <td className="whitespace-nowrap px-4 py-2 text-right tabular-nums" aria-label={`${memberName(member)} 약정 연장근로시간`}>
                    {rosterQuery.isPending ? '불러오는 중…' : rosterQuery.isError ? '조회 실패' : <div className="flex items-center justify-end gap-1">
                      <RosterField label={`${memberName(member)} 약정 연장근로시간 입력`} value={String(rosters.get(member.id)?.inclusiveOvertimeHours ?? '')}
                        maxLength={10} className="w-24 text-right tabular-nums" type="number" disabled={rosterMutation.isPending}
                        focusOnOpen={active && overtimeEmployee === member.id}
                        onCommit={value => {
                          const current=rosters.get(member.id)?.inclusiveOvertimeHours ?? null
                          if ((value.trim() === '' && current === null) || (value.trim() !== '' && Number(value) === current)) return
                          setError(null)
                          rosterMutation.mutate({profileId:member.id,field:'inclusiveOvertimeHours',value})
                        }} />
                      <span className="text-xs text-muted-foreground">시간</span>
                    </div>}
                  </td> : null}
                  {canChange && showHeader('accruedAnnualLeave') ? <td className="whitespace-nowrap px-4 py-2 text-right tabular-nums" aria-label={`${memberName(member)} 발생일수`}>
                    {rosterQuery.isPending ? '불러오는 중…' : rosterQuery.isError ? '조회 실패' : rosters.has(member.id) && rosters.get(member.id)?.accruedAnnualLeave === undefined
                      ? <span className="text-xs text-muted-foreground">조회 대기</span>
                      : <span className={rosters.get(member.id)?.accruedAnnualLeave == null ? 'rounded bg-warning/15 px-3 py-1 text-warning' : ''}>{rosters.get(member.id)?.accruedAnnualLeave == null ? '미등록' : `${rosters.get(member.id)?.accruedAnnualLeave}일`}</span>}
                  </td> : null}
                  {canChange && showHeader('additionalAnnualLeave') ? <td className="whitespace-nowrap px-4 py-2 text-right tabular-nums" aria-label={`${memberName(member)} 추가 연차`} title="사용 기한이 남은 추가 연차의 미사용 일수입니다.">{rosterQuery.isError ? '조회 실패' : rosters.get(member.id)?.additionalAnnualLeave === undefined ? '조회 대기' : `${rosters.get(member.id)?.additionalAnnualLeave}일`}</td> : null}
                  {canChange && showHeader('remainingAnnualLeave') ? <td className="whitespace-nowrap px-4 py-2 text-right tabular-nums" aria-label={`${memberName(member)} 남은 연차`}>
                    {rosterQuery.isPending ? '불러오는 중…' : rosterQuery.isError ? '조회 실패' : <div className="flex items-center justify-end gap-1">
                      <RosterField label={`${memberName(member)} 남은 연차 입력`} value={String(rosters.get(member.id)?.remainingAnnualLeave ?? '')}
                        maxLength={10} className="w-24 text-right tabular-nums" type="number" disabled={rosterMutation.isPending}
                        onCommit={value => {
                          const current=rosters.get(member.id)?.remainingAnnualLeave ?? null
                          if ((value.trim() === '' && current === null) || (value.trim() !== '' && Number(value) === current)) return
                          setError(null)
                          rosterMutation.mutate({profileId:member.id,field:'remainingAnnualLeave',value})
                        }} />
                      <span className="text-xs text-muted-foreground">일</span>
                    </div>}
                  </td> : null}
                  {canChange
                    ? visibleRosterFields.map((field) => {
                        const roster = rosters.get(member.id) ?? emptyRoster(member.id)
                        return (
                          <td key={field.key} className="whitespace-nowrap px-4 py-2">
                            {isRosterChoiceKey(field.key) && choiceSettingsQuery.data?.ready ? <AssignmentSelect
                              label={`${memberName(member)} ${headerLabel(field.key,field.label)}`}
                              value={roster[field.key]}
                              disabled={rosterQuery.isLoading||rosterMutation.isPending||choiceSettingsQuery.isError}
                              options={rosterChoiceValues(choiceSettings.get(field.key)??[],roster[field.key]).map(value=>({value,label:value}))}
                              onChange={value=>{if(value!==roster[field.key]){setError(null);rosterMutation.mutate({profileId:member.id,field:field.key,value})}}}
                            /> : <RosterField
                              label={`${memberName(member)} ${field.label}`}
                              value={roster[field.key]}
                              maxLength={field.max}
                              className={field.width}
                              type={field.key === 'resignedOn' ? 'date' : 'text'}
                              money={MONEY_ROSTER_FIELDS.has(field.key)}
                              disabled={rosterQuery.isLoading||(isRosterChoiceKey(field.key)&&choiceSettingsQuery.isError)}
                              onCommit={(value) => {
                                if (value === roster[field.key]) return
                                setError(null)
                                rosterMutation.mutate({
                                  profileId: member.id,
                                  field: field.key,
                                  value,
                                })
                              }}
                            />}
                          </td>
                        )
                      })
                    : null}
                  {canChange && showHeader('loginEmail') ? <td className="whitespace-nowrap px-4 py-2" aria-label={`${memberName(member)} 로그인 아이디`}>
                    {loginEmailsQuery.isPending ? '불러오는 중…' : loginEmailsQuery.isError ? <Button size="sm" variant="outline" onClick={() => void loginEmailsQuery.refetch()}>다시 조회</Button> : loginEmails.get(member.id) || <span className="text-muted-foreground">조회 불가</span>}
                  </td> : null}
                  {canChange ? extraColumns.map((column) => {
                    const current = columnValues.get(`${column.id}:${member.id}`) ?? ''
                    return (
                      <td key={column.id} className="whitespace-nowrap px-4 py-2">
                        <RosterField
                          label={`${memberName(member)} ${headerLabel(`column:${column.id}`, column.label)}`}
                          value={current}
                          maxLength={column.kind === 'text' ? 200 : 12}
                          className="min-w-28"
                          type="text"
                          money={column.kind === 'money'}
                          numeric={column.kind === 'number'}
                          disabled={columnValueQuery.isLoading || columnValueMutation.isPending}
                          onCommit={(value) => {
                            if (value === current) return
                            setError(null)
                            columnValueMutation.mutate({ profileId: member.id, columnId: column.id, value })
                          }}
                        />
                      </td>
                    )
                  }) : null}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </article>
  )
}

function AssignmentSortHeader({
  label,
  column,
  sort,
  onSort,
  hint,
  hidden = false,
}: {
  label: string
  column: AssignmentSortKey
  sort: { key: AssignmentSortKey; direction: 'asc' | 'desc' } | null
  onSort: (key: AssignmentSortKey) => void
  hint?: string
  hidden?: boolean
}) {
  const active = sort?.key === column
  const next = active && sort.direction === 'asc' ? '내림차순' : '오름차순'
  return (
    <th hidden={hidden}
      aria-sort={active ? (sort.direction === 'asc' ? 'ascending' : 'descending') : 'none'}
      className={cn('p-0 font-medium', column === 'name' && 'sticky left-0 z-10 border-r border-primary-foreground/20 bg-primary')}
    >
      <div className="flex w-full items-stretch">
      <button
        type="button"
        className="flex min-w-0 flex-1 items-center justify-center gap-1 whitespace-nowrap px-4 py-2.5 hover:bg-white/10"
        title={hint ? `${hint} ${label} ${next}.` : `${label} ${next}`}
        onClick={() => onSort(column)}
      >
        <span>{label}</span>
        {active ? (
          sort.direction === 'asc'
            ? <ChevronUp className="size-3.5 shrink-0" aria-hidden />
            : <ChevronDown className="size-3.5 shrink-0" aria-hidden />
        ) : (
          <ChevronUp className="size-3.5 shrink-0 opacity-40" aria-hidden />
        )}
      </button>
      </div>
    </th>
  )
}

const MONEY_ROSTER_FIELDS = new Set<RosterFieldKey>(['annualSalary', 'monthlyWage', 'mealAllowance', 'carAllowance', 'childcareAllowance', 'dutyAllowance'])

function moneyDigits(value: string, maxDigits: number) {
  return value.replaceAll(/[^\d]/g, '').replace(/^0+(?=\d)/, '').slice(0, maxDigits)
}

function formatMoney(value: string, maxDigits: number) {
  const digits = moneyDigits(value, maxDigits)
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

function plainNumber(value: string, maxDigits: number) {
  const cleaned = value.replaceAll(/[^\d.]/g, '')
  const dot = cleaned.indexOf('.')
  const whole = (dot < 0 ? cleaned : cleaned.slice(0, dot)).replace(/^0+(?=\d)/, '').slice(0, maxDigits)
  const fraction = dot < 0 ? '' : cleaned.slice(dot + 1).replaceAll('.', '').slice(0, 2)
  if (dot < 0) return whole
  return `${whole || '0'}.${fraction}`
}

function emptyRosterWidth(widthClass: string) {
  const size = /^min-w-(\d+)$/.exec(widthClass)
  if (!size) return undefined
  const rem = `max(${Number(size[1]) / 8}rem, 5.5rem)`
  return { width: rem, minWidth: rem, maxWidth: rem }
}

function RosterField({
  label,
  value,
  maxLength,
  className,
  type,
  money = false,
  numeric = false,
  disabled,
  focusOnOpen = false,
  onCommit,
}: {
  label: string
  value: string
  maxLength: number
  className: string
  type: 'text' | 'date' | 'number'
  money?: boolean
  numeric?: boolean
  disabled: boolean
  focusOnOpen?: boolean
  onCommit: (value: string) => void
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const didFocus = useRef(false)
  const [text, setText] = useState(() => money ? formatMoney(value, maxLength) : numeric ? plainNumber(value, maxLength) : value)
  const [pickingDate, setPickingDate] = useState(false)
  useEffect(() => {
    setText(money ? formatMoney(value, maxLength) : numeric ? plainNumber(value, maxLength) : value)
  }, [maxLength, money, numeric, value])
  useEffect(() => {
    if (!pickingDate || inputRef.current?.type !== 'date') return
    inputRef.current.showPicker?.()
  }, [pickingDate])
  useEffect(() => {
    if (!focusOnOpen) { didFocus.current = false; return }
    if (didFocus.current || disabled || !inputRef.current) return
    didFocus.current = true
    inputRef.current.focus({ preventScroll: true })
    inputRef.current.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [focusOnOpen, disabled])
  const filled = text.trim().length > 0
  const dateActive = type === 'date' && (filled || pickingDate)
  const contentWidth = money && filled
    ? `${text.length + 3}ch`
    : type === 'text' && filled ? `${[...text].length + 2}em` : undefined
  const emptyWidth = filled || dateActive ? undefined : emptyRosterWidth(className)
  return (
    <Input
      ref={inputRef}
      aria-label={label}
      type={type === 'date' ? (dateActive ? 'date' : 'text') : type}
      step={type === 'number' ? '0.01' : undefined}
      min={type === 'number' ? '-99999.99' : undefined}
      max={type === 'number' ? '99999.99' : undefined}
      inputMode={money || numeric ? 'decimal' : undefined}
      placeholder="미등록"
      value={text}
      maxLength={money || numeric ? undefined : maxLength}
      disabled={disabled}
      style={filled ? (contentWidth ? { width: contentWidth } : undefined) : emptyWidth}
      className={cn('h-8 w-auto shrink-0', (filled || dateActive) && className, (money || numeric) && 'text-right tabular-nums', !filled && 'border-warning bg-warning/10 font-medium text-warning')}
      onFocus={() => { if (type === 'date' && !filled) setPickingDate(true) }}
      onChange={(event) => {
        if (numeric && !money) { setText(plainNumber(event.target.value, maxLength)); return }
        if (!money) { setText(event.target.value); return }
        const raw = event.target.value
        const caret = event.target.selectionStart ?? raw.length
        const digitsBefore = moneyDigits(raw.slice(0, caret), maxLength).length
        const formatted = formatMoney(raw, maxLength)
        setText(formatted)
        requestAnimationFrame(() => {
          const input = inputRef.current
          if (!input) return
          let seen = 0
          let next = formatted.length
          for (let index = 0; index < formatted.length; index += 1) {
            if (/\d/.test(formatted[index] ?? '')) seen += 1
            if (seen >= digitsBefore) { next = index + 1; break }
          }
          input.setSelectionRange(next, next)
        })
      }}
      onBlur={(event) => {
        if (type === 'date' && !event.currentTarget.value) setPickingDate(false)
        if (!event.currentTarget.validity.valid) { event.currentTarget.reportValidity(); return }
        if (money) {
          const digits = moneyDigits(text, maxLength)
          setText(formatMoney(digits, maxLength))
          onCommit(digits)
          return
        }
        if (numeric) {
          const next = plainNumber(text, maxLength)
          setText(next)
          onCommit(next)
          return
        }
        const next = type === 'date' ? text : text.trim()
        if (next !== text) setText(next)
        onCommit(next)
      }}
    />
  )
}

function AssignmentSelect({
  label,
  value,
  disabled,
  options,
  onChange,
}: {
  label: string
  value: string
  disabled: boolean
  options: { value: string; label: string }[]
  onChange: (value: string) => void
}) {
  const selected = options.find((option) => option.value === value)?.label ?? '미설정'
  return (
    <Select
      aria-label={label}
      value={value}
      disabled={disabled}
      style={{ width: `calc(${[...selected].length}em + 3.25rem)` }}
      className={cn(
        'h-9 w-auto shrink-0 cursor-pointer px-3 hover:border-foreground/25 focus-visible:border-foreground/25 disabled:cursor-wait disabled:opacity-50',
        value
          ? 'border-border/60 bg-card'
          : 'border-warning bg-warning/10 font-medium text-warning',
      )}
      onChange={(event) => onChange(event.target.value)}
    >
      <option value="">미설정</option>
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </Select>
  )
}

function AssignmentEditor({
  member,
  departments,
  duties,
  grades,
  onClose,
  onSaved,
}: {
  member: OrgChartMember
  departments: Department[]
  duties: PersonnelTitle[]
  grades: PersonnelTitle[]
  onClose: () => void
  onSaved: () => Promise<void>
}) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = dialogRef.current
    dialog?.showModal()
    return () => {
      dialog?.close()
    }
  }, [])
  const [departmentId, setDepartmentId] = useState(member.departmentId ?? '')
  const departmentNames = departmentLabels(departments)
  const [position, setPosition] = useState(member.position ?? '')
  const [jobGrade, setJobGrade] = useState(member.jobGrade ?? '')
  const [hireDate, setHireDate] = useState(member.hireDate ?? '')
  const mutation = useMutation({
    mutationFn: () =>
      updateOrgAssignment(member.id, {
        departmentId: departmentId || null,
        position: position || null,
        jobGrade: jobGrade || null,
        hireDate: hireDate || null,
      }),
    onSuccess: () => {
      void onSaved()
    },
    onError: (error) => {
      console.warn('[org-chart] 부서·직책 저장 실패', {
        profileId: member.id,
        message: error instanceof Error ? error.message : String(error),
      })
    },
  })
  const errorMessage =
    mutation.error instanceof Error ? mutation.error.message : null

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="org-assignment-title"
      onCancel={(event) => {
        event.preventDefault()
        if (!mutation.isPending) onClose()
      }}
      className="fixed inset-0 m-auto max-h-[85dvh] w-[calc(100%-2rem)] max-w-xl overflow-y-auto rounded-xl border border-border bg-card p-0 text-foreground shadow-2xl backdrop:bg-black/35 backdrop:backdrop-blur-sm"
    >
      <WorkspaceFeedback
        loading={mutation.isPending && '직원 배치를 저장하는 중…'}
        error={mutation.isError && operationWriteFeedback(mutation.error, '직원 배치를 저장하지 못했습니다.')}
        errorKey={mutation.submittedAt}
      />
      <form
        className="p-6"
        onSubmit={(event) => {
          event.preventDefault()
          mutation.mutate()
        }}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="org-assignment-title" className="text-lg font-semibold">
              {memberName(member)} 배치 수정
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              소속 부서, 맡은 역할, 입사일을 설정합니다. 입사일이 없으면 비워 둡니다.
            </p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="배치 수정 닫기"
            disabled={mutation.isPending}
            onClick={onClose}
          >
            <X className="size-4" />
          </Button>
        </div>
        <div className="mt-6 grid gap-4 sm:grid-cols-3">
          <label className="block space-y-1">
            <span className="text-xs font-medium">부서</span>
            <Select
              className="w-full"
              value={departmentId}
              onChange={(event) => setDepartmentId(event.target.value)}
              disabled={mutation.isPending}
            >
              <option value="">소속 없음</option>
              {departments.map((dept) => (
                <option key={dept.id} value={dept.id}>
                  {departmentNames.get(dept.id) ?? dept.name}
                </option>
              ))}
            </Select>
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-medium">직책</span>
            <Select
              className="w-full"
              value={position}
              onChange={(event) => setPosition(event.target.value)}
              disabled={mutation.isPending}
            >
              <option value="">미설정</option>
              {optionsWithCurrent(duties, position).map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </Select>
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-medium">직급</span>
            <Select
              className="w-full"
              value={jobGrade}
              onChange={(event) => setJobGrade(event.target.value)}
              disabled={mutation.isPending}
            >
              <option value="">미설정</option>
              {optionsWithCurrent(grades, jobGrade).map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </Select>
          </label>
          <label className="block space-y-1 sm:col-span-3">
            <span className="text-xs font-medium">입사일</span>
            <HireDateScrollField
              label="입사일"
              value={hireDate}
              min="1950-01-01"
              max={todayDateKey()}
              disabled={mutation.isPending}
              className="w-full sm:max-w-xs"
              onChange={setHireDate}
            />
          </label>
        </div>
        {errorMessage ? (
          <p className="mt-3 text-sm text-danger">{errorMessage}</p>
        ) : null}
        <div className="mt-6 flex justify-end gap-2 border-t border-border pt-4">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={mutation.isPending}
            onClick={onClose}
          >
            취소
          </Button>
          <Button type="submit" size="sm" disabled={mutation.isPending}>
            {mutation.isPending ? '저장 중...' : '저장'}
          </Button>
        </div>
      </form>
    </dialog>
  )
}

function optionsWithCurrent(titles: PersonnelTitle[], current: string) {
  const names = titles.map((title) => title.name)
  if (current && !names.includes(current)) return [current, ...names]
  return names
}

function TitleCatalog({
  kind,
  title,
  titles,
  loading,
  canEdit,
  onChanged,
}: {
  kind: PersonnelTitleKind
  title: string
  titles: PersonnelTitle[]
  loading: boolean
  canEdit: boolean
  onChanged: () => Promise<void>
}) {
  const [draft, setDraft] = useState('')
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const [error, setError] = useState<string | null>(null)
  const label = kind === 'duty' ? '직책' : '직급'
  const createMutation = useMutation({
    mutationFn: () => createPersonnelTitle(kind, draft),
    onSuccess: async () => {
      setDraft('')
      setError(null)
      await onChanged()
    },
    onError: (err) => {
      setError(
        err instanceof Error ? err.message : `${label}을 추가하지 못했습니다.`,
      )
    },
  })
  const renameMutation = useMutation({
    mutationFn: () => renamePersonnelTitle(renamingId ?? '', renameDraft),
    onSuccess: async () => {
      setRenamingId(null)
      setRenameDraft('')
      setError(null)
      await onChanged()
    },
    onError: (err) => {
      setError(
        err instanceof Error
          ? err.message
          : `${label} 이름을 바꾸지 못했습니다.`,
      )
    },
  })
  const deleteMutation = useMutation({
    mutationFn: (id: string) => deletePersonnelTitle(id),
    onSuccess: async () => {
      setError(null)
      await onChanged()
    },
    onError: (err) => {
      setError(
        err instanceof Error ? err.message : `${label}을 지우지 못했습니다.`,
      )
    },
  })
  const busy =
    createMutation.isPending ||
    renameMutation.isPending ||
    deleteMutation.isPending

  return (
    <article className="rounded-xl border border-border bg-card p-5 shadow-sm">
      <h2 className="flex items-center gap-2 text-base font-semibold">
        {title}
        <span className="rounded-md bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
          {titles.length}개
        </span>
      </h2>
      <p className="mt-1 text-xs text-muted-foreground">
        {kind === 'duty'
          ? '대표이사, 팀장 등 직원이 맡은 역할입니다.'
          : '부장, 대리, 사원 등 회사 내 등급입니다.'}
      </p>
      {loading ? (
        <p className="mt-3 text-sm text-muted-foreground">불러오는 중...</p>
      ) : titles.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">
          등록된 {label}이 없습니다.
        </p>
      ) : (
        <ul className="mt-4 divide-y divide-border/60 border-y border-border/60">
          {titles.map((item) => (
            <li key={item.id} className="flex items-center gap-2 py-2.5">
              {renamingId === item.id ? (
                <Input
                  value={renameDraft}
                  onChange={(event) => setRenameDraft(event.target.value)}
                  disabled={busy}
                  aria-label={`${item.name} 이름`}
                />
              ) : (
                <span className="min-w-0 flex-1 text-sm">{item.name}</span>
              )}
              {canEdit ? (
                renamingId === item.id ? (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      disabled={busy || !renameDraft.trim()}
                      onClick={() => renameMutation.mutate()}
                    >
                      저장
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => setRenamingId(null)}
                    >
                      취소
                    </Button>
                  </>
                ) : (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => {
                        setRenamingId(item.id)
                        setRenameDraft(item.name)
                        setError(null)
                      }}
                    >
                      수정
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={busy}
                      onClick={() => deleteMutation.mutate(item.id)}
                    >
                      삭제
                    </Button>
                  </>
                )
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {canEdit ? (
        <form
          className="mt-4 flex gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            createMutation.mutate()
          }}
        >
          <Input
            value={draft}
            placeholder={`${label} 추가`}
            onChange={(event) => setDraft(event.target.value)}
            disabled={busy}
            aria-label={`${label} 추가`}
          />
          <Button type="submit" size="sm" disabled={busy || !draft.trim()}>
            추가
          </Button>
        </form>
      ) : (
        <p className="mt-3 text-xs text-muted-foreground">
          목록을 불러온 뒤 항목을 변경할 수 있습니다.
        </p>
      )}
      {error ? <p className="mt-2 text-sm text-danger">{error}</p> : null}
    </article>
  )
}
