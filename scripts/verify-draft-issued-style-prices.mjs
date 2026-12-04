import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { IMPORT_FIELDS } from '../src/lib/import/fields.ts'
import { createWorkTestDb, ids } from './work-request-test-db.mjs'

const company = 'e0000000-0000-4000-8000-000000000001'
const mas = 'b0000000-0000-4000-8000-000000000001'
const db = await createWorkTestDb()

const migration = async name =>
  (await readFile(new URL(`../supabase/migrations/${name}.sql`, import.meta.url), 'utf8')).replaceAll('\r\n', '\n')
const rows = async (sql, params = []) => (await db.query(sql, params)).rows
const scalar = async (sql, params = []) => Object.values((await rows(sql, params))[0])[0]
const admin = () => db.exec('reset role')

async function actor(id = ids.planner) {
  await admin()
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id])
  await db.exec('set role authenticated')
}

async function brand(prefix) {
  return scalar(`insert into public.brands(company_id,slug,name,style_number_prefix)
    values($1,lower($2),$2,$2) returning id`, [company, prefix])
}

async function draft(brandId, { quote, manual } = {}) {
  await admin()
  const folder = await scalar(`
    insert into public.seasons(brand_id,code,opening_date,opening_date_confirmed)
    values($1,'ORDER','2030-03-01',true) returning id`, [brandId])
  const colors = [1, 2].map(n => ({ id: crypto.randomUUID(), name: `컬러 ${n}` }))
  const byColor = values => Object.fromEntries(colors.map(({ id }, index) => [id, values[index]]))
  await actor()
  const id = await scalar('select public.save_product_draft($1,$2,null,$3,$4,$5)', [
    company, brandId, { nameKo: '검증 상품' }, JSON.stringify(colors), '[]',
  ])
  await admin()
  const quoteId = quote && await scalar(`insert into app.draft_price_requests
    (company_id,draft_id,round,requested_by,requested_at,colors,photos,amounts,answered_by,answered_at)
    values($1,$2,1,$3,'2030-01-02',$4,'{}',$5,$6,'2030-01-03') returning id`,
  [company, id, ids.planner, JSON.stringify(colors), JSON.stringify(byColor(quote)), ids.china])
  const specs = {
    nameConfirmed: true,
    colorNames: byColor(colors.map(({ name }, index) => ({ nameKo: name, nameEn: `Color ${index + 1}` }))),
    colorImageChoices: byColor(['None', 'None']),
    ...(quoteId && { confirmedPriceRequestId: quoteId }),
    ...(manual && { manualPrice: {
      destination: '한국', vendor: '', savedAt: manual.savedAt, currency: manual.currency, amounts: byColor(manual.amounts),
    } }),
  }
  await db.query('update public.product_drafts set season_id=$2,specs=$3 where id=$1', [id, folder, specs])
  return { id, colors, byColor, specs, payload: { quantities: byColor(['8', '12']), arrival: '2030-02-01' } }
}

const preview = async id => (await scalar('select public.draft_order_style_number_preview($1)', [id])).numbers
const confirm = async (d, numbers, revision = null, method = 'confirm_draft_order_quantity') =>
  (await rows(`select * from public.${method}($1,$2,$3,$4)`, [d.id, d.payload, revision, numbers]))[0]

const fields = brandId => rows(`
  select id,label,type,level,owner,required,sort_order,system_key
  from public.brand_fields where brand_id=$1 order by sort_order`, [brandId])
const fieldId = (brandId, label) => scalar('select id from public.brand_fields where brand_id=$1 and label=$2', [brandId, label])
const styleValues = async (d, order) => Promise.all(d.colors.map(({ id }) =>
  scalar('select values from public.styles where id=$1', [order.issued_style_numbers[id].style_id])))

try {
  await db.exec(`
    create table public.department_workforce_policies(company_id uuid,department_id uuid,mode text,contact_ids uuid[]);
    alter table public.product_drafts add unique (company_id,id);
    alter table public.styles add unique (brand_id,style_no);
    alter table public.brand_fields add unique (brand_id,label);
    create unique index brand_fields_test_system_key on public.brand_fields(brand_id,system_key)
      where system_key is not null;
  `)
  const role = await migration('20261106120000_china_assigned_work_orders')
  await db.exec(role.slice(0, role.indexOf('-- Shared by the scoped read')))
  const visual = await migration('20261122161836_draft_visual_html')
  await db.exec(visual.slice(0, visual.indexOf('alter table public.draft_visual_content enable')))
  await db.exec('alter table public.draft_visual_content add column photo_current boolean not null default true')
  for (const name of [
    '20261109044448_draft_price_requests',
    '20261122163508_draft_team_work',
    '20261124135402_draft_folder_opening_date_and_order_confirmation',
    '20261125054155_brand_style_number_issuance',
    '20261126081745_draft_planning_collaboration',
    '20261202151000_china_outbound_purchase_products',
    '20261202152000_china_outbound_purchase_send',
    '20261204070000_draft_issued_style_prices',
  ]) await db.exec(await migration(name))
  await db.query("update public.brands set style_number_prefix='M' where id=$1", [mas])
  const voy = await brand('V')
  const nee = await brand('N')
  const kb = await brand('KB')
  const chinaField = await scalar(`
    insert into public.brand_fields(brand_id,label,type,level,owner,required,sort_order)
    values($1,'중국 단가','number','style','common',false,42) returning id`, [mas])
  const existingFields = await fields(mas)

  // Older manual data loses to the confirmed China reply. Preserve zero and color-to-SKU mapping.
  const quote = await draft(mas, {
    quote: [17.3, 0],
    manual: { savedAt: '2030-01-01T00:00:00Z', currency: 'KRW', amounts: [100, 200] },
  })
  await actor(ids.outsider)
  await assert.rejects(confirm(quote, {}), { code: '42501' })
  await actor()
  await assert.rejects(scalar("select app.draft_issued_style_price_field($1,'중국 단가','number')", [mas]), { code: '42501' })
  const quoteNumbers = await preview(quote.id)
  const first = await confirm(quote, quoteNumbers)
  assert.equal(first.confirmed, true)
  await admin()
  assert.deepEqual(await styleValues(quote, first), [{ [chinaField]: '17.3' }, { [chinaField]: '0' }])
  assert.deepEqual(await fields(mas), existingFields)

  // Reconfirmation and a stale retry leave the previous SKU and its edited field values intact.
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [ids.developer])
  await db.query('update public.styles set values=$2 where id=$1', [
    first.issued_style_numbers[quote.colors[0].id].style_id, { [chinaField]: '18.25' },
  ])
  quote.specs.manualPrice.savedAt = '2030-01-04T00:00:00Z'
  await db.query('update public.product_drafts set specs=$2 where id=$1', [quote.id, quote.specs])
  await actor()
  await assert.rejects(confirm(quote, quoteNumbers), { code: '40001' })
  const reconfirmed = await confirm(quote, quoteNumbers, first.revision)
  assert.deepEqual(reconfirmed.issued_style_numbers, first.issued_style_numbers)
  await admin()
  assert.deepEqual(await styleValues(quote, reconfirmed), [{ [chinaField]: '18.25' }, { [chinaField]: '0' }])
  assert.deepEqual(await fields(mas), existingFields)

  // Issuance can be the first catalog access. Keep the full set of baseline fields before adding price.
  const cny = await draft(voy, { manual: { savedAt: '2030-01-04T00:00:00Z', currency: 'CNY', amounts: [22.5, 30] } })
  await actor()
  const cnyNumbers = await preview(cny.id)
  await assert.rejects(confirm(cny, {}), /품번 후보가 변경/)
  const cnyOrder = await confirm(cny, cnyNumbers)
  await admin()
  const voyFields = await fields(voy)
  assert.deepEqual(voyFields.filter(f => f.system_key).map(({ id, ...field }) => field),
    IMPORT_FIELDS.map((f, sort_order) => ({
      label: f.label, type: f.type, level: 'style', owner: f.owner, required: Boolean(f.requiredForNew),
      sort_order, system_key: f.key,
    })))
  const voyPrice = voyFields.at(-1)
  assert.deepEqual({ ...voyPrice, id: undefined }, {
    id: undefined, label: '중국 단가', type: 'number', level: 'style', owner: 'common',
    required: false, sort_order: IMPORT_FIELDS.length, system_key: null,
  })
  assert.notEqual(voyPrice.id, chinaField)
  assert.deepEqual(await styleValues(cny, cnyOrder), [{ [voyPrice.id]: '22.5' }, { [voyPrice.id]: '30' }])

  // A current manual amount wins over a confirmed CNY quote and retains its own currency.
  for (const [currency, amounts] of [['KRW', [3200, 4700]], ['USD', [3.25, 4.8]]]) {
    const d = await draft(mas, { quote: [20, 22], manual: { savedAt: '2030-01-04T00:00:00Z', currency, amounts } })
    await actor()
    const order = await confirm(d, await preview(d.id))
    await admin()
    const price = await fieldId(mas, '생산 단가')
    const currencyId = await fieldId(mas, '단가 통화')
    assert.deepEqual(await styleValues(d, order), amounts.map(amount => ({
      [price]: String(amount), [currencyId]: currency,
    })))
    assert.equal((await fields(mas)).length, existingFields.length + 2)
  }

  // A failure after the first style insert rolls everything back, including default and price fields.
  const rollback = await draft(nee, { quote: [12, 14] })
  await db.query(`create function app.fail_second_test_style() returns trigger language plpgsql as $$
    begin
      if exists(select 1 from public.styles where brand_id=new.brand_id) then
        raise exception 'test: second style insert rejected' using errcode='23514';
      end if;
      return new;
    end $$`)
  await db.exec(`create trigger test_failure before insert on public.styles for each row
    execute function app.fail_second_test_style()`)
  await actor()
  const rollbackNumbers = await preview(rollback.id)
  await assert.rejects(confirm(rollback, rollbackNumbers), { code: '23514', message: /second style insert rejected/ })
  await admin()
  assert.equal(await scalar('select count(*)::int from public.styles where brand_id=$1', [nee]), 0)
  assert.equal(await scalar('select count(*)::int from public.draft_team_work where draft_id=$1', [rollback.id]), 0)
  assert.deepEqual(await fields(nee), [])
  await db.exec('drop trigger test_failure on public.styles')
  await actor()
  const sent = await confirm(rollback, rollbackNumbers, null, 'confirm_and_send_draft_china_purchase_order')
  assert.equal(sent.confirmed, true)
  await admin()
  const neePrice = await fieldId(nee, '중국 단가')
  assert.deepEqual(await styleValues(rollback, sent), [{ [neePrice]: '12' }, { [neePrice]: '14' }])
  assert.equal(await scalar('select count(*)::int from app.china_purchase_dispatches where draft_id=$1', [rollback.id]), 1)

  // A mismatched existing definition must not accept a number or be overwritten.
  const invalidField = await draft(kb, { quote: [8.25, 11] })
  await db.query(`insert into public.brand_fields(brand_id,label,type,level,owner,sort_order)
    values($1,'중국 단가','text','style','common',1)`, [kb])
  await actor()
  await assert.rejects(confirm(invalidField, await preview(invalidField.id)), { code: '22023', message: /중국 단가/ })
  await admin()
  assert.equal((await fields(kb))[0].type, 'text')
  assert.equal(await scalar('select count(*)::int from public.styles where brand_id=$1', [kb]), 0)

  console.log('Draft issued style prices: color mapping, PRICE priority, brand field reuse and initialization, CNY/KRW/USD, reconfirmation, permissions and rollback passed')
} finally {
  await db.close()
}
