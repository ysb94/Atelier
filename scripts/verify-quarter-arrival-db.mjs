import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

// Isolated in-memory database. Never connects to the shared production database.
const db = await PGlite.create()
const staff = '10000000-0000-4000-8000-000000000001', peer = '10000000-0000-4000-8000-000000000002'
const company = 'e0000000-0000-4000-8000-000000000001'
const scalar = async (sql, args = []) => Object.values((await db.query(sql, args)).rows[0])[0]
try {
  await db.exec(`create role anon; create role authenticated; create schema app; create schema auth;
    grant usage on schema app,auth,public to authenticated,anon;
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    create table public.companies(id uuid primary key);
    create table public.profiles(id uuid primary key,company_id uuid,department_id uuid,status text,display_name text,position text);
    create table public.departments(id uuid primary key,name text,company_id uuid,is_active boolean);
    create table public.attendance_start_settings(id uuid primary key default gen_random_uuid(),company_id uuid,employee_id uuid,department_id uuid,month date,start_time time,updated_at timestamptz default now());
    create table public.attendance_start_options(company_id uuid,start_time time);
    create table public.company_work_hours(company_id uuid,lunch_start time,lunch_end time);
    create table public.attendance_clock_ins(id uuid primary key default gen_random_uuid(),company_id uuid,employee_id uuid,work_date date,clock_in time,clock_out_at timestamptz,clock_out_reported_at timestamptz,auto_closed_at timestamptz,work_confirmed_at timestamptz,clock_in_source text default 'manual',clock_out_source text,offsite_returned_at timestamptz,unique(employee_id,work_date));
    create table public.company_leave_requests(id uuid primary key default gen_random_uuid(),company_id uuid,employee_id uuid,kind text,status text,from_date date,to_date date,start_time time,end_time time,offsite_work_start time,offsite_continuous boolean default false,end_next_day boolean default false,created_at timestamptz default now(),decided_at timestamptz);
    create function app.can_edit_org_assignment() returns boolean language sql as $$select false$$;
    create function app.company_review_company_id() returns uuid language sql as $$select null::uuid$$;
    insert into public.companies values('${company}');
    insert into public.profiles values('${staff}','${company}',null,'active','staff','staff'),('${peer}','${company}',null,'active','peer','peer');
    insert into public.attendance_start_settings(company_id,employee_id,month,start_time) values('${company}','${staff}','2026-11-01','09:00');
    insert into public.company_work_hours values('${company}','13:00','14:00');
    insert into public.attendance_clock_ins(company_id,employee_id,work_date,clock_in) values('${company}','${staff}','2026-11-10','10:46');
    insert into public.company_leave_requests(company_id,employee_id,kind,status,from_date,to_date,start_time,end_time) values('${company}','${staff}','quarter','approved','2026-11-10','2026-11-10','09:00','11:00');
    select set_config('request.jwt.claim.sub','${staff}',false);`)
  const oldSource = await readFile('supabase/migrations/20261103105053_offsite_workday_start_override.sql', 'utf8')
  await db.exec(oldSource.match(/create function app\.attendance_start_for_date\([\s\S]*?\$\$;/)[0])
  const lateSource = await readFile('supabase/migrations/20261102141000_late_arrival_statements.sql', 'utf8')
  await db.exec(lateSource.match(/create table public\.late_arrival_statements[\s\S]*?\n\);/)[0])
  const effectiveSource = await readFile('supabase/migrations/20261102063022_offsite_attendance_automation.sql', 'utf8')
  await db.exec(effectiveSource.match(/create function public\.list_effective_attendance_clocks\([\s\S]*?\$\$;/)[0])
  const before = await scalar('select to_jsonb(c) from public.attendance_clock_ins c')
  const migration = await readFile('supabase/migrations/20261110024519_quarter_leave_arrival.sql', 'utf8')
  await db.exec(migration.replaceAll('pg_catalog.clock_timestamp()', "'2026-11-10T12:00:00+09:00'::timestamptz"))
  const arrivalMigration = await readFile('supabase/migrations/20261118111222_offsite_and_half_leave_arrival.sql', 'utf8')
  await db.exec(arrivalMigration)
  const arrival = () => scalar("select app.attendance_arrival_start_for_date($1,'2026-11-10')", [staff])
  assert.equal(await arrival(), '11:00:00')
  assert.equal(await scalar("select app.attendance_start_for_date($1,'2026-11-10')", [staff]), '09:00:00', '정규 근무 기준 유지')
  const basis = await scalar("select app.get_my_workday_basis('2026-11-10')")
  assert.equal(basis.start_time, '09:00:00'); assert.equal(basis.arrival_start_time, '11:00:00')
  assert.equal(basis.quarterArrivalSupported, true)
  await assert.rejects(scalar("select app.save_my_late_statement('무','기타','내용','대책')"), /지각이 아니라서/)
  assert.equal(await scalar("select start_time from app.attendance_workday_starts_between($1,'2026-11-10','2026-11-10')", [staff]), '11:00:00')
  await assert.rejects(scalar("select * from app.attendance_workday_starts_between($1,'2026-11-10','2026-11-10')", [peer]), /볼 수 없습니다/)
  for (const status of ['pending', 'cancelled', 'rejected']) {
    await db.query('update public.company_leave_requests set status=$1', [status])
    assert.equal(await arrival(), '09:00:00')
  }
  await db.exec("update public.company_leave_requests set status='approved',start_time='16:00',end_time='18:00'")
  assert.equal(await arrival(), '09:00:00')
  await db.exec("update public.company_leave_requests set start_time='09:00',end_time='11:00'; update public.attendance_clock_ins set clock_in='11:06'")
  assert.equal((await scalar("select to_jsonb(app.save_my_late_statement('무','기타','내용','대책'))")).late_minutes, 6)
  await db.exec("update public.attendance_clock_ins set clock_in='10:46'; update public.company_leave_requests set start_time='11:00',end_time='13:00'; update public.attendance_start_settings set start_time='11:00'")
  assert.equal(await arrival(), '14:00:00', '설정된 점심시간 반영')
  assert.equal(await scalar("select app.attendance_arrival_start_for_date($1,'2026-11-11')", [staff]), '11:00:00', '다음 날 휴가 미적용')
  assert.equal(await scalar("select has_function_privilege('anon','app.attendance_arrival_start_for_date(uuid,date)','EXECUTE')"), false)
  assert.equal(await scalar("select has_function_privilege('authenticated','app.attendance_arrival_start_for_date(uuid,date)','EXECUTE')"), false)
  assert.deepEqual(await scalar('select to_jsonb(c) from public.attendance_clock_ins c'), before, '원본 복구 및 마이그레이션 비변조 검증')

  const file = () => scalar("select to_jsonb(app.save_my_late_statement('무','기타','내용','대책'))")
  await db.exec(`delete from public.late_arrival_statements;
    delete from public.company_leave_requests;
    update public.attendance_start_settings set start_time='09:00';
    update public.attendance_clock_ins set clock_in='10:00',clock_in_source='offsite';
    insert into public.company_leave_requests(company_id,employee_id,kind,status,from_date,to_date,start_time,end_time)
    values('${company}','${staff}','offsite','approved','2026-11-10','2026-11-10','10:00','19:00');`)
  assert.equal(await arrival(), '10:00:00')
  await assert.rejects(file(), /지각이 아니라서/)
  await db.exec(`insert into public.company_leave_requests(company_id,employee_id,kind,status,from_date,to_date,start_time,end_time)
    values('${company}','${staff}','correction','approved','2026-11-10','2026-11-10','10:12','19:00');`)
  assert.equal(await arrival(), '09:00:00', '승인 정정 출근에 외근 자동 출근 예외를 적용하지 않음')
  assert.equal((await file()).late_minutes, 72, '승인된 출근 정정 10:12 사용')
  assert.equal(await scalar('select clock_in from public.attendance_clock_ins'), '10:00:00')
  await db.exec(`delete from public.late_arrival_statements;
    delete from public.company_leave_requests;
    update public.attendance_start_settings set start_time='10:00';
    update public.attendance_clock_ins set clock_in='14:39',clock_in_source='manual';
    insert into public.company_leave_requests(company_id,employee_id,kind,status,from_date,to_date,start_time,end_time)
    values('${company}','${staff}','half','approved','2026-11-10','2026-11-10','09:00','14:00');`)
  assert.equal(await arrival(), '14:00:00')
  assert.equal((await scalar("select app.get_my_workday_basis('2026-11-10')")).arrival_start_time, '14:00:00')
  assert.equal(await scalar("select start_time from app.attendance_workday_starts_between($1,'2026-11-10','2026-11-10')", [staff]), '14:00:00')
  assert.equal((await file()).late_minutes, 39)
  await db.exec("update public.attendance_clock_ins set clock_in='14:05'")
  await assert.rejects(file(), /지각이 아니라서/)
  await db.exec("update public.attendance_clock_ins set clock_in='10:40'; update public.company_leave_requests set kind='offsite',start_time='14:00',end_time='20:30'; delete from public.late_arrival_statements")
  assert.equal(await arrival(), '10:00:00')
  assert.equal((await file()).late_minutes, 40)
  assert.equal(await scalar('select clock_in from public.attendance_clock_ins'), '10:40:00')
  const peerCompany = 'e0000000-0000-4000-8000-000000000002'
  const outsider = '10000000-0000-4000-8000-000000000003'
  await db.exec(`
    insert into public.companies values ('${peerCompany}');
    insert into public.profiles values ('${outsider}','${peerCompany}',null,'active','other','staff');
    create function app.permission_company_id() returns uuid language sql stable security definer as
      $$select company_id from public.profiles where id=auth.uid() and status='active'$$;
    create function app.permission_allowed(text,text,uuid) returns boolean language sql stable as
      $$select auth.uid()='${peer}'::uuid and $1='org.manage' and $3='${company}'::uuid$$;
    create function app.workforce_mode(uuid) returns text language sql stable as $$select 'head-office'::text$$;
    create function app.can_manage_late_statement(uuid) returns boolean language sql stable as $$select false$$;
    grant execute on function app.save_my_late_statement(text,text,text,text) to authenticated;
  `)
  const oldStatement = await scalar('select to_jsonb(s) from public.late_arrival_statements s')
  const originalClock = await scalar('select to_jsonb(s) from public.attendance_clock_ins s')
  await db.exec(await readFile('supabase/migrations/20261118114126_attendance_incident_adjustments.sql', 'utf8'))
  const actingAs = async (id, role = 'authenticated') => {
    await db.exec('reset role')
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id])
    await db.exec(`set role ${role}`)
  }
  const write = (employee, date, kind, minutes, revision = null) => db.query(
    "select public.save_attendance_incident_adjustment($1,$2,$3,$4,'테스트 사유',$5)",
    [employee, date, kind, minutes, revision],
  )
  const read = async (employee = null) => (await db.query(
    "select * from public.list_attendance_incident_adjustments('2026-11-01','2026-11-30',$1) order by work_date",
    [employee],
  )).rows
  await actingAs(staff)
  await assert.rejects(write(staff,'2026-11-10','late',0), { code: '42501' })
  await assert.rejects(db.query('select * from app.attendance_incident_adjustments'), { code: '42501' })
  await actingAs(peer)
  await assert.rejects(write(outsider,'2026-11-11','absent',0), { code: '42501' })
  await assert.rejects(write(staff,'2026-11-10','absent',0), { code: '22023' })
  await assert.rejects(write(staff,'2026-11-11','absent',1), { code: '22023' })
  await write(staff,'2026-11-10','late',3)
  await write(staff,'2026-11-11','absent',0)
  let adjustments = await read()
  assert.equal(adjustments[0].minutes,3)
  assert.equal(adjustments[1].minutes,0)
  assert.equal(adjustments[0].reason,'테스트 사유')
  await assert.rejects(write(staff,'2026-11-10','late',0), { code: '40001' })
  await db.exec('reset role; delete from public.late_arrival_statements')
  await actingAs(staff)
  assert.equal((await file()).late_minutes,3,'new statement uses adjusted positive minutes')
  assert.equal((await read(staff))[0].reason,null)
  assert.deepEqual(await read(),[])
  await assert.rejects(read(peer), { code: '42501' })
  await actingAs(peer)
  await write(staff,'2026-11-10','late',0,adjustments[0].revision)
  await write(staff,'2026-11-11','absent',null,adjustments[1].revision)
  adjustments = await read()
  await actingAs(staff)
  await assert.rejects(file(), /지각 제외/)
  assert.equal((await read(staff)).length,1)
  await actingAs(outsider)
  await assert.rejects(read(staff), { code: '42501' })
  await actingAs('', 'anon')
  await assert.rejects(read(), { code: '42501' })
  await actingAs(peer)
  await write(staff,'2026-11-10','late',null,adjustments[0].revision)
  await actingAs(staff)
  assert.deepEqual(await read(staff),[])
  await db.exec('reset role')
  assert.deepEqual(await scalar('select to_jsonb(s) from public.attendance_clock_ins s'),originalClock)
  assert.equal(oldStatement.late_minutes,40)
  assert.equal(await scalar('select late_minutes from public.late_arrival_statements'),3,'existing statement preserved after later exclusion and restore')
  await db.exec(await readFile('supabase/migrations/20261118114458_attendance_incident_confirmations.sql', 'utf8'))
  const confirm = (employee, date, kind) => db.query('select public.confirm_attendance_incident($1,$2,$3)', [employee,date,kind])
  const confirmed = async () => (await db.query("select * from public.list_attendance_incident_confirmations('2026-11-01','2026-11-30') order by work_date")).rows
  await actingAs(staff)
  await assert.rejects(confirm(staff,'2026-11-10','late'), { code: '42501' })
  await actingAs(peer)
  await assert.rejects(confirm(outsider,'2026-11-11','absent'), { code: '42501' })
  await assert.rejects(confirm(staff,'2026-11-11','missed'), { code: '22023' })
  await confirm(staff,'2026-11-10','late')
  await confirm(staff,'2026-11-11','absent')
  const firstConfirmation = await confirmed()
  assert.deepEqual(firstConfirmation.map(row => row.kind),['late','absent'])
  await confirm(staff,'2026-11-10','late')
  assert.deepEqual(await confirmed(),firstConfirmation,'retry preserves first confirmation')
  await assert.rejects(db.query('select * from app.attendance_incident_confirmations'), { code: '42501' })
  await actingAs(staff)
  assert.deepEqual(await confirmed(),[])
  await actingAs('', 'anon')
  await assert.rejects(confirmed(), { code: '42501' })
  await db.exec('reset role')
  assert.equal(await scalar('select late_minutes from public.late_arrival_statements'),3)
  assert.deepEqual(await scalar('select to_jsonb(s) from public.attendance_clock_ins s'),originalClock)

  const operations = '10000000-0000-4000-8000-000000000004'
  const inactiveOperator = '10000000-0000-4000-8000-000000000005'
  const logistics = '10000000-0000-4000-8000-000000000006'
  const operationsDepartment = '2e49ef43-75b9-4c89-b42d-9fd50ad9087b'
  await db.exec(`
    insert into public.departments values ('${operationsDepartment}','운영지원팀','${company}',true);
    insert into public.profiles values
      ('${operations}','${company}','${operationsDepartment}','active','operations','staff'),
      ('${inactiveOperator}','${company}','${operationsDepartment}','disabled','inactive','staff'),
      ('${logistics}','${company}',null,'active','logistics','staff');
    update public.profiles set department_id='${operationsDepartment}' where id='${outsider}';
    alter table public.profiles add column email text;
    insert into app.attendance_incident_adjustments values
      ('${company}','${logistics}','2026-11-19','absent',0,'이동 전 보정','${peer}',clock_timestamp());
    insert into app.attendance_incident_confirmations(company_id,work_date,employee_id,kind,confirmed_by) values
      ('${company}','2026-11-19','${logistics}','absent','${peer}');
    create or replace function app.workforce_mode(uuid) returns text language sql stable as
      $$select case when $1='${logistics}'::uuid then 'logistics' else 'head-office' end$$;
    create function app.is_dev_login() returns boolean language sql stable as $$select false$$;
  `)
  const operationsSource = await readFile('supabase/migrations/20261105041100_operations_access_approval.sql', 'utf8')
  await db.exec(operationsSource.match(/create or replace function app\.is_operations_department_member\(\)[\s\S]*?\$function\$;/)[0])
  const legacyOrgSource = await readFile('supabase/migrations/20261022100529_developer_account_delegate.sql', 'utf8')
  await db.exec(legacyOrgSource.match(/create or replace function app\.can_edit_org_assignment\(\)[\s\S]*?\$\$;/)[0])
  await actingAs(operations)
  assert.equal(await scalar("select app.permission_allowed('org.manage','company',$1)", [company]),false)
  assert.equal(await scalar("select app.permission_allowed('attendance.manage','company',$1)", [company]),false)
  await assert.rejects(write(staff,'2026-11-10','late',4,adjustments[0].revision), { code: '42501' })
  await assert.rejects(confirm(staff,'2026-11-10','late'), { code: '42501' })
  assert.deepEqual(await read(), [])
  assert.deepEqual(await confirmed(), [])
  await db.exec('reset role')

  const functionContract = async () => (await db.query(`
    select p.oid,p.oid::regprocedure::text signature,p.proowner,p.proacl::text,p.proconfig,p.prosecdef,p.provolatile,
      case when n.nspname='public' then pg_get_functiondef(p.oid) end public_definition
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname in ('app','public') and p.proname in (
      'list_attendance_incident_adjustments','save_attendance_incident_adjustment',
      'list_attendance_incident_confirmations','confirm_attendance_incident','list_effective_attendance_clocks')
    order by p.oid`)).rows
  const contract = await functionContract()
  const snapshot = async () => (await db.query(`
    select (select jsonb_agg(to_jsonb(t) order by employee_id,work_date,kind) from app.attendance_incident_adjustments t) adjustments,
      (select jsonb_agg(to_jsonb(t) order by employee_id,work_date,kind) from app.attendance_incident_confirmations t) confirmations
  `)).rows[0]
  const history = await snapshot()
  await db.exec(await readFile('supabase/migrations/20261202033029_attendance_incident_operations_access.sql', 'utf8'))
  assert.deepEqual(await functionContract(), contract, 'same public wrappers, OIDs, owners, grants and settings')
  assert.deepEqual(await snapshot(), history, 'migration keeps all incident history')
  assert.equal(await scalar("select has_function_privilege('authenticated','app.can_manage_attendance_incidents(uuid)','EXECUTE')"),false)

  await actingAs(operations)
  assert.equal((await read(staff))[0].reason,'테스트 사유')
  const late = (await read(staff))[0]
  await write(staff,'2026-11-10','late',4,late.revision)
  const updated = (await read(staff))[0]
  assert.equal(updated.minutes,4)
  assert.notEqual(updated.revision,late.revision)
  await assert.rejects(write(staff,'2026-11-10','late',5,late.revision), { code: '40001' })
  await write(staff,'2026-11-10','late',0,updated.revision)
  assert.equal((await read(staff))[0].minutes,0)
  await write(staff,'2026-11-12','absent',0)
  await confirm(staff,'2026-11-12','absent')
  await confirm(staff,'2026-11-12','absent')
  assert.deepEqual((await confirmed()).slice(0,2),firstConfirmation)
  assert.equal((await confirmed()).length,3)
  await assert.rejects(write(outsider,'2026-11-12','absent',0), { code: '42501' })
  await assert.rejects(confirm(outsider,'2026-11-12','absent'), { code: '42501' })
  await assert.rejects(write(logistics,'2026-11-12','absent',0), { code: '42501' })
  await assert.rejects(confirm(logistics,'2026-11-12','absent'), { code: '42501' })
  assert.deepEqual(await read(outsider),[])
  assert.deepEqual(await read(logistics),[])
  assert.ok(!(await confirmed()).some(row => row.employee_id===logistics),'operations-only does not gain excluded historical records')
  await assert.rejects(db.query('select * from app.attendance_incident_adjustments'), { code: '42501' })
  await assert.rejects(db.query('select * from app.attendance_incident_confirmations'), { code: '42501' })

  await db.exec(`reset role;
    insert into public.company_leave_requests(company_id,employee_id,kind,status,from_date,to_date,start_time,end_time)
    values('${company}','${staff}','correction','approved','2026-11-13','2026-11-13','10:37','18:00');`)
  await actingAs(operations)
  await db.exec('reset role')
  assert.equal(await scalar("select clock_in from public.list_effective_attendance_clocks('2026-11-13','2026-11-13',$1)", [staff]),'10:37:00')
  assert.equal(await scalar("select app.attendance_arrival_start_for_date($1,'2026-11-13')", [staff]),'10:00:00')
  await actingAs(operations)
  await write(staff,'2026-11-13','late',9)
  assert.equal((await read(staff)).find(row => row.work_date.toISOString().slice(0,10)==='2026-11-13')?.minutes,9)
  await actingAs(peer)
  assert.equal((await read(staff))[0].reason,'테스트 사유')
  assert.equal((await read(logistics))[0].reason,'이동 전 보정','previous company grant retains historic access')
  assert.ok((await confirmed()).some(row => row.employee_id===logistics))
  await write(staff,'2026-11-14','absent',0)
  await confirm(staff,'2026-11-14','absent')
  for (const actor of [staff,inactiveOperator,outsider,'']) {
    await actingAs(actor, actor ? 'authenticated' : 'anon')
    await assert.rejects(write(staff,'2026-11-15','absent',0), { code: '42501' })
    await assert.rejects(confirm(staff,'2026-11-15','absent'), { code: '42501' })
  }
  await actingAs(staff)
  assert.equal((await read(staff))[0].reason,null)
  assert.equal((await read(staff))[0].revision,null)
  await actingAs(outsider)
  await assert.rejects(read(staff), { code: '42501' })
  await db.exec(`reset role; update public.departments set is_active=false where id='${operationsDepartment}'`)
  await actingAs(operations)
  assert.deepEqual(await read(),[])
  assert.deepEqual(await confirmed(),[])
  await assert.rejects(write(staff,'2026-11-16','absent',0), { code: '42501' })
  await assert.rejects(confirm(staff,'2026-11-16','absent'), { code: '42501' })
  await db.exec('reset role')
  assert.deepEqual(await scalar('select to_jsonb(s) from public.attendance_clock_ins s'),originalClock)
  assert.equal(await scalar('select late_minutes from public.late_arrival_statements'),3)
  console.info('Attendance incident operations DB: role checks, actual correction-only clock, re-edit, confirmation, original data and existing function contracts passed')
  console.info('Attendance confirmation DB: late and absent, idempotency, existing rights and original record preservation passed')
  console.info('Attendance incident DB: late minutes, exclusion, restore, scoped access, stale revisions and preservation passed')
  console.info('Attendance arrival DB: half/quarter leave, scheduled offsite, afternoon office arrival, correction, permissions and original values passed')
} finally { await db.close() }
