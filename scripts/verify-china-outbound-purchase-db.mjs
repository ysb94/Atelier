import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createWorkTestDb, departments, ids } from './work-request-test-db.mjs'

const company = 'e0000000-0000-4000-8000-000000000001'
const foreignCompany = 'e0000000-0000-4000-8000-000000000002'
const brand = 'b0000000-0000-4000-8000-000000000001'
const secondBrand = crypto.randomUUID()
const foreignBrand = crypto.randomUUID()
const chinaManager = crypto.randomUUID()
const disabled = crypto.randomUUID()
const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jQioAAAAASUVORK5CYII='
const db = await createWorkTestDb()

const migration = async name => (await readFile(new URL(`../supabase/migrations/${name}.sql`, import.meta.url), 'utf8')).replaceAll('\r\n', '\n')
const scalar = async (query, args = []) => Object.values((await db.query(query, args)).rows[0])[0]
const admin = () => db.exec('reset role')
async function actor(id, role = 'authenticated') {
  await admin()
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id])
  await db.exec(`set role ${role}`)
}

const list = () => scalar('select public.list_china_outbound_purchase_products()')
const getImage = id => scalar('select public.get_china_outbound_purchase_photo($1)', [id])
const confirm = async (d, revision, numbers, payload = d.payload) => (await db.query(
  'select * from public.confirm_and_send_draft_china_purchase_order($1,$2,$3,$4)',
  [d.id, JSON.stringify(payload), revision, JSON.stringify(numbers)],
)).rows[0]
const preview = id => scalar('select public.draft_order_style_number_preview($1)', [id])
const receiptCount = draft => scalar('select count(*)::int from app.china_purchase_dispatches where draft_id=$1', [draft])
const currentQuantity = draft => scalar("select revision from public.draft_team_work where draft_id=$1 and section='md-quantity' limit 1", [draft])
const nullableQuantity = draft => scalar("select (select revision from public.draft_team_work where draft_id=$1 and section='md-quantity')", [draft])
const importRows = rows => db.query(`
  insert into app.china_outbound_purchase_skus as existing (company_id,brand_id,sku,chinese_name,style_id)
  select b.company_id,b.id,incoming.sku,incoming.chinese_name,s.id
  from jsonb_to_recordset($3) incoming(sku text,chinese_name text)
  join public.brands b on b.company_id=$1 and b.id=$2
  left join public.styles s on s.brand_id=b.id and s.style_no=incoming.sku
  on conflict (company_id,brand_id,sku) do update
  set chinese_name=coalesce(nullif(existing.chinese_name,''),excluded.chinese_name),
      style_id=coalesce(existing.style_id,excluded.style_id)
  where (existing.chinese_name='' and excluded.chinese_name<>'')
     or (existing.style_id is null and excluded.style_id is not null)
`, [company, brand, JSON.stringify(rows)])
async function setupDraft(brandId, folderId, { inline = false, manual = false, quote = true, colorCount = 1 } = {}) {
  await actor(ids.planner)
  const colorIds = Array.from({ length: colorCount }, () => crypto.randomUUID())
  const rows = colorIds.map((id, index) => ({ id, name: `컬러${index + 1}` }))
  const specNames = Object.fromEntries(rows.map(({ id, name }, index) => [id, { nameKo: name, nameEn: `Color${index + 1}` }]))
  const amounts = Object.fromEntries(colorIds.map(id => [id, 20]))
  const id = await scalar('select public.save_product_draft($1,$2,null,$3,$4,$5)', [
    company, brandId, { nameKo: '검증 상품' }, JSON.stringify(rows), '[]',
  ])
  await admin()
  const quoteId = quote ? await scalar(`insert into app.draft_price_requests
    (company_id,draft_id,round,requested_by,requested_at,colors,photos,amounts,answered_by,answered_at)
    values($1,$2,1,$3,'2030-01-01',$4,'{}',$5,$6,'2030-01-02') returning id`,
  [company, id, ids.planner, JSON.stringify(rows), JSON.stringify(amounts), chinaManager]) : null
  const specs = {
    nameConfirmed: true,
    colorNames: specNames,
    colorImageChoices: Object.fromEntries(colorIds.map((colorId, index) => [colorId, inline && index === 0 ? 'Image' : 'None'])),
    ...(inline && { colorPhotoUrls: { [colorIds[0]]: image } }),
    ...(quoteId && { confirmedPriceRequestId: quoteId }),
    ...(manual && { manualPrice: { destination: '한국', currency: 'KRW', vendor: '', savedAt: '2030-01-03T00:00:00Z', amounts } }),
  }
  await db.query('update public.product_drafts set season_id=$2,specs=$3 where id=$1', [id, folderId, specs])
  return { id, colorIds, payload: { quantities: Object.fromEntries(colorIds.map(colorId => [colorId, '8'])), arrival: '2030-02-01' } }
}

try {
  await db.exec(`
    create table public.department_workforce_policies(company_id uuid,department_id uuid,mode text,contact_ids uuid[]);
    alter table public.product_drafts add unique (company_id,id);
    alter table public.styles add unique (brand_id,style_no);
  `)
  const chinaRole = await migration('20261106120000_china_assigned_work_orders')
  await db.exec(chinaRole.slice(0, chinaRole.indexOf('-- Shared by the scoped read')))
  const visualContent = await migration('20261122161836_draft_visual_html')
  await db.exec(visualContent.slice(0, visualContent.indexOf('alter table public.draft_visual_content enable')))
  await db.exec('alter table public.draft_visual_content add column photo_current boolean not null default true')
  for (const name of [
    '20261109044448_draft_price_requests',
    '20261122163508_draft_team_work',
    '20261124135402_draft_folder_opening_date_and_order_confirmation',
    '20261125054155_brand_style_number_issuance',
    '20261126081745_draft_planning_collaboration',
    '20261202151000_china_outbound_purchase_products',
  ]) await db.exec(await migration(name))

  // The import rollout must not create or expose any of the send functions.
  assert.equal(await scalar("select to_regprocedure('public.confirm_and_send_draft_china_purchase_order(uuid,jsonb,uuid,jsonb)')"), null)
  assert.equal(await scalar("select to_regprocedure('app.confirm_and_send_draft_china_purchase_order(uuid,jsonb,uuid,jsonb)')"), null)
  assert.equal(await scalar("select to_regprocedure('app.record_draft_china_purchase_order(uuid,uuid,text)')"), null)
  assert.ok(await scalar("select to_regprocedure('public.confirm_draft_order_quantity(uuid,jsonb,uuid,jsonb)')"))

  await db.query("update public.brands set slug='masmarulez',name='Masmarulez',name_ko='마스마룰즈',style_number_prefix='M' where id=$1", [brand])
  await db.query("insert into public.brands(id,company_id,slug,name) values($1,$2,'other','Other'),($3,$4,'foreign','Foreign')",
    [secondBrand, company, foreignBrand, foreignCompany])
  await db.query("insert into public.profiles(id,company_id,department_id,status,is_admin) values($1,$2,$3,'active',false),($4,$2,$3,'disabled',false)",
    [chinaManager, company, departments.china, disabled])
  await db.query("insert into public.department_workforce_policies values($1,$2,'external',array[$3::uuid])", [company, departments.china, chinaManager])
  const folder = await scalar("insert into public.seasons(brand_id,code,opening_date,opening_date_confirmed) values($1,'ORDER','2030-03-01',true) returning id", [brand])
  const otherFolder = await scalar("insert into public.seasons(brand_id,code,opening_date,opening_date_confirmed) values($1,'ORDER','2030-03-01',true) returning id", [secondBrand])
  const d = await setupDraft(brand, folder, { inline: true, colorCount: 2 })
  const manual = await setupDraft(brand, folder, { manual: true })
  const blank = await setupDraft(brand, folder)
  const staleNumber = await setupDraft(brand, folder)

  for (const subject of [ids.planner, ids.md, ids.outsider, disabled]) {
    await actor(subject)
    await assert.rejects(list(), { code: '42501' })
  }
  for (const reader of [ids.china, chinaManager, ids.developer]) {
    await actor(reader)
    assert.deepEqual(await list(), [])
  }
  await actor('', 'anon')
  await assert.rejects(list(), { code: '42501' })
  await assert.rejects(getImage(crypto.randomUUID()), { code: '42501' })

  await actor(ids.planner2)
  const numbers = (await preview(d.id)).numbers
  const importedSku = numbers[d.colorIds[0]]
  const matchedSku = 'M9876'
  await admin()
  const matchedImage = 'https://example.invalid/imported.webp'
  await db.query("insert into public.styles(brand_id,style_no,name,values) values($1,$2,'기존 상품',$3)",
    [brand, matchedSku, { imageUrl: matchedImage }])
  await importRows([{ sku: importedSku, chinese_name: '测试款 黑色' }, { sku: matchedSku, chinese_name: '' }])
  await assert.rejects(db.query(
    "insert into app.china_outbound_purchase_skus(company_id,brand_id,sku,draft_id) values($1,$2,'M9877',$3)",
    [company, brand, d.id],
  ), { code: '23514' })
  assert.equal(await scalar('select count(*)::int from app.china_purchase_dispatches'), 0)
  await actor(ids.china)
  const beforeImportReplay = await list()
  const imported = beforeImportReplay.find(item => item.sku === importedSku)
  const matched = beforeImportReplay.find(item => item.sku === matchedSku)
  assert.equal(beforeImportReplay.length, 2)
  assert.equal(imported.chineseName, '测试款 黑色')
  assert.equal(imported.sentAt, null)
  assert.ok(imported.createdAt)
  assert.equal(imported.lookupPending, true)
  assert.equal(matched.name, '기존 상품')
  assert.equal(matched.chineseName, '')
  assert.equal(matched.sentAt, null)
  assert.equal(matched.imageUrl, matchedImage)
  assert.equal(await getImage(matched.id), matchedImage)
  await assert.rejects(importRows([{ sku: importedSku, chinese_name: 'Unauthorized' }]), { code: '42501' })
  await admin()
  await importRows([{ sku: importedSku, chinese_name: '不应覆盖' }, { sku: matchedSku, chinese_name: '' }])
  await actor(chinaManager)
  assert.deepEqual(await list(), beforeImportReplay)
  await actor(ids.outsider)
  await assert.rejects(list(), { code: '42501' })
  await assert.rejects(getImage(matched.id), { code: '42501' })
  console.log('China outbound purchase import-only: no send functions, repeat import, roles, and catalog photo passed')

  await admin()
  await db.exec(await migration('20261202152000_china_outbound_purchase_send'))

  await actor('', 'anon')
  await assert.rejects(confirm(d, null, {}), { code: '42501' })
  for (const subject of [ids.md, ids.china, chinaManager, ids.outsider, disabled]) {
    await actor(subject)
    await assert.rejects(confirm(d, null, {}), { code: '42501' })
  }

  // Failure during registration must roll back the existing confirmation, including issued styles.
  await actor(ids.planner2)
  const manualNumbers = (await preview(manual.id)).numbers
  const catalogBefore = await scalar('select count(*)::int from public.styles')
  await assert.rejects(confirm(manual, null, manualNumbers), { code: '22023', message: /수기 단가/ })
  await assert.rejects(confirm(staleNumber, null, {}), /품번 후보가 변경/)
  await admin()
  assert.equal(await nullableQuantity(manual.id), null)
  assert.equal(await receiptCount(manual.id), 0)
  assert.equal(await scalar('select count(*)::int from public.styles'), catalogBefore)
  await actor(ids.planner)
  const old = (await db.query("select * from public.save_draft_team_work($1,'md-quantity',$2,false,null)",
    [blank.id, JSON.stringify(blank.payload)])).rows[0]
  await admin()
  await db.query("update public.draft_team_work set issued_style_numbers=$2 where draft_id=$1 and section='md-quantity'",
    [blank.id, { [blank.colorIds[0]]: { number: '' } }])
  await actor(ids.planner)
  await assert.rejects(confirm(blank, old.revision, { [blank.colorIds[0]]: '' }), { code: '22023', message: /발급 품번/ })
  await admin()
  assert.equal(await currentQuantity(blank.id), old.revision)
  assert.equal(await receiptCount(blank.id), 0)

  await actor(ids.planner2)
  const [first, replay] = await Promise.all([confirm(d, null, numbers), confirm(d, null, numbers)])
  assert.equal(first.confirmed, true)
  assert.deepEqual(replay, first)
  await assert.rejects(confirm(d, null, numbers, { ...d.payload, arrival: '2030-02-02' }), { code: 'PT409' })
  await assert.rejects(db.query('select * from app.china_outbound_purchase_skus'), { code: '42501' })
  await assert.rejects(db.query('select app.record_draft_china_purchase_order($1,$2,null)', [d.id, first.revision]), { code: '42501' })
  await admin()
  assert.equal(await receiptCount(d.id), 1)
  const issuedSku = first.issued_style_numbers[d.colorIds[0]].number
  const nextSku = first.issued_style_numbers[d.colorIds[1]].number

  await actor(ids.china)
  const initial = await list()
  assert.equal(initial.length, 3)
  const issuedItem = initial.find(item => item.sku === issuedSku)
  const nextItem = initial.find(item => item.sku === nextSku)
  assert.equal(issuedItem.id, imported.id)
  assert.equal(issuedItem.createdAt, imported.createdAt)
  assert.equal(issuedItem.chineseName, imported.chineseName)
  assert.ok(issuedItem.sentAt)
  assert.deepEqual({
    brandId: issuedItem.brandId, brandName: issuedItem.brandName, brandCode: issuedItem.brandCode,
    name: issuedItem.name, imageUrl: issuedItem.imageUrl, photoAvailable: issuedItem.photoAvailable, lookupPending: issuedItem.lookupPending,
  }, {
    brandId: brand, brandName: '마스마룰즈', brandCode: 'MASMARULEZ',
    name: '검증 상품 컬러1', imageUrl: null, photoAvailable: true, lookupPending: false,
  })
  assert.equal(await getImage(issuedItem.id), image)
  assert.equal(await getImage(nextItem.id), null)
  assert.equal(nextItem.lookupPending, true)
  await actor(ids.planner)
  await admin()
  await db.query('update public.product_drafts set image_url=$2 where id=$1', [d.id, image])
  await actor(ids.china)
  const representative = (await list()).find(item => item.id === nextItem.id)
  assert.equal(representative.imageUrl, null)
  assert.equal(representative.photoAvailable, true)
  assert.equal(representative.lookupPending, false)
  assert.equal(await getImage(nextItem.id), image)
  await actor(ids.planner)
  await admin()
  await db.query('update public.product_drafts set image_url=$2 where id=$1', [d.id, 'data:image/svg+xml;base64,PHN2Zz4='])
  await db.query("insert into public.draft_visual_content(draft_id,kind,entry_key,payload) values($1,'color-photo',$2,to_jsonb($3::text))",
    [d.id, d.colorIds[1], image])
  await actor(ids.china)
  assert.equal(await getImage(nextItem.id), image)
  assert.equal((await list()).find(item => item.id === nextItem.id).photoAvailable, true)
  await admin()
  await db.query("update public.draft_visual_content set photo_current=false where draft_id=$1 and kind='color-photo'", [d.id])
  await actor(ids.china)
  assert.equal(await getImage(nextItem.id), null)
  assert.equal((await list()).find(item => item.id === nextItem.id).photoAvailable, false)
  await actor(ids.planner)
  await assert.rejects(getImage(issuedItem.id), { code: '42501' })

  await admin()
  await db.query('delete from public.styles where brand_id=$1 and style_no=$2', [brand, nextSku])
  await db.query('update public.brands set name=null,name_ko=null where id=$1', [brand])
  await actor(chinaManager)
  const pending = (await list()).find(item => item.sku === nextSku)
  assert.equal(pending.id, nextItem.id)
  assert.equal(pending.sentAt, nextItem.sentAt)
  assert.equal(pending.brandName, null)
  assert.equal(pending.name, null)
  assert.equal(pending.lookupPending, true)
  await admin()
  await db.query("update public.brands set name='Revived',style_number_prefix='MM' where id=$1", [brand])
  await db.query("insert into public.styles(brand_id,style_no,name,values) values($1,$2,'다시 조회된 상품',$3)",
    [brand, nextSku, { imageUrl: 'https://example.invalid/product.webp' }])
  await actor(ids.china)
  const repaired = (await list()).find(item => item.sku === nextSku)
  assert.equal(repaired.id, nextItem.id)
  assert.equal(repaired.sentAt, nextItem.sentAt)
  assert.equal(repaired.name, '다시 조회된 상품')
  assert.equal(repaired.imageUrl, 'https://example.invalid/product.webp')
  assert.equal(repaired.lookupPending, false)

  // Prefixes can change. A different brand can legitimately have the same historic number.
  await admin()
  await db.query("update public.brands set style_number_prefix='M' where id=$1", [secondBrand])
  const second = await setupDraft(secondBrand, otherFolder)
  await actor(ids.planner)
  const secondNumbers = (await preview(second.id)).numbers
  const secondOrder = await confirm(second, null, secondNumbers)
  assert.equal(secondOrder.issued_style_numbers[second.colorIds[0]].number, issuedSku)
  const originalKey = (await preview(second.id)).numbers
  const reconfirmed = await confirm(second, secondOrder.revision, originalKey)
  assert.notEqual(reconfirmed.revision, secondOrder.revision)
  await assert.rejects(confirm(second, null, secondNumbers), { code: 'PT409' })
  await actor(ids.china)
  assert.deepEqual(new Set((await list()).filter(item => item.sku === issuedSku).map(item => item.brandId)), new Set([brand, secondBrand]))
  const secondItem = (await list()).find(item => item.brandId === secondBrand)

  await admin()
  await db.query('delete from public.brands where id=$1', [secondBrand])
  assert.equal(await scalar('select count(*)::int from app.china_outbound_purchase_skus where brand_id=$1', [secondBrand]), 1)
  const foreignDraft = crypto.randomUUID()
  const foreignRevision = crypto.randomUUID()
  await db.query('insert into app.china_purchase_dispatches(company_id,draft_id,quantity_revision,brand_id,sent_by,sku_count) values($1,$2,$3,$4,$5,1)',
    [foreignCompany, foreignDraft, foreignRevision, foreignBrand, ids.outsider])
  const foreignItem = await scalar("insert into app.china_outbound_purchase_skus(company_id,brand_id,sku,draft_id,quantity_revision,color_id) values($1,$2,'N9999',$3,$4,gen_random_uuid()) returning id",
    [foreignCompany, foreignBrand, foreignDraft, foreignRevision])
  await actor(ids.china)
  assert.ok((await list()).every(item => item.brandId === brand))
  assert.equal(await getImage(secondItem.id), null)
  assert.equal(await getImage(foreignItem), null)

  await admin()
  const loadDraft = crypto.randomUUID()
  const loadRevision = crypto.randomUUID()
  await db.query('insert into app.china_purchase_dispatches(company_id,draft_id,quantity_revision,brand_id,sent_by,sku_count) values($1,$2,$3,$4,$5,2501)',
    [company, loadDraft, loadRevision, brand, ids.planner])
  await db.query(`insert into app.china_outbound_purchase_skus(company_id,brand_id,sku,draft_id,quantity_revision,color_id)
    select $1,$2,'Z'||lpad(n::text,4,'0'),$3,$4,gen_random_uuid() from generate_series(1,2501) n`,
  [company, brand, loadDraft, loadRevision])
  await actor(ids.china)
  assert.equal((await list()).length, 2504)

  // Shipment sources use the exact saved confirmation, never an unlinked catalog row or a later quantity.
  await admin()
  for (const name of [
    '20261202160500_china_outbound_purchase_settings',
    '20261204063500_china_shipment_documents',
    '20261204100100_china_shipment_purchase_sources',
  ]) await db.exec(await migration(name))
  const shipmentSources = (companyId = company) => scalar('select public.list_china_shipment_purchase_sources($1)', [companyId])
  await actor('', 'anon')
  await assert.rejects(shipmentSources(), { code: '42501' })
  for (const unauthorized of [ids.planner, ids.outsider, disabled]) {
    await actor(unauthorized)
    await assert.rejects(shipmentSources(), { code: '42501' })
  }
  await actor(ids.china)
  await assert.rejects(shipmentSources(foreignCompany), { code: '42501' })
  await assert.rejects(db.query('select shipment_lines from app.china_purchase_dispatches'), { code: '42501' })
  const historical = await shipmentSources()
  assert.equal(historical.unavailableDispatchCount, 1)
  assert.deepEqual(historical.products.map(item => item.id).sort(), [nextItem.id, issuedItem.id].sort())
  assert.ok(historical.products.every(({ rounds }) => rounds.length === 1
    && rounds[0].id === first.revision && rounds[0].orderedQuantity === 8))

  await actor(ids.planner)
  const laterOrder = await confirm(d, first.revision, (await preview(d.id)).numbers, {
    ...d.payload, quantities: { [d.colorIds[0]]: '25', [d.colorIds[1]]: '' },
  })
  await actor(chinaManager)
  const current = await shipmentSources()
  const firstColor = current.products.find(item => item.id === issuedItem.id)
  const secondColor = current.products.find(item => item.id === nextItem.id)
  assert.deepEqual(firstColor.rounds.map(({ number, id, orderedQuantity }) => [number, id, orderedQuantity]), [
    [1, first.revision, 8], [2, laterOrder.revision, 25],
  ])
  assert.deepEqual(secondColor.rounds, historical.products.find(item => item.id === nextItem.id).rounds)
  assert.ok(firstColor.rounds.every(({ orderedOn }) => /^\d{4}-\d{2}-\d{2}$/.test(orderedOn)))
  assert.equal(current.unavailableDispatchCount, 1)
  console.log('China shipment sources DB: read boundaries, exact-revision backfill, missing histories, imported SKU exclusion and current dispatch snapshots passed')
  console.log('China outbound purchase DB: shared import, atomic confirm/send, replay, roles, brand isolation, pending/recovered metadata, lazy photo and 2500+ items passed')
} finally {
  await db.close()
}
