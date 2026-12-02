import { hasPermission } from '../../lib/company/permissions.ts'
import { showAccessIpMenu } from '../../lib/company/access-ip.ts'
import { canOpenSharedDrafts, releaseAccess, releaseHref, RELEASE_DEPARTMENT_SITES, SHARED_DRAFTS_PATH, type ReleaseProfile } from '../../lib/company/release-access.ts'
import { MATERIAL_REQUESTS_PATH } from '../../lib/workspace/material-request-navigation.ts'
import { departmentGroups, departmentOrganizationName, safeDepartmentName, unresolvedDepartmentName, type OrganizationDepartment } from '../../lib/company/department-organization.ts'
import type { LucideIcon } from 'lucide-react'
import {
  canAccessBrandManagement,
  canAccessMamamIdeaInbox,
  canAccessOperationsSupport,
} from '../../lib/company/capabilities.ts'
import {
  canViewOperationsSection,
  operationsSectionFromPath,
  operationsSectionHref,
} from '../../features/operations-support/operations-support-sections.ts'
import {
  Boxes,
  Building2,
  CalendarCheck,
  CalendarDays,
  Camera,
  ChartColumn,
  ClipboardList,
  ClipboardCheck,
  Clock,
  FlaskConical,
  FileSpreadsheet,
  FileText,
  FolderTree,
  Hash,
  Home,
  Images,
  Inbox,
  LayoutGrid,
  Lightbulb,
  ListChecks,
  Network,
  PackagePlus,
  PenLine,
  ScanBarcode,
  Search,
  Settings2,
  Shirt,
  Sparkles,
  Store,
  Table2,
  Tag,
  Truck,
  Upload,
  UserRound,
  Users,
  Warehouse,
} from 'lucide-react'

export type CompanyNavItem = {
  to: string
  label: string
  icon: LucideIcon
  end?: boolean
}

export type CompanyNavGroup = {
  title: string
  items: CompanyNavItem[]
  standalone?: boolean
}

export const companyTopNav: CompanyNavItem[] = [
  { to: '/', label: 'E&J 홈', icon: Home, end: true },
  { to: '/settings/profile', label: 'My home', icon: UserRound },
  { to: '/operations', label: '운영 현황', icon: ChartColumn },
  { to: '/products', label: '전체 상품', icon: Shirt },
  { to: '/schedule', label: '일정', icon: CalendarDays },
  { to: '/org-chart', label: '조직도', icon: Network },
]

/** B2B 사업팀 메뉴. 부서 목록의 빈 칸에만 붙이고 다른 부서 메뉴와 섞지 않는다. */
export const dutyFreeNavItem: CompanyNavItem = {
  to: '/b2b/duty-free',
  label: '면세',
  icon: Store,
}

const sharedDraftsItem: CompanyNavItem = { to: SHARED_DRAFTS_PATH, label: '기획안', icon: Lightbulb }

function departmentShowsSharedDrafts(title: string) {
  return departmentSidebarLabel(title) !== '중국'
}

function departmentMenuItems(title: string): CompanyNavItem[] {
  return title === 'B2B 사업' ? [dutyFreeNavItem] : []
}

export const companyNavGroups: CompanyNavGroup[] = [
  {
    title: '테스트',
    items: [{ to: '/test/spin360', label: '360 상세이미지 생성', icon: FlaskConical }],
  },
  {
    title: '기획',
    items: [
      sharedDraftsItem,
      { to: MATERIAL_REQUESTS_PATH, label: '자재요청', icon: PackagePlus },
      { to: '/work-requests/planning', label: '부서 업무', icon: ClipboardList },
    ],
  },
  {
    title: 'Visual',
    items: [
      { to: '/work-requests/design', label: '부서 업무', icon: ClipboardList },
      { to: '/design/work-request-management', label: '작업 요청 관리', icon: ClipboardCheck },
      { to: '/design/styled-cuts', label: '연출 컷 제작', icon: Camera },
      { to: '/design/file-manager', label: '이미지 업로드', icon: Images },
    ],
  },
  {
    title: 'MD',
    items: [
      { to: '/product-work/md', label: '상품 정보', icon: LayoutGrid },
      { to: '/work-requests/md', label: '부서 업무', icon: ClipboardList },
    ],
  },
  {
    title: '물류',
    items: [
      { to: '/product-work/logistics', label: '상품 정보', icon: Boxes },
      { to: '/work-requests/logistics', label: '부서 업무', icon: ClipboardList },
      { to: '/logistics/operations', label: '물류 운영관리', icon: ClipboardList },
      { to: '/logistics/invoices', label: '온라인 송장작업', icon: FileSpreadsheet },
      {
        to: '/logistics/barcode-outbound-data-entry',
        label: '(임시) 바코드 출고 데이터입력',
        icon: PenLine,
      },
      { to: '/logistics/bulk-outbound', label: '바코드 출고', icon: Truck },
      { to: '/logistics/finder', label: '창고 파인더', icon: Search },
      { to: '/logistics/warehouses', label: '창고 관리', icon: Warehouse },
      { to: '/logistics/box-labeling', label: '박스 라벨링', icon: Tag },
      { to: '/logistics/cargo-inbound', label: '화물 입고', icon: PackagePlus },
      { to: '/logistics/room-list', label: '방별리스트', icon: ListChecks },
    ],
  },
  {
    title: '중국팀',
    items: [
      { to: '/china/work-orders', label: '중국 업무', icon: FileText },
    ],
  },
  {
    title: '운영지원',
    items: [
      { to: operationsSectionHref('attendance'), label: '근태', icon: Clock },
      { to: operationsSectionHref('leave'), label: '연차', icon: CalendarCheck },
      { to: operationsSectionHref('people'), label: '조직·멤버', icon: Network },
      { to: '/settings/permissions', label: '권한·담당자 설정', icon: Users },
      { to: operationsSectionHref('settings'), label: '회사 설정', icon: Settings2 },
    ],
  },
  {
    title: '데이터',
    items: [
      { to: '/data/all', label: '상품 데이터', icon: Table2 },
      { to: '/data/upload', label: '일괄 업로드', icon: Upload },
      { to: '/barcodes', label: '88바코드 관리', icon: ScanBarcode },
      { to: '/sabangnet-codes', label: '사방넷 코드 관리', icon: Hash },
      { to: '/usage-codes', label: '업체별 코드 관리', icon: Store },
      { to: '/partner-codes', label: '거래처 코드', icon: Building2 },
      {
        to: '/settings/product-categories',
        label: '카테고리 관리',
        icon: FolderTree,
      },
    ],
  },
  {
    title: '설정',
    items: [
      { to: '/settings/access-ip', label: '접속·출근 IP 기록', icon: Network },
      { to: '/settings/fields', label: '업로드 항목', icon: ListChecks },
      { to: '/settings/usage-targets', label: '출고업체', icon: Store },
      { to: '/settings/ai', label: 'AI 설정', icon: Sparkles },
      { to: '/brands', label: '브랜드 관리', icon: Building2 },
    ],
  },
]

export const membersNavItem: CompanyNavItem = {
  to: '/members',
  label: '멤버·권한',
  icon: Users,
}

const mamamInboxGroup: CompanyNavGroup = {
  title: '아이디어 공모전',
  items: [{ to: '/idea-contest', label: '접수 리스트', icon: Inbox }],
}

const sabangnetTestGroup: CompanyNavGroup = {
  title: '사방넷TEST',
  standalone: true,
  items: [{ to: '/test/sabangnet', label: '사방넷TEST', icon: FlaskConical }],
}

export function companyNavGroupsForProfile(
  profile: (NonNullable<Parameters<typeof canAccessOperationsSupport>[0]> & ReleaseProfile) | null,
  materialNudgeViewer = false,
  organizationName?: string,
) {
  const scope = releaseAccess(profile)
  const showBrandManagement = canAccessBrandManagement(profile)
  const visibleGroups = companyNavGroups.flatMap((group) => {
    if (group.title !== '운영지원') {
      const items = showBrandManagement
        ? group.items
        : group.items.filter(item => item.to !== '/brands')
      const allowedItems = items.filter(item => item.to !== SHARED_DRAFTS_PATH && (!item.to.startsWith('/work-requests/') || scope.unrestricted || scope.departmentSite?.pages.some(path=>path===item.to) || (scope.logistics && item.to==='/work-requests/logistics')) && releaseHref(profile, item.to, false, materialNudgeViewer) !== null && (item.to !== '/settings/access-ip' || showAccessIpMenu(profile)))
      return allowedItems.length > 0 ? [{ ...group, items: allowedItems }] : []
    }
    const showPermissions = scope.operations || hasPermission(profile, 'permissions.manage') || hasPermission(profile, 'approvers.manage') || hasPermission(profile, 'partner.manage')
    // 운영지원 메뉴는 업무마다 기존 파트 권한으로 따로 노출한다.
    const items = group.items.filter(item => {
      if (releaseHref(profile, item.to) === null) return false
      const section = operationsSectionFromPath(item.to)
      return section ? canViewOperationsSection(profile, section) : showPermissions
    })
    return items.length > 0 ? [{ ...group, items }] : []
  })
  const departmentTitle = canOpenSharedDrafts(profile) && profile?.departmentId
    ? scope.departmentSite?.title ?? departmentSidebarLabel(
      organizationName ?? departmentOrganizationName({ name: profile.departmentName ?? '' }),
    )
    : null
  const departmentItems = departmentTitle
    ? departmentMenuItems(departmentTitle).filter(item => releaseHref(profile, item.to) !== null)
    : []
  const departmentGroups = !scope.unrestricted && departmentTitle && departmentShowsSharedDrafts(departmentTitle)
    && !visibleGroups.some(group => group.title === departmentTitle)
    ? [...visibleGroups, { title: departmentTitle, items: departmentItems }]
    : visibleGroups
  // Restore planning even if its other items were filtered. Its members and
  // departments offering drafts use the same workspace route.
  const sharedGroups = departmentGroups.map(group => {
    const hasSharedDrafts = departmentShowsSharedDrafts(group.title) && (scope.unrestricted
      ? RELEASE_DEPARTMENT_SITES.some(site => site.title === group.title) || group.title === departmentTitle
      : group.title === departmentTitle)
    return hasSharedDrafts ? { ...group, items: [sharedDraftsItem, ...group.items] } : group
  })
  if (!scope.unrestricted) return sharedGroups
  return [
    ...sharedGroups,
    ...(canAccessMamamIdeaInbox(profile) ? [mamamInboxGroup] : []),
    sabangnetTestGroup,
  ]
}

export function companyTopNavForProfile(profile: ReleaseProfile | null) {
  return companyTopNav.filter(item => releaseHref(profile, item.to) !== null)
}

export function companyNavItemActive(to: string, pathname: string, end?: boolean) {
  if (end || to === '/') return pathname === '/' || pathname === ''
  return pathname === to || pathname.startsWith(`${to}/`)
}

export function sharedDraftsGroup(groups: CompanyNavGroup[], preferred: string | null) {
  const recipients = groups.filter(group => group.items.some(item => item.to === SHARED_DRAFTS_PATH))
  return recipients.find(group => group.title === preferred)?.title ?? recipients[0]?.title
}

export function companyGroupIsActive(group: CompanyNavGroup, pathname: string, activeDraftsGroup?: string) {
  return group.items.some(item => (item.to !== SHARED_DRAFTS_PATH || group.title === activeDraftsGroup)
    && companyNavItemActive(item.to, pathname, item.end))
}

/** 사이드바 표시 이름. 부서 이름의 팀·Team은 빼 둔다. */
export function departmentSidebarLabel(name: string) {
  const safe = safeDepartmentName(name)
  return safe === unresolvedDepartmentName ? '' : safe.replace(/team/gi, '').replace(/팀/g, '').replace(/\s+/g, ' ').trim()
}

/** 사이드바에 따로 두지 않는 부서. */
const HIDDEN_DEPARTMENT_LABELS = new Set(['운영진'])

/** 이미 같은 이름 메뉴가 있는 부서는 빼고, 화면만 있는 빈 메뉴를 만든다. */
export function missingDepartmentNavGroups(
  departments: OrganizationDepartment[],
  groups: CompanyNavGroup[],
): CompanyNavGroup[] {
  const taken = new Set(groups.map((group) => departmentSidebarLabel(group.title).toLocaleLowerCase('ko')))
  const seen = new Set<string>()
  const missing: CompanyNavGroup[] = []
  for (const department of departmentGroups(departments)) {
    const title = departmentSidebarLabel(department.name)
    const key = title.toLocaleLowerCase('ko')
    if (!title || HIDDEN_DEPARTMENT_LABELS.has(title) || taken.has(key) || seen.has(key)) continue
    seen.add(key)
    const items = departmentMenuItems(title)
    if (departmentShowsSharedDrafts(title)) items.unshift(sharedDraftsItem)
    if (items.length > 0) missing.push({ title, items })
  }
  return missing
}

export function insertMissingDepartmentGroups(
  groups: CompanyNavGroup[],
  departments: OrganizationDepartment[],
) {
  const missing = missingDepartmentNavGroups(departments, groups)
  if (missing.length === 0) return groups
  const index = groups.findIndex((group) => group.title === '데이터')
  if (index < 0) return [...groups, ...missing]
  return [...groups.slice(0, index), ...missing, ...groups.slice(index)]
}
