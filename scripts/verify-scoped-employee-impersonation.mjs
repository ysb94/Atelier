import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createWorkTestDb, departments, ids as fixtureIds } from './work-request-test-db.mjs'

const company = 'e0000000-0000-4000-8000-000000000001'
const foreignCompany = 'e0000000-0000-4000-8000-000000000002'
const db = await createWorkTestDb()
const full = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()]
const scoped = crypto.randomUUID()
const otherScoped = crypto.randomUUID()
const withdrawn = crypto.randomUUID()
const withoutCompany = crypto.randomUUID()
const ids = Object.fromEntries([
  'main', 'linked', 'inactivePart', 'unmapped', 'otherTeam', 'foreign', 'foreignPart', 'inactive', 'departed', 'noDepartment', 'unknown',
].map(key => [key, crypto.randomUUID()]))
const part = Object.fromEntries(['linked', 'inactive', 'unmapped', 'foreign', 'otherTeam'].map(key => [key, crypto.randomUUID()]))

const migration = async file => (await readFile(new URL('../supabase/migrations/' + file + '.sql', import.meta.url), 'utf8')).replaceAll('\r\n', '\n')
const query = async (sql, bindings = []) => (await db.query(sql, bindings)).rows
const scalar = async (sql, bindings) => Object.values((await query(sql, bindings))[0])[0]
const subjects = (operator, target = null) => query('select * from public.impersonation_subject($1,$2)', [operator, target])
const admin = () => db.exec('reset role')
const service = () => db.exec('set role service_role')
const grantPreview = () => db.query(
  "insert into public.permission_grants(company_id,profile_id,permission,scope_kind,scope_id) values($1,$2,'preview.use','company',$1)",
  [company, scoped],
)
const profile = (id, name, department, companyId = company, status = 'active', email = name + '@example.invalid') =>
  db.query('insert into public.profiles(id,company_id,department_id,display_name,position,email,status,is_admin) values($1,$2,$3,$4,$5,$6,$7,false)',
    [id, companyId, department, name, '직원', email, status])

try {
  await db.exec('create role service_role bypassrls; grant usage on schema app,public to service_role')
  await db.exec('alter table public.departments add column organization_group text, add column organization_part text')
  await db.query('insert into public.companies(id) values($1)', [foreignCompany])
  const parent = await migration('20261130062500_department_part_work_access')
  await db.exec(parent.slice(0, parent.indexOf('create function app.list_department_work_parents()')))
  for (const [id, owner, name, active] of [
    [part.linked, company, '활성 중국 파트', true],
    [part.inactive, company, '비활성 중국 파트', false],
    [part.unmapped, company, '중국팀처럼 보이는 미연결 파트', true],
    [part.otherTeam, company, '다른 팀 파트', true],
    [part.foreign, foreignCompany, '타사 활성 파트', true],
  ]) await db.query('insert into public.departments(id,company_id,name,is_active) values($1,$2,$3,$4)', [id, owner, name, active])
  await db.query('insert into app.department_work_parents values($1,$5),($2,$5),($3,$5),($4,$6)',
    [part.linked, part.inactive, part.foreign, part.otherTeam, departments.china, departments.md])

  for (const [index, id] of full.entries()) await profile(id, 'full-' + index, index === 0 ? departments.china : departments.md)
  await profile(scoped, 'scoped', departments.md)
  await profile(otherScoped, 'another-scoped', part.linked)
  await profile(withdrawn, 'inactive-operator', part.linked, company, 'inactive')
  await profile(withoutCompany, 'no-company-operator', null, null)
  await profile(ids.main, 'main', departments.china)
  await profile(ids.linked, 'linked', part.linked)
  await profile(ids.inactivePart, 'inactive-part', part.inactive)
  await profile(ids.unmapped, 'unmapped-part', part.unmapped)
  await profile(ids.otherTeam, 'other-team', part.otherTeam)
  await profile(ids.foreign, 'foreign-company', departments.china, foreignCompany)
  await profile(ids.foreignPart, 'foreign-part', part.foreign)
  await profile(ids.inactive, 'inactive-employee', part.linked, company, 'inactive')
  await profile(ids.departed, 'departed-employee', departments.china, company, 'departed')
  await profile(ids.noDepartment, 'no-department', null)

  const historical = await migration('20261022090659_employee_impersonation')
  // Seed synthetic operators below without applying the historical production-name bootstrap.
  await db.exec(historical.slice(0, historical.indexOf('\ndo $$')))
  for (const file of [
    '20261022090831_employee_impersonation_privileges',
    '20261022092429_impersonation_subject',
    '20261022092617_impersonation_subject_definer',
  ]) await db.exec(await migration(file))
  for (const id of full) await db.query('insert into public.impersonation_operators(profile_id) values($1)', [id])

  const acl = await query("select oid::regprocedure::text signature,proacl::text acl from pg_proc where oid in ('public.impersonation_subject(uuid,uuid)'::regprocedure,'app.impersonation_subject(uuid,uuid)'::regprocedure) order by signature")
  const tableAcl = await query("select relname,relacl::text acl,relrowsecurity rls from pg_class where oid in ('public.impersonation_operators'::regclass,'public.impersonation_events'::regclass) order by relname")
  const wrapper = await scalar("select pg_get_functiondef('public.impersonation_subject(uuid,uuid)'::regprocedure)")
  await service()
  const baseline = []
  for (const id of full) baseline.push(await subjects(id))
  assert.ok(baseline.every(rows => rows.some(row => row.id === ids.otherTeam)))

  await admin()
  await db.exec(await migration('20261204082100_scoped_employee_impersonation'))
  assert.deepEqual(await query('select distinct target_scope from public.impersonation_operators'), [{ target_scope: 'company' }])
  assert.deepEqual(await query("select oid::regprocedure::text signature,proacl::text acl from pg_proc where oid in ('public.impersonation_subject(uuid,uuid)'::regprocedure,'app.impersonation_subject(uuid,uuid)'::regprocedure) order by signature"), acl)
  assert.deepEqual(await query("select relname,relacl::text acl,relrowsecurity rls from pg_class where oid in ('public.impersonation_operators'::regclass,'public.impersonation_events'::regclass) order by relname"), tableAcl)
  assert.equal(await scalar("select pg_get_functiondef('public.impersonation_subject(uuid,uuid)'::regprocedure)"), wrapper)

  await service()
  await assert.rejects(db.query('insert into public.impersonation_operators(profile_id) values($1)', [scoped]), { code: '23502' })
  await assert.rejects(db.query("insert into public.impersonation_operators values($1, now(), 'unknown')", [scoped]), { code: '23514' })
  for (const id of [scoped, otherScoped, withdrawn, withoutCompany]) {
    await db.query("insert into public.impersonation_operators(profile_id,target_scope) values($1,'china')", [id])
  }
  for (const [index, id] of full.entries()) {
    assert.deepEqual(await subjects(id), baseline[index])
    assert.equal((await subjects(id, ids.otherTeam))[0].id, ids.otherTeam)
    assert.equal((await subjects(id, scoped))[0].id, scoped)
  }
  assert.deepEqual(await subjects(scoped), [])
  assert.deepEqual(await subjects(scoped, ids.main), [])
  await admin()
  await db.query(`
    insert into public.permission_grants(company_id,profile_id,permission,scope_kind,scope_id) values
    ($2,$3,'preview.use','company',$2),
    ($1,$3,'preview.use','company',$2),
    ($1,$3,'preview.use','department',$4),
    ($1,$3,'brand.manage','company',$1)
  `, [company, foreignCompany, scoped, departments.china])
  await service()
  assert.deepEqual(await subjects(scoped), [])
  assert.deepEqual(await subjects(scoped, ids.main), [])
  await admin()
  await grantPreview()
  await service()
  const expected = [ids.main, ids.linked, fixtureIds.china].sort()
  const limited = await subjects(scoped)
  assert.deepEqual(limited.map(row => row.id).sort(), expected)
  for (const id of expected) assert.deepEqual(await subjects(scoped, id), limited.filter(row => row.id === id))
  for (const id of [ids.inactivePart, ids.unmapped, ids.otherTeam, ids.foreign, ids.foreignPart, ids.inactive, ids.departed,
    ids.noDepartment, ids.unknown, scoped, otherScoped, ...full]) {
    assert.deepEqual(await subjects(scoped, id), [])
  }
  for (const denied of [null, withdrawn, withoutCompany, ids.main]) {
    assert.deepEqual(await subjects(denied), [])
    assert.deepEqual(await subjects(denied, ids.linked), [])
  }
  await assert.rejects(subjects(scoped, ''), { code: '22P02' })
  await assert.rejects(subjects('not-an-account', ids.linked), { code: '22P02' })
  const eventId = await scalar('insert into public.impersonation_events(company_id,operator_id,target_id) values($1,$2,$3) returning id',
    [company, scoped, ids.main])
  await db.query('update public.impersonation_events set ended_at=now() where id=$1', [eventId])
  assert.equal(await scalar('select ended_at is not null from public.impersonation_events where id=$1', [eventId]), true)

  await admin()
  await db.query(
    "delete from public.permission_grants where company_id=$1 and profile_id=$2 and permission='preview.use' and scope_kind='company' and scope_id=$1",
    [company, scoped],
  )
  await service()
  assert.deepEqual(await subjects(scoped), [])
  assert.deepEqual(await subjects(scoped, ids.main), [])
  assert.deepEqual(await subjects(full[0]), baseline[0])
  assert.equal(await scalar('select ended_at is not null from public.impersonation_events where id=$1', [eventId]), true)
  await admin()
  await grantPreview()
  await service()
  assert.deepEqual((await subjects(scoped)).map(row => row.id).sort(), expected)

  await admin()
  await db.query('update public.departments set is_active=false where id=$1', [departments.china])
  await service()
  assert.deepEqual(await subjects(scoped), [])
  assert.deepEqual(await subjects(scoped, ids.linked), [])
  assert.deepEqual(await subjects(full[0]), baseline[0])
  await admin()
  await db.query('update public.departments set is_active=true where id=$1', [departments.china])
  await db.query('delete from app.department_work_parents where department_id=$1', [part.linked])
  await service()
  assert.deepEqual((await subjects(scoped)).map(row => row.id).sort(), [ids.main, fixtureIds.china].sort())
  assert.deepEqual(await subjects(scoped, ids.linked), [])
  await admin()
  await db.query("update public.profiles set status='inactive' where id=$1", [scoped])
  await service()
  assert.deepEqual(await subjects(scoped), [])
  assert.deepEqual(await subjects(scoped, ids.main), [])

  for (const role of ['anon', 'authenticated']) {
    await admin()
    await db.exec('set role ' + role)
    await assert.rejects(subjects(scoped), { code: '42501' })
    await assert.rejects(subjects(scoped, ids.main), { code: '42501' })
    await assert.rejects(query('select * from app.impersonation_subject($1,$2)', [scoped, ids.main]), { code: '42501' })
    await assert.rejects(query('select * from public.impersonation_operators'), { code: '42501' })
    await assert.rejects(query('select * from public.impersonation_events'), { code: '42501' })
  }
  console.log('Scoped employee impersonation: existing operators, scoped grant/revocation, active China parts, RPC parity, operator targets blocked, unchanged ACL and audit passed')
} finally {
  await db.close()
}
