import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createWorkTestDb, departments, ids } from './work-request-test-db.mjs'

const company = 'e0000000-0000-4000-8000-000000000001'
const foreignCompany = 'e0000000-0000-4000-8000-000000000002'
const brand = 'b0000000-0000-4000-8000-000000000001'
const secondBrand = crypto.randomUUID()
const foreignBrand = crypto.randomUUID()
const manager = crypto.randomUUID()
const disabled = crypto.randomUUID()
const factoryA = crypto.randomUUID()
const factoryB = crypto.randomUUID()
const factoryC = crypto.randomUUID()
const foreignFactory = crypto.randomUUID()
const photo = 'https://example.invalid/product.webp'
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
const listFactories = () => scalar('select public.list_china_outbound_factories()')
const getPhoto = id => scalar('select public.get_china_outbound_purchase_photo($1)', [id])
const saveFactory = (id, name, revision = null) =>
  scalar('select public.save_china_outbound_factory($1,$2,$3)', [id, name, revision])
const deleteFactory = (id, revision) => scalar('select public.delete_china_outbound_factory($1,$2)', [id, revision])
const saveProduct = (id, revision, name, boxes, factories) =>
  scalar('select public.save_china_outbound_product_settings($1,$2,$3,$4::integer[],$5::uuid[])', [id, revision, name, boxes, factories])
const addProduct = (companyId, brandId, sku, chineseName = '') =>
  scalar('insert into app.china_outbound_purchase_skus(company_id,brand_id,sku,chinese_name) values($1,$2,$3,$4) returning id',
    [companyId, brandId, sku, chineseName])

try {
  await db.exec('create table public.department_workforce_policies(company_id uuid,department_id uuid,mode text,contact_ids uuid[])')
  const chinaRole = await migration('20261106120000_china_assigned_work_orders')
  await db.exec(chinaRole.slice(0, chinaRole.indexOf('-- Shared by the scoped read')))
  const visual = await migration('20261122161836_draft_visual_html')
  await db.exec(visual.slice(0, visual.indexOf('alter table public.draft_visual_content enable')))
  await db.exec('alter table public.draft_visual_content add column photo_current boolean not null default true')
  await db.exec(await migration('20261202151000_china_outbound_purchase_products'))

  await db.query("update public.brands set slug='masmarulez',name='Mas' where id=$1", [brand])
  await db.query("insert into public.brands(id,company_id,slug,name) values($1,$2,'second','Second'),($3,$4,'foreign','Foreign')",
    [secondBrand, company, foreignBrand, foreignCompany])
  await db.query("insert into public.profiles(id,company_id,department_id,status,is_admin) values($1,$2,$3,'active',false),($4,$2,$3,'disabled',false)",
    [manager, company, departments.china, disabled])
  await db.query("insert into public.department_workforce_policies values($1,$2,'external',array[$3::uuid])", [company, departments.china, manager])
  const item = await addProduct(company, brand, 'M0050', '原有名称')
  const unassigned = await addProduct(company, brand, 'M0051')
  const otherItem = await addProduct(company, secondBrand, 'V0050')
  const foreignItem = await addProduct(foreignCompany, foreignBrand, 'V0050', 'Foreign')
  const mismatchedItem = await addProduct(company, foreignBrand, 'V0060')
  await db.query("insert into public.styles(brand_id,style_no,name,values) values($1,'M0050','상품명',$2)", [brand, { imageUrl: photo }])

  await actor(ids.china)
  const original = await list()
  await admin()
  await db.exec(await migration('20261202160500_china_outbound_purchase_settings'))
  assert.equal(await scalar("select to_regprocedure('public.confirm_and_send_draft_china_purchase_order(uuid,jsonb,uuid,jsonb)')"), null)
  await db.query("insert into app.china_outbound_factories(company_id,id,name) values($1,$2,'Mill')", [foreignCompany, foreignFactory])

  for (const [subject, role] of [[ids.outsider], [ids.md], [disabled], ['', 'anon']]) {
    await actor(subject, role)
    await assert.rejects(listFactories(), { code: '42501' })
    await assert.rejects(saveFactory(factoryA, 'Mill'), { code: '42501' })
    await assert.rejects(deleteFactory(factoryA, crypto.randomUUID()), { code: '42501' })
    await assert.rejects(saveProduct(item, null, 'No', [null, null], [factoryA]), { code: '42501' })
    await assert.rejects(getPhoto(item), { code: '42501' })
  }

  await actor(ids.china)
  assert.deepEqual(await listFactories(), [])
  const initial = await list()
  assert.deepEqual(initial, original.map(row => ({ ...row, boxQuantities: [null, null], factoryIds: [], settingsRevision: null })))
  assert.equal(initial.find(row => row.id === item).chineseName, '原有名称')
  assert.equal(await getPhoto(item), photo)
  for (const table of ['china_outbound_factories', 'china_outbound_product_settings', 'china_outbound_product_factories']) {
    await assert.rejects(db.query(`select * from app.${table}`), { code: '42501' })
  }

  const a = await saveFactory(factoryA, '  Mill\t')
  assert.deepEqual(a, { id: factoryA, name: 'Mill', revision: a.revision, inUse: false })
  const b = await saveFactory(factoryB, 'Sewing')
  const c = await saveFactory(factoryC, 'Spare')
  assert.ok(a.revision && b.revision && c.revision)
  await assert.rejects(saveFactory(factoryA, 'Mill'), { code: 'PT409' })
  await assert.rejects(saveFactory(crypto.randomUUID(), ' mILL '), { code: '23505' })
  await assert.rejects(saveFactory(factoryC, '\n\t ', c.revision), { code: '22023' })
  await assert.rejects(saveFactory(factoryC, ' sewing ', c.revision), { code: '23505' })

  await actor(manager)
  assert.deepEqual(await listFactories(), [a, b, c])
  const competingRenames = await Promise.allSettled([
    saveFactory(factoryA, 'Mill One', a.revision),
    saveFactory(factoryA, 'Mill Two', a.revision),
  ])
  assert.equal(competingRenames.filter(result => result.status === 'fulfilled').length, 1)
  assert.equal(competingRenames.find(result => result.status === 'rejected').reason.code, 'PT409')
  const renamed = competingRenames.find(result => result.status === 'fulfilled').value
  assert.notEqual(renamed.revision, a.revision)
  await assert.rejects(deleteFactory(factoryA, a.revision), { code: 'PT409' })
  await assert.rejects(saveFactory(foreignFactory, 'Foreign edit', crypto.randomUUID()), { code: 'PT409' })

  for (const [boxes, factories] of [
    [null, [factoryA]], [[null], [factoryA]], [[null, null, 2], [factoryA]],
    [[0, null], [factoryA]], [[null, -1], [factoryA]], [[null, null], []],
    [[1, 2], null], [[1, 2], [factoryA, null]], [[1, 2], [factoryA, factoryA]],
    [[1, 2], [factoryA, foreignFactory]], [[[1, 2]], [factoryA]],
  ]) await assert.rejects(saveProduct(item, null, '未保存', boxes, factories), { code: '22023' })
  await assert.rejects(saveProduct(foreignItem, null, 'Denied', [null, null], [factoryA]), { code: '42501' })
  await assert.rejects(saveProduct(mismatchedItem, null, 'Denied', [null, null], [factoryA]), { code: '42501' })
  assert.deepEqual(await list(), initial)

  const firstSaves = await Promise.allSettled([
    saveProduct(item, null, '新名称', [24, null], [factoryB, factoryA]),
    saveProduct(item, null, '第二名称', [12, 18], [factoryA]),
  ])
  assert.equal(firstSaves.filter(result => result.status === 'fulfilled').length, 1)
  assert.equal(firstSaves.find(result => result.status === 'rejected').reason.code, 'PT409')
  const first = firstSaves.find(result => result.status === 'fulfilled').value
  assert.ok(first.settingsRevision)
  assert.deepEqual(first, { id: item, chineseName: '新名称', boxQuantities: [24, null],
    factoryIds: [factoryB, factoryA], settingsRevision: first.settingsRevision })

  await actor(ids.china)
  assert.deepEqual((await list()).find(row => row.id === item), { ...initial.find(row => row.id === item), ...first })
  assert.deepEqual((await list()).find(row => row.id === unassigned), initial.find(row => row.id === unassigned))
  assert.deepEqual((await listFactories()).map(value => [value.id, value.inUse]), [[factoryA, true], [factoryB, true], [factoryC, false]])
  await assert.rejects(deleteFactory(factoryA, renamed.revision), { code: '23503' })

  const other = await saveProduct(otherItem, null, '', [null, 8], [factoryA])
  assert.deepEqual(other.factoryIds, [factoryA])
  const revised = await saveProduct(item, first.settingsRevision, '修订名称', [6, 18], [factoryB])
  assert.notEqual(revised.settingsRevision, first.settingsRevision)
  await assert.rejects(saveProduct(item, first.settingsRevision, 'Stale', [1, 2], [factoryC]), { code: 'PT409' })
  await assert.rejects(deleteFactory(factoryA, renamed.revision), { code: '23503' })
  assert.equal(await deleteFactory(factoryC, c.revision), factoryC)

  await admin()
  await assert.rejects(db.query("insert into app.china_outbound_product_settings(company_id,brand_id,item_id,box_quantities) values($1,$2,$3,array[1,2])",
    [company, secondBrand, item]), { code: '23503' })
  await assert.rejects(db.query("insert into app.china_outbound_product_factories(company_id,brand_id,item_id,factory_id,position) values($1,$2,$3,$4,2)",
    [company, brand, item, foreignFactory]), { code: '23503' })
  await assert.rejects(db.query("insert into app.china_outbound_product_factories(company_id,brand_id,item_id,factory_id,position) values($1,$2,$3,$4,2)",
    [company, secondBrand, item, factoryB]), { code: '23503' })

  // Force a failure after the new settings and assignments have been written.
  await db.exec(`
    create function app.verify_outbound_update_failure() returns trigger language plpgsql as $$
    begin
      raise exception 'Injected update failure' using errcode = '23514';
    end
    $$;
    create trigger verify_outbound_update_failure before update of chinese_name on app.china_outbound_purchase_skus
    for each row when (new.chinese_name = 'Rollback test') execute function app.verify_outbound_update_failure();
  `)
  await actor(manager)
  await assert.rejects(saveProduct(item, revised.settingsRevision, 'Rollback test', [77, 88], [factoryA]), { code: '23514' })
  assert.deepEqual((await list()).find(row => row.id === item), { ...initial.find(row => row.id === item), ...revised })

  await saveProduct(otherItem, other.settingsRevision, '', [null, null], [factoryB])
  assert.equal((await listFactories()).find(value => value.id === factoryA).inUse, false)
  assert.equal(await deleteFactory(factoryA, renamed.revision), factoryA)
  assert.deepEqual(await listFactories(), [{ ...b, inUse: true }])
  assert.deepEqual((await list()).find(row => row.id === item), { ...initial.find(row => row.id === item), ...revised })

  await admin()
  await db.query("update public.companies set name = 'E&J' where id = $1", [company])
  const seed = await migration('20261202160600_china_outbound_initial_factories')
  await db.exec(seed)
  await db.exec(seed)
  const seeded = (await db.query('select name from app.china_outbound_factories where company_id = $1 and id <> $2',
    [company, factoryB])).rows.map(({ name }) => name)
  assert.deepEqual(seeded.sort(), ['광저우 가방', '광저우 지갑', '로우', '선배', '이우'].sort())
  assert.equal(await scalar('select count(*)::int from app.china_outbound_factories where company_id = $1', [foreignCompany]), 1)
  console.log('China outbound edit DB: isolated rollout, permissions, company/brand foreign keys, factory conflicts, multi-factory settings, legacy values and re-read passed')
} finally {
  await db.close()
}
