import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { company, china, createMaterialTestDatabase, ids } from './verify-material-request-workflow.mjs'

const sql = async name => (await readFile(new URL(`../supabase/migrations/${name}.sql`, import.meta.url), 'utf8')).replaceAll('\r\n', '\n')
const migration = await sql('20261202103923_china_work_conflict_pt409')
const revision = '2026-12-02T00:00:00Z'
const stale = '2026-12-01T00:00:00Z'
const normal = '64000000-0000-4000-8000-000000000001'
const legacy = '64000000-0000-4000-8000-000000000002'
const message = '다른 직원이 수정했습니다. 다시 조회해 주세요.'
const db = await createMaterialTestDatabase()

async function actor(id, role = 'authenticated') {
  await db.exec('reset role')
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id])
  if (role !== 'postgres') await db.exec(`set role ${role}`)
}

const admin = () => actor('', 'postgres')
const act = (draftId, orderId, action, stamp) =>
  db.query("select public.apply_china_work_order($1,$2,'sample',$3,null,$4)", [draftId, orderId, action, stamp])
const snapshot = async () => (await db.query(`
  select id,updated_at::text as revision,sample_work_orders as rounds,specs,
    (select jsonb_agg(t) from app.legacy_sample_transfers t where t.draft_id=d.id) as transfers
  from public.product_drafts d where id in ($1,$2) order by id
`, [normal, legacy])).rows
const definitions = async () => (await db.query(`
  select p.oid::text,p.proname,p.proacl,p.prosecdef,p.proconfig,p.proowner::text,pg_get_functiondef(p.oid) as body
  from pg_proc p where p.oid in (
    'app.china_work_order(uuid,text,text,text,uuid,timestamptz)'::regprocedure,
    'app.apply_legacy_sample_work_order(uuid,text,text,text,uuid,timestamptz)'::regprocedure,
    'public.apply_china_work_order(uuid,text,text,text,uuid,timestamptz)'::regprocedure
  ) order by p.oid
`)).rows

async function verifyConflicts(code) {
  await actor(ids.worker)
  await assert.rejects(act(normal, 'normal', 'check', stale), { code, message })
  await assert.rejects(act(legacy, 'legacy', 'check', stale), { code, message })
  await admin()
}

try {
  await db.exec(`
    create role service_role;
    alter table storage.objects add column metadata jsonb;
    alter table public.departments add primary key(id),add column name text,add column organization_group text,add column organization_part text;
    update public.departments set name='중국팀',organization_group='중국팀' where id='${china}';
    alter table public.product_drafts add column created_by uuid,add column created_at timestamptz default now(),add column sample_work_order_url text;
    alter table public.draft_colors add column company_id uuid,add column brand_id uuid;
    create function app.draft_write_allowed(uuid) returns boolean language sql as $$select false$$;
    create function app.draft_owner_access(uuid) returns boolean language sql as $$select app.draft_write_allowed($1)$$;
    create function app.draft_brand_in_company(uuid,uuid) returns boolean language sql as $$select true$$;
    create function app.basic_work_allowed(text,uuid) returns boolean language sql as $$select app.basic_work_allowed($1)$$;
    create function public.apply_china_work_order(p_draft uuid,p_order text,p_kind text,p_action text,p_assignee uuid,p_revision timestamptz)
    returns void language sql set search_path='' as $$select app.china_work_order($1,$2,$3,$4,$5,$6)$$;
    revoke all on function public.apply_china_work_order(uuid,text,text,text,uuid,timestamptz) from public,anon;
    grant execute on function public.apply_china_work_order(uuid,text,text,text,uuid,timestamptz) to authenticated;
  `)
  const parts = await sql('20261130062500_department_part_work_access')
  await db.exec(parts.slice(0,parts.indexOf('-- Replace only the affected conditions')))
  for (const name of [
    '20261124121357_require_china_work_order_receipt_before_shipping',
    '20261125100000_sample_work_order_packs',
    '20261125100001_sample_work_order_attachment_capacity',
    '20261201104500_china_manager_self_assignment',
  ]) await db.exec(await sql(name))
  const guard = await sql('20261126081745_draft_planning_collaboration')
  await db.exec(guard.slice(guard.indexOf('create or replace function app.guard_draft_owner()'),guard.lastIndexOf('commit;')))
  const regularRound = { id: 'normal', round: 1, name: 'fixture.xlsx', url: 'https://fixture.invalid/order.xlsx', shippedAt: stale, assigneeId: ids.worker, originCountry: '중국' }
  const regularAssignment = { chinaWorkAssignment: { assigneeId: ids.worker, assigneeName: '담당 직원', assignedAt: stale } }
  for (const [id, rounds, specs] of [[normal, [regularRound], regularAssignment], [legacy, [], {}]]) {
    await db.query(`
      insert into public.product_drafts (id,company_id,updated_at,status,origin_country,draft_no,brand_id,name_ko,sample_work_orders,specs,created_by)
      values ($1,$2,$3,'open','중국','PL-fixture',$4,'테스트',$5,$6,$7)
    `, [id, company, revision, ids.brand, JSON.stringify(rounds), JSON.stringify(specs), ids.requester])
  }
  await db.exec('create trigger draft_owner_guard before insert or update or delete on public.product_drafts for each row execute function app.guard_draft_owner()')
  if (process.argv.includes('--with-sample-workflow')) await db.exec(await sql('20261130064720_china_sample_workflow'))
  await db.exec(await sql('20261201111500_legacy_sample_transfers'))
  await db.query("select app.import_legacy_sample_transfer($1,'legacy',2,'working',$2,'이관 담당',$3)", [legacy, ids.worker, revision])
  const initial = await snapshot()
  const before = await definitions()
  await verifyConflicts('40001')

  const legacyFunction = before.find(item => item.proname === 'apply_legacy_sample_work_order')
  const regularFunction = before.find(item => item.proname === 'china_work_order')
  const oldGuard = `raise exception '${message}' using errcode='40001';`
  const newGuard = oldGuard.replace("'40001'", "'PT409'")
  for (const alteredGuard of [oldGuard.replace("'40001'", "'P0001'"), oldGuard + oldGuard, newGuard + newGuard, oldGuard + newGuard]) {
    await db.exec(legacyFunction.body.replace(oldGuard, alteredGuard))
    const drift = await definitions()
    await assert.rejects(db.exec(migration), /Review the China work revision guard/)
    assert.deepEqual(await definitions(), drift)
  }
  await db.exec(legacyFunction.body)

  await db.exec(migration)
  const expected = before.map(item => ({ ...item, body: item.body.replace(oldGuard, newGuard) }))
  assert.deepEqual(await definitions(), expected)
  await db.exec(migration)
  assert.deepEqual(await definitions(), expected)
  // A later workflow migration can reinstall only the regular function.
  await db.exec(regularFunction.body)
  await db.exec(migration)
  assert.deepEqual(await definitions(), expected)
  await verifyConflicts('PT409')
  assert.deepEqual(await snapshot(), initial)

  for (const [draft, order] of [[normal, 'normal'], [legacy, 'legacy']]) {
    const current = initial.find(item => item.id === draft).revision
    for (const who of [ids.other, ids.outside, ids.inactive, ids.requester]) {
      await actor(who)
      await assert.rejects(act(draft, order, 'check', current), { code: '42501' })
    }
    await actor('', 'anon')
    await assert.rejects(act(draft, order, 'check', current), { code: '42501' })
    await actor(ids.worker)
    await assert.rejects(act(draft, order, 'ship', current), { code: '55000' })
    await act(draft, order, 'check', current)
    await assert.rejects(act(draft, order, 'ship', current), { code: 'PT409', message })
    await admin()
    const latest = (await snapshot()).find(item => item.id === draft).revision
    await actor(ids.worker)
    await act(draft, order, 'ship', latest)
    await admin()
    const [updated] = (await snapshot()).find(item => item.id === draft).rounds
    assert.ok(updated.assigneeCheckedAt)
    assert.ok(updated.returnedAt)
  }
  console.log('China work conflicts: both old guards reproduced, PT409, repeat and mixed application, atomic drift rejection, unchanged permissions/definitions, latest check/ship passed.')
} finally {
  await db.close()
}
