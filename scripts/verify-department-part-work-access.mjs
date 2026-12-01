import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

const company = 'e0000000-0000-4000-8000-000000000001'
const foreign = 'e0000000-0000-4000-8000-000000000002'
const planning = 'ced99f89-ea80-4eeb-8f03-272bf72f5db1'
const md = '919b2c44-afb6-4d7e-a5b8-b7203df9cef9'
const china = 'bf926822-910c-422f-9c17-5fd3d8ddb3ba'
const apparel = '4045acbe-676c-488d-ad19-f1e18277c4a4'
const amd = 'cc44c25e-8c96-41a6-8e1a-cea39d263081'
const gz = '6059415e-47dd-4ecb-8260-74b60c01dc3c'
const yiwu = 'ac065981-f753-417d-acbb-a19cab97e7e6'
const id = n => `60000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const migration = async name => (await readFile(new URL(`../supabase/migrations/${name}.sql`, import.meta.url), 'utf8')).replaceAll('\r\n', '\n')
const db = new PGlite()

async function installFunctions(file, ...names) {
  const source = await migration(file)
  for (const name of names) {
    const signature = new RegExp(`create (?:or replace )?function app\\.${name}\\(`, 'i').exec(source)
    assert.ok(signature, `${name} in ${file}`)
    const start = signature.index
    const opening = /\bas\s+(\$\w*\$)/i.exec(source.slice(start))
    assert.ok(opening, name)
    const end = source.indexOf(opening[1], start + opening.index + opening[0].length)
    assert.ok(end > start, name)
    await db.exec(source.slice(start, source.indexOf(';', end) + 1))
  }
}

const read = async (expression, params = []) => (await db.query(`select ${expression} as value`, params)).rows[0]?.value
async function actor(profile, role = 'authenticated') {
  await db.exec('reset role')
  await db.query("select set_config('fixture.actor',$1,false)", [profile])
  await db.exec(`set role ${role}`)
}

try {
  await db.exec(`
    create schema app; create schema auth;
    create role anon; create role authenticated;
    grant usage on schema auth, app to authenticated, anon;
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('fixture.actor',true),'')::uuid
    $$;
    create table public.departments(id uuid primary key,company_id uuid,name text,sort_order int,is_active boolean,
      organization_group text,organization_part text);
    create table public.profiles(id uuid primary key,company_id uuid,department_id uuid,status text,is_admin boolean default false,
      display_name text default 'fixture');
    create table public.brands(id uuid,company_id uuid);
    create table public.profile_capabilities(profile_id uuid,capability text);
    create table public.department_workforce_policies(company_id uuid,department_id uuid primary key,mode text,contact_ids uuid[]);
    create table public.china_work_assignees(company_id uuid,profile_id uuid,primary key(company_id,profile_id));
    grant select on public.departments,public.profiles to authenticated;
    grant insert on public.china_work_assignees to authenticated;
    alter table public.china_work_assignees enable row level security;
    create policy china_work_assignees_insert on public.china_work_assignees for insert to authenticated with check(false);
    create function app.permission_company_id() returns uuid language sql stable security definer as $$
      select company_id from public.profiles where id=auth.uid() and status='active'
    $$;
    create function app.permission_allowed(text,text,uuid) returns boolean language sql stable as $$ select false $$;
    create function app.permission_allowed(text) returns boolean language sql stable as $$ select false $$;
    create function app.can_edit_org_assignment() returns boolean language sql stable as $$ select auth.uid()='${id(8)}'::uuid $$;
    create function app.is_admin() returns boolean language sql stable as $$ select auth.uid()='${id(8)}'::uuid $$;
    insert into public.departments values
      ('${planning}','${company}','기획팀_[BAG]',1,true,'기획팀','BAG'),
      ('${apparel}','${company}','기획팀_[APPAREL]',2,true,'기획팀','APPAREL'),
      ('${md}','${company}','MD Team',3,true,'MD Team',null),
      ('${amd}','${company}','업무 파트 ${amd}',4,true,'MD Team','AMD'),
      ('${china}','${company}','중국팀',5,true,'중국팀',null),
      ('${gz}','${company}','업무 파트 ${gz}',6,true,'중국팀','광저우'),
      ('${yiwu}','${company}','업무 파트 ${yiwu}',7,false,'중국팀','이우'),
      ('${id(90)}','${company}','가짜 파트',8,true,'중국팀','미연결'),
      ('${id(91)}','${foreign}','타사 파트',1,true,'중국팀','광저우');
    insert into public.profiles(id,company_id,department_id,status) values
      ('${id(1)}','${company}','${gz}','active'),('${id(2)}','${company}','${china}','active'),
      ('${id(3)}','${company}','${apparel}','active'),('${id(4)}','${company}','${amd}','active'),
      ('${id(5)}','${company}','${gz}','inactive'),('${id(6)}','${foreign}','${gz}','active'),
      ('${id(7)}','${company}','${id(90)}','active'),('${id(8)}','${company}','${planning}','active'),
      ('${id(9)}','${company}','${yiwu}','active'),('${id(10)}','${company}','${gz}','active');
    insert into public.brands values ('${id(70)}','${company}'),('${id(71)}','${foreign}');
    insert into public.department_workforce_policies values ('${company}','${china}','external',array['${id(2)}','${id(10)}']::uuid[]);
    set check_function_bodies=off;
  `)
  await installFunctions('20261027044909_department_work_access', 'work_department', 'work_operator', 'basic_work_allowed')
  await installFunctions('20261102093634_department_work_board', 'department_work_allowed')
  await installFunctions('20261126081745_draft_planning_collaboration', 'is_active_planning_department_member')
  await installFunctions('20261105133000_china_color_work_ship', 'china_work_order')
  await installFunctions('20261106120000_china_assigned_work_orders', 'china_work_screen_role')
  await installFunctions('20261105123000_department_workforce_management', 'department_workforce_mode')
  await installFunctions('20261130053821_department_work_parts', 'save_department_work_part')
  await installFunctions('20261027044916_work_requests_storage', 'save_work_request')
  await installFunctions('20261102034546_work_request_category_settings', 'apply_work_request_categories', 'assign_work_request_category')
  await installFunctions('20261119034524_visual_supervisor_manager_settings', 'save_work_request_settings')
  await installFunctions('20261106165117_material_nudge_inbox_confirmation', 'material_nudge_workspace')
  await installFunctions('20261106133000_material_request_workflow', 'read_material_requests', 'write_material_request')
  await db.exec(await migration('20261106135000_china_material_satisfaction_privacy'))
  await installFunctions('20261125023152_employee_departure', 'transfer_employee_departure_work')
  const handover = await migration('20261125032510_employee_departure_handover_inbox')
  await db.exec(handover.slice(handover.indexOf('do $migration$', handover.indexOf('-- Reuse the existing transfer')), handover.indexOf('create function app.departure_handover_items')))

  await actor(id(1))
  assert.equal(await read("app.china_work_screen_role()"), null)
  await db.exec('reset role')
  const change = await migration('20261130062500_department_part_work_access')
  await assert.rejects(db.transaction(async tx => {
    await tx.query("update public.departments set organization_part='광저우' where id=$1", [id(90)])
    await tx.exec(change)
  }), /Multiple work department candidates/)
  await assert.rejects(db.transaction(async tx => {
    await tx.query("update public.departments set name='잘못된 행' where id=$1", [gz])
    await tx.exec(change)
  }), /Review work department candidate/)
  await assert.rejects(db.transaction(async tx => {
    await tx.query("update public.departments set name='다른 레거시 부서' where id=$1", [apparel])
    await tx.exec(change)
  }), /Review work department candidate/)
  await db.exec(change)
  await db.query("update public.departments set organization_part='광저우' where id=$1", [id(90)])
  const future = await migration('20261130064720_china_sample_workflow')
  await db.exec(future.slice(future.indexOf('create function app.china_sample_worker('), future.indexOf('create function app.china_sample_valid_worker(')))
  await db.exec('set check_function_bodies=on')
  assert.equal(await read("(select prosecdef from pg_proc where oid='public.list_department_work_parents()'::regprocedure)"), false)
  assert.equal(await read("(select prosecdef from pg_proc where oid='app.list_department_work_parents()'::regprocedure)"), true)

  await actor(id(1))
  assert.equal(await read("app.china_work_screen_role()"), 'worker')
  assert.deepEqual((await db.query('select * from public.list_department_work_parents()')).rows,
    [
      { department_id: apparel, permission_department_id: planning },
      { department_id: gz, permission_department_id: china },
      { department_id: amd, permission_department_id: md },
    ])
  await assert.rejects(db.query('select * from app.department_work_parents'), { code: '42501' })
  await assert.rejects(db.query('insert into public.china_work_assignees values ($1,$2)', [company, id(1)]), { code: '42501' })

  await actor(id(10))
  assert.equal(await read('app.china_work_screen_role()'), 'manager')
  await db.query('insert into public.china_work_assignees values ($1,$2)', [company, id(1)])
  for (const invalid of [id(5), id(6), id(7), id(9)]) {
    await assert.rejects(db.query('insert into public.china_work_assignees values ($1,$2)', [company, invalid]), { code: '42501' })
  }
  await db.exec('reset role')
  assert.equal(await read('app.china_sample_worker($1,$2)', [company, id(1)]), 'fixture')
  assert.equal(await read('app.china_sample_worker($1,$2)', [company, id(10)]), null)
  assert.equal(await read('app.department_workforce_mode($1,$2)', [company, gz]), 'external')
  assert.equal(await read('app.work_department_identity($1,$2)', [company, yiwu]), china)
  assert.equal(await read("app.work_department_matches($1,$2,'china')", [company, yiwu]), false)
  assert.equal(await read('app.work_department_identity($1,$2)', [foreign, gz]), gz)
  await db.query("insert into public.department_workforce_policies values ($1,$2,'local','{}')", [company, gz])
  assert.equal(await read('app.department_workforce_mode($1,$2)', [company, gz]), 'local')
  assert.equal(await read('app.is_china_work_contact($1,$2,$3)', [company, gz, id(10)]), false)
  await db.query('delete from public.department_workforce_policies where department_id=$1', [gz])

  await actor(id(3))
  assert.equal(await read("app.basic_work_allowed('planning',$1)", [id(70)]), true)
  assert.equal(await read("app.basic_work_allowed('planning',$1)", [id(71)]), false)
  assert.equal(await read('app.is_active_planning_department_member()'), true)
  await actor(id(4))
  assert.equal(await read("app.department_work_allowed('md')"), true)
  assert.equal(await read("app.department_work_allowed('planning')"), false)
  for (const inactiveOrForeign of [id(5), id(6)]) {
    await actor(inactiveOrForeign)
    assert.deepEqual((await db.query('select * from public.list_department_work_parents()')).rows, [])
    assert.deepEqual((await db.query('select * from app.list_department_work_parents()')).rows, [])
  }
  for (const notChina of [id(5), id(6), id(7), id(9)]) {
    await actor(notChina)
    assert.notEqual(await read("app.china_work_screen_role()"), 'worker')
  }
  await actor('', 'anon')
  await assert.rejects(db.query('select * from public.list_department_work_parents()'), { code: '42501' })
  await assert.rejects(db.query('select * from app.list_department_work_parents()'), { code: '42501' })

  await actor(id(8))
  const newPart = await read("app.save_department_work_part($1,'새 파트',true,null,null)", [gz])
  const fakeChild = await read("app.save_department_work_part($1,'같은 이름 다른 부서',true,null,null)", [id(90)])
  assert.equal(await read("app.save_department_work_part($1,'새 이름',true,'새 파트',true)", [newPart]), newPart)
  assert.equal(await read("app.work_department_matches($1,$2,'china')", [company, newPart]), true)
  assert.equal(await read("app.work_department_matches($1,$2,'china')", [company, fakeChild]), false)
  await read("app.save_department_work_part($1,'새 이름',false,'새 이름',true)", [newPart])
  assert.equal(await read("app.work_department_matches($1,$2,'china')", [company, newPart]), false)
  await db.exec('reset role')
  assert.equal(await read('app.work_department_identity($1,$2)', [company, newPart]), china)
  await db.query('update public.departments set is_active=false where id=$1', [china])
  assert.equal(await read("app.work_department_matches($1,$2,'china')", [company, gz]), false)
  assert.equal(await read("app.work_department_matches($1,$2,'china',false)", [company, china]), true)
  assert.equal(await read("app.work_department_matches($1,$2,'china',false)", [foreign, china]), false)

  console.log('Department work part access: reviewed parent links, role and roster, workforce fallback, brand/company/status, rename, and future worker validation verified.')
} finally {
  await db.close()
}
