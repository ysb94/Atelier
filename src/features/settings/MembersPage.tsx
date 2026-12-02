import { useId, useMemo, useRef, useState } from 'react'
import { Navigate, Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Search, X } from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/button'
import { Input, Select } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { FilterBar } from '@/components/ui/filter-bar'
import { FilterTabs } from '@/components/ui/filter-tabs'
import { useAuth } from '@/lib/supabase/auth'
import { useRenderWatch } from '@/lib/diagnostics'
import { formatNumber } from '@/lib/utils'
import {
  saveMemberAccount,
  saveMemberDepartment,
  saveMemberDepartmentAssignments,
  listBrandDirectory,
  listManageableProfiles,
  listPersonnelTitles,
  type PersonnelTitle,
  setMemberDisabled,
  type Profile,
  type MemberDepartmentChange,
} from '@/lib/supabase/profiles'
import {
  canEditOrgAssignment,
  canManagePersonnel,
  canViewMembers,
  capabilityLabel,
} from '@/lib/company/capabilities'
import { personNameError } from '@/lib/company/person-name'
import { departmentDisplayName, departmentGroups, departmentLabels, departmentOrganizationName, organizationPartName, profileDepartmentLabel } from '@/lib/company/department-organization'
import { departmentDirectoryQuery } from '@/lib/company/use-department-display-name'
import { NEW_EMPLOYEES_HREF } from '@/features/org/new-employee-access'
import { isPreviewProfile } from '@/lib/company/profile-preview'
import { usePagePreview } from '@/lib/company/page-preview-context'
import { hasPermission } from '@/lib/company/permissions'
import { listEmployeeDepartures } from '@/lib/supabase/employee-departure'
import { EmployeeDepartureDialog } from './EmployeeDepartureDialog'
import { CompanyDepartmentWorkspace } from './CompanyDepartmentWorkspace'
import { MemberAssignmentBoard } from './MemberAssignmentBoard'

const emptyTitles: PersonnelTitle[] = []

function withCurrent(options: string[], current: string) {
  if (current && !options.includes(current)) return [current, ...options]
  return options
}

const STATUS_LABEL: Record<Profile['status'], string> = {
  pending: '승인 대기',
  active: '사용 중',
  rejected: '거절',
  disabled: '정지',
}

function MemberDepartmentEditor({ member, options, disabled, saving, onSave }: {
  member: Profile
  options: { id: string; name: string; isActive: boolean }[]
  disabled: boolean
  saving: boolean
  onSave: (input: Parameters<typeof saveMemberDepartment>[0]) => Promise<void>
}) {
  const fieldId = useId()
  const [draft, setDraft] = useState<{ value: string; previous: string | null } | null>(null)
  const [error, setError] = useState('')
  const selected = draft?.value ?? member.departmentId ?? ''
  const changed = selected !== (member.departmentId ?? '')

  return <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={async event => {
    event.preventDefault()
    if (disabled || !draft || !changed) return
    setError('')
    try {
      await onSave({ profileId: member.id, departmentId: draft.value || null, previousDepartmentId: draft.previous })
      setDraft(null)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '소속을 저장하지 못했습니다.')
    }
  }}>
    <label className="min-w-0 flex-1 space-y-1 sm:max-w-xs" htmlFor={fieldId}>
      <span className="text-xs font-medium text-muted-foreground">부서·업무 파트</span>
      <Select id={fieldId} className="h-9" aria-label={`${member.displayName ? `${member.displayName} (${member.email})` : member.email} 소속 부서`}
        aria-describedby={error ? `${fieldId}-error` : undefined} value={selected} disabled={disabled}
        onChange={event => {
          const value = event.target.value
          setDraft(value === (member.departmentId ?? '') ? null : { value, previous: member.departmentId })
          setError('')
        }}>
        <option value="">소속 미지정</option>
        {member.departmentId && !options.some(option => option.id === member.departmentId) &&
          <option value={member.departmentId}>{profileDepartmentLabel(member, '현재 소속')}</option>}
        {options.filter(option => option.isActive || option.id === member.departmentId).map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
      </Select>
    </label>
    <Button type="submit" size="sm" variant="outline" disabled={disabled || !changed}>{saving ? '저장 중…' : '소속 저장'}</Button>
    {error && <p id={`${fieldId}-error`} role="alert" className="w-full text-xs text-danger">{error}</p>}
  </form>
}

function MemberEditor({
  profile,
  departments,
  brands: _brands,
  duties,
  grades,
  canEditAssignment,
  onDone,
}: {
  profile: Profile
  departments: { id: string; name: string }[]
  brands: { id: string; name: string; nameKo: string }[]
  duties: string[]
  grades: string[]
  canEditAssignment: boolean
  onDone: () => void
}) {
  const [displayName, setDisplayName] = useState(profile.displayName ?? '')
  const [departmentId, setDepartmentId] = useState(profile.departmentId ?? '')
  const [position, setPosition] = useState(profile.position ?? '')
  const [jobGrade, setJobGrade] = useState(profile.jobGrade ?? '')
  const capabilities = profile.capabilities
  const leadBrandIds = profile.memberships.filter(member => member.isLead).map(member => member.brandId)
  const isAdmin = profile.isAdmin
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const nameError = personNameError(displayName)

  return (
    <div className="mt-3 space-y-3 rounded-lg border border-border bg-muted/20 p-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="block space-y-1">
          <span className="text-xs font-medium">본명</span>
          <Input
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            disabled={busy}
          />
          <p className="text-xs text-muted-foreground">
            사내 명단의 본명과 같은지 확인한 뒤 저장하세요.
          </p>
          {nameError ? <p className="text-xs text-danger">{nameError}</p> : null}
        </label>
        <label className="block space-y-1">
          <span className="text-xs font-medium">팀</span>
          <Select
            value={departmentId}
            onChange={(e) => setDepartmentId(e.target.value)}
            disabled={busy || !canEditAssignment}
          >
            <option value="">선택</option>
            {departments.map((dept) => (
              <option key={dept.id} value={dept.id}>
                {dept.name}
              </option>
            ))}
          </Select>
        </label>
        <label className="block space-y-1">
          <span className="text-xs font-medium">직책</span>
          <Select
            value={position}
            onChange={(e) => setPosition(e.target.value)}
            disabled={busy || !canEditAssignment}
          >
            <option value="">미설정</option>
            {withCurrent(duties, position).map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </Select>
        </label>
        <label className="block space-y-1">
          <span className="text-xs font-medium">직급</span>
          <Select
            value={jobGrade}
            onChange={(e) => setJobGrade(e.target.value)}
            disabled={busy || !canEditAssignment}
          >
            <option value="">미설정</option>
            {withCurrent(grades, jobGrade).map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </Select>
          {canEditAssignment ? null : (
            <p className="text-xs text-muted-foreground">
              부서와 직책·직급은 개발자와 운영지원팀만 바꿉니다.
            </p>
          )}
        </label>
      </div>

      <p className="rounded-lg border border-border bg-card p-3 text-sm">기능 권한·브랜드 책임·시스템 운영 담당은 <Link className="text-primary underline" to="/settings/permissions">권한·담당자 설정</Link>에서 지정합니다. 직책과 직급을 바꿔도 지정 권한은 바뀌지 않습니다.</p>

      {error ? <p className="text-sm text-danger">{error}</p> : null}

      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          disabled={busy || nameError !== null}
          onClick={async () => {
            setBusy(true)
            setError(null)
            try {
              await saveMemberAccount({
                profileId: profile.id,
                departmentId,
                position,
                jobGrade,
                capabilities,
                leadBrandIds,
                isAdmin,
                displayName,
              })
              onDone()
            } catch (err) {
              setError(
                err instanceof Error ? err.message : '저장에 실패했습니다.',
              )
            } finally {
              setBusy(false)
            }
          }}
        >
          저장
        </Button>
        {profile.status === 'active' || profile.status === 'disabled' ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={async () => {
              setBusy(true)
              setError(null)
              try {
                await setMemberDisabled(
                  profile.id,
                  profile.status !== 'disabled',
                )
                onDone()
              } catch (err) {
                setError(
                  err instanceof Error ? err.message : '상태 변경에 실패했습니다.',
                )
              } finally {
                setBusy(false)
              }
            }}
          >
            {profile.status === 'disabled' ? '정지 해제' : '정지'}
          </Button>
        ) : null}
      </div>
    </div>
  )
}

/** `embedded`: 운영지원 > 조직·멤버 탭 안에서는 상위 화면 제목을 쓴다. */
export function MembersPage({ embedded = false }: { embedded?: boolean } = {}) {
  useRenderWatch('MembersPage')
  const { profile: me, session } = useAuth()
  const preview = usePagePreview()
  const queryClient = useQueryClient()
  const [editingId, setEditingId] = useState<string | null>(null)
  const [departureId, setDepartureId] = useState<string | null>(null)
  const [departureMessage, setDepartureMessage] = useState('')
  const [assignmentMessage, setAssignmentMessage] = useState('')
  const [assignmentBoardOpen, setAssignmentBoardOpen] = useState(false)
  const [filter, setFilter] = useState<'all' | 'active' | 'disabled' | 'departed'>('all')
  const [employeeSearch, setEmployeeSearch] = useState('')
  const employeeSearchInput = useRef<HTMLInputElement>(null)
  const safeSession = Boolean(me?.id && me.id === session?.user.id && !isPreviewProfile(me))
  const canManageMembers = safeSession && canManagePersonnel(me)
  const canProcessDeparture = embedded && canManageMembers && !preview?.active
    && (hasPermission(me, 'permissions.manage') || (me?.permissionMode === 'legacy' && me.isAdmin))
  const canEditAssignment = safeSession && canEditOrgAssignment(me)
  const canSaveDepartment = canManageMembers && canEditAssignment && !preview?.active
  const directory = departmentDirectoryQuery(false, me, session?.user.id)
  const canViewMemberList = directory.enabled && canViewMembers(me)
  const profilesKey = ['manageable-profiles', ...directory.queryKey.slice(2)]

  const profilesQuery = useQuery({
    queryKey: profilesKey,
    queryFn: listManageableProfiles,
    enabled: canViewMemberList,
  })
  const departmentsQuery = useQuery({
    ...directory,
    enabled: canViewMemberList,
  })
  const brandsQuery = useQuery({
    queryKey: ['brand-directory'],
    queryFn: listBrandDirectory,
    enabled: canViewMemberList,
  })
  const titlesQuery = useQuery({
    queryKey: ['personnelTitles'],
    queryFn: listPersonnelTitles,
    enabled: canViewMemberList,
  })
  const departuresQuery = useQuery({ queryKey: ['employee-departures', me?.id], queryFn: listEmployeeDepartures,
    enabled: canManageMembers && !preview?.active, retry: false })
  const departed = useMemo(() => new Map(departuresQuery.data?.map(entry => [entry.employeeId, entry.resignedOn])), [departuresQuery.data])

  const profiles = useMemo(
    () => profilesQuery.data ?? [],
    [profilesQuery.data],
  )
  const departments = useMemo(
    () => departmentsQuery.data ?? [],
    [departmentsQuery.data],
  )
  const brands = useMemo(() => brandsQuery.data ?? [], [brandsQuery.data])
  const titles = useMemo(
    () => titlesQuery.data ?? emptyTitles,
    [titlesQuery.data],
  )
  const duties = titles
    .filter((title) => title.kind === 'duty')
    .map((title) => title.name)
  const grades = titles
    .filter((title) => title.kind === 'grade')
    .map((title) => title.name)

  const labels = useMemo(() => departmentLabels(departments), [departments])
  const assignmentOptions = useMemo(() => departments.map(department => ({
    id: department.id, name: labels.get(department.id) ?? departmentDisplayName(department), isActive: department.isActive,
  })), [departments, labels])
  async function refreshAssignments() {
    await Promise.all(['manageable-profiles', 'orgChartMembers', 'employee-roster', 'workforce-management'].map(key =>
      queryClient.invalidateQueries({ queryKey: [key] }),
    ))
  }

  async function saveAssignments(changes: MemberDepartmentChange[]) {
    await saveMemberDepartmentAssignments(changes)
    const byProfile = new Map(changes.map(change => [change.profileId, change]))
    queryClient.setQueryData<Profile[]>(profilesKey, current => current?.map(member => {
      const change = byProfile.get(member.id)
      if (!change) return member
      const department = departments.find(item => item.id === change.departmentId)
      return {
        ...member,
        departmentId: change.departmentId,
        departmentName: department?.name ?? null,
        departmentDisplayName: department ? departmentDisplayName(department) : null,
        departmentOrganizationName: department ? departmentOrganizationName(department) || null : null,
        departmentPersonnelScope: department?.personnelScope ?? null,
      }
    }))
    await refreshAssignments()
  }

  const departmentMutation = useMutation({
    mutationFn: saveMemberDepartment,
    onMutate: () => setAssignmentMessage(''),
    onSuccess: async (_, input) => {
      const member = profiles.find(person => person.id === input.profileId)
      const department = input.departmentId ? labels.get(input.departmentId) : '소속 미지정'
      setAssignmentMessage(`${member?.displayName || member?.email || '직원'} · ${department ?? '소속'} 저장 완료`)
      await refreshAssignments()
    },
  })
  const partNames = useMemo(() => new Map(departments.map(department => [department.id, organizationPartName(department)])), [departments])

  const groups = useMemo(() => {
    const search = employeeSearch.normalize('NFKC').trim().toLocaleLowerCase('ko')
    const terms = search ? search.split(/\s+/) : []
    const departmentIndex = new Map(departmentGroups(departments).flatMap((group, order) =>
      [...(group.root ? [group.root] : []), ...group.parts.map(part => part.record)].map(department =>
        [department.id, { name: group.name, key: group.key, order }] as const,
      ),
    ))
    const byDepartment = new Map<string | null, { name: string; order: number; members: Profile[] }>()

    for (const member of profiles) {
      if (member.id === me?.id || member.companyId !== me?.companyId || (member.status !== 'active' && member.status !== 'disabled')) continue
      const isDeparted = departed.has(member.id)
      if (filter !== 'all' && (filter === 'departed' ? !isDeparted : isDeparted || member.status !== filter)) continue

      const department = member.departmentId ? departmentIndex.get(member.departmentId) : undefined
      const name = department?.name ?? profileDepartmentLabel(member, '소속 미지정')
      if (terms.length) {
        const searchable = [member.displayName, member.email, name, member.departmentId && labels.get(member.departmentId)].join(' ').normalize('NFKC').toLocaleLowerCase('ko')
        if (!terms.every(term => searchable.includes(term))) continue
      }
      const groupKey = department?.key ?? member.departmentId
      const group = byDepartment.get(groupKey)
      if (group) group.members.push(member)
      else byDepartment.set(groupKey, { name, order: department?.order ?? (member.departmentId ? departments.length : Number.MAX_SAFE_INTEGER), members: [member] })
    }

    return [...byDepartment.entries()].sort(([, a], [, b]) => a.order - b.order || a.name.localeCompare(b.name, 'ko'))
  }, [profiles, me?.id, me?.companyId, filter, departed, departments, labels, employeeSearch])
  const departingEmployee = canProcessDeparture ? profiles.find(person => person.id === departureId) : undefined

  const invalidate = async () => {
    await queryClient.invalidateQueries({ queryKey: ['manageable-profiles'] })
    await queryClient.invalidateQueries({ queryKey: ['departments'] })
  }

  async function departureCompleted(handoverOnly: boolean, deferred: boolean) {
    setDepartureId(null)
    setEditingId(null)
    setDepartureMessage(handoverOnly ? '선택한 후임자에게 인계했습니다.'
      : deferred ? '퇴사 처리 완료. 후임이 미정인 업무는 퇴사 목록에서 인계할 수 있습니다.' : '퇴사 처리를 완료했습니다.')
    await Promise.all([
      ['manageable-profiles'], ['employee-departures'], ['orgChartMembers'], ['employee-roster'],
      ['department-approvers'], ['permission-directory'], ['department-workforce-management'], ['personal-work-cards'], ['personal-work-feedback-notices'],
      ['department-work'], ['work-requests'], ['work-request-settings'], ['my-home-work-notices'], ['departure-handover'],
    ].map(queryKey => queryClient.invalidateQueries({ queryKey })))
  }

  const brandName = (id: string) =>
    brands.find((b) => b.id === id)?.name ?? id.slice(0, 8)

  if (!canViewMemberList) {
    return <Navigate to="/" replace />
  }

  if (assignmentBoardOpen && canSaveDepartment) {
    const editable = profiles.filter(member => member.id !== me?.id && member.companyId === me?.companyId &&
      (member.status === 'active' || member.status === 'disabled') && !departed.has(member.id))
    return <MemberAssignmentBoard members={editable} departments={departments} onClose={() => setAssignmentBoardOpen(false)} onSave={saveAssignments} />
  }

  return (
    <div>
      {!embedded && <PageHeader
        title="멤버"
        description="기존 직원의 계정 정보와 이용·정지 상태를 관리합니다."
      />}

      <p className="mb-4 rounded-xl border border-border bg-card p-3 text-sm">가입 신청 승인·거절은 <Link className="text-primary underline" to={NEW_EMPLOYEES_HREF}>조직도 → 신규직원</Link>에서 처리합니다.</p>
      {!canManageMembers && <p className="mb-4 rounded-xl border border-border bg-muted/30 px-4 py-3 text-sm text-muted-foreground">조회 전용 · 계정 정보 변경과 정지는 기존 직원 관리 권한을 따릅니다.</p>}
      {departureMessage && <p role="status" className="mb-4 text-sm text-success">{departureMessage}</p>}
      {assignmentMessage && <p role="status" className="mb-4 text-sm text-success">{assignmentMessage}</p>}

      <FilterBar>
        <div className="flex flex-wrap items-center gap-2">
          <FilterTabs<'all'|'active'|'disabled'|'departed'> ariaLabel="계정 상태" value={filter} onChange={setFilter} tabs={[{value:'all',label:'전체'},{value:'active',label:STATUS_LABEL.active},{value:'disabled',label:STATUS_LABEL.disabled},...(canManageMembers ? [{value:'departed' as const,label:'퇴사'}] : [])]}/>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => { void profilesQuery.refetch(); if (canManageMembers) void departuresQuery.refetch() }}
          >
            새로고침
          </Button>
          {canSaveDepartment && <Button type="button" size="sm" variant="outline"
            disabled={!profilesQuery.isSuccess || !departmentsQuery.isSuccess || !departuresQuery.isSuccess || departmentMutation.isPending || Boolean(editingId || departureId)}
            onClick={() => setAssignmentBoardOpen(true)}>배치 편집</Button>}
        </div>
        <div className="flex w-full items-center gap-1 sm:ml-auto sm:w-72">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input ref={employeeSearchInput} aria-label="직원 검색" placeholder="이름, 이메일 또는 부서명" inputMode="search" className="pl-9"
              value={employeeSearch} onChange={event => setEmployeeSearch(event.currentTarget.value)} />
          </div>
          {employeeSearch && <Button type="button" variant="ghost" size="icon" className="shrink-0" aria-label="직원 검색 지우기"
            onClick={() => { setEmployeeSearch(''); employeeSearchInput.current?.focus() }}><X className="size-4" aria-hidden="true" /></Button>}
        </div>
      </FilterBar>

      {profilesQuery.isLoading ? (
        <p className="text-sm text-muted-foreground">불러오는 중...</p>
      ) : groups.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border p-8 text-sm text-muted-foreground">
          {employeeSearch.trim() ? '검색 조건에 맞는 직원이 없습니다.' : '관리할 기존 계정이 없습니다.'}
        </div>
      ) : (
        <div className="space-y-6">
          {groups.map(([id, group]) => <section key={id ?? 'unassigned'} aria-label={group.name}>
            <header className="mb-2 flex flex-wrap items-center gap-2 px-1">
              <h2 className="text-sm font-semibold">{group.name}</h2>
              <Badge variant="muted">{formatNumber(group.members.length)}명</Badge>
            </header>
            <div className="space-y-2">
              {group.members.map((member) => (
                <div
                  key={member.id}
                  className="rounded-xl border border-border bg-card p-4 shadow-sm"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-medium">
                          {member.displayName || member.email}
                        </p>
                        {member.departmentId && partNames.get(member.departmentId) && <Badge variant="muted">{partNames.get(member.departmentId)}</Badge>}
                        <Badge
                          variant={
                            member.status === 'active'
                              ? 'outline'
                              : member.status === 'pending'
                                ? 'muted'
                                : 'danger'
                          }
                        >
                          {departed.has(member.id) ? `퇴사 · ${departed.get(member.id)}` : STATUS_LABEL[member.status]}
                        </Badge>
                      </div>
                      <p className="mt-1 text-sm text-muted-foreground">
                        {member.email}
                        {member.position
                          ? ` · ${member.position}`
                          : member.status === 'pending'
                            ? ' · 직책 미정'
                            : ''}
                      </p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        이전 등록 정보(권한 아님):{' '}
                        {member.capabilities.length === 0
                          ? '-'
                          : member.capabilities.map(capabilityLabel).join(', ')}
                        {member.memberships.some((m) => m.isLead)
                          ? ` · 책임자 ${member.memberships
                              .filter((m) => m.isLead)
                              .map((m) => brandName(m.brandId))
                              .join(', ')}`
                          : ''}
                      </p>
                      {member.requestNote ? (
                        <p className="mt-1 text-xs text-muted-foreground">
                          남긴 말: {member.requestNote}
                        </p>
                      ) : null}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={!canManageMembers || departed.has(member.id) || departmentMutation.isPending}
                        onClick={() => setEditingId(prev => prev === member.id ? null : member.id)}
                      >
                        {editingId === member.id ? '닫기' : '관리'}
                      </Button>
                      {canProcessDeparture && <Button type="button" size="sm" variant="outline"
                        className={departed.has(member.id) ? undefined : 'text-danger'}
                        onClick={() => { setDepartureMessage(''); setDepartureId(member.id) }}>
                        {departed.has(member.id) ? '인계 관리' : '퇴사 처리'}
                      </Button>}
                    </div>
                  </div>

                  {canSaveDepartment && departmentsQuery.isSuccess && departuresQuery.isSuccess && !departed.has(member.id) && editingId !== member.id && (
                    <MemberDepartmentEditor member={member} options={assignmentOptions} disabled={departmentMutation.isPending}
                      saving={departmentMutation.isPending && departmentMutation.variables?.profileId === member.id}
                      onSave={departmentMutation.mutateAsync} />
                  )}

                  {editingId === member.id && canManageMembers ? (
                    <MemberEditor
                      profile={member}
                      departments={departments.filter((d) => d.isActive || d.id === member.departmentId).map(d => ({ id: d.id, name: labels.get(d.id) ?? d.name }))}
                      brands={brands}
                      duties={duties}
                      grades={grades}
                      canEditAssignment={canEditAssignment}
                      onDone={async () => {
                        setEditingId(null)
                        await invalidate()
                      }}
                    />
                  ) : null}
                </div>
              ))}
            </div>
          </section>)}
        </div>
      )}
      {departingEmployee && <EmployeeDepartureDialog key={departingEmployee.id} employee={departingEmployee} staff={profiles}
        onClose={() => setDepartureId(null)} onCompleted={departureCompleted} />}

      {!embedded && canEditAssignment && (
        <div className="mt-10"><CompanyDepartmentsPanel /></div>
      )}
    </div>
  )
}

export function canManageCompanyDepartments(profile: Profile | null, sessionUserId?: string) {
  return Boolean(profile?.id && profile.id === sessionUserId && !isPreviewProfile(profile) && canEditOrgAssignment(profile))
}

export function CompanyDepartmentsPanel() {
  useRenderWatch('CompanyDepartmentsPanel')
  const { profile, session } = useAuth()
  const directory = departmentDirectoryQuery(false, profile, session?.user.id)
  const canManage = directory.enabled && canManageCompanyDepartments(profile, session?.user.id)
  const departments = useQuery({
    ...directory,
    enabled: canManage,
  })
  if (!canManage) return null
  if (departments.isError && !departments.data) return (
    <div role="alert" className="space-y-3">
      <p className="text-sm text-danger">부서 목록을 불러오지 못했습니다.</p>
      <Button type="button" variant="outline" onClick={() => void departments.refetch()}>다시 불러오기</Button>
    </div>
  )
  if (!departments.data) return <p role="status" className="text-sm text-muted-foreground">부서 목록을 불러오는 중입니다.</p>
  return <CompanyDepartmentWorkspace key={profile?.id} departments={departments.data} canManageDepartments={Boolean(profile?.isAdmin)} />
}
