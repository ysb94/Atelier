import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { createDepartmentDisplayNameResolver, departmentGroups, profileDepartmentLabel } from '../src/lib/company/department-organization.ts'

const company = 'a0000000-0000-4000-8000-000000000001'
const otherCompany = 'a0000000-0000-4000-8000-000000000002'
const editor = 'b0000000-0000-4000-8000-000000000001'
const reader = 'b0000000-0000-4000-8000-000000000002'
const admin = 'b0000000-0000-4000-8000-000000000003'
const bag = 'c0000000-0000-4000-8000-000000000001'
const apparel = 'c0000000-0000-4000-8000-000000000002'
const foreignDepartment = 'c0000000-0000-4000-8000-000000000003'
const md = 'c0000000-0000-4000-8000-000000000004'
const db = new PGlite()

try {
  await db.exec(`
    create role anon;
    create role authenticated;
    create schema app;
    create schema auth;
    grant usage on schema app, auth to authenticated, anon;
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('fixture.actor', true), '')::uuid
    $$;
    create function app.permission_company_id() returns uuid language sql stable as $$
      select case when auth.uid() is not null then '${company}'::uuid end
    $$;
    create function app.can_edit_org_assignment() returns boolean language sql stable as $$ select false $$;
    create function app.permission_allowed(text) returns boolean language sql stable as $$ select auth.uid() = '${editor}'::uuid $$;
    create function app.is_admin() returns boolean language sql stable as $$ select auth.uid() = '${admin}'::uuid $$;
    create table public.departments (
      id uuid primary key, company_id uuid not null, name text not null, sort_order integer not null,
      is_active boolean not null, unique(company_id, name)
    );
    insert into public.departments values
      ('${bag}','${company}','기획팀_[BAG]',1,true),
      ('${apparel}','${company}','기획팀_[APPAREL]',2,true),
      ('${foreignDepartment}','${otherCompany}','외부 부서',0,true),
      ('${md}','${company}','MD Team',3,true);
    create table public.department_assignments (department_id uuid references public.departments(id));
    insert into public.department_assignments values ('${bag}');
  `)
  const migration = await readFile(new URL('../supabase/migrations/20261130053821_department_work_parts.sql', import.meta.url), 'utf8')
  await db.exec(migration)
  const getDepartment = async id => (await db.query('select * from public.departments where id=$1', [id])).rows[0]
  assert.equal((await getDepartment(bag)).organization_part, 'BAG')
  assert.equal((await getDepartment(apparel)).organization_group, '기획팀')

  const save = async (reference, name, active = true, previous = null, previousActive = null) =>
    (await db.query('select public.save_department_work_part($1,$2,$3,$4,$5) as id', [reference, name, active, previous, previousActive])).rows[0].id
  const asEmployee = async id => {
    await db.exec('reset role')
    await db.query("select set_config('fixture.actor',$1,false)", [id])
    await db.exec('set role authenticated')
  }
  await db.exec('set role anon')
  await assert.rejects(save(bag, '소품'), { code: '42501' })
  await asEmployee(reader)
  await assert.rejects(save(bag, '소품'), { code: '42501' })
  await asEmployee(editor)
  await assert.rejects(save(foreignDepartment, '외부 파트'), { code: 'P0002' })
  await assert.rejects(save(md, '가짜 수정', true, 'MD Team', true), { code: '22023' })
  assert.equal(await save(bag, '가방', true, 'BAG', true), bag)
  assert.equal(await save(bag, '가방', true, 'BAG', true), bag)
  await assert.rejects(save(bag, '다른 이름', true, 'BAG', true), { code: '40001' })
  await assert.rejects(save(bag, '  apparel  '), { code: '23505' })
  const newPart = await save(md, ' AMD ')
  await assert.rejects(save(newPart, 'AMD', false, 'AMD', true), { code: '42501' })
  await asEmployee(admin)
  assert.equal(await save(newPart, 'AMD', false, 'AMD', true), newPart)
  await db.exec('reset role')
  assert.equal((await getDepartment(bag)).name, '기획팀_[BAG]')
  assert.equal((await getDepartment(bag)).organization_part, '가방')
  assert.equal((await getDepartment(md)).organization_group, 'MD Team')
  const created = await getDepartment(newPart)
  assert.equal(created.company_id, company)
  assert.equal(created.organization_group, 'MD Team')
  assert.equal(created.organization_part, 'AMD')
  assert.equal(created.is_active, false)
  assert.equal(created.name, `업무 파트 ${newPart}`)
  assert.deepEqual((await db.query('select department_id from public.department_assignments')).rows, [{ department_id: bag }])
  const labelRecords = [await getDepartment(bag), await getDepartment(md), created].map(row => ({
    id: row.id,
    name: row.name,
    organizationGroup: row.organization_group,
    organizationPart: row.organization_part,
  }))
  const display = createDepartmentDisplayNameResolver(labelRecords)
  assert.equal(display('기획팀_[BAG]'), '기획팀 · 가방')
  assert.equal(display(created.name), 'MD Team · AMD')
  assert.equal(display(newPart), 'MD Team · AMD')
  assert.equal(display('기획팀_[APPAREL]'), '기획팀 · APPAREL')
  assert.equal(display(`업무 파트 ${foreignDepartment}`), '부서명 확인 필요')
  assert.equal(display('업무 파트 관리'), '업무 파트 관리')
  assert.equal(display(`업무 파트 ${foreignDepartment} 이전`), '부서명 확인 필요')
  assert.equal(display(null), null)
  const guarded = [
    { id: 'root', name: '상품기획팀', organizationGroup: '기획팀' },
    { id: 'part', name: `업무 파트 ${newPart}`, organizationGroup: '기획팀', organizationPart: 'APPAREL' },
    { id: 'unsafe-part', name: `업무 파트 ${foreignDepartment}`, organizationGroup: '기획팀', organizationPart: foreignDepartment },
    { id: 'unsafe-root', name: foreignDepartment },
  ]
  const groups = departmentGroups(guarded)
  assert.equal(groups[0].root?.id, 'root')
  assert.equal(groups[0].parts.length, 2)
  assert.equal(groups[1].name, '부서명 확인 필요')
  const resolveGuarded = createDepartmentDisplayNameResolver(guarded)
  assert.equal(resolveGuarded(guarded[1].name), '상품기획팀 · APPAREL')
  assert.equal(resolveGuarded('unsafe-part'), '상품기획팀 · 부서명 확인 필요')
  assert.equal(profileDepartmentLabel({ departmentId: 'part', departmentName: guarded[1].name, departmentDisplayName: '기획팀 · APPAREL' }, '현재 소속'), '기획팀 · APPAREL')
  assert.equal(profileDepartmentLabel({ departmentId: 'part', departmentName: guarded[1].name, departmentDisplayName: guarded[1].name }, '현재 소속'), '부서명 확인 필요')
  console.log('department work parts verify: legacy IDs, company and editor access, duplicate names, concurrent edits, and persistent display fields')
} finally {
  await db.close()
}
