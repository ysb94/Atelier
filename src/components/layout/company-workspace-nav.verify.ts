import assert from 'node:assert/strict'
import { companyGroupIsActive, companyNavGroups, companyNavGroupsForProfile, departmentSidebarLabel, insertMissingDepartmentGroups, missingDepartmentNavGroups, sharedDraftsGroup } from './company-workspace-nav.ts'
import { RELEASE_COMPANY_ID, RELEASE_DEPARTMENT_SITES, RELEASE_EXCEPTION_IDS, releaseHref } from '../../lib/company/release-access.ts'

assert.equal(departmentSidebarLabel('OFF LINE TEAM'), 'OFF LINE')
assert.equal(departmentSidebarLabel('Contents Team'), 'Contents')
assert.equal(departmentSidebarLabel('B2B 사업팀'), 'B2B 사업')
assert.equal(departmentSidebarLabel('중국팀'), '중국')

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

const regularViewer = { ...testViewer, id: 'regular-employee' }
for (const profile of [ideaInboxViewer, regularViewer, { ...testViewer, status: 'pending' }, null]) {
  const groups = companyNavGroupsForProfile(profile)
  const hasLink = (path: string) => groups.some(group => group.items.some(item => item.to === path))
  assert.equal(hasLink(sabangnetTestPath), hasLink('/test/spin360'))
  assert.equal(releaseHref(profile, sabangnetTestPath) !== null, releaseHref(profile, '/test/spin360') !== null)
}
