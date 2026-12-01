import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { company, china, ids, createMaterialTestDatabase } from './verify-material-request-workflow.mjs'

const draftId = index => `61000000-0000-4000-8000-${String(index).padStart(12,'0')}`
const sql = async name => (await readFile(new URL(`../supabase/migrations/${name}.sql`,import.meta.url),'utf8')).replaceAll('\r\n','\n')
const db = await createMaterialTestDatabase()
const { requester,worker,other,outside,manager,brand } = ids
const sampleWorkflowFirst = process.argv.includes('--sample-workflow-first')
const sampleWorkflowAfter = process.argv.includes('--with-sample-workflow')
const actor = async (id, role = 'authenticated') => {
  await db.exec('reset role')
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id])
  if (role !== 'postgres') await db.exec(`set role ${role}`)
}
const admin = () => actor('', 'postgres')
const snapshot = async id => (await db.query('select sample_work_orders as rounds,updated_at::text stamp,specs,origin_country as origin from public.product_drafts where id=$1',[id])).rows[0]
const insertDraft = async (id, rounds = [], origin = '중국', owner = requester, org = company) => db.query(`insert into public.product_drafts
  (id,company_id,updated_at,status,origin_country,draft_no,brand_id,name_ko,sample_work_orders,specs,created_by)
  values ($1,$2,clock_timestamp(),'open',$3,'PL-fixture',$4,'테스트',$5,'{}',$6)`,[id,org,origin,brand,JSON.stringify(rounds),owner])
const importRound = (id,key,round,state,assignee,name,stamp) => db.query('select app.import_legacy_sample_transfer($1,$2,$3,$4,$5,$6,$7)',[id,key,round,state,assignee,name,stamp])
const importExtended = async (id,key,round,state,assignee,name,kind,date = null,confirm = false) => db.query(
  'select app.import_legacy_sample_transfer($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
  [id,key,round,state,assignee,name,(await snapshot(id)).stamp,kind,date,confirm])
const execute = (id,key,action,stamp,assignee = null,kind = 'sample') => db.query('select public.apply_china_work_order($1,$2,$3,$4,$5,$6)',[id,key,kind,action,assignee,stamp])
const read = async () => (await db.query('select public.get_my_china_work_orders(p_include_legacy => true) as data')).rows[0].data
const save = async (id,rounds) => db.query('update public.product_drafts set sample_work_orders=$2,updated_at=clock_timestamp() where id=$1',[id,JSON.stringify(rounds)])

try {
  await db.exec(`
    create role service_role;
    alter table storage.objects add column metadata jsonb;
    alter table public.departments add primary key (id),add column name text,add column organization_group text,add column organization_part text;
    update public.departments set name='중국팀',organization_group='중국팀' where id='${china}';
    alter table public.product_drafts add column created_by uuid,add column created_at timestamptz default now(),
      add column sample_work_order_url text;
    alter table public.draft_colors add column company_id uuid,add column brand_id uuid;
    grant select,update,insert on public.product_drafts to authenticated;
    create function app.draft_write_allowed(p_id uuid) returns boolean language sql stable security definer set search_path='' as $$
      select auth.uid()='${requester}'::uuid and exists(select from public.product_drafts d where d.id=p_id and d.company_id=app.permission_company_id())
    $$;
    create function app.draft_owner_access(uuid) returns boolean language sql as $$ select app.draft_write_allowed($1) $$;
    create function app.draft_brand_in_company(uuid,uuid) returns boolean language sql as $$ select true $$;
    create function app.basic_work_allowed(text,uuid) returns boolean language sql as $$ select app.basic_work_allowed($1) $$;
    create function public.apply_china_work_order(p_draft uuid,p_order text,p_kind text,p_action text,p_assignee uuid,p_revision timestamptz)
    returns void language sql set search_path='' as $$ select app.china_work_order($1,$2,$3,$4,$5,$6) $$;
    revoke all on function public.apply_china_work_order(uuid,text,text,text,uuid,timestamptz) from public,anon;
    grant execute on function public.apply_china_work_order(uuid,text,text,text,uuid,timestamptz) to authenticated;
  `)
  const parts = await sql('20261130062500_department_part_work_access')
  await db.exec(parts.slice(0,parts.indexOf('-- Replace only the affected conditions')))
  for (const migration of [
    '20261124121357_require_china_work_order_receipt_before_shipping',
    '20261125100000_sample_work_order_packs',
    '20261125100001_sample_work_order_attachment_capacity',
    '20261201104500_china_manager_self_assignment',
  ]) await db.exec(await sql(migration))
  const guard = await sql('20261126081745_draft_planning_collaboration')
  await db.exec(guard.slice(guard.indexOf('create or replace function app.guard_draft_owner()'),guard.lastIndexOf('commit;')))
  for (let index=1; index<=15; index+=1) {
    await insertDraft(draftId(index),index===2?[{ id:'actual',round:1,url:'https://fixture.invalid/original.xlsx',shippedAt:'2026-11-07T00:00:00Z' }]:[],
      index===3?'PROMOTION [중국]':index===11?'':index===15?'한국':'중국',requester,index===4?'61000000-0000-4000-8000-000000000090':company)
  }
  await db.query("update public.product_drafts set sample_work_order_url='https://fixture.invalid/old-single.xlsx' where id=$1",[draftId(7)])
  await db.query("insert into app.sample_work_order_packs(draft_id,slot) values ($1,'next')",[draftId(5)])
  const pack=draftId(100)
  const firstFiles=Array.from({length:8},(_,index)=>({path:`${pack}/${draftId(110+index)}`,name:`saved-${index}.xlsx`,size:index+1,sha256:'a'.repeat(64)}))
  await db.query("insert into app.sample_work_order_packs(id,draft_id,slot,files) values ($1,$2,'first',$3)",
    [pack,draftId(13),JSON.stringify(firstFiles)])
  for (const file of firstFiles) await db.query("insert into storage.objects(bucket_id,name,metadata) values ('sample-work-orders',$1,$2)",
    [file.path,JSON.stringify({size:file.size})])
  await db.query('insert into public.draft_colors(id,draft_id,company_id,brand_id,sample_work_order_url) values ($1,$2,$3,$4,$5)',
    [draftId(102),draftId(14),company,brand,'https://fixture.invalid/actual-color.xlsx'])
  for (const [colorId,colorCompany,colorBrand] of [
    [draftId(103),company,brand],[draftId(104),company,brand],
    [draftId(105),company,ids.outsideBrand],[draftId(106),draftId(90),brand],
  ]) await db.query('insert into public.draft_colors(id,draft_id,company_id,brand_id) values ($1,$2,$3,$4)',
    [colorId,draftId(10),colorCompany,colorBrand])
  await db.exec('create trigger draft_owner_guard before insert or update or delete on public.product_drafts for each row execute function app.guard_draft_owner()')
  if (sampleWorkflowFirst) await db.exec(await sql('20261130064720_china_sample_workflow'))
  await db.exec(await sql('20261201111500_legacy_sample_transfers'))
  const target=draftId(1)
  const pending=draftId(6)

  const stale=(await snapshot(target)).stamp
  for (const key of [2,3,4,5,7]) {
    const id=draftId(key)
    await assert.rejects(importRound(id,'fixture-2',2,'working',worker,'시트 담당',(await snapshot(id)).stamp),{code:'42501'})
  }
  await importRound(target,'history-1',1,'received',null,'',(await snapshot(target)).stamp)
  await assert.rejects(importRound(target,'fixture-2',2,'working',worker,'시트 담당',stale),{code:'40001'})
  await importRound(target,'fixture-2',2,'working',worker,'시트 담당',(await snapshot(target)).stamp)
  await importRound(pending,'waiting-3',3,'working',null,'미배정 이름',(await snapshot(pending)).stamp)
  assert.deepEqual((await snapshot(target)).rounds.map(row=>[row.round,row.legacyTransfer.state]),[[1,'received'],[2,'working']])
  assert.equal((await snapshot(target)).specs.chinaWorkAssignment.assigneeId,worker)
  assert.equal((await snapshot(pending)).specs.chinaWorkAssignment,undefined)
  assert.ok((await snapshot(target)).rounds.every(row=>!row.url&&!row.shippedAt&&!row.returnedAt&&!row.receivedAt&&!row.assigneeCheckedAt))

  await actor(requester)
  await assert.rejects(importRound(target,'forged',4,'working',worker,'',(await snapshot(target)).stamp),{code:'42501'})
  await assert.rejects(db.query('select * from app.legacy_sample_transfers'),{code:'42501'})
  await db.query("select set_config('app.china_workorder','on',false)")
  await assert.rejects(save(target,[{id:'fake',round:4,legacyTransfer:{state:'working'}}]),{code:'42501'})
  await db.query("select set_config('app.china_workorder','off',false)")
  await assert.rejects(db.query('update public.product_drafts set specs=$2 where id=$1',
    [target,JSON.stringify({colorSampleRounds:[{legacyTransfer:{state:'working'}}]})]),{code:'42501'})
  await assert.rejects(save(target,[{id:'other-2',round:2,url:'https://fixture.invalid/conflict.xlsx'}]),{code:'42501'})
  const original=(await snapshot(target)).rounds
  await save(target,[{...original[1],round:1,assigneeId:other,receivedAt:'2000-01-01',legacyTransfer:{state:'received',assigneeName:'변경'} }])
  assert.deepEqual((await snapshot(target)).rounds,original)
  await save(target,[])
  assert.deepEqual((await snapshot(target)).rounds,original)

  await actor(manager)
  assert.equal((await read()).workloads.find(row=>row.profileId===worker).sampleOpen,1)
  await assert.rejects(db.query('delete from public.china_work_assignees where profile_id=$1',[worker]),{code:'23503'})
  await assert.rejects(execute(target,'fixture-2','check',(await snapshot(target)).stamp),{code:'42501'})
  await execute(pending,'waiting-3','assign',(await snapshot(pending)).stamp,other)
  assert.equal((await snapshot(pending)).specs.chinaWorkAssignment.assigneeId,other)
  await actor(other)
  assert.deepEqual((await read()).orders.map(row=>row.orderId),['waiting-3'])
  await assert.rejects(execute(target,'fixture-2','check',(await snapshot(target)).stamp),{code:'42501'})
  await execute(pending,'waiting-3','check',(await snapshot(pending)).stamp)
  assert.ok((await snapshot(pending)).rounds[0].assigneeCheckedAt)
  await actor(manager)
  await execute(pending,'waiting-3','assign',(await snapshot(pending)).stamp,worker)
  assert.equal((await snapshot(pending)).specs.chinaWorkAssignment.assigneeId,worker)
  assert.equal((await snapshot(pending)).rounds[0].assigneeCheckedAt,undefined)
  await execute(pending,'waiting-3','assign',(await snapshot(pending)).stamp,other)
  await actor(outside)
  assert.deepEqual((await read()).orders,[])
  await assert.rejects(execute(target,'fixture-2','check',(await snapshot(target)).stamp),{code:'42501'})

  if (sampleWorkflowAfter) {
    await admin()
    await db.exec(await sql('20261130064720_china_sample_workflow'))
    assert.equal((await db.query('select count(*)::int n from public.china_sample_work_notices')).rows[0].n,0)
  }

  await actor(worker)
  const browserBeforeUpgrade=(await db.query('select public.get_my_china_work_orders() as data')).rows[0].data
  const browserOptOut=(await db.query('select public.get_my_china_work_orders(p_include_legacy => false) as data')).rows[0].data
  assert.deepEqual(browserBeforeUpgrade.orders,[])
  assert.deepEqual(browserBeforeUpgrade,browserOptOut)
  const [open]= (await read()).orders
  assert.equal(open.orderId,'fixture-2')
  assert.equal(open.round,2)
  assert.deepEqual(open.legacyTransfer,{state:'working',assigneeName:'시트 담당'})
  assert.equal(open.packId,null)
  await assert.rejects(execute(target,'fixture-2','ship',open.revision),{code:'55000'})
  await execute(target,'fixture-2','check',open.revision)
  await assert.rejects(execute(target,'fixture-2','ship',open.revision),{code:'40001'})
  await execute(target,'fixture-2','ship',(await snapshot(target)).stamp)
  let item=(await snapshot(target)).rounds[1]
  assert.ok(item.assigneeCheckedAt&&item.returnedAt&&item.shipped)
  assert.equal(item.receivedAt,undefined)
  await actor(requester)
  await save(target,[{...item,receivedAt:'2000-01-01T00:00:00Z'}])
  item=(await snapshot(target)).rounds[1]
  assert.ok(Date.parse(item.receivedAt)>=Date.parse(item.returnedAt))
  const fixedReceipt=item.receivedAt
  await save(target,[{...item,receivedAt:'2010-01-01'}])
  assert.equal((await snapshot(target)).rounds[1].receivedAt,fixedReceipt)
  if (sampleWorkflowFirst || sampleWorkflowAfter) {
    await admin()
    assert.equal((await db.query('select count(*)::int n from public.china_sample_work_notices')).rows[0].n,0)
    await actor(requester)
    const completed=(await snapshot(target)).rounds
    const next={id:'normal-3',round:3,url:'https://fixture.invalid/next.xlsx',originCountry:'중국',shippedAt:new Date().toISOString()}
    await save(target,[...completed,next])
    const withNext=(await snapshot(target)).rounds
    assert.deepEqual(withNext.slice(0,2),completed)
    assert.equal(withNext[2].assigneeId,worker)
    await actor(worker)
    const nextOrder=(await read()).orders.find(row=>row.orderId===next.id)
    assert.equal(nextOrder.legacyTransfer,undefined)
    await assert.rejects(execute(target,next.id,'ship',nextOrder.revision),{code:'55000'})
  }

  await admin()
  const colorWorking=draftId(8)
  const colorReceived=draftId(9)
  const colorComplete=draftId(10)
  const destinationOnly=draftId(11)
  const firstPackDraft=draftId(13)
  const sourceDay='2026-11-23'
  await assert.rejects(importExtended(colorWorking,'colour',1,'working',worker,'','color',sourceDay),{code:'22023'})
  await assert.rejects(importExtended(colorWorking,'colour',1,'complete',worker,'','sample',sourceDay),{code:'22023'})
  await assert.rejects(importExtended(draftId(14),'colour',0,'received',worker,'','color',sourceDay),{code:'42501'})
  await assert.rejects(importExtended(destinationOnly,null,null,'destination',null,'시트 이름','sample',null,true),{code:'42501'})
  await assert.rejects(importExtended(destinationOnly,null,null,'destination',outside,'다른 회사','sample',null,true),{code:'42501'})
  await assert.rejects(importExtended(draftId(15),null,null,'destination',worker,'시트 이름','sample',null,true),{code:'42501'})
  await importExtended(destinationOnly,null,null,'destination',worker,'시트 이름','sample',null,true)
  const destination=(await snapshot(destinationOnly))
  assert.equal(destination.origin,'중국')
  assert.equal(destination.specs.chinaWorkAssignment.assigneeId,worker)
  assert.equal(destination.specs.chinaWorkAssignment.assigneeName,'시트 이름')
  assert.deepEqual(destination.rounds,[])
  assert.equal(destination.specs.colorSampleRounds,undefined)
  await importExtended(destinationOnly,null,null,'destination',worker,'시트 이름','sample',null,true)
  assert.equal((await snapshot(destinationOnly)).stamp,destination.stamp)
  await importExtended(draftId(12),null,null,'destination',null,'시트의 미매칭 이름','sample')
  assert.equal((await snapshot(draftId(12))).specs.chinaWorkAssignment.assigneeId,null)

  await importExtended(draftId(3),'signed-china',2,'received',worker,'시트 이름','sample',sourceDay,true)
  assert.equal((await snapshot(draftId(3))).origin,'중국')
  assert.equal((await snapshot(draftId(3))).specs.chinaWorkAssignment.assigneeId,worker)
  assert.equal((await snapshot(draftId(3))).rounds[0].legacyTransfer.sourceDate,sourceDay)

  const packSnapshot=async () => (await db.query('select * from app.sample_work_order_packs where id=$1',[pack])).rows[0]
  const storageSnapshot=async () => (await db.query('select * from storage.objects where name like $1 order by name',[`${pack}/%`])).rows
  const packBefore=await packSnapshot()
  const storageBefore=await storageSnapshot()
  assert.equal(storageBefore.length,8)
  await importRound(firstPackDraft,'with-first-pack',2,'received',worker,'',(await snapshot(firstPackDraft)).stamp)
  assert.deepEqual(await packSnapshot(),packBefore)
  assert.deepEqual(await storageSnapshot(),storageBefore)
  assert.equal(packBefore.published_at,null)
  assert.equal(packBefore.order_id,null)
  assert.equal(packBefore.kind,null)

  await importRound(colorWorking,'shared-key',1,'received',null,'',(await snapshot(colorWorking)).stamp)
  await importExtended(colorWorking,'shared-key',0,'working',null,'원래 담당자 이름','color',sourceDay)
  await assert.rejects(importExtended(colorWorking,'duplicate-color',0,'received',worker,'','color'),{code:'23505'})
  await importExtended(colorReceived,'colour-received',0,'received',worker,'시트 작업자','color',sourceDay)
  await importExtended(colorComplete,'colour-complete',0,'complete',worker,'시트 작업자','color',sourceDay)
  const completedColor=await snapshot(colorComplete)
  assert.deepEqual(completedColor.specs.colorSampleRounds,[{
    id:'colour-complete',round:0,originCountry:'중국',assigneeId:worker,assigneeName:'담당 직원',passed:true,
    legacyTransfer:{state:'received',assigneeName:'시트 작업자',sourceDate:sourceDay},
  }])
  assert.deepEqual(completedColor.specs.colorSampleDone,{'colour-complete':[draftId(103),draftId(104)]})
  assert.equal((await snapshot(colorReceived)).specs.colorSampleRounds[0].passed,undefined)
  assert.equal((await snapshot(colorReceived)).specs.colorSampleRounds[0].receivedAt,undefined)
  await actor(requester)
  await db.query("update public.product_drafts set specs='{}' where id=$1",[colorComplete])
  assert.deepEqual((await snapshot(colorComplete)).specs.colorSampleDone,completedColor.specs.colorSampleDone)
  await actor(manager)
  await execute(colorWorking,'shared-key','assign',(await snapshot(colorWorking)).stamp,worker,'color')
  const assignedColor=await snapshot(colorWorking)
  assert.equal(assignedColor.specs.chinaWorkAssignment.assigneeId,worker)
  assert.equal(assignedColor.rounds[0].legacyTransfer.state,'received')
  assert.ok((await read()).workloads.find(row=>row.profileId===worker).sampleOpen>0)
  await actor(worker)
  const oldBrowser=(await db.query('select public.get_my_china_work_orders() as data')).rows[0].data
  assert.ok(!oldBrowser.orders.some(row=>row.draftId===colorWorking))
  const colorOrders=(await read()).orders.filter(row=>row.draftId===colorWorking)
  assert.deepEqual(colorOrders.map(row=>[row.kind,row.round,row.orderId]),[['color',0,'shared-key']])
  assert.deepEqual(colorOrders[0].legacyTransfer,{state:'working',assigneeName:'원래 담당자 이름',sourceDate:sourceDay})
  assert.ok(!(await read()).orders.some(row=>[colorReceived,colorComplete].includes(row.draftId)))
  await assert.rejects(execute(colorWorking,'shared-key','check',assignedColor.stamp),{code:'42501'})
  await assert.rejects(execute(colorWorking,'shared-key','ship',assignedColor.stamp,null,'color'),{code:'55000'})
  await execute(colorWorking,'shared-key','check',assignedColor.stamp,null,'color')
  await execute(colorWorking,'shared-key','ship',(await snapshot(colorWorking)).stamp,null,'color')
  await actor(requester)
  const colorShipped=(await snapshot(colorWorking)).specs
  await db.query('update public.product_drafts set specs=$2 where id=$1',[colorWorking,JSON.stringify({
    ...colorShipped,colorSampleRounds:[{...colorShipped.colorSampleRounds[0],receivedAt:'2000-01-01'}],
  })])
  const receivedColor=(await snapshot(colorWorking)).specs.colorSampleRounds[0]
  assert.ok(Date.parse(receivedColor.receivedAt)>=Date.parse(receivedColor.returnedAt))
  assert.equal(receivedColor.shippedAt,undefined)
  assert.equal(receivedColor.legacyTransfer.sourceDate,sourceDay)
  if (sampleWorkflowFirst || sampleWorkflowAfter) {
    await admin()
    assert.equal((await db.query('select count(*)::int n from public.china_sample_work_notices where draft_id<>$1',[target])).rows[0].n,0)
  }

  await actor('', 'anon')
  await assert.rejects(read(),{code:'42501'})
  await actor('', 'service_role')
  await assert.rejects(read(),{code:'42501'})
  console.log('Legacy sample transfers: historical state, ordinary and color work, destination, pack retention, workload and permissions passed.')
} finally {
  await db.close()
}
