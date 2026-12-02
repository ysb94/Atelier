import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { build } from 'esbuild'
import { PGlite } from '@electric-sql/pglite'
import { createClient } from '@supabase/supabase-js'

const employee = n => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const company = n => `20000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const db = await PGlite.create()
const call = async (sql, args = []) => (await db.query(sql, args)).rows
const actor = async (who, role = 'authenticated') => {
  await db.exec('reset role')
  await call("select set_config('request.jwt.claim.sub',$1,false)", [who])
  await db.exec(`set role ${role}`)
}
const baseColumns = 'id,company_id,employee_id,recipient_name,hire_date,reset_date,expires_on,phase,scheduled_on,remaining_days,title,body,issued_at,read_at,viewed_at,confirmed_at'
const oldBase = async (who, cap) => (await call(`select to_jsonb(b) notice from (select ${baseColumns}
  from public.leave_usage_notices where employee_id=$1 order by issued_at desc limit $2) b`, [who, cap])).map(row => row.notice)
const oldExtra = async () => (await call('select public.list_my_extra_leave_notices() data'))[0].data
const newRows = (who, cap = 1000) => call(`select * from public.list_my_leave_notice_inbox($1) order by ordinal limit $2`, [who, cap])
const ordered = (base, extra) => [...base, ...extra].sort((a, b) => b.issued_at.localeCompare(a.issued_at))

try {
  await db.exec(`create role anon; create role authenticated; create schema app; create schema auth;
    grant usage on schema public,app,auth to anon,authenticated;
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    create table companies(id uuid primary key);
    create table profiles(id uuid primary key,company_id uuid,status text);
    grant select on profiles to authenticated;
    create table app.employee_extra_leave(id uuid primary key,employee_id uuid,company_id uuid,version integer,expires_on date,available numeric,deleted_at timestamptz);
    create function app.extra_leave_notice_grants(uuid) returns setof app.employee_extra_leave
      language sql stable as $$select * from app.employee_extra_leave where company_id=$1$$;
    insert into companies values ('${company(1)}'),('${company(2)}');
    insert into profiles values ('${employee(1)}','${company(1)}','active'),('${employee(2)}','${company(2)}','active'),
      ('${employee(3)}','${company(1)}','disabled'),('${employee(4)}','${company(1)}','active');`)
  const baseMigration = await readFile('supabase/migrations/20261028120107_leave_usage_notice_delivery.sql', 'utf8')
  await db.exec(baseMigration.slice(baseMigration.indexOf('create table public.leave_usage_notices'),baseMigration.indexOf('comment on table public.leave_usage_notices')))
  const extraMigration = await readFile('supabase/migrations/20261029120358_extra_leave_usage_notices.sql', 'utf8')
  await db.exec(extraMigration.slice(extraMigration.indexOf('create table public.extra_leave_usage_notices'),extraMigration.indexOf('create function app.extra_leave_notice_grants')))
  await db.exec(extraMigration.slice(extraMigration.indexOf('create function app.list_my_extra_leave_notices'),extraMigration.indexOf('grant execute on function public.list_my_extra_leave_notices() to authenticated;')+'grant execute on function public.list_my_extra_leave_notices() to authenticated;'.length))
  await db.exec(`insert into public.leave_usage_notices(company_id,employee_id,recipient_name,hire_date,reset_date,expires_on,phase,scheduled_on,remaining_days,title,body,issued_at,read_at,viewed_at,confirmed_at,confirmed_session_id)
    select '${company(1)}','${employee(1)}','fixture','2020-01-01',date '2030-01-02'+i,date '2030-01-01'+i,'oneMonth','2026-12-01',1,'base','body',
      timestamp with time zone '2026-12-01T00:00:00Z'+i*interval '1 second',
      '2026-12-02T00:00:00Z','2026-12-02T00:00:01Z','2026-12-02T00:00:02Z','${employee(90)}'
      from generate_series(1,1002) i;
    insert into public.leave_usage_notices(company_id,employee_id,recipient_name,hire_date,reset_date,expires_on,phase,scheduled_on,remaining_days,title,body,issued_at)
    values ('${company(2)}','${employee(1)}','fixture','2020-01-01','2027-01-02','2027-01-01','oneMonth','2026-12-01',1,'foreign','body','2026-12-02T00:00:00Z');
    insert into app.employee_extra_leave
      select gen_random_uuid(),person,org,2,current_date+1,case when item=5 then 0 else 1 end,null
      from (values('${employee(1)}'::uuid,'${company(1)}'::uuid,5),('${employee(2)}','${company(2)}',1),('${employee(4)}','${company(1)}',1)) p(person,org,total)
      cross join lateral generate_series(1,total) item;
    insert into public.extra_leave_usage_notices(company_id,employee_id,grant_id,grant_version,notice_source,recipient_name,phase,scheduled_on,expires_on,starts_on,
      granted_days,remaining_days,reserved_days,reason,title,body,issued_at)
    select company_id,employee_id,id,version,case when available=0 then 'birthday' else 'extra' end,'fixture','registered',current_date,expires_on,current_date,
      1,available,0,'reason','extra','body',timestamp with time zone '2026-12-01T00:16:42Z'
    from app.employee_extra_leave;
    update public.extra_leave_usage_notices set invalidated_at=now()
    where id=(select id from public.extra_leave_usage_notices where employee_id='${employee(1)}' and notice_source='extra' order by id limit 1);`)
  const snapshot = () => call(`select (select md5(jsonb_agg(to_jsonb(n) order by n.id)::text) from leave_usage_notices n) base,
    (select md5(jsonb_agg(to_jsonb(n) order by n.id)::text) from extra_leave_usage_notices n) extra,
    (select jsonb_agg(to_jsonb(p) order by p.tablename) from pg_policies p) policies`)
  const before = await snapshot()
  await db.exec(await readFile('supabase/migrations/20261202104307_my_leave_notice_inbox.sql', 'utf8'))

  await actor(employee(1))
  for (const cap of [1, 1000, 1005]) {
    const rows = await newRows(employee(1), cap)
    const extra = await oldExtra()
    assert.equal(rows.length, Math.min(1002, cap))
    assert.deepEqual(rows.map(row => row.base_notice), await oldBase(employee(1), cap))
    assert.deepEqual(rows[0].extra_notices, extra, 'extras survive the REST row cap and retain their ordering')
    assert.equal(extra.length, 4)
    assert.ok(extra.some(row => row.notice_source === 'birthday'))
    assert.ok(rows.slice(1).every(row => row.extra_notices === null))
    assert.ok(!rows.some(row => 'confirmed_session_id' in row.base_notice))
  }
  const employeeRows = await newRows(employee(1), 1000)
  const employeeBase = await oldBase(employee(1), 1000)
  const employeeExtra = await oldExtra()
  const otherInbox = new Map()
  await assert.rejects(newRows(employee(2)), { code: '42501' })
  for (const who of [employee(2),employee(4)]) {
    await actor(who)
    const rows = await newRows(who, 1)
    assert.equal(rows[0].base_notice, null)
    assert.deepEqual(rows[0].extra_notices, await oldExtra())
    assert.equal(rows[0].extra_notices[0].employee_id, who)
    otherInbox.set(who, rows)
  }
  await actor(employee(3))
  await assert.rejects(newRows(employee(3)), { code: '42501' })
  await actor('', 'anon')
  await assert.rejects(newRows(employee(1)), { code: '42501' })
  await db.exec('reset role')
  assert.deepEqual(await snapshot(), before)
  assert.equal((await call("select provolatile,prosecdef from pg_proc where oid='public.list_my_leave_notice_inbox(uuid)'::regprocedure"))[0].prosecdef,false)

  const compiled = await build({ entryPoints: ['src/lib/supabase/leave-usage-notices.ts'], bundle: true, write: false, format: 'esm',
    plugins: [{ name: 'notice-inbox-fixture', setup(build) {
      build.onResolve({ filter: /^\.\/client$/ }, () => ({ path: 'client', namespace: 'inbox-test' }))
      build.onLoad({ filter: /.*/, namespace: 'inbox-test' }, () => ({ contents: 'export const getSupabase = () => globalThis.noticeFixtureClient' }))
    } }] })
  const { listMyLeaveUsageNotices, recordLeaveUsageNotice } = await import('data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0].contents).toString('base64'))
  const hits = []
  let failure = null
  let returnedExtra = employeeExtra
  globalThis.noticeFixtureClient = createClient('https://leave-inbox.invalid','synthetic',{
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }, db: { retry: false },
    global: { fetch: async (input,init) => {
      const url = new URL(input), endpoint = url.pathname.split('/').at(-1)
      hits.push(endpoint)
      if (endpoint === 'list_my_leave_notice_inbox') {
        assert.equal(init.method,'GET')
        assert.equal(url.searchParams.get('order'),'ordinal.asc')
        const requested = url.searchParams.get('p_employee_id')
        assert.ok(requested === employee(1) || otherInbox.has(requested))
        return Response.json(failure ?? otherInbox.get(requested) ?? employeeRows, { status: failure ? 400 : 200 })
      }
      if (endpoint === 'leave_usage_notices') return Response.json(employeeBase)
      if (endpoint === 'list_my_extra_leave_notices') return Response.json(returnedExtra)
      assert.ok(['record_leave_usage_notice','record_extra_leave_notice'].includes(endpoint))
      assert.deepEqual(JSON.parse(init.body), { p_id: null, p_action: 'read' })
      return Response.json(null)
    } } })
  const expected = ordered(employeeBase,employeeExtra)
  assert.deepEqual(await listMyLeaveUsageNotices(employee(1)),expected)
  assert.deepEqual(hits.splice(0),['list_my_leave_notice_inbox'])
  assert.deepEqual(await listMyLeaveUsageNotices(employee(2)),otherInbox.get(employee(2))[0].extra_notices)
  assert.deepEqual(hits.splice(0),['list_my_leave_notice_inbox'])
  for (const code of ['42501','57014','42883']) {
    failure = { code, message: 'function public.list_my_extra_leave_notices() encountered a failure' }
    await assert.rejects(listMyLeaveUsageNotices(employee(1)), error => error.cause?.code === code)
    assert.deepEqual(hits.splice(0),['list_my_leave_notice_inbox'])
  }
  failure = { code: 'PGRST202', message: 'The requested RPC is missing' }
  assert.deepEqual(await listMyLeaveUsageNotices(employee(1)),expected)
  assert.deepEqual(hits.splice(0),['list_my_leave_notice_inbox','leave_usage_notices','list_my_extra_leave_notices'])
  returnedExtra = [{ ...employeeExtra[0], employee_id: employee(2) }]
  assert.deepEqual(await listMyLeaveUsageNotices(employee(1)),employeeBase)
  assert.deepEqual(hits.splice(0),['leave_usage_notices','list_my_extra_leave_notices'])
  const now = Date.now
  try {
    Date.now = () => now() + 60_001
    failure = null
    assert.deepEqual(await listMyLeaveUsageNotices(employee(1)),expected)
    assert.deepEqual(hits.splice(0),['list_my_leave_notice_inbox'], 'the original endpoint is rediscovered after deployment')
  } finally { Date.now = now }
  await recordLeaveUsageNotice(null,'read')
  await recordLeaveUsageNotice(null,'read','birthday')
  assert.deepEqual(hits,['record_leave_usage_notice','record_extra_leave_notice'])
  console.info('PASS personal leave inbox: ordering, REST row cap, all extras, RLS, account isolation, read-only and existing writes; 2 reads → 1 in the current schema')
} finally { await db.close() }
