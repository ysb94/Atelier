import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createWorkTestDb, ids } from './work-request-test-db.mjs'

const db = await createWorkTestDb()
const company = 'e0000000-0000-4000-8000-000000000001'
const brand = 'b0000000-0000-4000-8000-000000000001'
const otherCompany = 'e0000000-0000-4000-8000-000000000002'
const otherBrand = crypto.randomUUID()
const foreignBrand = crypto.randomUUID()
const bucket = 'product-representative-images'
const marker = p => 'storage://' + bucket + '/' + p
const legacy = 'data:image/png;base64,YQ=='
const baseMeta = { mimetype: 'image/webp', size: 5000 }
const digest = char => char.repeat(64) + '.webp'
const migration = async name => (await readFile(new URL('../supabase/migrations/' + name + '.sql', import.meta.url), 'utf8')).replaceAll('\r\n', '\n')
const rows = async (sql, args = []) => (await db.query(sql, args)).rows
const scalar = async (sql, args) => Object.values((await rows(sql, args))[0])[0]
const admin = () => db.exec('reset role')
async function actor(id = ids.planner, role = 'authenticated') {
  await admin()
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id])
  await db.exec('set role ' + role)
}

const draftPath = (draft, color, ch) => [company, 'draft', draft.id, color, digest(ch)].join('/')
const stylePath = (brandId, id, ch, companyId = company) => [companyId, 'style', brandId, id, digest(ch)].join('/')
const upload = (path, metadata = baseMeta) => db.query('insert into storage.objects(bucket_id,name,metadata) values($1,$2,$3)', [bucket, path, metadata])
const readObject = name => scalar('select count(*)::int from storage.objects where bucket_id=$1 and name=$2', [bucket, name])
const getDraft = id => (rows('select updated_at::text revision,specs from public.product_drafts where id=$1', [id])).then(result => result[0])
const getStyle = id => scalar('select values from public.styles where id=$1', [id])
const migrate = (brandId, id, sku, path) =>
  scalar('select public.set_migrated_product_representative_image($1,$2,$3,$4)', [brandId, id, sku, path])
const change = (kind, entry_key, payload, revision = null, draft_revision) => ({ kind, entry_key, payload, revision, draft_revision })
const save = (id, changes, temp = null) => rows('select * from public.save_draft_visual_content($1,$2,$3)', [id, JSON.stringify(changes), temp])
const currentPhotos = id => rows("select entry_key,payload,revision from public.draft_visual_content where draft_id=$1 and kind='color-photo' order by entry_key", [id])

async function createDraft(folder) {
  const colors = ['블랙', '아이보리', '그린'].map(name => ({ id: crypto.randomUUID(), name }))
  const byId = entries => Object.fromEntries(colors.map(({ id }, i) => [id, entries[i]]))
  await actor()
  const id = await scalar('select public.save_product_draft($1,$2,null,$3,$4,$5)', [
    company, brand, { nameKo: '대표 사진 검증' }, JSON.stringify(colors), '[]',
  ])
  const specs = {
    nameConfirmed: true,
    colorNames: byId(colors.map(({ name }, i) => ({ nameKo: name, nameEn: 'Color' + i }))),
    colorImageChoices: byId(['None', 'None', 'None']),
    manualPrice: { destination: '한국', currency: 'KRW', savedAt: '2030-01-03T00:00:00Z', amounts: byId([21, 22, 23]) },
  }
  await admin()
  await db.query('update public.product_drafts set season_id=$2,specs=$3 where id=$1', [id, folder, specs])
  return { id, colors, payload: { quantities: byId(['8', '10', '12']), arrival: '2030-02-01' } }
}

try {
  await db.exec(`
    create role service_role bypassrls;
    grant usage on schema public,app,storage to service_role;
    create table public.department_workforce_policies(company_id uuid,department_id uuid,mode text,contact_ids uuid[]);
    alter table storage.buckets add column allowed_mime_types text[];
    alter table storage.objects add unique(bucket_id,name);
    alter table storage.objects add column owner_id text;
    grant update on storage.objects to authenticated;
    alter table public.product_drafts add unique(company_id,id);
    alter table public.styles add unique(brand_id,style_no);
    alter table public.brand_fields add unique(brand_id,label);
    create unique index brand_fields_test_system_key on public.brand_fields(brand_id,system_key)
      where system_key is not null;
  `)
  const role = await migration('20261106120000_china_assigned_work_orders')
  await db.exec(role.slice(0, role.indexOf('-- Shared by the scoped read')))
  for (const name of [
    '20261109044448_draft_price_requests',
    '20261118062623_draft_information_temporary',
    '20261118071459_save_draft_colors',
    '20261122161836_draft_visual_html',
    '20261122163508_draft_team_work',
    '20261123053353_draft_visual_assignments_and_status',
    '20261123062029_draft_shared_color_photos',
  ]) await db.exec(await migration(name))

  // The final historical vendor CHECK changed separately from the Visual save body.
  const vendors = await migration('20261123081348_draft_sabangnet_partners')
  const vendorCheck = vendors.indexOf('alter table public.draft_visual_content')
  const vendorCheckEnd = vendors.indexOf('\n\ncreate function app.guard_draft_html_partner', vendorCheck)
  await db.exec(vendors.slice(vendorCheck, vendorCheckEnd))
  for (const name of [
    '20261124135402_draft_folder_opening_date_and_order_confirmation',
    '20261125054155_brand_style_number_issuance',
    '20261126081745_draft_planning_collaboration',
    '20261204070000_draft_issued_style_prices',
  ]) await db.exec(await migration(name))

  await db.query("update public.brands set slug='mas',name='Mas',style_number_prefix='M' where id=$1", [brand])
  await db.query("insert into public.brands(id,company_id,slug,name) values($1,$2,'other','Other'),($3,$4,'foreign','Foreign')",
    [otherBrand, company, foreignBrand, otherCompany])
  const folder = await scalar("insert into public.seasons(brand_id,code,opening_date,opening_date_confirmed) values($1,'ORDER','2030-03-01',true) returning id", [brand])
  const d = await createDraft(folder)
  const [a, b, c] = d.colors.map(color => color.id)
  const vendor = crypto.randomUUID()
  await actor()
  await save(d.id, [change('vendor-html', vendor, { top: '<p>앞</p>', bottom: '', vendorName: '신규 채널' }),
    change('color-photo', b, legacy)])
  await admin()
  await db.exec(await migration('20261204075000_product_representative_images'))
  const authorizedSettings = (await rows('select public,file_size_limit,allowed_mime_types from storage.buckets where id=$1', [bucket]))[0]
  assert.equal(authorizedSettings.public, false)
  assert.equal(Number(authorizedSettings.file_size_limit), 2097152)
  assert.deepEqual(authorizedSettings.allowed_mime_types, ['image/webp'])

  const beforeSku = draftPath(d, a, 'a')
  const retired = draftPath(d, c, 'c')
  const missing = draftPath(d, a, '0')
  const malformed = draftPath(d, a, 'g')
  await actor(ids.outsider)
  assert.equal(await readObject(beforeSku), 0)
  await assert.rejects(upload(beforeSku), { code: '42501' })
  await assert.rejects(save(d.id, [change('color-photo', a, marker(beforeSku))]), { code: '42501' })
  await actor(ids.design)
  await assert.rejects(upload(beforeSku), { code: '42501' })
  await actor()
  await assert.rejects(upload(malformed), { code: '42501' })
  await assert.rejects(upload(draftPath(d, crypto.randomUUID(), 'a')), { code: '42501' })
  await assert.rejects(save(d.id, [change('color-photo', a, marker(missing))]), { code: '22023' })
  await upload(beforeSku)
  await upload(retired)
  const badType = draftPath(d, a, 'd')
  await upload(badType, { mimetype: 'image/png', size: 1000 })
  const tooLarge = draftPath(d, a, 'e')
  await upload(tooLarge, { mimetype: 'image/webp', size: 2097153 })
  for (const invalid of [badType, tooLarge, retired]) {
    await assert.rejects(save(d.id, [change('color-photo', a, marker(invalid))]), { code: '22023' })
  }
  await actor(ids.design)
  assert.equal(await readObject(beforeSku), 0)
  await actor()
  assert.equal(await scalar('select app.can_edit_brand($1)', [brand]), false)
  const temporary = crypto.randomUUID()
  await db.query("insert into public.draft_information_temporary(draft_id,editor_id,field,color_id,revision,edits) values($1,$2,'image',$3,$4,$5)",
    [d.id, ids.planner, a, temporary, { image: { source: '', text: legacy } }])
  const oldDraft = await getDraft(d.id)
  const [createdPhoto] = await save(d.id, [change('color-photo', a, marker(beforeSku), null, oldDraft.revision)], temporary)
  assert.equal(await scalar('select count(*)::int from public.draft_information_temporary where revision=$1', [temporary]), 0)
  assert.equal((await getDraft(d.id)).specs.colorPhotoUrls[a], marker(beforeSku))
  await assert.rejects(save(d.id, [change('color-photo', a, marker(beforeSku))]), { code: '40001' })
  await assert.rejects(save(d.id, [change('color-photo', a, marker(beforeSku), createdPhoto.revision, oldDraft.revision)]), { code: '40001' })
  await save(d.id, [change('color-photo', c, marker(retired))])
  const withTwoPhotos = await getDraft(d.id)
  const priceRequest = await scalar('select public.request_draft_price($1,$2,null)', [d.id, withTwoPhotos.revision])
  assert.equal(priceRequest.colors.find(color => color.id === c).hasPhoto, true)
  await db.query(`select public.save_draft_colors($1,$2,$3)`, [d.id, withTwoPhotos.revision, JSON.stringify([
    ...d.colors.slice(0, 2), { ...d.colors[2], imageChoice: 'None', photoUrl: null },
  ])])
  assert.equal((await currentPhotos(d.id)).find(row => row.entry_key === c), undefined)
  await db.query("update public.product_drafts set specs=jsonb_set(specs,'{colorPhotoUrls}',(specs->'colorPhotoUrls')-$2::text) where id=$1", [d.id, a])
  assert.equal((await getDraft(d.id)).specs.colorPhotoUrls[a], marker(beforeSku))
  await actor(ids.design)
  assert.equal(await readObject(beforeSku), 1)
  assert.equal(await readObject(retired), 0)
  await actor(ids.china)
  await assert.rejects(scalar('select public.get_draft_price_photo($1,$2)', [priceRequest.id, c]), { code: '42501' })
  assert.equal(await readObject(retired), 0)
  await actor(ids.developer)
  assert.equal(await scalar('select public.get_draft_price_photo($1,$2)', [priceRequest.id, c]), marker(retired))
  assert.equal(await readObject(retired), 1)
  await actor()
  assert.equal((await rows('update storage.objects set metadata=$3 where bucket_id=$1 and name=$2 returning id', [bucket, beforeSku, {}])).length, 0)
  assert.equal((await rows('delete from storage.objects where bucket_id=$1 and name=$2 returning id', [bucket, beforeSku])).length, 0)

  const nums = (await scalar('select public.draft_order_style_number_preview($1)', [d.id])).numbers
  const order = (await rows('select * from public.confirm_draft_order_quantity($1,$2,$3,$4)', [d.id, d.payload, null, nums]))[0]
  const styleA = order.issued_style_numbers[a].style_id
  const styleB = order.issued_style_numbers[b].style_id
  const styleC = order.issued_style_numbers[c].style_id
  const priceField = await scalar("select id from public.brand_fields where brand_id=$1 and label='생산 단가'", [brand])
  assert.equal((await getStyle(styleA)).productImagePath, beforeSku)
  assert.equal((await getStyle(styleA))[priceField], '21')
  assert.equal((await getStyle(styleB)).productImagePath, undefined)
  assert.equal((await getStyle(styleC)).productImagePath, undefined)

  await actor(ids.developer)
  await db.query("update public.styles set values=values||jsonb_build_object('imageUrl',$2::text) where id=$1",
    [styleB, 'https://example.invalid/previous.jpeg'])
  const afterSku = draftPath(d, b, 'b')
  await upload(afterSku)
  const oldB = (await currentPhotos(d.id)).find(row => row.entry_key === b)
  await save(d.id, [change('color-photo', b, marker(afterSku), oldB.revision)])
  assert.equal((await getStyle(styleB)).productImagePath, afterSku)
  assert.equal((await getStyle(styleB)).imageUrl, 'https://example.invalid/previous.jpeg')
  assert.equal((await getStyle(styleB))[priceField], '22')
  await actor()
  const revisedPath = draftPath(d, a, '1')
  await upload(revisedPath)
  await save(d.id, [change('color-photo', a, marker(revisedPath), createdPhoto.revision)])
  assert.equal((await getStyle(styleA)).productImagePath, revisedPath)
  assert.equal((await getStyle(styleA))[priceField], '21')
  await actor(ids.developer)
  await assert.rejects(db.query("update public.styles set values=values||jsonb_build_object('productImagePath',$2::text) where id=$1",
    [styleA, afterSku]), { code: '42501' })
  await assert.rejects(db.query("insert into public.styles(brand_id,style_no,values) values($1,'M7777',$2)",
    [brand, { productImagePath: afterSku }]), { code: '42501' })

  const operatorPath = stylePath(brand, styleC, 'f')
  const differentPath = stylePath(brand, styleC, 'e')
  const invalidBrandPath = stylePath(otherBrand, styleC, 'f')
  const foreignPath = stylePath(foreignBrand, styleC, 'f', otherCompany)
  await actor()
  await assert.rejects(upload(operatorPath), { code: '42501' })
  await assert.rejects(migrate(brand, styleC, nums[c], operatorPath), { code: '42501' })
  await actor(ids.developer)
  await assert.rejects(upload(invalidBrandPath), { code: '42501' })
  await assert.rejects(upload(foreignPath), { code: '42501' })
  await assert.rejects(migrate(otherBrand, styleC, nums[c], operatorPath), { code: '22023' })
  await assert.rejects(migrate(foreignBrand, styleC, nums[c], foreignPath), { code: '42501' })
  await admin()
  await upload(invalidBrandPath)
  await upload(foreignPath)
  await actor(ids.developer)
  assert.equal(await readObject(invalidBrandPath), 0)
  assert.equal(await readObject(foreignPath), 0)
  await upload(operatorPath)
  await upload(differentPath)
  assert.equal(await readObject(operatorPath), 1)
  await actor(ids.design)
  assert.equal(await readObject(operatorPath), 0)
  await actor(ids.developer)
  await assert.rejects(migrate(brand, styleC, 'M9999', operatorPath), { code: 'PT409' })
  assert.equal(await migrate(brand, styleC, nums[c], operatorPath), 'linked')
  assert.equal(await migrate(brand, styleC, nums[c], operatorPath), 'already-linked')
  assert.equal(await migrate(brand, styleC, nums[c], differentPath), 'has-representative-image')
  assert.equal((await getStyle(styleC)).productImagePath, operatorPath)
  await db.query("update public.styles set values=values-'productImagePath' where id=$1", [styleC])
  assert.equal((await getStyle(styleC)).productImagePath, operatorPath)
  await actor(ids.design)
  assert.equal(await readObject(operatorPath), 1)
  assert.equal(await readObject(differentPath), 0)
  await actor(ids.outsider)
  assert.equal(await readObject(operatorPath), 0)
  await actor('', 'anon')
  await assert.rejects(readObject(operatorPath), { code: '42501' })
  await assert.rejects(migrate(brand, styleC, nums[c], operatorPath), { code: '42501' })
  await actor('', 'service_role')
  assert.equal(await migrate(brand, styleC, nums[c], operatorPath), 'already-linked')

  const deletedColorDraft = await createDraft(folder)
  const removedColor = deletedColorDraft.colors[0].id
  const historicalPath = draftPath(deletedColorDraft, removedColor, '2')
  const replacementPath = draftPath(deletedColorDraft, removedColor, '3')
  await actor()
  await upload(historicalPath)
  await upload(replacementPath)
  const [historicalPhoto] = await save(deletedColorDraft.id, [change('color-photo', removedColor, marker(historicalPath))])
  const beforeRequest = await getDraft(deletedColorDraft.id)
  const historicalRequest = await scalar('select public.request_draft_price($1,$2,null)', [deletedColorDraft.id, beforeRequest.revision])
  await save(deletedColorDraft.id, [change('color-photo', removedColor, marker(replacementPath), historicalPhoto.revision)])
  assert.equal(await readObject(historicalPath), 0)
  assert.equal(await readObject(replacementPath), 1)
  const beforeRemove = await getDraft(deletedColorDraft.id)
  await db.query('select public.save_draft_colors($1,$2,$3)',
    [deletedColorDraft.id, beforeRemove.revision, JSON.stringify(deletedColorDraft.colors.slice(1))])
  assert.deepEqual(await currentPhotos(deletedColorDraft.id), [])
  await actor(ids.developer)
  assert.equal(await scalar('select public.get_draft_price_photo($1,$2)', [historicalRequest.id, removedColor]), marker(historicalPath))
  assert.equal(await readObject(historicalPath), 1)
  assert.equal(await readObject(replacementPath), 0)
  await actor(ids.outsider)
  assert.equal(await readObject(historicalPath), 0)

  console.log('Representative images: legacy and WebP, Visual revision and expiry, both SKU timing paths, pricing, private Storage and scoped migration passed')
} finally {
  await db.close()
}
