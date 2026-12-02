import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

const db = await PGlite.create()
const migration = name => readFile(new URL('../supabase/migrations/' + name + '.sql', import.meta.url), 'utf8')
const scalar = async (sql, params = []) => Object.values((await db.query(sql, params)).rows[0])[0]
const reader = 'select public.list_my_managed_work_notifications()'

function functionDdl(source, name) {
  const start = source.search(new RegExp('create or replace function ' + name.replace('.', '\\.') + '\\(', 'i'))
  assert.notEqual(start, -1, name)
  const end = source.indexOf('$$;', source.indexOf('$$', start) + 2)
  assert.notEqual(end, -1, name)
  return source.slice(start, end + 3)
}

async function actor(number, role = 'authenticated') {
  await db.exec('reset role')
  await db.query("select set_config('request.jwt.claim.sub',coalesce(fixture_id($1)::text,''),false)", [number])
  await db.exec('set role ' + role)
}

async function bootstrap() {
  await db.exec(await readFile(new URL('./fixtures/managed-work-read-optimization.sql', import.meta.url), 'utf8'))
  const scope = await migration('20261105123000_department_workforce_management')
  const previous = await migration('20261126010000_optimize_managed_work_notification_reads')
  for (const name of ['app.department_workforce_mode', 'app.workforce_mode', 'app.hr_notice_target_in_scope']) {
    await db.exec(functionDdl(scope, name))
  }
  await db.exec(functionDdl(previous, 'app.list_my_managed_work_notifications'))
  await db.exec(functionDdl(scope, 'public.list_my_managed_work_notifications'))
  // Use a recipient-filtered event stream to isolate the cost of the managed
  // wrapper. This suite doesn't simulate the cost of generating source events.
  await db.exec(`create function public.list_my_home_work_notifications() returns jsonb
    language sql stable security invoker set search_path='' as $$
    select coalesce(jsonb_agg(payload order by ordinal),'[]'::jsonb) from public.fixture_deliveries
    where recipient=(select auth.uid())
    $$;
    revoke all on function app.department_workforce_mode(uuid,uuid),app.workforce_mode(uuid),
      app.hr_notice_target_in_scope(uuid,text),public.list_my_managed_work_notifications() from public,anon,authenticated;
    grant execute on function app.hr_notice_target_in_scope(uuid,text),public.list_my_managed_work_notifications() to authenticated;`)
  await db.exec(`revoke all on function app.list_my_managed_work_notifications() from public,anon,authenticated;
    grant execute on function app.list_my_managed_work_notifications() to authenticated;
    insert into app.holiday_work_days values
      (fixture_id(1002),fixture_id(1)), (fixture_id(1006),fixture_id(4)), (fixture_id(800),fixture_id(4));
    insert into public.fixture_deliveries(recipient,payload)
    select fixture_id(actor), jsonb_build_object('event_key',key,'event_type',kind,'entity_id',entity)
    from (values
      (1,'checkout','checkout','2026-11-25'),
      (2,'unknown','result',fixture_id(999)::text),
      (2,'holiday-suppressed','result',fixture_id(800)::text),
      (2,'request-first','result',fixture_id(1006)::text),
      (3,'logistics-checkout','checkout','2026-11-25'),
      (4,'external-checkout','checkout','2026-11-25')
    ) events(actor,key,kind,entity);
    insert into public.company_leave_requests(id,company_id,employee_id,department_id,kind,status)
    select fixture_id(20000+n),p.company_id,p.id,p.department_id,'overtime','approved'
    from generate_series(1,1500) n join public.profiles p on p.id=fixture_id(
      case when n%7=0 then 5 when n%5=0 then 4 when n%3=0 then 3 else 1 end);
    -- An out-of-company request with the same UUID as a local holiday must
    -- not take precedence over the holiday. An active local request does.
    insert into app.holiday_work_days values (fixture_id(20007),fixture_id(4));
    insert into public.fixture_deliveries(recipient,payload)
    select fixture_id(2),jsonb_build_object('event_key','bulk-'||n||'-'||version,
      'entity_id',fixture_id(20000+n),'event_type','result','current',version=2,
      'read_at',case when version=1 then timestamptz '2026-11-25 12:00Z' end)
    from generate_series(1,1500) n cross join generate_series(1,2) version;
    create index fixture_deliveries_recipient on public.fixture_deliveries(recipient);
    analyze;`)
}

async function snapshots() {
  const snapshots = {}
  for (const number of [1, 2, 3, 4, 5]) {
    await actor(number)
    snapshots[number] = await scalar(reader)
  }
  await actor(7)
  await assert.rejects(() => scalar(reader), error => error.code === '42501')
  await actor(null, 'anon')
  await assert.rejects(() => scalar(reader), error => error.code === '42501')
  await db.exec('reset role')
  return snapshots
}

async function measure(number) {
  await actor(number)
  for (let i = 0; i < 3; i++) await scalar(reader)
  const times = []
  for (let i = 0; i < 15; i++) {
    const plan = await scalar('explain (analyze,format json,timing off) ' + reader)
    times.push(plan[0]['Execution Time'])
  }
  await db.exec('reset role')
  return times
}

function distribution(times) {
  const ordered = times.toSorted((a, b) => a - b)
  return {
    medianMs: Number(ordered[Math.ceil(ordered.length / 2) - 1].toFixed(3)),
    p95Ms: Number(ordered[Math.ceil(ordered.length * 0.95) - 1].toFixed(3)),
  }
}

try {
  await bootstrap()
  const before = await snapshots()
  assert.deepEqual(before[1].map(item => item.event_key), ['checkout'])
  const keys = before[2].map(item => item.event_key)
  assert.ok(keys.includes('unknown') && keys.includes('request-first') && keys.includes('holiday-visible'))
  assert.ok(!keys.some(key => ['external', 'logistics', 'holiday-suppressed', 'bulk-7-1', 'bulk-7-2'].includes(key)))
  assert.ok(keys.includes('bulk-14-1'), 'foreign-owned entities with no local match keep the original fallback')
  assert.ok(keys.includes('bulk-1-1') && keys.includes('bulk-1-2'))
  assert.ok(before[2].find(item => item.event_key === 'bulk-1-1').read_at)
  for (const number of [3, 4, 5]) assert.deepEqual(before[number], [])

  // Recheck the baseline after restoring the original reader to reduce timing drift.
  const baseline = [await measure(1), await measure(2)]
  await db.exec('begin')
  await db.exec(await migration('20261202104038_managed_work_notice_batch_scope'))
  await db.exec('commit')
  assert.deepEqual(await snapshots(), before, 'ordered JSON, versions, recipients and read receipts')
  await actor(7)
  await assert.rejects(() => scalar('select app.managed_work_notice_permitted_entities(array[fixture_id(700)])'),
    error => error.code === '42501')
  await actor(null, 'anon')
  await assert.rejects(() => scalar('select app.managed_work_notice_permitted_entities(array[fixture_id(700)])'),
    error => error.code === '42501')

  for (const number of [1, 2, 5]) {
    await actor(number)
    assert.equal(await scalar(`with ids as (
      select id from public.company_leave_requests
      union select fixture_id(n) from unnest(array[700, 800, 999, 1002, 1006, 20005, 20007]) n
    ), expected as (
      select id from ids where app.hr_notice_target_in_scope(id,'work')
    ), actual as (
      select app.managed_work_notice_permitted_entities(array(select id from ids)) id
    )
    select not exists ((select id from actual except select id from expected)
      union all (select id from expected except select id from actual))`), true)
  }
  const optimized = [await measure(1), await measure(2)]
  await db.exec(functionDdl(await migration('20261126010000_optimize_managed_work_notification_reads'),
    'app.list_my_managed_work_notifications'))
  const restored = [await measure(1), await measure(2)]
  for (const [i, role] of ['employee', 'operations'].entries()) {
    console.info(JSON.stringify({ role, rows: before[i + 1].length,
      before: distribution(baseline[i].concat(restored[i])), after: distribution(optimized[i]) }))
  }
  console.info('PASS • managed notification batch scope')
} finally {
  await db.close()
}
