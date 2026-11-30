import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowUpRight, Building2, ChevronLeft, ChevronRight, LayoutGrid, List, Printer, Search, Users, X } from 'lucide-react'
import { useWorkspaceTabActivity } from '@/components/layout/workspace-tab-activity'
import { Button } from '@/components/ui/button'
import type { OrgChartMember } from '@/lib/supabase/profiles'
import { personInitials } from '@/lib/company/person-name'
import { useRenderWatch } from '@/lib/diagnostics'
import { formatNumber } from '@/lib/utils'
import { useAuth } from '@/lib/supabase/auth'
import { useDepartmentApprovers } from '@/features/operations-support/use-department-approvers'
import type { DepartmentApprover } from '@/lib/supabase/department-approvers'
import './org-directory.css'

type DirectoryTeam = { id: string; name: string; members: OrgChartMember[] }
type DirectoryGroup = DirectoryTeam & { parts?: DirectoryTeam[] }
const PLANNING_NAME = '기획팀'
const PLANNING_GROUP_ID = 'directory-planning'
const PEOPLE_PAGE_SIZE = 30
function departmentPriority(team: DirectoryTeam) {
  if (team.name.trim() === '운영진') return 0
  return team.id === 'unassigned' ? 2 : 1
}
const displayName = (member: OrgChartMember) => member.displayName?.trim() || '이름 없음'

function groupDirectoryTeams(sourceTeams: DirectoryTeam[]): DirectoryGroup[] {
  const teams: DirectoryGroup[] = []
  const parts: DirectoryTeam[] = []
  const common: DirectoryTeam[] = []
  for (const team of sourceTeams) {
    const name = team.name.trim()
    const partName = /^기획팀_\[([^\]]+)\]$/.exec(name)?.[1]?.trim()
    if (partName) parts.push({ ...team, name: partName })
    else if (name === PLANNING_NAME) common.push(team)
    else teams.push(team)
  }
  if (parts.length) {
    parts.sort((a, b) => a.name.localeCompare(b.name, 'ko', { numeric: true }))
    parts.push(...common.filter(team => team.members.length).map(team => ({ ...team, name: '공통' })))
    teams.push({ id: PLANNING_GROUP_ID, name: PLANNING_NAME, parts, members: parts.flatMap(part => part.members) })
  } else teams.push(...common)
  return teams.sort((a, b) => departmentPriority(a) - departmentPriority(b) || a.name.localeCompare(b.name, 'ko'))
}

function matchesSearch(value: string, needle: string) {
  return value.toLocaleLowerCase('ko').includes(needle)
}

function filterTeam(team: DirectoryTeam, needle: string, department = team.name) {
  if (matchesSearch(department, needle)) return team
  const members = team.members.filter(member =>
    matchesSearch([displayName(member), member.position, member.jobGrade, department].filter(Boolean).join(' '), needle),
  )
  return members.length ? { ...team, members } : null
}

function approvalSignature(settings: DepartmentApprover[] | undefined) {
  return JSON.stringify((['leave', 'overtime'] as const).map(type => {
    const setting = settings?.find(item => item.type === type)
    return [setting?.approverId ?? null, setting?.substituteId ?? null]
  }))
}

function OrgDirectoryPrint({ teams, people, departments }: { teams: DirectoryGroup[]; people: number; departments: number }) {
  return (
    <article className="org-directory-print" aria-hidden="true">
      <header className="org-print-header">
        <div className="org-print-title">
          <span>E&amp;J</span>
          <h1>조직도</h1>
        </div>
        <dl className="org-print-summary">
          <div><dt>부서</dt><dd>{formatNumber(departments)}개</dd></div>
          <div><dt>등록 직원</dt><dd>{formatNumber(people)}명</dd></div>
        </dl>
      </header>
      <div className="org-print-teams">
        {teams.map(team => (
          <section key={team.id} className={departmentPriority(team) === 0 ? 'org-print-team org-print-leadership' : 'org-print-team'}>
            <header>
              <h2>{team.name}</h2>
              <span>{formatNumber(team.members.length)}명</span>
            </header>
            {(team.parts ?? [team]).map(part => (
              <div key={part.id} className={team.parts ? 'org-print-part' : undefined}>
                {team.parts && <h3>{part.name}</h3>}
                {part.members.length ? (
                  <ul>
                    {part.members.map(member => {
                      const titles = [member.position, member.jobGrade].map(title => title?.trim()).filter(Boolean)
                      return (
                        <li key={member.id}>
                          <strong>{displayName(member)}</strong>
                          {titles.length > 0 && <span>{[...new Set(titles)].join(' · ')}</span>}
                        </li>
                      )
                    })}
                  </ul>
                ) : <p className="org-print-empty">등록 직원 없음</p>}
              </div>
            ))}
          </section>
        ))}
      </div>
    </article>
  )
}

export function OrgDirectory({ teams: sourceTeams, loading, failed, titlesFailed, onRetry, onRetryTitles }: {
  teams: DirectoryTeam[]; loading: boolean; failed: boolean; titlesFailed: boolean
  onRetry: () => void; onRetryTitles: () => void
}) {
  useRenderWatch('OrgDirectory')
  const active = useWorkspaceTabActivity()
  const teams = useMemo(() => groupDirectoryTeams(sourceTeams), [sourceTeams])
  const { profile, session } = useAuth()
  const approvals = useDepartmentApprovers()
  const currentUserId = session?.user.id
  const currentDepartmentId = profile?.departmentId
  const planningTeam = teams.find(team => team.id === PLANNING_GROUP_ID)
  const currentTeamId = planningTeam?.parts?.some(part => part.id === currentDepartmentId) ? PLANNING_GROUP_ID : currentDepartmentId
  const memberNames = useMemo(() => new Map(teams.flatMap(team => team.members.map(member => [member.id, displayName(member)] as const))), [teams])
  const approvalIndex = useMemo(() => {
    const index = new Map<string, DepartmentApprover[]>()
    for (const setting of approvals.settings) {
      const settings = index.get(setting.departmentId) ?? []
      settings.push(setting)
      index.set(setting.departmentId, settings)
    }
    return index
  }, [approvals.settings])
  const approvalProps = { names: memberNames, loading: approvals.loading, failed: Boolean(approvals.error) }
  const planningParts = planningTeam?.parts ?? []
  const sharedPlanningApproval = new Set(planningParts.map(part => approvalSignature(approvalIndex.get(part.id)))).size === 1
  const planningApprovalId = sharedPlanningApproval ? planningParts[0]?.id : undefined
  const [search, setSearch] = useState('')
  const [departmentSearch, setDepartmentSearch] = useState('')
  const [departmentId, setDepartmentId] = useState('all')
  const [view, setView] = useState<'teams' | 'people'>('teams')
  const [sort, setSort] = useState<'department' | 'name'>('department')
  const [page, setPage] = useState(1)
  const [printing, setPrinting] = useState(false)
  const [printError, setPrintError] = useState(false)
  const resultsRef = useRef<HTMLElement>(null)
  const needle = search.trim().toLocaleLowerCase('ko')
  const totals = useMemo(() => ({
    people: teams.reduce((sum, team) => sum + team.members.length, 0),
    departments: teams.filter(team => team.id !== 'unassigned').length,
    empty: teams.filter(team => team.id !== 'unassigned' && !team.members.length).length,
    unassigned: teams.find(team => team.id === 'unassigned')?.members.length ?? 0,
  }), [teams])
  const departmentNeedle = departmentSearch.trim().toLocaleLowerCase('ko')
  const navigationTeams = useMemo(() => teams.filter(team =>
    matchesSearch(team.name, departmentNeedle) || team.parts?.some(part =>
      matchesSearch(`${part.name} ${team.name}_[${part.name}]`, departmentNeedle),
    ),
  ), [teams, departmentNeedle])
  const filteredTeams = useMemo(() => teams.flatMap<DirectoryGroup>(team => {
    const selected = departmentId === 'all' || team.id === departmentId
    if (!team.parts) {
      const match = selected && filterTeam(team, needle)
      return match ? [match] : []
    }
    const parts = team.parts.flatMap(part => {
      const match = (selected || part.id === departmentId) && filterTeam(part, needle, `${team.name} ${part.name} ${team.name}_[${part.name}]`)
      return match ? [match] : []
    })
    return parts.length ? [{ ...team, parts, members: parts.flatMap(part => part.members) }] : []
  }), [teams, departmentId, needle])
  const people = useMemo(() => {
    const rows = filteredTeams.flatMap(team => (team.parts ?? [team]).flatMap(part =>
      part.members.map(member => ({ member, department: team.parts ? `${team.name} · ${part.name}` : team.name })),
    ))
    if (sort === 'name') rows.sort((a, b) => displayName(a.member).localeCompare(displayName(b.member), 'ko'))
    return rows
  }, [filteredTeams, sort])
  const pageSize = PEOPLE_PAGE_SIZE
  const itemCount = view === 'teams' ? filteredTeams.length : people.length
  const pageCount = Math.max(1, Math.ceil(itemCount / pageSize))
  const currentPage = Math.min(page, pageCount)
  const offset = (currentPage - 1) * pageSize
  const selectedTeam = teams.find(team => team.id === departmentId)
  const selectedPart = planningParts.find(part => part.id === departmentId)
  const selectedTeamId = selectedPart ? PLANNING_GROUP_ID : departmentId
  const selectedName = selectedPart ? `${PLANNING_NAME} · ${selectedPart.name}` : selectedTeam?.name
  const selectedApprovalId = departmentId === PLANNING_GROUP_ID ? planningApprovalId : departmentId
  const selectedIsMyTeam = selectedPart ? selectedPart.id === currentDepartmentId : departmentId === currentTeamId
  const departmentCount = filteredTeams.filter(team => team.id !== 'unassigned').length
  const filtered = Boolean(needle) || departmentId !== 'all'
  const unavailable = loading || failed
  const canPrint = active && !unavailable && teams.length > 0

  useEffect(() => {
    if (!active) return
    const afterPrint = () => {
      document.documentElement.classList.remove('printing-org-directory')
      setPrinting(false)
    }
    window.addEventListener('afterprint', afterPrint)
    return () => {
      window.removeEventListener('afterprint', afterPrint)
      document.documentElement.classList.remove('printing-org-directory')
    }
  }, [active])

  function printDirectory() {
    if (!canPrint || printing) return
    setPrinting(true)
    setPrintError(false)
    document.documentElement.classList.add('printing-org-directory')
    try {
      window.print()
    } catch (error) {
      document.documentElement.classList.remove('printing-org-directory')
      setPrinting(false)
      setPrintError(true)
      console.warn('[org-directory] 조직도 인쇄 실패', { errorType: error instanceof Error ? error.name : 'unknown' })
    }
  }

  function selectDepartment(id: string) {
    setDepartmentId(id)
    setPage(1)
    setView(id === 'all' ? 'teams' : 'people')
    resultsRef.current?.scrollIntoView({ block: 'start' })
  }
  function changePage(next: number) {
    setPage(next)
    resultsRef.current?.scrollIntoView({ block: 'start' })
  }
  function reset() { setSearch(''); setDepartmentSearch(''); setDepartmentId('all'); setView('teams'); setPage(1) }
  function overview(next: 'teams' | 'people') { reset(); setView(next) }

  return <div className="org-directory">
    <header className="org-directory-heading">
      <div><span className="org-directory-eyebrow">E&J · ORGANIZATION</span><h1>조직도</h1><p>부서에서 팀을 찾고, 이름으로 동료를 찾아보세요.</p></div>
      <div className="org-directory-heading-actions">
        <span className="org-directory-company"><Building2 size={16} />E&J<span>회사 공통 조직</span></span>
        <Button type="button" variant="outline" size="sm" disabled={!canPrint || printing} onClick={printDirectory}>
          <Printer aria-hidden="true" className="size-4" /> 조직도 인쇄
        </Button>
      </div>
    </header>

    <div className="org-directory-summary" aria-label="등록된 조직 현황">
      <button type="button" onClick={() => overview('people')} disabled={unavailable}><span className="org-directory-summary-icon"><Users size={19} /></span><span>등록 직원<strong>{unavailable ? '—' : formatNumber(totals.people)}<small>명</small></strong></span></button>
      <button type="button" onClick={() => overview('teams')} disabled={unavailable}><span className="org-directory-summary-icon is-blue"><Building2 size={19} /></span><span>전체 부서<strong>{unavailable ? '—' : formatNumber(totals.departments)}<small>개</small></strong></span></button>
      <button type="button" onClick={() => { setSearch(''); selectDepartment('unassigned') }} disabled={unavailable}><span>소속 미지정<strong>{unavailable ? '—' : formatNumber(totals.unassigned)}<small>명</small></strong></span></button>
      <p>등록된 직원 기준입니다.{!unavailable && totals.empty > 0 && <span>직원 배치 전인 부서 {formatNumber(totals.empty)}개</span>}</p>
    </div>

    {printError && <div className="org-directory-notice" role="alert">인쇄 창을 열지 못했습니다. 다시 시도해 주세요.</div>}
    {failed && <div className="org-directory-notice" role="alert"><span>조직 정보를 불러오지 못했습니다.</span><button type="button" onClick={onRetry}>다시 불러오기</button></div>}
    {titlesFailed && <div className="org-directory-notice" role="alert"><span>직책·직급의 정렬 순서를 불러오지 못했습니다.</span><button type="button" onClick={onRetryTitles}>다시 불러오기</button></div>}
    {approvals.error && <div className="org-directory-notice" role="alert"><span>부서별 승인자를 불러오지 못했습니다.</span><button type="button" onClick={() => void approvals.refresh()}>승인자 다시 불러오기</button></div>}

    <div className="org-directory-workspace">
      <aside className="org-departments" aria-label="부서 선택">
        <header><Building2 size={15} /><h2>부서</h2><span>{unavailable ? '—' : formatNumber(totals.departments)}</span></header>
        <div className="org-department-search"><Search size={14} aria-hidden="true" /><input aria-label="부서 찾기" placeholder="부서 찾기" value={departmentSearch} onChange={event => setDepartmentSearch(event.target.value)} disabled={unavailable} />{departmentSearch && <button type="button" aria-label="부서 찾기 지우기" onClick={() => setDepartmentSearch('')}><X size={13} /></button>}</div>
        <nav className="org-department-list" aria-label="부서 목록">
          <button type="button" aria-pressed={departmentId === 'all'} onClick={() => selectDepartment('all')} disabled={unavailable}><span>전체 부서</span><small>{unavailable ? '—' : formatNumber(totals.people)}</small></button>
          {!unavailable && navigationTeams.map(team => <button key={team.id} type="button" className={team.id === currentTeamId ? 'is-my-team' : ''} aria-pressed={selectedTeamId === team.id} onClick={() => selectDepartment(team.id)}><span>{team.name}{team.id === currentTeamId && <span className="org-my-team-label">내 부서</span>}</span><small>{formatNumber(team.members.length)}</small></button>)}
          {!unavailable && !navigationTeams.length && <p className="org-directory-muted">{departmentNeedle ? '일치하는 부서가 없습니다.' : '등록된 부서가 없습니다.'}</p>}
        </nav>
        <footer>부서 옆 숫자는 등록 직원 수입니다.</footer>
      </aside>

      <section ref={resultsRef} className="org-directory-main" aria-label="부서와 직원 현황">
        <div className="org-directory-toolbar">
          <div className="org-directory-search"><Search size={17} aria-hidden="true" /><input aria-label="직원·부서·직책·직급 검색" placeholder="이름, 부서, 직책·직급 검색" value={search} onChange={event => { setSearch(event.target.value); setPage(1) }} disabled={unavailable} />{search && <button type="button" aria-label="검색어 지우기" onClick={() => { setSearch(''); setPage(1) }}><X size={16} /></button>}</div>
          <div className="org-directory-view" role="group" aria-label="조직도 보기 방식"><button type="button" aria-pressed={view === 'teams'} onClick={() => { setView('teams'); setPage(1) }}><LayoutGrid size={14} />부서별 보기</button><button type="button" aria-pressed={view === 'people'} onClick={() => { setView('people'); setPage(1) }}><List size={15} />직원 목록</button></div>
        </div>
        <label className="org-department-mobile">부서 선택<select aria-label="부서 선택" value={departmentId} onChange={event => selectDepartment(event.target.value)} disabled={unavailable}><option value="all">전체 부서</option>{teams.map(team => <option key={team.id} value={team.id}>{team.name} · {team.members.length}명</option>)}{selectedPart && <option value={selectedPart.id}>{selectedName} · {selectedPart.members.length}명</option>}{departmentId === 'unassigned' && !totals.unassigned && <option value="unassigned">소속 미지정 · 0명</option>}</select></label>
        <div className="org-directory-results-heading">
          <div><h2>{departmentId === 'all' ? '전체 조직' : selectedName ?? (departmentId === 'unassigned' ? '소속 미지정' : '선택한 부서')}</h2>{selectedIsMyTeam && <span className="org-my-team-label">내 부서</span>}{selectedApprovalId && selectedApprovalId !== 'all' && selectedApprovalId !== 'unassigned' && <ApprovalLabels settings={approvalIndex.get(selectedApprovalId)} {...approvalProps}/>}<span role="status">{loading ? '불러오는 중…' : failed ? '조직 정보를 확인해 주세요' : `${departmentId === 'all' ? `${formatNumber(departmentCount)}개 부서 · ` : ''}${formatNumber(people.length)}명${needle ? ' 검색됨' : ''}`}</span></div>
          <div>{filtered && <button type="button" className="org-directory-reset" onClick={reset}>선택 초기화<X size={12} /></button>}{view === 'people' && <select aria-label="직원 정렬" value={sort} onChange={event => { setSort(event.target.value as 'department' | 'name'); setPage(1) }}><option value="department">부서·직책순</option><option value="name">이름순</option></select>}</div>
        </div>

        {loading ? <div className="org-directory-empty" role="status"><Users size={30} /><h3>조직 정보를 불러오고 있습니다.</h3></div> : failed ? <div className="org-directory-empty"><Building2 size={30} /><p>다시 불러오면 부서와 직원이 표시됩니다.</p></div> : itemCount === 0 ? <div className="org-directory-empty"><Users size={30} /><h3>{needle ? '검색 결과가 없습니다.' : departmentId !== 'all' ? '배치된 직원이 없습니다.' : '아직 등록된 직원이 없습니다.'}</h3><p>{needle ? '다른 이름이나 부서명으로 검색해 보세요.' : '직원이 등록되면 이곳에 표시됩니다.'}</p>{filtered && <button type="button" onClick={reset}>전체 조직 보기</button>}</div> : view === 'teams' ? <div className="org-team-grid">
          {filteredTeams.map(team => {
            const approvalId = team.parts ? planningApprovalId : team.id
            return <article key={team.id} aria-label={`${team.name} 부서`} className={`org-team-card${team.parts ? ' has-parts' : ''}${team.id === currentTeamId ? ' is-my-team' : ''}`}>
              <header>
                <span className="org-team-symbol" aria-hidden="true">{team.id === 'unassigned' ? '—' : team.name.slice(0, 1)}</span>
                <div className="org-team-heading">
                  <h3>{team.name}</h3>
                  {team.id === currentTeamId && <span className="org-my-team-label">내 부서</span>}
                  {approvalId && approvalId !== 'unassigned' && <ApprovalLabels settings={approvalIndex.get(approvalId)} {...approvalProps} />}
                </div>
                <span>{formatNumber(team.members.length)}명</span>
              </header>
              {team.parts ? <div className="org-team-parts">
                {team.parts.map(part => <section key={part.id} className="org-team-part" aria-label={`${part.name} 업무 파트`}>
                  <div className="org-team-part-heading">
                    <h4>{part.name}</h4>
                    {!sharedPlanningApproval && <ApprovalLabels settings={approvalIndex.get(part.id)} {...approvalProps} />}
                  </div>
                  <TeamRoster team={part} label={`${team.name} ${part.name}`} currentUserId={currentUserId} onSelect={selectDepartment} />
                </section>)}
              </div> : <TeamRoster team={team} label={team.name} currentUserId={currentUserId} onSelect={selectDepartment} />}
            </article>
          })}
        </div> : <div className={`org-people-scroll${selectedIsMyTeam ? ' is-my-team' : ''}`} role="region" aria-label="직원 목록 표" tabIndex={0}><table className="org-people-table"><caption className="org-sr-only">부서별 등록 직원과 직책·직급</caption><thead><tr><th scope="col">직원</th><th scope="col">부서</th><th scope="col">직책</th><th scope="col">직급</th></tr></thead><tbody>{people.slice(offset, offset + pageSize).map(({ member, department }) => <tr key={member.id} className={member.id === currentUserId ? 'is-me' : ''}><td><span className="org-person-cell"><span className="org-person-avatar" aria-hidden="true">{personInitials(member.displayName)}</span><strong>{displayName(member)}</strong>{member.id === currentUserId && <span className="org-me-label">나</span>}</span></td><td>{department}</td><td>{member.position?.trim() || <span className="org-directory-muted">미설정</span>}</td><td>{member.jobGrade?.trim() || <span className="org-directory-muted">미설정</span>}</td></tr>)}</tbody></table></div>}

        {!unavailable && view === 'people' && itemCount > 0 && <nav className="org-directory-pagination" aria-label="조직도 페이지 이동"><span>{formatNumber(offset + 1)}–{formatNumber(Math.min(offset + pageSize, itemCount))} / {formatNumber(itemCount)}명</span><div><button type="button" aria-label="이전 페이지" disabled={currentPage === 1} onClick={() => changePage(currentPage - 1)}><ChevronLeft size={16} /></button><span>{currentPage} / {pageCount}</span><button type="button" aria-label="다음 페이지" disabled={currentPage === pageCount} onClick={() => changePage(currentPage + 1)}><ChevronRight size={16} /></button></div></nav>}
      </section>
    </div>
    {canPrint && createPortal(
      <OrgDirectoryPrint teams={teams} people={totals.people} departments={totals.departments} />,
      document.body,
    )}
  </div>
}

function TeamRoster({ team, label, currentUserId, onSelect }: {
  team: DirectoryTeam; label: string; currentUserId?: string; onSelect: (id: string) => void
}) {
  return <>
    <ul>{team.members.map(member => <li key={member.id} className={member.id === currentUserId ? 'is-me' : ''}>
      <span className="org-person-avatar" aria-hidden="true">{personInitials(member.displayName)}</span>
      <span className="org-person-name">{displayName(member)}{member.id === currentUserId && <span className="org-me-label">나</span>}
        <small>{member.position?.trim() || member.jobGrade?.trim() || '직책·직급 미설정'}</small>
      </span>
      {member.position?.trim() && member.jobGrade?.trim() && <span className="org-person-grade">{member.jobGrade}</span>}
    </li>)}</ul>
    {!team.members.length && <p className="org-team-vacant">아직 배치된 직원이 없습니다.</p>}
    <footer>
      <span>{team.members.length ? '등록 직원 전체 표시' : '직원 배치 전'}</span>
      <button type="button" onClick={() => onSelect(team.id)} aria-label={`${label} 직원 목록 보기`}>직원 목록<ArrowUpRight size={14} /></button>
    </footer>
  </>
}

function ApprovalLabels({ settings, names, loading, failed }: {
  settings?: DepartmentApprover[]; names: ReadonlyMap<string, string>; loading: boolean; failed: boolean
}) {
  const leave = settings?.find(item => item.type === 'leave')
  const overtime = settings?.find(item => item.type === 'overtime')
  const samePerson = (leave?.approverId ?? null) === (overtime?.approverId ?? null) && (leave?.substituteId ?? null) === (overtime?.substituteId ?? null)
  const rows = samePerson
    ? [{ key: 'both', label: '근태·야근', setting: leave }]
    : ([{ type: 'leave', label: '근태' }, { type: 'overtime', label: '야근' }] as const).map(({ type, label }) => ({ key: type, label, setting: settings?.find(item => item.type === type) }))
  return <span className="org-team-approvers" aria-label="부서 승인자">{rows.map(({ key, label, setting }) => {
    const primary = setting?.approverId ? names.get(setting.approverId) ?? '재직 확인 필요' : '미지정'
    const substitute = setting?.substituteId ? names.get(setting.substituteId) ?? '재직 확인 필요' : ''
    return <span key={key} className="org-team-approver">{label} · {loading ? '확인 중' : failed ? '조회 실패' : primary}{!loading && !failed && substitute && <span> / 대체 {substitute}</span>}</span>
  })}</span>
}
