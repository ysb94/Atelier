import assert from 'node:assert/strict'
import { companyGroupIsActive, companyNavGroups, companyNavGroupsForProfile, departmentSidebarLabel, insertMissingDepartmentGroups, missingDepartmentNavGroups, sharedDraftsGroup } from './company-workspace-nav.ts'
import { RELEASE_COMPANY_ID, RELEASE_DEPARTMENT_SITES, RELEASE_EXCEPTION_IDS, releaseHref } from '../../lib/company/release-access.ts'

assert.equal(departmentSidebarLabel('OFF LINE TEAM'), 'OFF LINE')
assert.equal(departmentSidebarLabel('Contents Team'), 'Contents')
assert.equal(departmentSidebarLabel('B2B 사업팀'), 'B2B 사업')
assert.equal(departmentSidebarLabel('중국팀'), '중국')
const internalDepartmentId = 'a0000000-0000-4000-8000-000000000012'
assert.equal(departmentSidebarLabel(`업무 파트 ${internalDepartmentId}`), '')
assert.equal(departmentSidebarLabel('부서명 확인 필요'), '')
assert.equal(departmentSidebarLabel('업무 파트 관리'), '업무 파트 관리')
assert.deepEqual(missingDepartmentNavGroups([
  { name: internalDepartmentId },
  { name: `업무 파트 ${internalDepartmentId}` },
], []), [])

const departments = [
  '운영진', 'Contents Team', 'Global Online', '기획팀', 'Visual Team', 'MD Team', '물류팀',
  'B2B 사업팀', 'OFF LINE TEAM', 'CHINA', '운영지원팀', '중국팀', '마케팅팀',
].map(name => ({ name }))
const missing = missingDepartmentNavGroups(departments, companyNavGroups)
assert.deepEqual(missing.map(group => group.title), ['Contents', 'Global Online', 'B2B 사업', 'OFF LINE', 'CHINA', '마케팅'])
assert.equal(missing.some(group => group.title === 'Visual'), false, 'Visual Team은 디자인 메뉴를 이름만 바꾼 것이다')
assert.equal(companyNavGroups.some(group => group.title === 'Visual'), true)
assert.equal(companyNavGroups.some(group => group.title === '디자인'), false)
assert.deepEqual(missing.find(group => group.title === 'B2B 사업')?.items.map(item => item.label), ['기획안', '면세'])
assert.ok(missing.filter(group => group.title !== 'B2B 사업').every(group => group.items.length === 1 && group.items[0].to === '/drafts'))

const inserted = insertMissingDepartmentGroups(companyNavGroups, departments)
const titles = inserted.map(group => group.title)
assert.equal(titles.includes('운영진'), false)
assert.ok(titles.indexOf('Contents') < titles.indexOf('데이터'))
assert.equal(titles.filter(title => title === 'Visual').length, 1)
assert.equal(titles.includes('중국'), false)

const grouped = missingDepartmentNavGroups([
  { name: '기획팀_[BAG]' }, { name: '기획팀_[APPAREL]' },
  { name: '온라인팀_[국내]' }, { name: '업무 파트 식별자', organizationGroup: '온라인팀', organizationPart: '해외' },
], companyNavGroups)
assert.deepEqual(grouped.map(group => group.title), ['온라인'])

const allCompanyMenus = insertMissingDepartmentGroups(companyNavGroupsForProfile({
  id: RELEASE_EXCEPTION_IDS[0], companyId: RELEASE_COMPANY_ID, status: 'active',
}), departments)
for (const title of ['기획', 'Visual', 'MD', '물류', '운영지원', 'B2B 사업', 'Contents']) {
  assert.equal(allCompanyMenus.find(group => group.title === title)?.items.filter(item => item.to === '/drafts').length, 1, title)
}
for (const title of ['테스트', '중국팀', '데이터', '설정']) {
  assert.ok(!allCompanyMenus.find(group => group.title === title)?.items.some(item => item.to === '/drafts'), title)
}
const chinaDepartment = RELEASE_DEPARTMENT_SITES.find(site => site.title === '중국팀')!
const chinaMenus = companyNavGroupsForProfile({
  id: 'china-menu-test', companyId: RELEASE_COMPANY_ID, status: 'active', departmentId: chinaDepartment.id,
})
assert.deepEqual(chinaMenus.find(group => group.title === '중국팀')?.items.map(item => item.label), ['중국 업무'])
assert.deepEqual(missingDepartmentNavGroups([{ name: '중국팀' }], []), [])
assert.equal(sharedDraftsGroup(allCompanyMenus, null), '기획')
assert.deepEqual(allCompanyMenus.filter(group => companyGroupIsActive(group, '/drafts/example', sharedDraftsGroup(allCompanyMenus, 'Contents'))).map(group => group.title), ['Contents'])

const sabangnetTestPath = '/test/sabangnet'
const testViewer = { id: RELEASE_EXCEPTION_IDS[0], companyId: RELEASE_COMPANY_ID, status: 'active' }
const ideaInboxViewer = {
  ...testViewer,
  permissionGrants: [{ permission: 'ideas.read', scopeKind: 'company', scopeId: RELEASE_COMPANY_ID }] as const,
}
const testMenus = insertMissingDepartmentGroups(companyNavGroupsForProfile(ideaInboxViewer), departments)
assert.deepEqual(testMenus.slice(-2).map(group => group.title), ['아이디어 공모전', '사방넷TEST'])
assert.equal(testMenus.at(-1)?.standalone, true)
assert.deepEqual(testMenus.at(-1)?.items.map(({ to, label }) => ({ to, label })), [
  { to: sabangnetTestPath, label: '사방넷TEST' },
])
assert.equal(companyNavGroupsForProfile(testViewer).at(-1)?.title, '사방넷TEST')

const sabangnetViewers = [
  { name: '개발자', id: 'd0000000-0000-4000-8000-000000000001' },
  { name: '윤설빈', id: 'a5afdd00-4a61-44dc-a1a3-082fa8a1345d' },
  { name: '김준영', id: '56074867-fdc2-4ce5-8e97-cea431decc36' },
]
assert.deepEqual([...RELEASE_EXCEPTION_IDS].sort(), sabangnetViewers.map(viewer => viewer.id).sort())

function verifySabangnetAccess(profile: Parameters<typeof companyNavGroupsForProfile>[0], allowed: boolean, label: string) {
  const groups = companyNavGroupsForProfile(profile)
  const hasLink = (path: string) => groups.some(group => group.items.some(item => item.to === path))
  assert.equal(hasLink(sabangnetTestPath), allowed, label + ' 메뉴')
  assert.equal(releaseHref(profile, sabangnetTestPath), allowed ? sabangnetTestPath : null, label + ' 직접 주소')
  assert.equal(hasLink('/test/spin360'), allowed, label + ' 360 테스트 메뉴')
  assert.equal(releaseHref(profile, '/test/spin360'), allowed ? '/test/spin360' : null, label + ' 360 테스트 직접 주소')
}

for (const { name, id } of sabangnetViewers) {
  const profile = { ...testViewer, id }
  verifySabangnetAccess(profile, true, name)
  verifySabangnetAccess({ ...profile, status: 'pending' }, false, name + ' 승인 대기')
  verifySabangnetAccess({ ...profile, status: 'disabled' }, false, name + ' 비활성')
  verifySabangnetAccess({ ...profile, companyId: 'other-company' }, false, name + ' 타사')
  verifySabangnetAccess({ ...profile, email: 'ui-preview@example.invalid' }, false, name + ' 가상 미리보기')
}

const regularViewer = { ...testViewer, id: 'regular-employee' }
verifySabangnetAccess(regularViewer, false, '일반 직원')
const otherAdmin = { ...regularViewer, isAdmin: true, email: 'dev@atelier.local' }
verifySabangnetAccess(otherAdmin, false, '미지정 관리자')
verifySabangnetAccess(null, false, '미로그인')
