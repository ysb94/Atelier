import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

const db = new PGlite()
const company = 'e0000000-0000-4000-8000-000000000001'
const china = 'bf926822-910c-422f-9c17-5fd3d8ddb3ba'
const chinaPart = '6059415e-47dd-4ecb-8260-74b60c01dc3c'
const id = n => `60000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const sql = async (name) => (await readFile(new URL(`../supabase/migrations/${name}.sql`, import.meta.url), 'utf8')).replace(/\r\n/g, '\n')
const revision = '2026-11-05T00:00:00Z'
const assignedAt = '2026-11-04T00:00:00Z'
const order = (key, assignee, shippedAt = '2026-11-03T00:00:00Z', originCountry = '중국') => ({
  id: key, name: 'fixture.xlsx', url: 'https://fixture.invalid/file', round: 1, assigneeId: assignee, shippedAt, originCountry,
})
const asActor = async (actor, role = 'authenticated') => {
  await db.exec('reset role')
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [actor])
  await db.exec(`set role ${role}`)
}
const read = async () => (await db.query('select public.get_my_china_work_orders() as value')).rows[0].value
const file = async (key) => (await db.query("select public.get_my_china_work_order_file($1,$2,'sample') as value", [id(11), key])).rows[0].value
let workCommand = 'app.china_work_order'
const act = (draftId, key, action, kind = 'sample', rev = revision, assignee = null) =>
  db.query('select '+workCommand+'($1,$2,$3,$4,$5,$6)', [draftId, key, kind, action, assignee, rev])
try {
  await db.exec(`
    create schema app; create schema auth; create schema storage; create role authenticated; create role anon;
    grant usage on schema app,auth to authenticated;
    grant usage on schema storage to authenticated;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint);
    create table storage.objects(bucket_id text,name text,metadata jsonb,primary key(bucket_id,name));
    alter table storage.objects enable row level security;
    grant select,insert on storage.objects to authenticated;
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    create table public.profiles(id uuid primary key, company_id uuid, department_id uuid, status text, display_name text);
    create table public.department_workforce_policies(company_id uuid,department_id uuid,mode text,contact_ids uuid[]);
    create table public.product_drafts(id uuid primary key,company_id uuid,updated_at timestamptz,status text,
      origin_country text,draft_no text,brand_id uuid,name_ko text,name_en text,image_url text,owner text,
      sample_work_orders jsonb,specs jsonb);
    create table public.draft_colors(id uuid,draft_id uuid,sample_work_order_url text,sample_work_order_shipped boolean,sample_work_order_shipped_at timestamptz);
    grant select,update on public.product_drafts to authenticated;
    create function app.work_department(text) returns uuid language sql as $$select '${china}'::uuid$$;
    create function app.permission_company_id() returns uuid language sql stable security definer set search_path='' as $$select company_id from public.profiles where id=auth.uid() and status='active'$$;
    create function app.basic_work_allowed(text) returns boolean language sql stable as $$select app.permission_company_id()='${company}'::uuid$$;
    create function app.work_operator() returns boolean language sql stable as $$select false$$;
    create function app.basic_work_allowed(text,uuid) returns boolean language sql stable as
      $$select $1='planning' and auth.uid()='60000000-0000-4000-8000-000000000004'::uuid$$;
    create function app.draft_write_allowed(uuid) returns boolean language sql stable as
      $$select $1 in ('60000000-0000-4000-8000-000000000013'::uuid,'60000000-0000-4000-8000-000000000014'::uuid) and auth.uid()='60000000-0000-4000-8000-000000000004'::uuid$$;
    insert into public.profiles values ('${id(1)}','${company}','${china}','active','worker A'),
      ('${id(2)}','${company}','${china}','active','worker B'),
      ('${id(3)}','${company}','${china}','active','manager'),
      ('${id(4)}','${company}',null,'active','other department');
    insert into public.department_workforce_policies values ('${company}','${china}','external',array['${id(3)}'::uuid]);
  `)
  const legacy = await sql('20261105133000_china_color_work_ship')
  await db.exec(legacy.slice(legacy.indexOf('create or replace function app.china_work_order')))
  await db.exec(await sql('20261106120000_china_assigned_work_orders'))
  await db.exec(await sql('20261106121000_china_assigned_round_history'))
  await db.exec(await sql('20261106130000_china_assignee_receipt'))
  await db.exec(await sql('20261106131500_china_assignee_receipt_closed'))
  await db.exec(await sql('20261106134500_china_assigned_order_elapsed_days'))
  await db.exec(await sql('20261124121357_require_china_work_order_receipt_before_shipping'))
  await db.exec(await sql('20261125100000_sample_work_order_packs'))
  await db.exec(await sql('20261125100001_sample_work_order_attachment_capacity'))
  assert.deepEqual((await db.query("select public,file_size_limit::text from storage.buckets where id='sample-work-orders'")).rows,
    [{ public:false,file_size_limit:'10000000000' }])
  const received = { receivedAt: '2026-11-04T00:00:00Z' }
  for (const [draftId, actor, rounds, colors] of [
    [id(11), id(1), [
      order('mine', id(1)), order('other', id(2)), order('future', id(1), revision),
      order('korea', id(1), assignedAt, '한국'),
      { ...order('final-received', id(1), assignedAt, '한국'), ...received, sampleStage: 'final' },
      { ...order('other-received', id(2), assignedAt, '한국'), ...received },
      { ...order('future-received', id(1), revision, '한국'), ...received },
    ], [
      order('color', id(1), ''),
      { ...order('color-received', id(1), assignedAt, '한국'), ...received },
    ]],
    [id(12), id(2), [order('theirs', id(2)), { ...order('completed', id(2)), ...received, assigneeCheckedAt: assignedAt }], [order('their-color', id(2), '')]],
  ]) {
    await db.query("insert into public.product_drafts values ($1,$2,$3,'open','중국','PL-fixture',null,'fixture','',null,'', $4,$5)",
      [draftId, company, revision, JSON.stringify(rounds), JSON.stringify({ chinaWorkAssignment: { assigneeId: actor, assignedAt }, colorSampleRequestedAt: assignedAt, colorSampleRounds: colors })])
  }
  await asActor(id(1))
  const before = await read()
  assert.equal(before.role, 'worker')
  assert.deepEqual(before.orders.map(row => row.orderId).sort(), ['color', 'color-received', 'final-received', 'mine'])
  assert.ok(before.orders.filter(row => row.orderId.endsWith('-received')).every(row => row.closed && row.receivedAt))
  assert.equal(Object.hasOwn(before.orders[0], 'url'), false)
  assert.equal(before.orders.find(row => row.orderId === 'mine').shippedAt,'2026-11-03T00:00:00Z')
  assert.equal(before.orders.find(row => row.orderId === 'color').shippedAt,assignedAt)
  assert.equal(before.orders.find(row => row.orderId === 'final-received').shippedAt,assignedAt)
  assert.match(await file('mine'), /^https:/)
  assert.match(await file('final-received'), /^https:/)
  await assert.rejects(act(id(11), 'mine', 'ship'), { code: '55000' })
  await assert.rejects(act(id(11), 'color', 'ship', 'color'), { code: '55000' })
  assert.deepEqual(await read(), before, 'Blocked shipping leaves receipt, shipment and revision unchanged')
  await assert.rejects(act(id(11), 'final-received', 'ship'), { code: '42501' })
  await assert.rejects(act(id(11), 'color-received', 'ship', 'color'), { code: '42501' })
  for (const key of ['other', 'future', 'korea', 'other-received', 'future-received']) {
    assert.equal(await file(key), null)
    await assert.rejects(act(id(11), key, 'ship'), { code: '42501' })
  }
  await assert.rejects(act(id(12), 'theirs', 'ship'), { code: '42501' })
  await assert.rejects(act(id(11), 'mine', 'handoff'), { code: '42501' })
  await act(id(11), 'final-received', 'check')
  const receivedFile = (await read()).orders.find(row => row.orderId === 'final-received')
  assert.equal(typeof receivedFile.assigneeCheckedAt, 'string')
  await act(id(11), 'mine', 'check', 'sample', receivedFile.revision)
  const marked = (await read()).orders.find(row => row.orderId === 'mine')
  assert.equal(typeof marked.assigneeCheckedAt, 'string')
  assert.equal(marked.fileCheckedAt ?? null, null)
  await act(id(11), 'mine', 'ship', 'sample', marked.revision)
  const after = await read()
  const shipped = after.orders.find(row => row.orderId === 'mine')
  assert.ok(shipped.closed && shipped.returnedAt && !shipped.receivedAt)
  await assert.rejects(act(id(11), 'mine', 'ship', 'sample', shipped.revision), { code: '42501' })
  await assert.rejects(act(id(11), 'color', 'ship', 'color', shipped.revision), { code: '55000' })
  await act(id(11), 'color', 'check', 'color', shipped.revision)
  const checkedColor = (await read()).orders.find(row => row.orderId === 'color')
  assert.ok(checkedColor.assigneeCheckedAt)
  await act(id(11), 'color', 'ship', 'color', checkedColor.revision)
  assert.ok((await read()).orders.every(row => row.closed))
  await asActor(id(2))
  assert.deepEqual((await read()).orders.map(row => row.orderId).sort(), ['completed', 'their-color', 'theirs'])
  await asActor(id(3))
  const manager = await read()
  assert.equal(manager.role, 'manager')
  assert.deepEqual(manager.orders, [])
  await assert.rejects(act(id(12), 'theirs', 'ship'), { code: '55000' })
  await assert.rejects(act(id(12), 'their-color', 'ship', 'color'), { code: '55000' })
  await assert.rejects(act(id(12), 'theirs', null), /지원하지 않는 지시서 작업/)
  await act(id(12), 'theirs', 'check')
  const managerChecked = (await read()).revision
  await assert.rejects(act(id(12), 'theirs', 'ship', 'sample', managerChecked), { code: '55000' })
  await asActor(id(2))
  await act(id(12), 'theirs', 'check', 'sample', managerChecked)
  const initialReceipt = (await read()).orders.find(row => row.orderId === 'theirs')
  await act(id(12), 'their-color', 'check', 'color', initialReceipt.revision)
  const lastReceipt = (await read()).orders.find(row => row.orderId === 'their-color')
  await asActor(id(3))
  await act(id(12), 'theirs', 'handoff', 'sample', lastReceipt.revision, id(1))
  await asActor(id(1))
  const reassigned = (await read()).orders.filter(row => row.draftId === id(12))
  assert.equal(reassigned.find(row => row.orderId === 'theirs').assigneeCheckedAt, null)
  assert.equal(reassigned.find(row => row.orderId === 'their-color').assigneeCheckedAt, null)
  assert.equal(reassigned.find(row => row.orderId === 'completed').assigneeCheckedAt, assignedAt)
  const newRevision = reassigned[0].revision
  await assert.rejects(act(id(12), 'theirs', 'ship', 'sample', newRevision), { code: '55000' })
  await act(id(12), 'theirs', 'check', 'sample', newRevision)
  const newReceipt = (await read()).orders.find(row => row.orderId === 'theirs')
  await asActor(id(3))
  await act(id(12), 'theirs', 'ship', 'sample', newReceipt.revision)
  assert.notEqual((await read()).revision, manager.revision)
  await asActor(id(4))
  assert.deepEqual(await read(), { role: 'denied', orders: [] })

  await db.exec('reset role')
  await db.query("insert into public.product_drafts values ($1,$2,clock_timestamp(),'open','중국','PL-pack',null,'fixture','',null,'','[]','{}')",[id(13),company])
  const packCall=async (name,args)=>{
    const query='select public.'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') as result'
    return (await db.query(query,args)).rows[0].result
  }
  const getPack=packId=>packCall('get_sample_work_order_pack',[packId,null,null])
  const openPack=slot=>packCall('open_sample_work_order_pack',[id(13),slot])
  const savePack=(pack,files,notes='지퍼 길이 확인')=>packCall('save_sample_work_order_pack',[pack.id,pack.revision,JSON.stringify(files),notes])
  const receivePack=(pack,stamp)=>packCall('receive_sample_work_order_pack',[pack.id,stamp])
  const readStamp=async ()=>(await db.query('select updated_at::text as stamp from public.product_drafts where id=$1',[id(13)])).rows[0].stamp
  const upload=async (pack,key,name,size=42)=>{
    const path=pack.id+'/'+id(key)
    await db.query("insert into storage.objects values('sample-work-orders',$1,$2)",[path,JSON.stringify({size})])
    return {path,name,size,sha256:'0'.repeat(64)}
  }
  const publish=async (pack)=>{
    const rounds=[{...order('packed',null),url:'atelier-sample-pack:'+pack.id+':'+pack.revision}]
    await db.query('update public.product_drafts set sample_work_orders=$2,updated_at=clock_timestamp() where id=$1',[id(13),JSON.stringify(rounds)])
  }

  const firstPack=await openPack('first')
  assert.equal((await openPack('first')).id,firstPack.id)
  const sheet=await upload(firstPack,31,'치수.xlsx')
  const saved=await savePack(firstPack,[sheet])
  await assert.rejects(savePack(firstPack,[sheet]),{code:'40001'})
  await assert.rejects(publish(firstPack),{code:'22023'})
  assert.equal((await getPack(saved.id)).files.length,1)
  const image=await upload(saved,32,'참고.jpg')
  const finalPack=await savePack(saved,[sheet,image])
  const largePack=await openPack('next')
  const art=await upload(largePack,50,'시안.ai',10_000_000_000)
  const artOnly=await savePack(largePack,[art])
  const manyFiles=await Promise.all(Array.from({length:11},(_,index)=>upload(largePack,51+index,`참고 ${index}.pdf`)))
  await assert.rejects(savePack(artOnly,[art,...manyFiles]),{code:'22023'})
  await assert.rejects(savePack(artOnly,[{...art,size:art.size-1}]),{code:'22023'})
  await assert.rejects(savePack(artOnly,[{...art,path:art.path+'-missing'}]),{code:'22023'})
  await assert.rejects(savePack(artOnly,[manyFiles[0],manyFiles[0]]),{code:'22023'})
  assert.equal((await savePack(artOnly,manyFiles)).files.length,11)
  await asActor(id(3))
  await assert.rejects(getPack(finalPack.id),{code:'42501'})
  assert.equal((await db.query('select * from storage.objects where name=$1',[sheet.path])).rows.length,0)
  await asActor(id(4))
  await publish(finalPack)
  assert.equal((await getPack(finalPack.id)).published,true)
  await asActor(id(3))
  assert.equal((await getPack(finalPack.id)).files.length,2)
  let packRevision=await readStamp()
  await assert.rejects(act(id(13),'packed','handoff','sample',packRevision,id(1)),{code:'55000'})
  await assert.rejects(act(id(13),'packed','check','sample',packRevision),{code:'55000'})
  await receivePack(finalPack,packRevision)
  packRevision=await readStamp()
  await act(id(13),'packed','handoff','sample',packRevision,id(1))
  await asActor(id(2))
  await assert.rejects(getPack(finalPack.id),{code:'42501'})
  await asActor(id(1))
  const pending=(await read()).orders.find(item=>item.draftId===id(13))
  assert.equal(pending.packId,finalPack.id)
  assert.equal(pending.managerChecked,true)
  assert.equal(pending.assigneeCheckedAt,null)
  await assert.rejects(act(id(13),'packed','ship','sample',pending.revision),{code:'55000'})
  await receivePack(finalPack,pending.revision)
  assert.ok((await read()).orders.find(item=>item.draftId===id(13)).assigneeCheckedAt)

  await asActor(id(4))
  const edit=await openPack('edit:packed')
  const revisionPack=await savePack(edit,[sheet],'치수표 수정')
  await db.query("update public.product_drafts set sample_work_orders=jsonb_set(sample_work_orders,'{0,url}',to_jsonb($2::text)),updated_at=clock_timestamp() where id=$1",
    [id(13),'atelier-sample-pack:'+revisionPack.id+':'+revisionPack.revision])
  await asActor(id(1))
  await assert.rejects(getPack(finalPack.id),{code:'42501'})
  assert.equal((await db.query('select * from storage.objects where name=$1',[sheet.path])).rows.length,1)
  const changed=(await read()).orders.find(item=>item.draftId===id(13))
  assert.equal(changed.packId,revisionPack.id)
  assert.equal(changed.assigneeCheckedAt,null)
  assert.equal(changed.managerChecked,false)
  await receivePack(revisionPack,changed.revision)
  await assert.rejects(act(id(13),'packed','ship','sample',await readStamp()),{code:'55000'})
  await asActor(id(3))
  await receivePack(revisionPack,await readStamp())
  await asActor(id(1))
  await act(id(13),'packed','ship','sample',await readStamp())
  assert.ok((await read()).orders.find(item=>item.draftId===id(13)).returnedAt)

  await asActor('', 'anon')
  await assert.rejects(read(), { code: '42501' })
  await assert.rejects(getPack(finalPack.id),{code:'42501'})
  console.log('China work: scoped reads and files, role restrictions, sample and color dispatch, duplicate guard, manager compatibility passed.')

  await db.exec('reset role')
  await db.exec('create publication supabase_realtime')
  await db.exec(`
    create table public.china_work_assignees(company_id uuid,profile_id uuid,primary key(company_id,profile_id));
    create table app.material_requests(id uuid,company_id uuid,deleted_at timestamptz,status text);
    create table app.material_request_rounds(request_id uuid,assignee_id uuid,shipped_at timestamptz);
    insert into public.china_work_assignees values ('${company}','${id(1)}'),('${company}','${id(2)}');
    grant select,delete on public.china_work_assignees to authenticated;
  `)
  const workloads=await sql('20261106144000_china_assignee_workloads')
  await db.exec(workloads.slice(0,workloads.indexOf('do $migration$')))
  await db.exec(`
    create function public.apply_china_work_order(uuid,text,text,text,uuid,timestamptz)
    returns void language sql security invoker set search_path='' as $$
      select app.china_work_order($1,$2,$3,$4,$5,$6)
    $$;
    revoke all on function public.apply_china_work_order(uuid,text,text,text,uuid,timestamptz) from public,anon;
    grant execute on function public.apply_china_work_order(uuid,text,text,text,uuid,timestamptz) to authenticated;
    insert into public.profiles values ('${id(5)}','${id(90)}','${china}','active','other company'),
      ('${id(6)}','${company}','${china}','active','unregistered worker'),
      ('${id(7)}','${company}',null,'active','backup manager');
    create or replace function app.work_operator() returns boolean language sql stable as
      $$ select auth.uid()='${id(7)}'::uuid $$;
  `)
  await db.exec(`
    create table public.departments(id uuid primary key,company_id uuid,name text,is_active boolean,
      organization_group text,organization_part text);
    insert into public.departments values
      ('${china}','${company}','중국팀',true,'중국팀',null),
      ('${chinaPart}','${company}','업무 파트 ${chinaPart}',true,'중국팀','광저우');
  `)
  const workParts = await sql('20261130062500_department_part_work_access')
  const sharedChecksEnd = workParts.indexOf('-- Replace only the affected conditions')
  assert.ok(sharedChecksEnd > 0, 'work part schema and helpers precede the unrelated function updates')
  await db.exec(workParts.slice(0, sharedChecksEnd))
  await db.exec(`
    create or replace function app.china_work_screen_role() returns text
    language sql stable security definer set search_path='' as $$
      select case
        when app.work_operator() then 'manager'
        when not app.work_department_matches(p.company_id,p.department_id,'china') then 'denied'
        when app.is_china_work_contact(p.company_id,p.department_id,p.id) then 'manager'
        else 'worker'
      end
      from public.profiles p
      where p.id=auth.uid() and p.status='active' and app.basic_work_allowed('china')
    $$;
    update public.profiles set department_id='${chinaPart}' where id in ('${id(1)}','${id(3)}');
  `)
  const closedSelfDraft = id(16)
  const closedSelfRound = { ...order('manager-self-closed',id(3)), returnedAt:assignedAt }
  await db.query("insert into public.product_drafts values ($1,$2,clock_timestamp(),'open','중국','PL-self-closed',null,'fixture','',null,'',$3,$4)",
    [closedSelfDraft,company,JSON.stringify([closedSelfRound]),JSON.stringify({ chinaWorkAssignment:{ assigneeId:id(3),assignedAt } })])
  await db.exec(await sql('20261130064720_china_sample_workflow'))
  workCommand='public.apply_china_work_order'
  assert.equal((await db.query("select count(*)::int n from pg_publication_tables where pubname='supabase_realtime' and tablename='china_sample_work_notices'")).rows[0].n,1)
  const notices = () => packCall('list_my_china_sample_notices', [])
  const stamp = async draft => (await db.query('select updated_at::text stamp from public.product_drafts where id=$1',[draft])).rows[0].stamp
  const roundState = async (draft, key) => (await db.query(
    "select j from public.product_drafts d cross join lateral jsonb_array_elements(d.sample_work_orders) j where d.id=$1 and j->>'id'=$2",
    [draft,key])).rows[0].j
  const append = (draft, rows) => db.query('update public.product_drafts set sample_work_orders=sample_work_orders||$2::jsonb,updated_at=clock_timestamp() where id=$1',[draft,JSON.stringify(rows)])
  const updateRound = (draft,key,changes) => db.query(
    "update public.product_drafts d set sample_work_orders=(select jsonb_agg(case when j->>'id'=$2 then j||$3::jsonb else j end order by ord) from jsonb_array_elements(d.sample_work_orders) with ordinality r(j,ord)),updated_at=clock_timestamp() where d.id=$1",
    [draft,key,JSON.stringify(changes)])
  const pendingManager = async (draft,key) => (await read()).managerPendingRounds.some(row=>row.draftId===draft&&row.orderId===key)
  await asActor(id(3))
  assert.equal((await read()).sampleWorkflowAvailable,true)
  assert.deepEqual(await notices(),[],'Migration does not emit historical notices')
  assert.equal((await read()).managerPendingRounds.some(n=>n.draftId===id(12)&&n.orderId==='their-color'),true)
  assert.ok((await read()).pendingAssignmentDraftIds.includes(id(11)),'Legacy future rounds remain in the manager assignment queue')
  await asActor(id(1))
  assert.ok((await read()).orders.some(n=>n.orderId==='their-color'))
  assert.ok((await read()).orders.find(n=>n.draftId===id(13)&&n.orderId==='packed').assigneeCheckedAt)
  assert.equal(Object.hasOwn(await read(),'managerInitialReceiptRounds'),false)
  const fresh=id(14)
  await db.exec('reset role')
  await db.query("insert into public.product_drafts values ($1,$2,clock_timestamp(),'open','중국','PL-new',null,'fixture','',null,'','[]','{}')",[fresh,company])
  await asActor(id(4))
  await append(fresh,[order('initial',null),order('external',null,revision,'CHINA 외부 업체')])
  await asActor(id(3))
  assert.deepEqual((await notices()).filter(n=>n.draftId===fresh).map(n=>[n.orderId,n.event]),[['initial','assignment_required']])
  assert.ok((await read()).pendingAssignmentDraftIds.includes(fresh))
  const initialReceipts=async ()=>(await read()).managerInitialReceiptRounds.filter(r=>r.draftId===fresh)
  const initialRound=[{draftId:fresh,orderId:'initial',kind:'sample'}]
  assert.deepEqual(await initialReceipts(),initialRound)
  await asActor(id(7))
  assert.deepEqual(await notices(),[],'Backup manager need not be the notice recipient')
  assert.deepEqual(await initialReceipts(),initialRound)
  await asActor(id(3))
  const initialNotice=(await notices()).find(n=>n.draftId===fresh)
  await packCall('read_china_sample_notice',[initialNotice.id])
  assert.equal((await notices()).find(n=>n.id===initialNotice.id).resolvedAt,null)
  assert.deepEqual(await initialReceipts(),initialRound)
  await assert.rejects(act(fresh,'initial','handoff','sample',await stamp(fresh),id(1)),{code:'55000'})
  await act(fresh,'initial','check','sample',await stamp(fresh))
  assert.deepEqual(await initialReceipts(),[])
  const initialRevision=await stamp(fresh)
  await act(fresh,'initial','handoff','sample',initialRevision,id(1))
  await act(fresh,'initial','handoff','sample',initialRevision,id(1))
  assert.ok((await notices()).find(n=>n.id===initialNotice.id).resolvedAt)
  assert.equal((await roundState(fresh,'external')).assigneeId ?? null,null)
  assert.equal(await pendingManager(fresh,'initial'),false)
  assert.equal((await notices()).filter(n=>n.draftId===fresh&&n.orderId==='initial'&&n.event==='submitted').length,0)
  assert.equal((await read()).workloads.length,2)
  await asActor(id(2))
  assert.deepEqual((await notices()).filter(n=>n.draftId===fresh),[])
  await assert.rejects(packCall('read_china_sample_notice',[initialNotice.id]),{code:'42501'})
  await asActor(id(1))
  await assert.rejects(act(fresh,'initial','confirm','sample',await stamp(fresh)),{code:'42501'})
  await assert.rejects(act(fresh,'initial','ship','sample',await stamp(fresh)),{code:'55000'})
  await act(fresh,'initial','check','sample',await stamp(fresh))
  await act(fresh,'initial','ship','sample',await stamp(fresh))
  const dispatched=await roundState(fresh,'initial')
  await asActor(id(4))
  await updateRound(fresh,'initial',{receivedAt:'2026-11-07',assigneeId:id(2),assigneeName:'forged'})
  assert.equal((await roundState(fresh,'initial')).receivedAt,'2026-11-07')
  assert.equal((await roundState(fresh,'initial')).assigneeName,dispatched.assigneeName)
  await asActor(id(3))
  assert.equal(await pendingManager(fresh,'initial'),false)
  await assert.rejects(act(fresh,'initial','ship','sample',await stamp(fresh)),{code:'42501'})
  await act(fresh,'initial','confirm','sample',await stamp(fresh))
  assert.equal(await pendingManager(fresh,'initial'),false)

  await asActor(id(4))
  await append(fresh,[order('later',null),{...order('final',null),sampleStage:'final'}])
  await db.query("update public.product_drafts set specs=specs||$2::jsonb,updated_at=clock_timestamp() where id=$1",
    [fresh,JSON.stringify({colorSampleRequestedAt:revision,colorSampleRounds:[order('c1',null,''),order('c2',null,revision)]})])
  await asActor(id(1))
  const assigned=(await read()).orders.filter(row=>row.draftId===fresh)
  assert.deepEqual(assigned.map(row=>row.orderId).sort(),['c1','c2','final','initial','later'])
  assert.equal((await notices()).filter(n=>n.draftId===fresh&&n.event==='assigned').length,5)
  await act(fresh,'later','check','sample',await stamp(fresh))
  await asActor(id(3))
  assert.ok(await pendingManager(fresh,'later'))
  await act(fresh,'later','confirm','sample',await stamp(fresh))
  const movedRevision=await stamp(fresh)
  await assert.rejects(act(fresh,'','handoff','sample',movedRevision,id(6)),{code:'40001'})
  await act(fresh,'','handoff','sample',movedRevision,id(2))
  await act(fresh,'','handoff','sample',movedRevision,id(2))
  await assert.rejects(act(fresh,'','handoff','sample',movedRevision,id(1)),{code:'40001'})
  assert.equal((await roundState(fresh,'initial')).assigneeId,id(1))
  assert.equal((await roundState(fresh,'later')).assigneeCheckedAt,null)
  assert.equal(await pendingManager(fresh,'later'),false)
  await asActor(id(1))
  assert.deepEqual((await read()).orders.filter(row=>row.draftId===fresh).map(row=>row.orderId),['initial'])
  assert.equal((await notices()).filter(n=>n.draftId===fresh&&n.event==='reassigned_away').length,1)
  await asActor(id(2))
  assert.equal((await notices()).filter(n=>n.draftId===fresh&&n.event==='handoff').length,4)
  await act(fresh,'c1','check','color',await stamp(fresh))
  await act(fresh,'c1','ship','color',await stamp(fresh))
  const sentColor=(await read()).orders.find(row=>row.draftId===fresh&&row.orderId==='c1')
  assert.ok(sentColor.returnedAt&&sentColor.closed)
  await asActor(id(3))
  assert.ok(await pendingManager(fresh,'c1'))
  await assert.rejects(db.query('delete from public.china_work_assignees where profile_id=$1',[id(2)]),{code:'23503'})
  await db.exec('reset role')
  await db.query("update public.profiles set status='disabled' where id=$1",[id(2)])
  await asActor(id(4))
  await append(fresh,[order('repeat',null)])
  await append(fresh,[order('repeat-later',null)])
  assert.equal((await roundState(fresh,'later')).assigneeId,null)
  assert.equal((await roundState(fresh,'repeat')).assigneeId,null)
  await asActor(id(2))
  assert.deepEqual(await notices(),[])
  await asActor(id(3))
  assert.ok((await notices()).find(n=>n.orderId==='repeat'&&n.event==='reassignment_required'))
  assert.ok((await notices()).find(n=>n.orderId==='repeat-later'&&n.event==='reassignment_required'))
  assert.deepEqual(await initialReceipts(),[],'Reassignment does not restore the initial file receipt requirement')
  await act(fresh,'','handoff','sample',await stamp(fresh),id(1))
  assert.ok(!(await read()).pendingAssignmentDraftIds.includes(fresh))
  assert.ok(await pendingManager(fresh,'repeat'),'Assignment and manager review remain separate')
  assert.equal((await notices()).filter(n=>n.orderId==='repeat'&&n.event==='submitted').length,0)
  await asActor(id(1))
  assert.ok((await notices()).find(n=>n.orderId==='repeat'&&n.event==='assigned'&&n.current))

  await asActor(id(4))
  const afterPack=await openPack('edit:follow')
  const newSheet=await upload(afterPack,80,'새 치수표.pdf')
  const p1=await savePack(afterPack,[newSheet])
  const packRef=p=>'atelier-sample-pack:'+p.id+':'+p.revision
  await append(id(13),[{...order('follow',null),url:packRef(p1)}])
  await asActor(id(1))
  const stale=await readStamp()
  await db.query("select set_config('app.sample_pack_receipt',$1,false)",[p1.id])
  await assert.rejects(act(id(13),'follow','check','sample',stale),{code:'55000'})
  await receivePack(p1,stale)
  await asActor(id(4))
  const archiveEdit=await openPack('edit:follow')
  const latestSheet=await upload(archiveEdit,81,'최신 치수표.pdf')
  const p2=await savePack(archiveEdit,[latestSheet])
  await updateRound(id(13),'follow',{url:packRef(p2),assigneeCheckedAt:revision,managerConfirmedAt:revision})
  await updateRound(id(13),'follow',{url:packRef(p2)})
  await asActor(id(1))
  await assert.rejects(receivePack(p1,stale),{code:'42501'})
  const workerRound=(await read()).orders.find(row=>row.orderId==='follow')
  assert.equal(workerRound.assigneeCheckedAt,null)
  assert.equal(Object.hasOwn(workerRound,'managerConfirmed'),false)
  assert.equal(Object.hasOwn(await roundState(id(13),'follow'),'managerConfirmedAt'),false)
  assert.equal((await notices()).filter(n=>n.orderId==='follow'&&n.event==='revised').length,1)
  await assert.rejects(getPack(p1.id),{code:'42501'})
  assert.equal((await db.query('select name from storage.objects where name=$1',[newSheet.path])).rows.length,0)
  assert.equal((await db.query('select name from storage.objects where name=$1',[latestSheet.path])).rows.length,1)
  await asActor(id(4))
  await db.query("update public.product_drafts set updated_at=clock_timestamp() where id=$1",[id(13)])
  await asActor(id(1))
  assert.notEqual(await readStamp(),workerRound.revision)
  await receivePack(p2,workerRound.revision)
  await act(id(13),'follow','ship','sample',await readStamp())
  await asActor(id(3))
  assert.ok(await pendingManager(id(13),'follow'))
  assert.equal((await notices()).filter(n=>n.orderId==='follow'&&n.event==='revised').length,1)
  assert.deepEqual((await packCall('list_china_sample_work_order_versions',[id(13),'follow','sample'])).map(x=>[x.packId,x.current]),[[p2.id,true],[p1.id,false]])
  assert.deepEqual((await getPack(p1.id)).files,[newSheet])
  assert.equal((await db.query('select name from storage.objects where name=$1',[newSheet.path])).rows.length,1)
  await asActor(id(4))
  await updateRound(id(13),'follow',{receivedAt:revision})
  await asActor(id(3))
  assert.ok(await pendingManager(id(13),'follow'),'HQ receipt is independent of manager acknowledgement')
  assert.ok((await notices()).some(n=>n.orderId==='follow'&&n.event==='revised'&&n.current&&!n.resolvedAt))
  await act(id(13),'follow','confirm','sample',await readStamp())
  assert.equal(await pendingManager(id(13),'follow'),false)

  const oldUrl='https://fixture.invalid/legacy-a.xlsx'
  const revisedUrl='https://fixture.invalid/legacy-b.xlsx'
  await asActor(id(4))
  await append(id(13),[{...order('legacy-history',null),name:'이전/치수.xlsx',url:oldUrl}])
  await updateRound(id(13),'legacy-history',{url:revisedUrl,name:'두 번째.xlsx'})
  const legacyEdit=await openPack('edit:legacy-history')
  const replacement=await savePack(legacyEdit,[await upload(legacyEdit,82,'전체 파일.pdf')])
  await updateRound(id(13),'legacy-history',{url:packRef(replacement)})
  await updateRound(id(13),'legacy-history',{url:packRef(replacement)})
  await asActor(id(3))
  const history=await packCall('list_china_sample_work_order_versions',[id(13),'legacy-history','sample'])
  assert.deepEqual(history.map(x=>[x.packId,x.url,x.fileName,x.current]),[
    [replacement.id,undefined,undefined,true],
    [null,revisedUrl,'두 번째.xlsx',false],
    [null,oldUrl,'이전_치수.xlsx',false],
  ])
  assert.equal(new Set(history.slice(1).map(x=>x.id)).size,2)
  assert.ok(history.every(x=>typeof x.publishedAt==='string'))
  await asActor(id(1))
  await assert.rejects(packCall('list_china_sample_work_order_versions',[id(13),'legacy-history','sample']),{code:'42501'})
  await assert.rejects(db.query('select * from app.china_sample_legacy_file_history'),{code:'42501'})
  await asActor(id(4))
  assert.deepEqual(await notices(),[])
  await assert.rejects(packCall('list_china_sample_work_order_versions',[id(13),'follow','sample']),{code:'42501'})
  await assert.rejects(db.query('update public.china_sample_work_notices set read_at=clock_timestamp()'),{code:'42501'})
  await assert.rejects(db.query('select * from app.china_sample_manager_checks'),{code:'42501'})
  await asActor(id(5))
  assert.deepEqual(await notices(),[])
  await assert.rejects(act(fresh,'initial','confirm','sample',await stamp(fresh)),{code:'42501'})

  const selfDraft = id(15)
  await db.exec('reset role')
  await db.query("insert into public.product_drafts values ($1,$2,clock_timestamp(),'open','중국','PL-self',null,'fixture','',null,'','[]','{}')", [selfDraft,company])
  await db.query('insert into public.china_work_assignees values ($1,$2)', [company,id(3)])
  await db.query("insert into public.profiles values ($1,$2,$3,'active','second designated manager')", [id(8),company,china])
  await db.query('update public.department_workforce_policies set contact_ids=array_append(contact_ids,$1) where company_id=$2 and department_id=$3', [id(8),company,china])
  await db.exec("create or replace function app.draft_write_allowed(uuid) returns boolean language sql stable as $$ select auth.uid()='60000000-0000-4000-8000-000000000004'::uuid and $1='60000000-0000-4000-8000-000000000015'::uuid $$")
  await asActor(id(4))
  await append(selfDraft,[order('manager-self',null)])
  await asActor(id(3))
  await assert.rejects(act(selfDraft,'manager-self','handoff','sample',await stamp(selfDraft),id(3)),{code:'55000'})
  await act(selfDraft,'manager-self','check','sample',await stamp(selfDraft))
  await act(selfDraft,'manager-self','handoff','sample',await stamp(selfDraft),id(3))
  const managerNotices = async () => (await notices()).filter(n=>n.draftId===selfDraft&&n.orderId==='manager-self')
  assert.ok((await managerNotices()).some(n=>n.audience==='worker'&&n.event==='assigned'&&n.current))
  await assert.rejects(act(selfDraft,'manager-self','ship','sample',await stamp(selfDraft)),{code:'55000'})
  await asActor(id(4))
  const newUrl='https://fixture.invalid/self-revised.xlsx'
  await updateRound(selfDraft,'manager-self',{url:newUrl})
  await updateRound(selfDraft,'manager-self',{url:newUrl})
  await asActor(id(3))
  const revised = (await managerNotices()).filter(n=>n.event==='revised')
  assert.deepEqual(revised.map(n=>n.audience),['manager'])
  assert.ok(revised[0].current && !revised[0].resolvedAt)
  assert.equal(await pendingManager(selfDraft,'manager-self'),true)
  const countRevised = async () => (await db.query("select count(*)::int as value from public.china_sample_work_notices where draft_id=$1 and event='revised' and audience='worker'", [selfDraft])).rows[0].value
  assert.equal(await countRevised(),0)
  await asActor(id(8))
  assert.equal(await countRevised(),0)
  assert.deepEqual((await managerNotices()).filter(n=>n.event==='revised').map(n=>n.audience),['manager'])
  await assert.rejects(act(selfDraft,'manager-self','ship','sample',await stamp(selfDraft)),{code:'42501'})
  await asActor(id(7))
  assert.equal(await countRevised(),0)
  assert.equal((await managerNotices()).length,0)
  await assert.rejects(act(selfDraft,'manager-self','ship','sample',await stamp(selfDraft)),{code:'42501'})
  await asActor(id(2))
  await assert.rejects(act(selfDraft,'manager-self','check','sample',await stamp(selfDraft)),{code:'42501'})
  await asActor(id(3))
  await act(selfDraft,'manager-self','check','sample',await stamp(selfDraft))
  assert.ok((await roundState(selfDraft,'manager-self')).assigneeCheckedAt)
  assert.equal((await managerNotices()).find(n=>n.id===revised[0].id).resolvedAt,null)
  await act(selfDraft,'manager-self','ship','sample',await stamp(selfDraft))
  assert.ok((await roundState(selfDraft,'manager-self')).returnedAt)
  assert.equal(await pendingManager(selfDraft,'manager-self'),true)
  await act(selfDraft,'manager-self','confirm','sample',await stamp(selfDraft))
  assert.ok((await managerNotices()).find(n=>n.id===revised[0].id).resolvedAt)
  assert.equal(await pendingManager(selfDraft,'manager-self'),false)

  await assert.rejects(act(closedSelfDraft,'manager-self-closed','ship','sample',await stamp(closedSelfDraft)),{code:'42501'})
  await act(closedSelfDraft,'manager-self-closed','check','sample',await stamp(closedSelfDraft))
  const closedChecked = await roundState(closedSelfDraft,'manager-self-closed')
  assert.ok(closedChecked.fileCheckedAt,'The existing manager check remains available on a legacy closed item')
  assert.equal(closedChecked.assigneeCheckedAt ?? null,null,'The manager worker exception cannot change a closed item')

  await asActor('', 'anon')
  await assert.rejects(notices(),{code:'42501'})
  console.log('China sample workflow: first assignment, automatic sample/final/color handoff, staged completion, disabled reassignment, notification isolation, archive and stale revision passed.')
} finally {
  await db.close()
}
