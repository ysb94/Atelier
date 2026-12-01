import assert from 'node:assert/strict'
import { RELEASE_COMPANY_ID, RELEASE_DEPARTMENT_SITES, RELEASE_EXCEPTION_IDS, RELEASE_HOME, RELEASE_LOGISTICS_ID, RELEASE_LOGISTICS_PAGES, RELEASE_MD_ID, RELEASE_OPERATIONS_ID, releaseAccess, releaseHref, releasePersonalPart } from './release-access.ts'
import { CHINA_DEPARTMENT_ID, workforceMode } from './workforce-management.ts'
import { isWorkRequestDepartmentMember, resolveWorkRequestViewRole } from '../../features/work-requests/work-request-form-config.ts'
import { companyNavGroupsForProfile, companyTopNavForProfile } from '../../components/layout/company-workspace-nav.ts'
import { MATERIAL_REQUESTS_PATH, materialNudgeHref, materialNudgeTarget } from '../workspace/material-request-navigation.ts'
const staff = { id:'employee',companyId:RELEASE_COMPANY_ID,status:'active',departmentId:'other',email:'staff@invalid' }
const ops = {...staff,departmentId:RELEASE_OPERATIONS_ID}
const logistics = {...staff,departmentId:RELEASE_LOGISTICS_ID}
const links = (profile: typeof staff) => [...companyTopNavForProfile(profile),...companyNavGroupsForProfile(profile).flatMap(group=>group.items)].map(item=>item.to)
assert.deepEqual(links(staff),[RELEASE_HOME])
const nudgeTarget = { scope:'notice', id:'12345678-1234-1234-1234-123456789abc' } as const
const nudgeLink = materialNudgeHref(nudgeTarget)
assert.deepEqual(materialNudgeTarget(new URL(nudgeLink,'https://atelier.invalid').searchParams),nudgeTarget)
assert.equal(materialNudgeTarget(new URLSearchParams('nudge=invalid')),null)
assert.equal(releaseHref(staff,nudgeLink),null)
assert.equal(releaseHref(staff,nudgeLink,false,true),nudgeLink)
assert.deepEqual(companyNavGroupsForProfile(staff,true).flatMap(group=>group.items.map(item=>item.to)),[MATERIAL_REQUESTS_PATH])
for(const path of ['/work-requests/planning','/planning/material-requests/unreleased']) assert.equal(releaseHref(staff,path,false,true),null)
for(const profile of [{...staff,status:'pending'},{...staff,companyId:'other'},{...staff,email:'ui-preview@example.invalid'}]) {
  assert.equal(releaseHref(profile,nudgeLink,false,true),null)
}
assert.equal(releaseHref(staff,'/settings/profile?part=meetings'),'/settings/profile?part=meetings')
assert.equal(releaseHref(staff,'/settings/profile?part=approvals'),null)
assert.equal(releaseHref(staff,'/settings/profile?part=approvals',true),'/settings/profile?part=approvals')
assert.equal(releasePersonalPart(staff,'overtime'),true,'야근은 직원 본인 화면')
assert.equal(releasePersonalPart(staff,'work'),true,'재직 직원은 작업 요청을 연다')
assert.equal(releaseHref(staff,'/work'),'/work')
const personalRequest = '/settings/profile?part=work&workOwner=design&requestId=request&mode=edit'
assert.equal(releaseHref(staff,personalRequest),personalRequest,'내 작업 요청 상세 연결을 유지한다')
const personalBoard = '/settings/profile?part=my-work'
assert.equal(releaseHref(staff,personalBoard),personalBoard)
assert.equal(releasePersonalPart(staff,'my-work'),true)
for (const profile of [null,{...staff,status:'pending'},{...staff,status:'disabled'},{...staff,companyId:'other'}]) {
  assert.equal(releaseHref(profile,personalRequest),null)
  assert.equal(releaseHref(profile,personalBoard),null)
  assert.equal(releaseHref(profile,'/work'),null)
}
for(const part of ['profile','company-notice','department-notice']) assert.equal(releasePersonalPart(staff,part,true),false)
assert.equal(releasePersonalPart(staff,'attendance'),false,'일반 직원에게 담당 부서 설정을 열지 않는다')
assert.equal(releasePersonalPart(staff,'attendance',true),true,'지정 승인자는 담당 부서 설정을 연다')
assert.equal(releaseHref(staff,'/settings/profile?part=attendance'),null)
assert.equal(releaseHref(staff,'/settings/profile?part=attendance',true),'/settings/profile?part=attendance')
for(const path of ['/','/operations','/products','/data/all','/drafts-other','/settings/access-ip','/brands','/settings/ai','/org-chart']) assert.equal(releaseHref(staff,path),null)
for (const path of ['/drafts', '/drafts/example?scope=all']) {
  assert.equal(releaseHref(staff, path), path)
  for (const profile of [null, {...staff,status:'pending'}, {...staff,status:'disabled'}, {...staff,companyId:'other'}])
    assert.equal(releaseHref(profile, path), null)
}
for(const path of ['/operations-support/people','/settings/permissions']) { assert.ok(links(ops).includes(path)); assert.equal(releaseHref(logistics,path),null) }
for(const path of ['/operations-support','/operations-support/attendance','/members']) { assert.equal(releaseHref(ops,path),path,'운영지원 공개 경로·옛 주소는 화면 안에서 권한으로 거른다'); assert.equal(releaseHref(logistics,path),null) }
assert.equal(releaseHref(ops,'/org-chart'),'/operations-support/people')
const logisticsLinks = links(logistics)
for (const path of RELEASE_LOGISTICS_PAGES) {
  assert.equal(releaseHref(logistics,path),path)
  assert.equal(logisticsLinks.includes(path),path !== '/logistics/temporary-warehouse')
  assert.equal(releaseHref(staff,path),null)
  assert.equal(releaseHref(ops,path),null)
}
assert.equal(releaseHref(logistics,'/products/atelier/M%2F1?brand=atelier'),'/product-work/logistics/atelier/M%2F1?brand=atelier')
assert.equal(releaseHref(logistics,'/logistics/invoice-data-entry?brand=atelier'),'/logistics/invoices?brand=atelier')
assert.equal(releaseHref(logistics,'/work-requests/logistics-malicious'),null)
assert.equal(releaseHref(logistics,'/logistics/finder-malicious'),null)
assert.equal(releaseHref(staff,'/chat/room/room-id'),'/chat/room/room-id')
assert.equal(releaseHref(staff,'/meetings?meeting=one'),'/settings/profile?meeting=one&part=meetings')
for(const href of ['https://attacker.invalid/','//attacker.invalid/','javascript:alert(1)']) assert.equal(releaseHref(staff,href),null)
for(const id of RELEASE_EXCEPTION_IDS) {
  const owner = {...staff,id}
  for(const path of ['/','/data/all','/drafts','/settings/profile?part=work']) assert.equal(releaseHref(owner,path),path)
  assert.equal(releaseHref(owner,personalBoard),personalBoard)
  assert.equal(releaseAccess({...owner,status:'disabled'}).unrestricted,false)
  assert.equal(releaseAccess({...owner,companyId:'other'}).unrestricted,false)
  assert.equal(releaseAccess({...owner,email:'ui-preview@example.invalid'}).unrestricted,false)
}
assert.equal(releaseAccess({...staff,email:'dev@atelier.local',isAdmin:true,position:'대표이사'} as typeof staff).unrestricted,false,'이메일·관리자·직책으로 예외를 만들지 않음')
assert.equal(releaseAccess({...staff,departmentName:'운영지원팀'} as typeof staff).operations,false,'부서 이름이 아닌 지정 UUID')
for (const site of RELEASE_DEPARTMENT_SITES) {
  const member = {...staff,departmentId:site.id}
  const groups = companyNavGroupsForProfile(member)
  const draftsGroups = groups.filter(group => group.items.some(item => item.to === '/drafts')).map(group => group.title)
  assert.deepEqual(draftsGroups, site.title === '중국팀' ? [] : [site.title])
  if (site.title === '중국팀') {
    assert.deepEqual(links(member), [RELEASE_HOME, '/china/work-orders'])
    assert.equal(releaseHref(member, '/china/work-orders'), '/china/work-orders')
    assert.equal(releaseHref(member, '/drafts'), '/drafts')
    assert.equal(releaseHref(member, '/drafts/example?scope=all'), '/drafts/example?scope=all')
  }
  for (const target of RELEASE_DEPARTMENT_SITES) for (const path of target.pages) {
    assert.equal(releaseHref(member,path),target.id===site.id||path==='/drafts'?path:null,'타부서 화면 공개 방지: '+site.title+' → '+path)
  }
  assert.equal(releaseHref({...member,status:'disabled'},site.pages[0]??'/drafts'),null)
  assert.equal(releaseHref({...member,companyId:'other-company'},site.pages[0]??'/drafts'),null)
}
for (const [departmentName,title] of [
  ['운영진','운영진'],['Contents Team','Contents'],['Global Online','Global Online'],['Visual Team','Visual'],
  ['B2B 사업팀','B2B 사업'],['OFF LINE TEAM','OFF LINE'],['CHINA','CHINA'],['마케팅팀','마케팅'],
]) {
  const member={...staff,departmentName}
  assert.deepEqual(companyNavGroupsForProfile(member).map(group=>[group.title,group.items.map(item=>item.to)]),[[title,['/drafts']]])
  assert.deepEqual(links(member),[RELEASE_HOME,'/drafts'])
  assert.deepEqual(companyNavGroupsForProfile({...member,status:'pending'}),[])
  assert.deepEqual(companyNavGroupsForProfile({...member,companyId:'other-company'}),[])
}
const md={...staff,departmentId:RELEASE_DEPARTMENT_SITES.find(site=>site.title==='MD')!.id}
assert.equal(releaseHref(md,'/products/atelier/M%2F1?brand=atelier'),'/product-work/md/atelier/M%2F1?brand=atelier')
assert.equal(releaseHref(md,'/md?brand=atelier'),'/product-work/md?brand=atelier')
assert.equal(releaseHref(md,'/md/price-compare'),'/product-work/md')
assert.equal(releaseHref(md,'/product-work/md-malicious'),null)
const visual={...staff,departmentId:'7ac8b7a8-7f12-4f3e-a371-d2dac7e492f1'}
for (const path of ['/work-requests/design','/design/work-request-management','/design/styled-cuts','/design/file-manager']) {
  assert.equal(releaseHref(visual,path),path,'Visual 팀은 공개된 자기 메뉴를 연다')
  assert.equal(releaseHref(staff,path),null)
}
assert.deepEqual(companyNavGroupsForProfile(visual).find(group=>group.title==='Visual')?.items.map(item=>item.to),['/drafts','/work-requests/design','/design/work-request-management','/design/styled-cuts','/design/file-manager'])
assert.equal(releaseHref(visual,'/drafts'),'/drafts')
assert.equal(releaseHref({...staff,departmentId:RELEASE_DEPARTMENT_SITES.find(site=>site.title==='기획')!.id},'/work-requests/planning-malicious'),null)
assert.equal(releaseHref({...staff,departmentId:RELEASE_DEPARTMENT_SITES.find(site=>site.title==='중국팀')!.id},'/china/work-orders-malicious'),null)
const b2b={...staff,departmentId:RELEASE_DEPARTMENT_SITES.find(site=>site.title==='B2B 사업')!.id}
assert.deepEqual(companyNavGroupsForProfile(b2b).find(group=>group.title==='B2B 사업')?.items.map(item=>item.to),['/drafts','/b2b/duty-free'])
assert.equal(releaseHref(staff,'/b2b/duty-free'),null,'다른 부서는 면세를 열지 않는다')
assert.equal(releaseHref(b2b,'/b2b/duty-free-malicious'),null)

const partCases = [
  { departmentId: '1709c913-0000-4000-8000-000000000001', parent: CHINA_DEPARTMENT_ID, title: '중국팀', href: '/china/work-orders', departmentName: '광저우' },
  { departmentId: '1709c913-0000-4000-8000-000000000002', parent: RELEASE_DEPARTMENT_SITES.find(site => site.title === '기획')!.id, title: '기획', href: '/work-requests/planning', departmentName: 'APPAREL' },
  { departmentId: '1709c913-0000-4000-8000-000000000003', parent: RELEASE_MD_ID, title: 'MD', href: '/product-work/md', departmentName: 'AMD' },
] as const
const departmentWorkParents = new Map<string, string>(partCases.map(part => [part.departmentId, part.parent]))
for (const { departmentId, parent, title, href, departmentName } of partCases) {
  const profile = { ...staff, departmentId, departmentName, departmentWorkParents }
  assert.equal(releaseAccess(profile).departmentSite?.id, parent)
  assert.equal(releaseHref(profile, href), href)
  const menus = companyNavGroupsForProfile(profile)
  assert.ok(menus.find(group => group.title === title)?.items.some(item => item.to === href))
  assert.equal(releaseHref(profile, '/operations-support/people'), null)
  assert.equal(releaseHref(profile, '/test/sabangnet'), null)
  const mismatch = new Map([['1709c913-0000-4000-8000-000000000000', parent]])
  for (const denied of [
    { ...profile, departmentWorkParents: undefined },
    { ...profile, departmentWorkParents: mismatch },
    { ...profile, departmentWorkParents: new Map([[departmentId, 'unknown-parent']]) },
    { ...profile, companyId: 'other' },
    { ...profile, status: 'disabled' },
    { ...profile, email: 'ui-preview@example.invalid' },
  ]) {
    assert.equal(releaseHref(denied, href), null)
  }
  assert.equal(releaseHref({ ...profile, departmentId: parent, departmentWorkParents: undefined }, href), href)
  if (parent === CHINA_DEPARTMENT_ID) {
    assert.equal(workforceMode(profile), 'external')
    assert.equal(workforceMode({ ...profile, workforceMode: 'local' }), 'local')
    assert.equal(releasePersonalPart(profile, 'overtime'), false)
    assert.equal(releasePersonalPart(profile, 'attendance', true), false)
  }
  if (parent === RELEASE_MD_ID) {
    assert.equal(resolveWorkRequestViewRole('md', departmentName, null, [], profile), 'employee')
    assert.equal(resolveWorkRequestViewRole('md', 'MD Team', null, [], { ...profile, departmentWorkParents: undefined }), 'requester')
  }
}
const operationsPart = { ...staff, departmentWorkParents: new Map([['other', RELEASE_OPERATIONS_ID]]) }
assert.equal(releaseAccess(operationsPart).operations, false)
assert.equal(releaseHref(operationsPart, '/operations-support/people'), null)
const preview = { ...staff, departmentId: RELEASE_MD_ID, departmentName: '기획팀', email: 'ui-preview@example.invalid' }
assert.equal(resolveWorkRequestViewRole('planning', preview.departmentName, null, [], preview), 'employee')
assert.equal(resolveWorkRequestViewRole('md', preview.departmentName, null, [], preview), 'requester')
assert.equal(isWorkRequestDepartmentMember(preview, 'planning'), false)
assert.equal(releaseHref(preview, '/work-requests/planning'), null)
console.log('release-access: 자기 부서 메뉴·준비 중 탭·타부서 차단·부서 UUID·직원/승인자·예외 3계정·직접 주소·상세 경로·업무 권한 분리 통과')
