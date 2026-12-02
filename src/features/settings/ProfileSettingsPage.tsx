import { PageHeader } from '@/components/layout/PageHeader'
import { HomeAttendanceSummary } from '@/features/home/HomeAttendanceSummary'
import { LateArrivalHeaderButton } from '@/features/home/LateArrivalClockIn'
import { HolidayWorkConfirmationHeaderButton } from './HolidayWorkConfirmationHeaderButton'
import { AttendanceClockInReminder } from '@/features/home/AttendanceEntryGate'
import { LateStatementApprovalList, LateStatementNoticeDialog } from '@/features/home/LateStatementReview'
import { LateArrivalAppealNoticeDialog } from '@/features/home/LateArrivalAppeal'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { useAuth } from '@/lib/supabase/auth'
import { capabilityLabel } from '@/lib/company/capabilities'
import { usePagePreview } from '@/lib/company/page-preview-context'
import { useDepartmentDisplayNameResolver } from '@/lib/company/use-department-display-name'
import { Fragment, useEffect } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useRenderWatch } from '@/lib/diagnostics'
import { LeaveApprovalPanel } from '@/features/operations-support/LeaveApprovalPanel'
import { HolidayWorkPanel } from '@/features/operations-support/HolidayWorkPanel'
import { WorkRequestHubPage } from '@/features/work-requests/WorkRequestHubPage'
import { VisualWorkNoticeDetail } from '@/features/work-requests/VisualWorkNoticeDetail'
import { WORK_REQUEST_VIEW_PARAMS } from '@/features/work-requests/work-request-navigation'
import { ReleaseAccessProvider, useReleaseAccess } from '@/components/layout/release-access-context'
import { WorkspaceTabActivityContext, useWorkspaceTabActivity } from '@/components/layout/workspace-tab-activity'
import { releasePersonalPart } from '@/lib/company/release-access'
import { isPreviewProfile } from '@/lib/company/profile-preview'
import { CompanyMeetingsPage } from '@/features/meetings/CompanyMeetingsPage'
import { MyHomeNotificationBadge, MyHomeNotificationList, MyHomeWorkNoticeDetail, PersonalWorkFeedbackNotificationList, VisualWorkflowNotificationList } from './MyHomeNotificationList'
import { HomeNoticeBoard } from './HomeNoticeBoard'
import { MyAttendanceStartPanel } from './MyAttendanceStartPanel'
import { MyAttendancePanel } from './MyAttendancePanel'
import { MyWorkBoard } from './MyWorkBoard'
import { PERSONAL_WORK_FEEDBACK_PARAM } from './use-personal-work-feedback-notices'
import { DepartureHandoverDrawer } from './DepartureHandoverDrawer'
import { DEPARTURE_HANDOVER_PARAM } from '@/lib/supabase/departure-handover'
import { OvertimePanel } from './OvertimePanel'
import { RequiredInformationButton } from './RequiredInformationButton'
import './personal-requests.css'

function formatHireDate(value: string | null | undefined) {
  const matched = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value?.trim() ?? '')
  if (!matched) return '입사일 미등록'
  const month = Number(matched[2])
  const day = Number(matched[3])
  if (month < 1 || month > 12 || day < 1 || day > 31) return '입사일 미등록'
  return `${matched[1]}년 ${month}월 ${day}일`
}

type PersonalPart = 'work' | 'my-work' | 'my-attendance' | 'profile' | 'overtime' | 'approvals' | 'company-notice' | 'department-notice' | 'meetings' | 'attendance'

const overviewTabs = [{ id: 'my-attendance', label: 'My Schedule' }, { id: 'my-work', label: '내 업무' }] as const

function personalPart(value: string | null): PersonalPart {
  if (
    value === 'work' ||
    value === 'my-work' ||
    value === 'profile' ||
    value === 'overtime' ||
    value === 'approvals' ||
    value === 'company-notice' ||
    value === 'department-notice' ||
    value === 'meetings' ||
    value === 'attendance'
  ) {
    return value
  }
  return 'my-attendance'
}

export function ProfileSettingsPage() {
  return <ReleaseAccessProvider><ProfileSettingsContent /></ReleaseAccessProvider>
}

function ProfileSettingsContent() {
  useRenderWatch('ProfileSettingsPage')
  const { profile, email, session } = useAuth()
  const preview = usePagePreview()
  const release = useReleaseAccess()
  const feedbackActorId = !preview?.active && !isPreviewProfile(release.profile) && profile?.status === 'active' &&
    profile.id === session?.user.id && profile.id === release.profile?.id ? profile.id : undefined
  const { approvals, departments } = release
  const active = useWorkspaceTabActivity()
  const [searchParams, setSearchParams] = useSearchParams()
  const part = personalPart(searchParams.get('part'))
  const resolveDepartmentName = useDepartmentDisplayNameResolver(active && part === 'profile' && profile?.status === 'active')
  const handoverId = searchParams.get(DEPARTURE_HANDOVER_PARAM)
  const handoverLink = handoverId && /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(handoverId) ? handoverId : null
  const canViewPersonalPart = (name: PersonalPart) => releasePersonalPart(release.profile, name, release.approver)
    || (name === 'approvals' && release.handoverViewer)
  function selectPart(next: PersonalPart) {
    if (!canViewPersonalPart(next)) return
    const params = new URLSearchParams(searchParams)
    if(next!==part) for(const key of ['workNotice','request','leaveNotice','lateStatement','lateRole','meeting','round', PERSONAL_WORK_FEEDBACK_PARAM, DEPARTURE_HANDOVER_PARAM, ...WORK_REQUEST_VIEW_PARAMS])params.delete(key)
    if (next === 'my-attendance') params.delete('part')
    else params.set('part', next)
    setSearchParams(params, { replace: true })
  }
  const hasDepartments = departments.length > 0
  const noDepartments = !hasDepartments && !approvals.loading && !approvals.error
  const showDepartmentTab = preview?.facts?.departmentApprover ?? release.approver
  const permitted = canViewPersonalPart(part) && (part !== 'attendance' || showDepartmentTab)
  const visiblePart = !permitted || (part === 'attendance' && !showDepartmentTab) ? 'my-attendance' : part
  const tabs: { id: PersonalPart; label: string }[] = release.scope.unrestricted ? [
    ...overviewTabs, { id: 'profile', label: '내 정보' },
    { id: 'overtime', label: '야근' }, { id: 'work', label: '작업 요청' },
    { id: 'approvals', label: '승인할 신청' }, { id: 'company-notice', label: '회사 공지' },
    { id: 'department-notice', label: '부서 공지' }, { id: 'meetings', label: '회의' },
    ...(showDepartmentTab ? [{ id: 'attendance' as const, label: '담당 부서 출근시간' }] : []),
  ] : [...overviewTabs, { id: 'overtime', label: '야근' }, { id: 'meetings', label: '회의' }, { id: 'work', label: '작업 요청' },
    ...(canViewPersonalPart('approvals') ? [{ id: 'approvals' as const, label: '승인할 신청' }] : []),
    ...(release.approver ? [{ id: 'attendance' as const, label: '담당 부서 출근시간' }] : [])]
  useEffect(() => {
    if (!active || permitted || ((part === 'approvals' || part === 'attendance') && approvals.loading)
      || (part === 'approvals' && release.handoverChecking)) return
    setSearchParams(previous => { const next = new URLSearchParams(previous); next.delete('part'); return next }, { replace: true })
  }, [active, permitted, part, approvals.loading, release.handoverChecking, setSearchParams])

  return (
    <div>
      <div className="mb-6 grid grid-cols-1 items-center gap-3 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] sm:[&>div]:mb-0">
        <PageHeader title="My home" />
        <div className="flex min-w-0 flex-col items-center gap-2">
          {active && <AttendanceClockInReminder />}
          <div className="flex flex-wrap justify-center gap-2"><RequiredInformationButton /><LateArrivalHeaderButton /><HolidayWorkConfirmationHeaderButton key={profile?.id} /></div>
        </div>
        <div className="sm:justify-self-end"><HomeAttendanceSummary /></div>
      </div>

      <div className="personal-page-tabs" role="tablist" aria-label="My home 메뉴">
        {tabs.filter(tab => canViewPersonalPart(tab.id)).map(tab => <Fragment key={tab.id}>
          {release.scope.unrestricted && tab.id === 'approvals' && <span className="personal-page-tab-split" aria-hidden="true" />}
          <button type="button" role="tab" id={`personal-${tab.id}-tab`} className={tab.id === 'attendance' ? 'personal-page-tab-end' : undefined} aria-selected={visiblePart === tab.id} aria-controls={`personal-${tab.id}-panel`} onClick={() => selectPart(tab.id)}>{tab.label}<MyHomeNotificationBadge tab={tab.id} /></button>
        </Fragment>)}
      </div>
      {['meetings','my-attendance','approvals','overtime','attendance'].includes(visiblePart) && <MyHomeNotificationList key={visiblePart} tab={visiblePart as 'meetings'|'my-attendance'|'approvals'|'overtime'|'attendance'} />}
      <MyHomeWorkNoticeDetail />
      {visiblePart !== 'work' && <VisualWorkNoticeDetail />}
      {visiblePart === 'work' && <div id="personal-work-panel" role="tabpanel" aria-labelledby="personal-work-tab"><VisualWorkflowNotificationList /><WorkRequestHubPage /></div>}
      {visiblePart === 'company-notice' && <div id="personal-company-notice-panel" role="tabpanel" aria-labelledby="personal-company-notice-tab"><HomeNoticeBoard kind="company" /></div>}
      {visiblePart === 'department-notice' && <div id="personal-department-notice-panel" role="tabpanel" aria-labelledby="personal-department-notice-tab"><HomeNoticeBoard kind="department" /></div>}
      {visiblePart === 'meetings' && <div id="personal-meetings-panel" role="tabpanel" aria-labelledby="personal-meetings-tab"><CompanyMeetingsPage showHeading={false} /></div>}
      <WorkspaceTabActivityContext.Provider value={active && visiblePart === 'my-attendance'}>
        <div id="personal-my-attendance-panel" role="tabpanel" aria-labelledby="personal-my-attendance-tab" hidden={visiblePart !== 'my-attendance'}><MyAttendancePanel key={profile?.id ?? 'signed-out'} /></div>
      </WorkspaceTabActivityContext.Provider>
      {releasePersonalPart(release.profile, 'my-work') && <div id="personal-my-work-panel" role="tabpanel"
        aria-labelledby="personal-my-work-tab" hidden={visiblePart !== 'my-work'}>
        {active && visiblePart === 'my-work' && <PersonalWorkFeedbackNotificationList />}
        <MyWorkBoard key={`${release.profile?.id}:${feedbackActorId ?? 'preview'}`} feedbackActorId={feedbackActorId}
          active={active && visiblePart === 'my-work'}
          noticeId={searchParams.get(PERSONAL_WORK_FEEDBACK_PARAM) || undefined} onCloseNotice={() => setSearchParams(previous => {
            const next = new URLSearchParams(previous)
            next.delete(PERSONAL_WORK_FEEDBACK_PARAM)
            return next
          }, { replace: true })} />
      </div>}
      {visiblePart === 'overtime' && <div id="personal-overtime-panel" role="tabpanel" aria-labelledby="personal-overtime-tab"><OvertimePanel /></div>}
      {visiblePart === 'attendance' && showDepartmentTab && <div id="personal-attendance-panel" role="tabpanel" aria-labelledby="personal-attendance-tab">
        {approvals.error && <p className="personal-page-notice is-error" role="alert">
          {hasDepartments ? '담당 부서 정보를 다시 불러오지 못했습니다. 아래 내용이 최신이 아닐 수 있으니 잠시 후 다시 확인해 주세요.'
            : '담당 부서 정보를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.'}
        </p>}
        {showDepartmentTab && !approvals.error && !approvals.loading ? <MyAttendanceStartPanel departmentIds={departments} />
          : approvals.loading ? <p className="personal-page-notice" role="status">담당 부서 정보를 불러오는 중입니다.</p>
          : noDepartments && <p className="personal-page-notice">지정된 담당 부서가 없어 설정할 직원이 없습니다. 담당 지정은 운영지원팀에 요청해 주세요.</p>}
      </div>}
      {visiblePart === 'approvals' && <div id="personal-approvals-panel" role="tabpanel" aria-labelledby="personal-approvals-tab">
        {releasePersonalPart(release.profile, 'approvals', release.approver) && <>
          {noDepartments && !release.handoverViewer && <p className="personal-page-notice">지정된 승인 담당이 아니면 목록이 비어 있을 수 있습니다.</p>}
          <LateStatementApprovalList />
          <LeaveApprovalPanel />
          <HolidayWorkPanel key={profile?.id} scope="review" />
        </>}
        {active && feedbackActorId && handoverLink && <DepartureHandoverDrawer key={`${feedbackActorId}:${handoverLink}`} actor={feedbackActorId} employee={handoverLink}
          onClose={() => setSearchParams(previous => { const next = new URLSearchParams(previous); next.delete(DEPARTURE_HANDOVER_PARAM); return next }, { replace: true })} />}
      </div>}
      <LateStatementNoticeDialog />
      <LateArrivalAppealNoticeDialog />
      {release.scope.unrestricted && <div id="personal-profile-panel" role="tabpanel" aria-labelledby="personal-profile-tab" hidden={visiblePart !== 'profile'}>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <Card>
          <CardHeader>
            <CardTitle>프로필</CardTitle>
            <CardDescription>
              확인한 본명은 직접 바꿀 수 없습니다. 개명이나 오타, 직급·입사일
              변경은 운영지원팀 또는 담당자에게 요청해 주세요.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <p className="text-sm font-medium">본명</p>
              <p className="rounded-md border border-border bg-muted/30 px-3 py-2 text-sm">
                {profile?.displayName?.trim() || '본명 미입력'}
              </p>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <p className="text-sm font-medium">팀</p>
                <p className="rounded-md border border-border bg-muted/30 px-3 py-2 text-sm">
                  {resolveDepartmentName(profile?.departmentName ?? profile?.departmentId) ?? '팀 미정'}
                </p>
              </div>
              <div className="space-y-1.5">
                <p className="text-sm font-medium">직책</p>
                <p className="rounded-md border border-border bg-muted/30 px-3 py-2 text-sm">
                  {profile?.position?.trim() || '직책 미정'}
                </p>
              </div>
              <div className="space-y-1.5">
                <p className="text-sm font-medium">직급</p>
                <p className="rounded-md border border-border bg-muted/30 px-3 py-2 text-sm">
                  {profile?.jobGrade?.trim() || '직급 미정'}
                </p>
              </div>
              <div className="space-y-1.5">
                <p className="text-sm font-medium">입사일</p>
                <p className="rounded-md border border-border bg-muted/30 px-3 py-2 text-sm">
                  {formatHireDate(profile?.hireDate)}
                </p>
              </div>
            </div>
            <p className="text-xs text-muted-foreground">
              본명, 팀, 직책, 직급, 입사일 변경은 운영지원팀 또는 담당자에게 요청해 주세요.
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>계정 정보</CardTitle>
            <CardDescription>로그인 계정과 회사 업무 역량입니다.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <div>
              <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                이메일
              </div>
              <div className="mt-1">{email ?? profile?.email ?? '—'}</div>
            </div>

            <div>
              <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                업무 역량
              </div>
              {profile?.capabilities.length ? (
                <ul className="mt-2 space-y-2">
                  {profile.capabilities.map((capability) => (
                    <li
                      key={capability}
                      className="rounded-md border border-border px-3 py-2"
                    >
                      {capabilityLabel(capability)}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-1 text-muted-foreground">지정된 역량 없음</p>
              )}
              <p className="mt-2 text-xs text-muted-foreground">
                역량 변경은 멤버 관리자에게 요청해 주세요. 승인된 직원은 모든
                브랜드를 조회할 수 있습니다.
              </p>
            </div>
          </CardContent>
        </Card>
      </div>
      </div>}
    </div>
  )
}
