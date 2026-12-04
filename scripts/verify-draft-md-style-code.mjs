import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

const db = await PGlite.create()
const company = 'e0000000-0000-4000-8000-000000000001'
const department = 'ced99f89-ea80-4eeb-8f03-272bf72f5db1'
const author = crypto.randomUUID()
const outsider = crypto.randomUUID()
const migrate = async file => db.exec(await readFile(file, 'utf8'))

async function asUser(id, role = 'authenticated') {
  await db.exec('reset role')
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id])
  await db.exec('set role ' + role)
}

try {
  await migrate('supabase/tests/department_work_fixture.sql')
  await migrate('supabase/migrations/20261027044909_department_work_access.sql')
  await migrate('supabase/migrations/20261122163508_draft_team_work.sql')
  const listingMigration = await readFile('supabase/migrations/20261123081348_draft_sabangnet_partners.sql', 'utf8')
  const listingPatch = listingMigration.match(/do \$migration\$[\s\S]*?\$migration\$;/)?.[0]
  assert.ok(listingPatch, 'load the existing listing change to the save RPC')
  await db.exec("alter table public.draft_team_work drop constraint draft_team_work_section_check, add constraint draft_team_work_section_check check (section in ('amd','md-quantity','md-price','md-options','md-listing'))")
  await db.exec(listingPatch)

  const otherCompany = crypto.randomUUID()
  await db.query('insert into public.companies(id) values($1),($2)', [company, otherCompany])
  await db.query("insert into public.departments(id,company_id,name,is_active) values($1,$2,'기획팀',true)", [department, company])
  for (const [id, ownCompany, ownDepartment] of [[author, company, department], [outsider, otherCompany, null]]) {
    await db.query("insert into public.profiles(id,company_id,department_id,display_name,status,is_admin) values($1,$2,$3,$4,'active',false)",
      [id, ownCompany, ownDepartment, id])
  }
  await asUser(author)
  const draft = (await db.query("select public.save_product_draft($1,null,null,$2,$3,'[]') id",
    [company, { nameKo: '스타일 코드 검증' }, JSON.stringify([{ id: crypto.randomUUID(), name: '블랙' }])])).rows[0].id
  const save = async (section, payload, revision = null, confirmed = false) => (await db.query(
    'select * from public.save_draft_team_work($1,$2,$3,$4,$5)', [draft, section, JSON.stringify(payload), confirmed, revision],
  )).rows[0]
  const options = { type: null, entries: [] }
  const old = await save('md-options', options)
  assert.equal(Object.hasOwn(old.payload, 'styleCode'), false)
  await assert.rejects(save('md-options', { ...options, styleCode: 'old schema' }, old.revision), { code: '22023' })

  await db.exec('reset role')
  const functionMetadata = () => db.query(
    "select p.prosecdef,p.proconfig,p.proacl::text,p.proowner from pg_proc p where oid='app.save_draft_team_work(uuid,text,jsonb,boolean,uuid)'::regprocedure",
  )
  const before = (await functionMetadata()).rows
  await migrate('supabase/migrations/20261204082521_draft_md_style_code.sql')
  assert.deepEqual((await functionMetadata()).rows, before)

  await asUser(author)
  for (const styleCode of [null, 42, false, [], {}, '가'.repeat(81)]) {
    await assert.rejects(save('md-options', { ...options, styleCode }, old.revision), { code: '22023' })
  }
  await assert.rejects(save('md-options', { styleCode: 'missing required keys' }, old.revision), { code: '22023' })
  await assert.rejects(save('md-options', { ...options, unknown: '' }, old.revision), { code: '22023' })
  await assert.rejects(save('md-price', { retail: '', discount: '', extraDiscount: '', auto: false, styleCode: 'other section' }), { code: '22023' })
  const listing = { registerType: '', registerLabel: '', openType: '', openLabel: '', partnerId: null, partner: '', from: '', to: '', assignee: '' }
  assert.deepEqual((await save('md-listing', listing)).payload, listing)

  const styleCode = '26FW-02-BAG-003 / 수동'
  const written = await save('md-options', { ...options, styleCode }, old.revision, true)
  assert.equal(written.payload.styleCode, styleCode)
  assert.equal(written.confirmed, true)
  assert.notEqual(written.revision, old.revision)
  await assert.rejects(save('md-options', options, old.revision), { code: '40001' })

  const editedOptions = { ...options, type: { id: 'none', label: '옵션 없음' } }
  const preserved = await save('md-options', editedOptions, written.revision)
  assert.deepEqual(preserved.payload, { ...editedOptions, styleCode })
  const cleared = await save('md-options', { ...editedOptions, styleCode: '' }, preserved.revision)
  assert.equal(cleared.payload.styleCode, '')
  assert.deepEqual((await save('md-options', options, cleared.revision)).payload, { ...options, styleCode: '' })
  const readback = (await db.query("select payload from public.draft_team_work where draft_id=$1 and section='md-options'", [draft])).rows[0]
  assert.equal(readback.payload.styleCode, '')

  await asUser(outsider)
  await assert.rejects(save('md-options', { ...options, styleCode: 'unauthorized' }, null), { code: '42501' })
  await asUser('', 'anon')
  await assert.rejects(save('md-options', options), { code: '42501' })
  console.log('PASS MD style code: legacy payload, strict validation, persisted readback, stale revision, explicit clear and access')
} finally {
  await db.close()
}
