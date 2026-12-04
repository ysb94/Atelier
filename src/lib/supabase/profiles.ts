import { departmentDisplayName, departmentOrganizationName } from '@/lib/company/department-organization'
import type { PermissionGrant } from '../company/permissions'
import { listPermissionGrants } from './permission-grants'
import { assignedPermissionsEnabled, legacyPermissionGrants, mergeLegacyStoredGrants } from '../company/permission-rollout'
import { usesDeveloperDelegation } from '../company/developer-delegate'
import { listAttendanceExemptions } from './attendance-exemptions'
import { DEFAULT_COMPANY_ID } from '@/lib/supabase/brands'
import {
  uniqueCapabilities,
  profileCapabilities,
  type PersonnelScope,
  type WorkCapability,
} from '@/lib/company/capabilities'
import { validatePersonName } from '@/lib/company/person-name'
import { getSupabase } from '@/lib/supabase/client'
import { diagnosticQuery } from './diagnostic-query'
import type { DiagnosticContext } from '@/lib/diagnostics'

export type ProfileStatus = 'pending' | 'active' | 'rejected' | 'disabled'

export type Department = {
  id: string
  companyId: string
  name: string
  sortOrder: number
  isActive: boolean
  personnelScope: PersonnelScope | null
  organizationGroup?: string | null
  organizationPart?: string | null
}

export type BrandDirectoryItem = {
  id: string
  slug: string
  name: string
  nameKo: string
  color: string
  foundedYear: number
}

export type BrandMembership = {
  brandId: string
  isLead: boolean
}

export type Profile = {
  permissionMode?: 'legacy' | 'assigned'
  permissionGrants?: PermissionGrant[]
  id: string
  email: string
  displayName: string | null
  nameConfirmedAt: string | null
  avatarUrl: string | null
  companyId: string | null
  departmentId: string | null
  position: string | null
  jobGrade: string | null
  hireDate: string | null
  isAdmin: boolean
  status: ProfileStatus
  requestedAt: string | null
  approvedBy: string | null
  approvedAt: string | null
  requestNote: string | null
  createdAt: string
  updatedAt: string
  departmentName?: string | null
  departmentDisplayName?: string | null
  departmentOrganizationName?: string | null
  departmentWorkParents?: ReadonlyMap<string, string>
  departmentPersonnelScope: PersonnelScope | null
  capabilities: WorkCapability[]
  memberships: BrandMembership[]
}

export type AccessRequestInput = {
  displayName: string
}

export type ApproveMemberInput = {
  profileId: string
  departmentId: string
  position: string
  jobGrade?: string | null
  hireDate?: string | null
  capabilities: WorkCapability[]
  leadBrandIds?: string[]
  isAdmin: boolean
  displayName?: string
}

export const POSITION_OPTIONS = [
  '사원',
  '대리',
  '과장',
  '팀장',
  '이사',
] as const

type ProfileRow = {
  id: string
  email: string
  display_name: string | null
  name_confirmed_at: string | null
  avatar_url: string | null
  company_id: string | null
  department_id: string | null
  position: string | null
  job_grade: string | null
  hire_date: string | null
  is_admin: boolean
  status: ProfileStatus
  requested_at: string | null
  approved_by: string | null
  approved_at: string | null
  request_note: string | null
  created_at: string
  updated_at: string
  departments?: DepartmentEmbed | DepartmentEmbed[] | null
}

type DepartmentEmbed = {
  name: string
  organization_group?: string | null
  organization_part?: string | null
  personnel_scope: PersonnelScope | null
  is_active: boolean
}

type DepartmentRow = {
  id: string
  company_id: string
  name: string
  sort_order: number
  is_active: boolean
  personnel_scope: PersonnelScope | null
  organization_group?: string | null
  organization_part?: string | null
}

type BrandDirectoryRow = {
  id: string
  slug: string
  name: string
  name_ko: string
  color: string
  founded_year: number
}

const PROFILE_COLUMNS =
  'id, email, display_name, name_confirmed_at, avatar_url, company_id, department_id, position, job_grade, hire_date, is_admin, status, requested_at, approved_by, approved_at, request_note, created_at, updated_at, departments(name, personnel_scope, is_active, organization_group, organization_part)'

function departmentEmbedFrom(
  value: ProfileRow['departments'],
): DepartmentEmbed | null {
  if (!value) return null
  if (Array.isArray(value)) return value[0] ?? null
  return value
}

function toProfile(
  row: ProfileRow,
  memberships: BrandMembership[] = [],
  capabilities: WorkCapability[] = [],
): Profile {
  const department = departmentEmbedFrom(row.departments)
  const organization = department && {
    name: department.name,
    organizationGroup: department.organization_group,
    organizationPart: department.organization_part,
  }
  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    nameConfirmedAt: row.name_confirmed_at,
    avatarUrl: row.avatar_url,
    companyId: row.company_id,
    departmentId: row.department_id,
    position: row.position,
    jobGrade: row.job_grade,
    hireDate: row.hire_date,
    isAdmin: row.is_admin,
    status: row.status,
    requestedAt: row.requested_at,
    approvedBy: row.approved_by,
    approvedAt: row.approved_at,
    requestNote: row.request_note,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    departmentName: department?.name ?? null,
    departmentDisplayName: organization ? departmentDisplayName(organization) : null,
    departmentOrganizationName: organization ? departmentOrganizationName(organization) || null : null,
    departmentPersonnelScope: department?.is_active
      ? department.personnel_scope
      : null,
    capabilities,
    memberships,
  }
}

function toStoreError(error: { message: string }) {
  return new Error(error.message)
}

async function hydrateProfiles(rows: ProfileRow[]): Promise<Profile[]> {
  const ids = rows.map((row) => row.id)
  const [memberships, capabilities] = await Promise.all([
    membershipsFor(ids),
    capabilitiesFor(ids),
  ])
  return rows.map((row) =>
    toProfile(
      row,
      memberships.get(row.id) ?? [],
      capabilities.get(row.id) ?? [],
    ),
  )
}

async function hydrateProfile(row: ProfileRow): Promise<Profile> {
  const [profile] = await hydrateProfiles([row])
  return profile
}

async function membershipsFor(
  profileIds: string[],
): Promise<Map<string, BrandMembership[]>> {
  const map = new Map<string, BrandMembership[]>()
  if (profileIds.length === 0) return map

  const { data, error } = await getSupabase()
    .from('brand_members')
    .select('brand_id, profile_id, is_lead')
    .in('profile_id', profileIds)

  if (error) throw toStoreError(error)

  for (const row of data ?? []) {
    const list = map.get(row.profile_id) ?? []
    list.push({ brandId: row.brand_id, isLead: row.is_lead })
    map.set(row.profile_id, list)
  }
  return map
}

async function capabilitiesFor(
  profileIds: string[],
): Promise<Map<string, WorkCapability[]>> {
  const map = new Map<string, WorkCapability[]>()
  if (profileIds.length === 0) return map

  const { data, error } = await getSupabase()
    .from('profile_capabilities')
    .select('profile_id, capability')
    .in('profile_id', profileIds)

  if (error) throw toStoreError(error)

  for (const row of data ?? []) {
    const list = map.get(row.profile_id) ?? []
    list.push(row.capability)
    map.set(row.profile_id, uniqueCapabilities(list))
  }
  return map
}

export type OrgChartMember = {
  workforceMode?: import('@/lib/company/workforce-management').WorkforceMode
  attendanceTrackedFrom?: string
  attendanceExempt?: boolean
  id: string
  displayName: string | null
  position: string | null
  jobGrade: string | null
  departmentId: string | null
  hireDate: string | null
}

/** 실제 로그인 이메일만 조회한다. 기존 프로필 조회 정책을 그대로 따른다. */
export async function listEmployeeLoginEmails(): Promise<{ id: string; email: string }[]> {
  const { data, error } = await getSupabase().from('profiles').select('id, email')
  if (error) {
    console.warn('[org-chart] 로그인 아이디 조회 실패', error)
    throw toStoreError(error)
  }
  return (data ?? []) as { id: string; email: string }[]
}

type OrgChartMemberRow = {
  id: string
  display_name: string | null
  position: string | null
  job_grade: string | null
  department_id: string | null
  hire_date: string | null
}

const HIRE_DATE_MIN = '1950-01-01'

export function todayDateKey(now = new Date()) {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

export function normalizeHireDate(value: string | null | undefined, today = todayDateKey()) {
  const trimmed = value?.trim() ?? ''
  if (!trimmed) return null
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) throw new Error('입사일은 날짜로 입력하세요.')
  const parsed = new Date(`${trimmed}T12:00:00`)
  const roundTrip = Number.isNaN(parsed.getTime()) ? '' : todayDateKey(parsed)
  if (roundTrip !== trimmed || trimmed < HIRE_DATE_MIN || trimmed > today) {
    throw new Error('입사일은 1950-01-01부터 오늘까지 입력할 수 있습니다.')
  }
  return trimmed
}

export type PersonnelTitleKind = 'duty' | 'grade'

export type PersonnelTitle = {
  id: string
  companyId: string
  kind: PersonnelTitleKind
  name: string
  sortOrder: number
}

/** 재직 중인 직원의 조직도 표시 항목만 조회한다. */
export async function listOrgChartPeople(): Promise<OrgChartMember[]> {
  const rows = await diagnosticQuery<OrgChartMemberRow[]>('app', 'org_chart_people',
    getSupabase().rpc('list_org_chart_members'),
  )
  return (rows ?? []).map((row) => ({
    id: row.id,
    displayName: row.display_name,
    position: row.position,
    jobGrade: row.job_grade,
    departmentId: row.department_id,
    hireDate: row.hire_date,
  }))
}

export async function listOrgChartMembers(): Promise<OrgChartMember[]> {
  const [people, exempt] = await Promise.all([listOrgChartPeople(), listAttendanceExemptions()])
  const exemptIds = new Set(exempt)
  return people.map(person => ({ ...person, attendanceExempt: exemptIds.has(person.id) }))
}

/** 개발자 계정과 운영지원팀만 다른 직원의 부서·직책·직급·입사일을 바꾼다. */
export async function updateOrgAssignment(
  profileId: string,
  input: {
    departmentId: string | null
    position: string | null
    jobGrade: string | null
    hireDate: string | null
  },
): Promise<void> {
  const { error } = await getSupabase()
    .from('profiles')
    .update({
      department_id: input.departmentId,
      position: input.position?.trim() || null,
      job_grade: input.jobGrade?.trim() || null,
      hire_date: normalizeHireDate(input.hireDate),
    })
    .eq('id', profileId)
  if (error) {
    console.warn('[org-chart] 부서·직책 저장 실패', {
      profileId,
      message: error.message,
    })
    throw toStoreError(error)
  }
}

type PersonnelTitleRow = {
  id: string
  company_id: string
  kind: PersonnelTitleKind
  name: string
  sort_order: number
}

/** 회사에 등록된 직책·직급 목록. 직원 배치와 별개다. */
export async function listPersonnelTitles(): Promise<PersonnelTitle[]> {
  const { data, error } = await getSupabase()
    .from('personnel_titles')
    .select('id, company_id, kind, name, sort_order')
    .eq('company_id', DEFAULT_COMPANY_ID)
    .order('sort_order', { ascending: true })
    .order('name', { ascending: true })
  if (error) throw toStoreError(error)
  return ((data ?? []) as PersonnelTitleRow[]).map((row) => ({
    id: row.id,
    companyId: row.company_id,
    kind: row.kind,
    name: row.name,
    sortOrder: row.sort_order,
  }))
}

export async function createPersonnelTitle(
  kind: PersonnelTitleKind,
  name: string,
): Promise<void> {
  const trimmed = name.trim()
  if (!trimmed || trimmed.length > 30) {
    throw new Error('이름은 1자 이상 30자 이하로 입력하세요.')
  }
  const { data: last, error: lastError } = await getSupabase()
    .from('personnel_titles')
    .select('sort_order')
    .eq('company_id', DEFAULT_COMPANY_ID)
    .eq('kind', kind)
    .order('sort_order', { ascending: false })
    .limit(1)
  if (lastError) throw toStoreError(lastError)
  const sortOrder =
    ((last?.[0] as { sort_order: number } | undefined)?.sort_order ?? 0) + 1
  const { error } = await getSupabase().from('personnel_titles').insert({
    company_id: DEFAULT_COMPANY_ID,
    kind,
    name: trimmed,
    sort_order: sortOrder,
  })
  if (error) {
    console.warn('[org-chart] 직책·직급 추가 실패', { kind, message: error.message })
    throw new Error(
      /duplicate|unique/i.test(error.message)
        ? '이미 등록된 이름입니다.'
        : error.message,
    )
  }
}

export async function renamePersonnelTitle(
  id: string,
  name: string,
): Promise<void> {
  const { error } = await getSupabase().rpc('rename_personnel_title', {
    title_id: id,
    new_name: name.trim(),
  })
  if (error) {
    console.warn('[org-chart] 직책·직급 이름 변경 실패', {
      id,
      message: error.message,
    })
    throw toStoreError(error)
  }
}

export async function deletePersonnelTitle(id: string): Promise<void> {
  const { error } = await getSupabase().rpc('delete_personnel_title', {
    title_id: id,
  })
  if (error) {
    console.warn('[org-chart] 직책·직급 삭제 실패', {
      id,
      message: error.message,
    })
    throw toStoreError(error)
  }
}

export async function listDepartments(
  activeOnly = true,
  companyId = DEFAULT_COMPANY_ID,
): Promise<Department[]> {
  let query = getSupabase()
    .from('departments')
    .select()
    .eq('company_id', companyId)
    .order('sort_order', { ascending: true })

  if (activeOnly) query = query.eq('is_active', true)

  const { data, error } = await query
  if (error) throw toStoreError(error)

  return ((data ?? []) as DepartmentRow[]).map((row) => ({
    id: row.id,
    companyId: row.company_id,
    name: row.name,
    sortOrder: row.sort_order,
    isActive: row.is_active,
    personnelScope: row.personnel_scope,
    organizationGroup: row.organization_group,
    organizationPart: row.organization_part,
  }))
}

export async function saveDepartmentWorkPart(input: {
  referenceId: string; name: string; isActive: boolean
  previous?: { name: string; isActive: boolean }
}): Promise<void> {
  const { error } = await getSupabase().rpc('save_department_work_part', {
    p_reference_id: input.referenceId,
    p_part_name: input.name.trim(),
    p_is_active: input.isActive,
    p_previous_name: input.previous?.name ?? null,
    p_previous_active: input.previous?.isActive ?? null,
  })
  if (!error) return
  if (error.code === '23505') throw new Error('같은 이름의 업무 파트가 이미 있습니다.')
  if (error.code === 'PGRST202') throw new Error('업무 파트 저장 기능이 아직 연결되지 않았습니다.')
  throw toStoreError(error)
}

/** 승인 전에도 쓸 수 있는 브랜드 이름 목록 */
export async function listBrandDirectory(): Promise<BrandDirectoryItem[]> {
  const { data, error } = await getSupabase()
    .from('brands')
    .select('id, slug, name, name_ko, color, founded_year')
    .order('name', { ascending: true })

  if (error) throw toStoreError(error)

  return ((data ?? []) as BrandDirectoryRow[]).map((row) => ({
    id: row.id,
    slug: row.slug,
    name: row.name,
    nameKo: row.name_ko,
    color: row.color,
    foundedYear: row.founded_year,
  }))
}

async function listDepartmentWorkParents(): Promise<ReadonlyMap<string, string>> {
  const parents = new Map<string, string>()
  const conflicts = new Set<string>()
  const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
  try {
    const { data, error } = await getSupabase().rpc('list_department_work_parents')
      .abortSignal(AbortSignal.timeout(5_000))
    if (error) {
      if (error.code !== 'PGRST202' && error.code !== '42883') {
        console.warn('[auth] 업무 파트 부서 조회 실패', { code: error.code })
      }
      return parents
    }
    if (!Array.isArray(data)) return parents
    for (const row of data) {
      const departmentId = row?.department_id
      const parentId = row?.permission_department_id
      if (typeof departmentId !== 'string' || !uuid.test(departmentId) || typeof parentId !== 'string' || !uuid.test(parentId)) continue
      if (parents.has(departmentId) && parents.get(departmentId) !== parentId) conflicts.add(departmentId)
      parents.set(departmentId, parentId)
    }
    for (const departmentId of conflicts) parents.delete(departmentId)
  } catch {
    console.warn('[auth] 업무 파트 부서 조회 실패', { code: 'lookup' })
  }
  return parents
}

export async function getMyProfile({
  includeDepartmentWorkParents = false, includeStoredEmployeePreview = false,
} = {}): Promise<Profile | null> {
  const parents = includeDepartmentWorkParents ? listDepartmentWorkParents() : null
  const profile = await readMyProfile(includeStoredEmployeePreview)
  if (!parents || profile?.status !== 'active' || profile.companyId !== DEFAULT_COMPANY_ID
    || profile.email === 'ui-preview@example.invalid') return profile
  return { ...profile, departmentWorkParents: await parents }
}

async function readLegacyStoredGrants(delegated: boolean): Promise<PermissionGrant[]> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const lookup = listPermissionGrants()
    // The optional preview read must not delay a successful legacy login
    // while a slow or older server is resolving the permission request.
    const grants = delegated ? await lookup : await Promise.race([
      lookup, new Promise<PermissionGrant[]>(resolve => { timer = setTimeout(() => resolve([]), 3_000) }),
    ])
    return Array.isArray(grants) ? grants : []
  } catch {
    console.warn('[auth] 지정 권한 조회 실패 · 기존 로그인 권한 유지')
    return []
  } finally {
    clearTimeout(timer)
  }
}

async function readMyProfile(includeStoredEmployeePreview: boolean): Promise<Profile | null> {
  const { data: userData, error: userError } = await getSupabase().auth.getUser()
  if (userError) throw toStoreError(userError)
  const userId = userData.user?.id
  if (!userId) return null

  const { data, error } = await getSupabase()
    .from('profiles')
    .select(PROFILE_COLUMNS)
    .eq('id', userId)
    .maybeSingle()

  if (error) throw toStoreError(error)
  if (!data) return null
  const profile = await hydrateProfile(data as ProfileRow)
  if (profile.status !== 'active') return profile
  if (!assignedPermissionsEnabled()) {
    const permissionGrants = legacyPermissionGrants(profile)
    const delegated = usesDeveloperDelegation(profile)
    const needsStoredPreview = includeStoredEmployeePreview && profile.companyId
      && !permissionGrants.some(grant => grant.permission === 'preview.use')
    const stored = delegated || needsStoredPreview ? readLegacyStoredGrants(delegated) : null
    const { data: approvals, error: approvalError } = await getSupabase().from('department_request_approvers').select('department_id,approver_id,substitute_id').eq('company_id',profile.companyId)
    if (approvalError) console.warn('[auth] 기존 출근시간 담당 범위 조회 실패',approvalError)
    else for (const row of approvals ?? []) if (row.approver_id === profile.id || row.substitute_id === profile.id) permissionGrants.push({ permission:'attendance.manage',scopeKind:'department',scopeId:row.department_id })
    return { ...profile, permissionMode: 'legacy',
      permissionGrants: stored ? mergeLegacyStoredGrants(profile, permissionGrants, await stored) : permissionGrants }
  }
  const assigned = { ...profile, permissionMode: 'assigned' as const, permissionGrants: await listPermissionGrants() }
  return { ...assigned, capabilities: profileCapabilities(assigned) }
}

export async function confirmMyProfileName(name: string): Promise<Profile> {
  const { data: userData, error: userError } = await getSupabase().auth.getUser()
  if (userError) throw toStoreError(userError)
  const userId = userData.user?.id
  if (!userId) throw new Error('로그인이 필요합니다.')

  const displayName = validatePersonName(name)
  const { data, error } = await getSupabase()
    .from('profiles')
    .update({
      display_name: displayName,
      name_confirmed_at: new Date().toISOString(),
    })
    .eq('id', userId)
    .select(PROFILE_COLUMNS)
    .single()

  if (error) throw toStoreError(error)
  return hydrateProfile(data as ProfileRow)
}

export async function submitAccessRequest(
  input: AccessRequestInput,
): Promise<Profile> {
  const { data: userData, error: userError } = await getSupabase().auth.getUser()
  if (userError) throw toStoreError(userError)
  const userId = userData.user?.id
  if (!userId) throw new Error('로그인이 필요합니다.')

  const { data: current, error: currentError } = await getSupabase().from('profiles').select('status').eq('id',userId).maybeSingle()
  if (currentError) throw toStoreError(currentError)
  if (!current || !['pending','rejected'].includes(current.status)) throw new Error('현재 계정은 재신청할 수 없습니다. 계정 정보를 다시 불러와 주세요.')

  const displayName = validatePersonName(input.displayName)

  const { data, error } = await getSupabase()
    .from('profiles')
    .update({
      display_name: displayName,
      name_confirmed_at: new Date().toISOString(),
      company_id: DEFAULT_COMPANY_ID,
      request_note: null,
      requested_at: new Date().toISOString(),
      status: 'pending',
      approved_by: null,
      approved_at: null,
    })
    .eq('id', userId)
    .in('status', ['pending', 'rejected'])
    .select(PROFILE_COLUMNS)
    .single()

  if (error) throw toStoreError(error)
  return hydrateProfile(data as ProfileRow)
}

/** 승인자가 볼 수 있는 멤버 목록. RLS가 범위를 걸러 준다. */
export async function listManageableProfiles(): Promise<Profile[]> {
  const { data, error } = await getSupabase()
    .from('profiles')
    .select(PROFILE_COLUMNS)
    .order('requested_at', { ascending: false, nullsFirst: false })

  if (error) throw toStoreError(error)
  return hydrateProfiles((data ?? []) as ProfileRow[])
}

export async function approveMember(
  input: ApproveMemberInput,
  context?: DiagnosticContext,
): Promise<Profile> {
  const displayName = validatePersonName(input.displayName ?? '')

  const { data: userData, error: userError } = await getSupabase().auth.getUser()
  if (userError) throw toStoreError(userError)
  const actorId = userData.user?.id
  if (!actorId) throw new Error('로그인이 필요합니다.')

  // 기존 역량·브랜드 연결은 보존한다. 기능 권한은 별도 지정 RPC에서만 변경한다.

  const patch: Record<string, unknown> = {
    company_id: DEFAULT_COMPANY_ID,
    department_id: input.departmentId || null,
    position: input.position.trim() || null,
    job_grade: input.jobGrade?.trim() || null,
    ...(input.hireDate !== undefined ? { hire_date: normalizeHireDate(input.hireDate) } : {}),
    status: 'active',
    approved_by: actorId,
    approved_at: new Date().toISOString(),
    is_admin: input.isAdmin,
    display_name: displayName,
  }

  const data = await diagnosticQuery<ProfileRow>('app', 'access_approve', getSupabase()
    .from('profiles')
    .update(patch)
    .eq('id', input.profileId)
    .eq('company_id', DEFAULT_COMPANY_ID)
    .eq('status', 'pending')
    .select(PROFILE_COLUMNS)
    .single(), context)

  return hydrateProfile(data as ProfileRow)
}

export async function rejectMember(profileId: string, context?: DiagnosticContext): Promise<Profile> {
  const { data: userData, error: userError } = await getSupabase().auth.getUser()
  if (userError) throw toStoreError(userError)
  const actorId = userData.user?.id
  if (!actorId) throw new Error('로그인이 필요합니다.')

  const data = await diagnosticQuery<ProfileRow>('app', 'access_reject', getSupabase()
    .from('profiles')
    .update({
      status: 'rejected',
      approved_by: actorId,
      approved_at: new Date().toISOString(),
    })
    .eq('id', profileId)
    .eq('company_id', DEFAULT_COMPANY_ID)
    .eq('status', 'pending')
    .select(PROFILE_COLUMNS)
    .single(), context)

  return hydrateProfile(data as ProfileRow)
}

export async function listEmployeeAccessRequests(): Promise<Profile[]> {
  const rows = await diagnosticQuery<ProfileRow[]>('app', 'access_requests', getSupabase().from('profiles')
    .select(PROFILE_COLUMNS).eq('company_id', DEFAULT_COMPANY_ID).in('status', ['pending', 'rejected'])
    .order('requested_at', { ascending: false, nullsFirst: false }))
  // 가입 확인에는 기본 프로필만 필요하다. 타인의 역량·브랜드 연결은 추가 조회하지 않는다.
  return rows.map(row => toProfile(row, [], []))
}

/** 기존 계정 정보 저장은 승인 상태·승인 이력을 바꾸지 않는다. */
export async function saveMemberAccount(input: ApproveMemberInput): Promise<Profile> {
  const data = await diagnosticQuery<ProfileRow>('app', 'member_account_save', getSupabase().from('profiles')
    .update({ display_name: validatePersonName(input.displayName || ''), department_id: input.departmentId || null,
      position: input.position.trim() || null, job_grade: input.jobGrade?.trim() || null, is_admin: input.isAdmin })
    .eq('id', input.profileId).eq('company_id', DEFAULT_COMPANY_ID).in('status', ['active', 'disabled'])
    .select(PROFILE_COLUMNS).single())
  return hydrateProfile(data)
}

export type MemberDepartmentChange = {
  profileId: string
  departmentId: string | null
  previousDepartmentId: string | null
}

export async function saveMemberDepartment(input: MemberDepartmentChange): Promise<void> {
  const update = getSupabase().from('profiles')
    .update({ department_id: input.departmentId })
    .eq('id', input.profileId)
    .eq('company_id', DEFAULT_COMPANY_ID)
    .in('status', ['active', 'disabled'])
  const { data, error } = await (input.previousDepartmentId === null
    ? update.is('department_id', null)
    : update.eq('department_id', input.previousDepartmentId))
    .select('id').maybeSingle()
  if (error) throw toStoreError(error)
  if (!data) throw new Error('현재 소속이 바뀌었거나 저장 권한이 없습니다. 새로고침 후 다시 확인해 주세요.')
}

export async function saveMemberDepartmentAssignments(changes: MemberDepartmentChange[]): Promise<void> {
  const { error } = await getSupabase().rpc('save_member_department_assignments', {
    p_changes: changes.map(change => ({
      profile_id: change.profileId,
      previous_department_id: change.previousDepartmentId,
      department_id: change.departmentId,
    })),
  })
  if (error?.code === 'PGRST202') throw new Error('배치 저장 기능이 아직 연결되지 않았습니다.')
  if (error) throw toStoreError(error)
}

export async function setMemberDisabled(
  profileId: string,
  disabled: boolean,
): Promise<Profile> {
  const { data, error } = await getSupabase()
    .from('profiles')
    .update({ status: disabled ? 'disabled' : 'active' })
    .eq('id', profileId)
    .select(PROFILE_COLUMNS)
    .single()

  if (error) throw toStoreError(error)
  return hydrateProfile(data as ProfileRow)
}

export async function createDepartment(name: string): Promise<Department> {
  const trimmed = name.trim()
  if (!trimmed) throw new Error('부서 이름을 입력하세요.')

  const existing = await listDepartments(false)
  const maxOrder = existing.reduce(
    (max, dept) => Math.max(max, dept.sortOrder),
    0,
  )

  const { data, error } = await getSupabase()
    .from('departments')
    .insert({
      company_id: DEFAULT_COMPANY_ID,
      name: trimmed,
      sort_order: maxOrder + 1,
      is_active: true,
    })
    .select('id, company_id, name, sort_order, is_active, personnel_scope')
    .single()

  if (error) throw toStoreError(error)
  const row = data as DepartmentRow
  return {
    id: row.id,
    companyId: row.company_id,
    name: row.name,
    sortOrder: row.sort_order,
    isActive: row.is_active,
    personnelScope: row.personnel_scope,
  }
}

export async function updateDepartment(
  id: string,
  patch: {
    name?: string
    sortOrder?: number
    isActive?: boolean
    personnelScope?: PersonnelScope | null
  },
): Promise<Department> {
  const payload: Record<string, unknown> = {}
  if (patch.name !== undefined) payload.name = patch.name.trim()
  if (patch.sortOrder !== undefined) payload.sort_order = patch.sortOrder
  if (patch.isActive !== undefined) payload.is_active = patch.isActive
  if (patch.personnelScope !== undefined) {
    payload.personnel_scope = patch.personnelScope
  }

  const { data, error } = await getSupabase()
    .from('departments')
    .update(payload)
    .eq('id', id)
    .eq('company_id', DEFAULT_COMPANY_ID)
    .select('id, company_id, name, sort_order, is_active, personnel_scope')
    .single()

  if (error) throw toStoreError(error)
  const row = data as DepartmentRow
  return {
    id: row.id,
    companyId: row.company_id,
    name: row.name,
    sortOrder: row.sort_order,
    isActive: row.is_active,
    personnelScope: row.personnel_scope,
  }
}
