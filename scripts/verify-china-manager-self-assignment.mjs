import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { company, ids, createMaterialTestDatabase } from './verify-material-request-workflow.mjs'

const { requester, manager, worker, outside, inactive, viewer, brand, request } = ids
const sql = async name => (await readFile(new URL(`../supabase/migrations/${name}.sql`, import.meta.url), 'utf8')).replaceAll('\r\n', '\n')
const db = await createMaterialTestDatabase()
const draft = '60000000-0000-4000-8000-000000000080'
const closedDraft = '60000000-0000-4000-8000-000000000083'
const pack = '60000000-0000-4000-8000-000000000081'
const path = `${pack}/60000000-0000-4000-8000-000000000082`
const order = 'manager-pack'
const round = { id: order, name: 'order.xlsx', url: `atelier-sample-pack:${pack}`, round: 1, originCountry: '중국', shippedAt: '2026-11-04T00:00:00Z' }
const snapshot = async (targetDraft = draft) => (await db.query('select updated_at::text as stamp,sample_work_orders->0 as item from public.product_drafts where id=$1',[targetDraft])).rows[0]
const actor = async who => {
  await db.exec('reset role')
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [who])
  await db.exec('set role authenticated')
}
const sample = (action, stamp, assignee = null, targetDraft = draft) => db.query("select app.china_work_order($1,$2,'sample',$3,$4,$5)", [targetDraft, order, action, assignee, stamp])
const receivePack = stamp => db.query('select public.receive_sample_work_order_pack($1,$2)', [pack, stamp])
const assignedFile = async () => (await db.query("select public.get_my_china_work_order_file($1,$2,'sample') as value", [draft,order])).rows[0].value
const write = (action, revision, assignee = null) => db.query('select public.write_material_request($1,$2,$3,1,$4,$5,$6,$7,$8,null)',
  [action, request, revision, '원단', brand, JSON.stringify([{ id:'text',type:'text',text:'원단 확인' }]), 'ready', assignee])

try {
  await db.exec(`
    alter table storage.objects add column metadata jsonb;
    create function app.draft_write_allowed(uuid) returns boolean language sql as $$ select false $$;
    create function app.basic_work_allowed(text,uuid) returns boolean language sql as $$ select app.basic_work_allowed($1) $$;
    grant select on public.product_drafts to authenticated;
  `)
  await db.exec(await sql('20261124121357_require_china_work_order_receipt_before_shipping'))
  await db.exec(await sql('20261125100000_sample_work_order_packs'))
  await db.exec(await sql('20261125100001_sample_work_order_attachment_capacity'))
  await db.exec(await sql('20261201104500_china_manager_self_assignment'))
  await db.query("insert into public.product_drafts values ($1,$2,clock_timestamp(),'open','중국','PL-self',$3,'품명','',null,'',$4,'{}')", [draft, company, brand, JSON.stringify([round])])
  // A closed pre-pack round can have been shipped without a recorded worker check.
  const closed = { ...round, url:'https://fixture.invalid/closed.xlsx', assigneeId:manager, returnedAt:'2026-11-06T00:00:00Z' }
  await db.query("insert into public.product_drafts values ($1,$2,clock_timestamp(),'open','중국','PL-closed',$3,'품명','',null,'',$4,$5)",
    [closedDraft, company, brand, JSON.stringify([closed]), JSON.stringify({chinaWorkAssignment:{assigneeId:manager,assignedAt:'2026-11-05T00:00:00Z'}})])
  await db.query("insert into app.sample_work_order_packs(id,draft_id,slot,files,order_id,kind,published_at) values ($1,$2,'sample:1',$3,$4,'sample',clock_timestamp())",
    [pack, draft, JSON.stringify([{ path, name:'order.xlsx', size:1, sha256:'a'.repeat(64) }]), order])
  await db.query("insert into storage.objects values ('sample-work-orders',$1,'{\"size\":1}')", [path])

  await actor(requester)
  await write('save', null)
  await write('send', 1)
  await actor(manager)
  let { stamp } = await snapshot()
  await assert.rejects(sample('handoff', stamp, manager), { code:'55000' })
  await receivePack(stamp)
  let state = await snapshot()
  assert.ok(state.item.fileCheckedAt)
  assert.equal(state.item.assigneeCheckedAt ?? null, null)
  await assert.rejects(sample('handoff', state.stamp, manager), { code:'40001' })
  await assert.rejects(write('assign', 2, manager), { code:'22023' })
  for (const invalid of [outside, inactive, viewer]) {
    await assert.rejects(db.query('insert into public.china_work_assignees(company_id,profile_id,sort_order) values ($1,$2,4)', [company, invalid]), { code:'42501' })
  }
  await db.query('insert into public.china_work_assignees(company_id,profile_id,sort_order) values ($1,$2,4)', [company, manager])
  await sample('handoff', state.stamp, worker)
  ;({ stamp } = await snapshot())
  assert.equal(await assignedFile(),null)
  await assert.rejects(sample('ship', stamp), { code:'42501' })
  await receivePack(stamp)
  state = await snapshot()
  assert.equal(state.item.assigneeCheckedAt ?? null, null)
  await sample('handoff', state.stamp, manager)
  ;({ stamp } = await snapshot())
  assert.equal(await assignedFile(),round.url)
  await assert.rejects(sample('check', stamp), { code:'55000' })
  await assert.rejects(sample('ship', stamp), { code:'55000' })
  await receivePack(stamp)
  state = await snapshot()
  assert.ok(state.item.assigneeCheckedAt)
  assert.ok(state.item.fileCheckedAt)
  await sample('ship', state.stamp)
  assert.ok((await snapshot()).item.returnedAt)

  state = await snapshot(closedDraft)
  await assert.rejects(sample('ship', state.stamp, null, closedDraft), { code:'42501' })
  await sample('check', state.stamp, null, closedDraft)
  state = await snapshot(closedDraft)
  assert.ok(state.item.fileCheckedAt)
  assert.equal(state.item.assigneeCheckedAt ?? null, null)

  await write('review', 2)
  await write('assign', 3, worker)
  await assert.rejects(write('confirm', 4), { code:'42501' })
  await assert.rejects(write('ship', 4), { code:'42501' })
  await write('assign', 4, manager)
  await assert.rejects(write('ship', 5), { code:'22023' })
  for (const invalid of [worker, outside, inactive, viewer]) {
    await actor(invalid)
    await assert.rejects(write('confirm', 5), { code:'42501' })
  }
  await actor(manager)
  await write('confirm', 5)
  await write('ship', 6)
  const result = (await db.query("select public.read_material_requests('china',$1,1) as data", [request])).rows[0].data[0]
  assert.ok(result.rounds[0].shippedAt)
  console.log('China manager self-assignment: legacy sample pack and material review/receipt/shipment, roster, and ownership isolation passed.')
} finally {
  await db.close()
}
