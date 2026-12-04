import { useEffect, useMemo, useState } from 'react'
import { Link, NavLink, useLocation } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import {
  Building2,
  ChevronDown,
  LogOut,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
} from 'lucide-react'
import { CompanyAiAssistant } from '@/components/ai/CompanyAiAssistant'
import { useAuth } from '@/lib/supabase/auth'
import { useNavigationPreviewProfile } from '@/lib/company/developer-preview-context'
import { canPreviewProfile } from '@/lib/company/profile-preview'
import { cn, emptyList } from '@/lib/utils'
import { RELEASE_HOME, SHARED_DRAFTS_PATH } from '@/lib/company/release-access'
import type { Department } from '@/lib/supabase/profiles'
import { departmentDirectoryQuery } from '@/lib/company/use-department-display-name'
import { readImpersonationState } from '@/lib/supabase/impersonation'
import { isChinaShipmentPreviewPath } from '@/lib/workspace/china-shipment-preview-navigation'
import { departmentGroups, unresolvedDepartmentName } from '@/lib/company/department-organization'
import { ReleaseAccessProvider, useReleaseAccess } from './release-access-context'
import { ReleasePageGate } from './ReleasePageGate'
import { ImpersonationViewRestore } from './ImpersonationViewRestore'
import {
  companyGroupIsActive,
  companyNavGroupsForProfile,
  companyNavItemActive,
  companyTopNavForProfile,
  insertMissingDepartmentGroups,
  sharedDraftsGroup,
  type CompanyNavItem,
} from './company-workspace-nav'
import { WorkspaceHeaderActions } from './WorkspaceHeaderActions'
import { DeveloperPreviewBar, DeveloperPreviewProvider } from './DeveloperPreview'
import {
  WorkspaceTabBar,
  WorkspaceTabPanels,
  useWorkspaceTabs,
} from './workspace-tabs'

const SIDEBAR_COLLAPSED_KEY = 'atelier:sidebar-collapsed'

function readCollapsed(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1'
  } catch {
    return false
  }
}

function pageLayoutFor(pathname: string) {
  if (pathname.includes('/design/file-manager') || pathname.includes('/design/styled-cuts')) return 'full' as const
  if (
    isChinaShipmentPreviewPath(pathname) ||
    pathname === '/drafts' ||
    /\/drafts\/all\/?$/.test(pathname) ||
    /\/drafts\/season\/[^/]+\/?$/.test(pathname)
  ) {
    return 'wide' as const
  }
  if (
    pathname.includes('/logistics/invoices') ||
    pathname.includes('/logistics/barcode-outbound-data-entry') ||
    pathname.includes('/logistics/bulk-outbound') ||
    pathname.includes('/logistics/finder') ||
    pathname.includes('/logistics/warehouses') ||
    pathname.includes('/logistics/temporary-warehouse') ||
    pathname.includes('/logistics/cargo-inbound')
  ) {
    return 'wide' as const
  }
  return 'default' as const
}

export function CompanyLayout() {
  return (
    <DeveloperPreviewProvider>
      <ReleaseAccessProvider><CompanyReleasedLayout /></ReleaseAccessProvider>
    </DeveloperPreviewProvider>
  )
}

function CompanyReleasedLayout() {
  const { scope } = useReleaseAccess()
  const { email, profile, session, signOut } = useAuth()
  const sessionUserId = session?.user.id
  const sessionProfile = profile?.id === sessionUserId ? profile : null
  const navigationProfile = useNavigationPreviewProfile(sessionProfile)
  const impersonation = readImpersonationState()
  const switchingAccount = Boolean(impersonation && sessionUserId === impersonation.targetId && sessionUserId !== impersonation.operatorId)
  const directory = departmentDirectoryQuery(true, sessionProfile, sessionUserId)
  const departmentsQuery = useQuery({
    ...directory,
    enabled: directory.enabled && (scope.unrestricted || canPreviewProfile(sessionProfile, session?.user.email ?? null) || switchingAccount
      || (navigationProfile?.status === 'active' && Boolean(navigationProfile.departmentId))),
  })
  useEffect(() => {
    if (departmentsQuery.error) console.warn('[sidebar] 부서 목록 조회 실패', departmentsQuery.error)
  }, [departmentsQuery.error])
  const departments = directory.enabled ? departmentsQuery.data ?? emptyList<Department>() : emptyList<Department>()
  return (
    <div className="flex h-full min-h-0">
      <CompanySidebar departments={departments} navigationProfile={navigationProfile} email={email} profile={sessionProfile} signOut={signOut} />
      <CompanyWorkspaceMain departments={departments} />
      {scope.unrestricted && <CompanyAiAssistant />}
    </div>
  )
}

function CompanySidebar({ departments, navigationProfile, email, profile, signOut }: {
  departments: Department[]
  navigationProfile: ReturnType<typeof useNavigationPreviewProfile>
} & Pick<ReturnType<typeof useAuth>, 'email' | 'profile' | 'signOut'>) {
  const location = useLocation()
  const { scope, materialNudgeViewer } = useReleaseAccess()
  const companyTopNav = useMemo(() => companyTopNavForProfile(navigationProfile), [navigationProfile])
  const [openTitles, setOpenTitles] = useState<Set<string>>(() => new Set())
  const [preferredDraftsGroup, setPreferredDraftsGroup] = useState<string | null>(null)
  const [collapsed, setCollapsed] = useState(readCollapsed)
  const navGroups = useMemo(() => {
    const departmentId = navigationProfile?.departmentId
    const organization = departmentGroups(departments).find(group => group.root?.id === departmentId || group.parts.some(part => part.record.id === departmentId))
    const organizationName = organization?.name !== unresolvedDepartmentName ? organization?.name : undefined
    const groups = companyNavGroupsForProfile(navigationProfile, materialNudgeViewer,
      organizationName ?? navigationProfile?.departmentOrganizationName ?? undefined)
    if (!scope.unrestricted) return groups
    return insertMissingDepartmentGroups(groups, departments)
  }, [navigationProfile, scope.unrestricted, departments, materialNudgeViewer])
  const activeDraftsGroup = sharedDraftsGroup(navGroups, preferredDraftsGroup)
  const flatNavItems = useMemo(
    () => [
      ...companyTopNav.map((item) => ({ ...item, tip: item.label })),
      ...navGroups.flatMap((group) =>
        group.items.filter(item => item.to !== SHARED_DRAFTS_PATH || group.title === activeDraftsGroup).map((item) => ({
          ...item,
          tip:
            group.title === item.label
              ? item.label
              : `${group.title} · ${item.label}`,
        })),
      ),
    ],
    [navGroups, companyTopNav, activeDraftsGroup],
  )

  useEffect(() => {
    const active = navGroups.find((group) =>
      companyGroupIsActive(group, location.pathname, activeDraftsGroup),
    )
    if (!active) return
    setOpenTitles((prev) => {
      if (prev.has(active.title)) return prev
      const next = new Set(prev)
      next.add(active.title)
      return next
    })
  }, [location.pathname, navGroups, activeDraftsGroup])

  function toggleGroup(title: string) {
    setOpenTitles((prev) => {
      const next = new Set(prev)
      if (next.has(title)) next.delete(title)
      else next.add(title)
      return next
    })
  }

  function toggleCollapsed() {
    setCollapsed((prev) => {
      const next = !prev
      try {
        localStorage.setItem(SIDEBAR_COLLAPSED_KEY, next ? '1' : '0')
      } catch {
        // ignore
      }
      return next
    })
  }

  return (
    <aside
      className={cn(
        'flex shrink-0 flex-col bg-sidebar text-sidebar-foreground transition-[width] duration-200',
        collapsed ? 'w-14' : 'w-60',
      )}
    >
      <div
        className={cn(
          'border-b border-white/10',
          collapsed ? 'px-2 py-3' : 'px-4 py-4',
        )}
      >
        <div
          className={cn(
            'flex items-center',
            collapsed ? 'flex-col gap-2' : 'justify-between gap-2',
          )}
        >
          <button
            type="button"
            onClick={() => {
              if (collapsed) toggleCollapsed()
            }}
            className={cn(
              'flex min-w-0 items-center gap-3 text-left',
              collapsed && 'justify-center',
            )}
            title={collapsed ? 'E&J · 사이드바 펼치기' : undefined}
          >
            <span
              className={cn(
                'flex shrink-0 items-center justify-center rounded-lg bg-white/10',
                collapsed ? 'size-8' : 'size-9',
              )}
            >
              <Building2 className="size-4" />
            </span>
            {!collapsed ? (
              <div className="min-w-0">
                <div className="truncate text-[10px] font-medium uppercase tracking-[0.2em] text-white/40">
                  Company
                </div>
                <div className="truncate text-sm font-semibold">E&J</div>
              </div>
            ) : null}
          </button>
          <button
            type="button"
            onClick={toggleCollapsed}
            className="rounded-md p-1.5 text-white/50 transition-colors hover:bg-sidebar-muted hover:text-white"
            aria-label={collapsed ? '사이드바 펼치기' : '사이드바 접기'}
            title={collapsed ? '사이드바 펼치기' : '사이드바 접기'}
          >
            {collapsed ? (
              <PanelLeftOpen className="size-4" />
            ) : (
              <PanelLeftClose className="size-4" />
            )}
          </button>
        </div>
      </div>

      <nav className="flex flex-1 flex-col overflow-y-auto p-2">
        <div className="mb-2 flex flex-col gap-0.5">
          {companyTopNav.map((item) => (
            <NavItem
              key={item.to}
              item={item}
              collapsed={collapsed}
              pathname={location.pathname}
            />
          ))}
        </div>
        {collapsed
          ? flatNavItems
              .filter((item) => !companyTopNav.some((top) => top.to === item.to))
              .map((item) => (
                <NavLink
                  key={`${item.tip}-${item.to}`}
                  to={item.to}
                  end={item.end}
                  title={item.tip}
                  className={() =>
                    cn(
                      'mb-0.5 flex items-center justify-center rounded-md p-2.5 transition-colors',
                      companyNavItemActive(item.to, location.pathname, item.end)
                        ? 'relative bg-sidebar-accent text-white before:absolute before:left-0 before:top-1/2 before:h-4 before:w-[3px] before:-translate-y-1/2 before:rounded-r-full before:bg-primary'
                        : 'text-white/65 hover:bg-sidebar-muted hover:text-white',
                    )
                  }
                >
                  <item.icon className="size-4 shrink-0" aria-label={item.label} />
                </NavLink>
              ))
          : navGroups.map((group, groupIndex) => {
              const directItem = group.standalone ? group.items[0] : undefined
              if (directItem) {
                return (
                  <div key={group.title} className={cn(groupIndex > 0 && 'mt-2')}>
                    <NavItem item={directItem} collapsed={false} pathname={location.pathname} />
                  </div>
                )
              }
              const open = openTitles.has(group.title)
              const active = companyGroupIsActive(group, location.pathname, activeDraftsGroup)
              return (
                <div
                  key={group.title}
                  className={cn(
                    'flex flex-col gap-0.5',
                    groupIndex > 0 && 'mt-2',
                  )}
                >
                  <button
                    type="button"
                    onClick={() => toggleGroup(group.title)}
                    aria-expanded={open}
                    className={cn(
                      'flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-[10px] font-medium uppercase tracking-wider transition-colors',
                      active
                        ? 'text-white/70 hover:bg-sidebar-muted hover:text-white/90'
                        : 'text-white/40 hover:bg-sidebar-muted hover:text-white/70',
                    )}
                  >
                    {group.title}
                    <ChevronDown
                      className={cn(
                        'size-3.5 shrink-0 transition-transform',
                        open ? 'rotate-0' : '-rotate-90',
                      )}
                    />
                  </button>
                  {open && group.items.length === 0 ? (
                    <p className="px-2.5 py-2 text-xs text-white/35">준비 중</p>
                  ) : null}
                  {open
                    ? group.items.map((item) => (
                        <NavItem
                          key={item.to}
                          item={item}
                          collapsed={false}
                          pathname={location.pathname}
                          activeGroup={item.to !== SHARED_DRAFTS_PATH || group.title === activeDraftsGroup}
                          onSelect={item.to === SHARED_DRAFTS_PATH ? () => setPreferredDraftsGroup(group.title) : undefined}
                        />
                      ))
                    : null}
                </div>
              )
            })}
      </nav>

      {!collapsed ? (
        <div className="border-t border-white/10 px-4 py-3 text-xs text-white/40">
          <div className="flex items-center gap-2">
            <Package className="size-3.5" />
            E&J Workspace
          </div>
          {profile?.displayName || email ? (
            <div
              className="mt-2 truncate text-white/50"
              title={email ?? undefined}
            >
              {profile?.displayName || email}
              {profile?.position ? ` · ${profile.position}` : ''}
            </div>
          ) : null}
          <button
            type="button"
            onClick={() => void signOut()}
            className="mt-2 flex items-center gap-2 rounded-md px-1 py-1 text-white/50 transition-colors hover:bg-sidebar-muted hover:text-white"
          >
            <LogOut className="size-3.5" />
            로그아웃
          </button>
        </div>
      ) : (
        <div className="flex flex-col items-center gap-3 border-t border-white/10 py-3 text-white/40">
          <Settings className="size-3.5" />
          <button
            type="button"
            onClick={() => void signOut()}
            className="rounded-md p-1.5 text-white/50 transition-colors hover:bg-sidebar-muted hover:text-white"
            aria-label="로그아웃"
            title="로그아웃"
          >
            <LogOut className="size-3.5" />
          </button>
        </div>
      )}
    </aside>
  )
}

function CompanyWorkspaceMain({ departments }: { departments: Department[] }) {
  const location = useLocation()
  const { tabs, activeId, openTab, closeTab } = useWorkspaceTabs()
  const { href, approvals, scope, handoverChecking } = useReleaseAccess()
  const visibleTabs = useMemo(() => tabs.filter(tab => href(tab.pathname + tab.search) === tab.pathname + tab.search
    || (!scope.unrestricted && tab.pathname === RELEASE_HOME && ['approvals', 'attendance'].includes(new URLSearchParams(tab.search).get('part') ?? '') && (approvals.loading || Boolean(approvals.error)))
    || (handoverChecking && tab.pathname === RELEASE_HOME && new URLSearchParams(tab.search).get('part') === 'approvals')), [tabs, href, scope.unrestricted, approvals.loading, approvals.error, handoverChecking])
  const pageLayout = pageLayoutFor(location.pathname)

  return (
    <main className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
      <div className="relative z-20 flex shrink-0 items-end border-b border-border bg-muted/40">
        <WorkspaceTabBar
          tabs={visibleTabs}
          activeId={activeId}
          onOpen={openTab}
          onClose={closeTab}
        />
        <WorkspaceHeaderActions />
      </div>
      <DeveloperPreviewBar departments={departments} />
      <div
        data-brand-page-scroll
        className={cn(
          'relative min-h-0 flex-1',
          pageLayout === 'full' ? 'overflow-hidden' : 'overflow-auto',
        )}
      >
        <div
          className={cn(
            pageLayout === 'full' && 'h-full min-h-0',
            pageLayout === 'wide' && 'w-full px-4 py-5 md:px-6 md:py-6',
            pageLayout === 'default' && 'mx-auto max-w-[1600px] p-6 md:p-8',
          )}
        >
          <ReleasePageGate>
            <ImpersonationViewRestore />
            <WorkspaceTabPanels tabs={visibleTabs} activeId={activeId} onClose={closeTab} />
          </ReleasePageGate>
        </div>
      </div>
    </main>
  )
}

function NavItem({
  item,
  collapsed,
  pathname,
  activeGroup = true,
  onSelect,
}: {
  item: CompanyNavItem
  collapsed: boolean
  pathname: string
  activeGroup?: boolean
  onSelect?: () => void
}) {
  const Icon = item.icon
  const active = activeGroup && companyNavItemActive(item.to, pathname, item.end)
  return (
    <Link
      to={item.to}
      onClick={onSelect}
      aria-current={active ? 'page' : undefined}
      title={collapsed ? item.label : undefined}
      className={
        cn(
          'flex items-center rounded-md transition-colors',
          collapsed ? 'justify-center p-2.5' : 'gap-2.5 px-2.5 py-2 text-sm',
          active
            ? 'relative bg-sidebar-accent text-white before:absolute before:left-0 before:top-1/2 before:h-4 before:w-[3px] before:-translate-y-1/2 before:rounded-r-full before:bg-primary'
            : 'text-white/65 hover:bg-sidebar-muted hover:text-white',
        )
      }
    >
      <Icon className="size-4 shrink-0" aria-label={collapsed ? item.label : undefined} />
      {collapsed ? null : item.label}
    </Link>
  )
}
