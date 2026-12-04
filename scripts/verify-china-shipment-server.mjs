import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { tsImport } from 'tsx/esm/api'
import { createWorkTestDb, departments, ids } from './work-request-test-db.mjs'

const { applyShipmentDocumentAction, createShipmentDocument } =
  await tsImport('../src/features/china/purchase-orders/china-shipment-documents.ts', import.meta.url)
const company = 'e0000000-0000-4000-8000-000000000001'
const foreignCompany = 'e0000000-0000-4000-8000-000000000002'
const manager = crypto.randomUUID()
const disabled = crypto.randomUUID()
const at = '2026-12-04T06:20:00.000Z'
const photo = 'data:image/png;base64,iVBORw0KGgo='
const factory = { id: 'factory-a', name: '예시 공장' }
const details = { fileId: crypto.randomUUID(), shipmentRegion: '이우', shippedOn: '2026-12-04', createdOn: '2026-12-04' }
const line = { productId: 'manual:line', manualName: '견본', quantity: '6', perBox: '2', boxCount: '3' }
const merge = [
  { productId: line.productId, packIndex: 0, offset: 0n },
  { productId: line.productId, packIndex: 0, offset: 1n },
]
const draft = { lines: [line], merges: [merge] }
const step = (document, action, edited = document.draft) => applyShipmentDocumentAction(document, edited, action, {
  at, newId: () => crypto.randomUUID(),
})
const label = { lineId: line.productId, sku: 'M0123', name: '견본', quantity: 2, shipmentQuantity: '6', imageUrl: photo, factory }
const serialize = value => JSON.stringify(value, (_key, entry) => typeof entry === 'bigint' ? entry.toString() : entry)
const wire = value => JSON.parse(serialize(value))
const db = await createWorkTestDb()

const migration = async name => (await readFile(new URL('../supabase/migrations/' + name + '.sql', import.meta.url), 'utf8')).replaceAll('\r\n', '\n')
const scalar = async (query, args = []) => Object.values((await db.query(query, args)).rows[0])[0]
const admin = () => db.exec('reset role')
async function actor(id, role = 'authenticated') {
  await admin()
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id])
  await db.exec('set role ' + role)
}
const list = (scope = company) => scalar('select public.list_china_shipment_documents($1)', [scope])
const get = (fileId = details.fileId, scope = company) => scalar('select public.get_china_shipment_document($1,$2)', [scope, fileId])
const save = (document, expected, scope = company, fileId = document.fileId) =>
  scalar('select public.save_china_shipment_document($1,$2,$3,$4)', [scope, fileId, expected, serialize(document)])

try {
  await db.exec('create table public.department_workforce_policies(company_id uuid, department_id uuid, mode text, contact_ids uuid[])')
  const roleMigration = await migration('20261106120000_china_assigned_work_orders')
  await db.exec(roleMigration.slice(0, roleMigration.indexOf('-- Shared by the scoped read')))
  await db.exec(await migration('20261204063500_china_shipment_documents'))
  await db.query("insert into public.profiles(id,company_id,department_id,status,is_admin) values($1,$2,$3,'active',false),($4,$2,$3,'disabled',false)",
    [manager, company, departments.china, disabled])
  await db.query("insert into public.department_workforce_policies values($1,$2,'external',array[$3::uuid])", [company, departments.china, manager])

  const created = createShipmentDocument(details)
  const first = step(created, { type: 'save' }, draft)
  const standby = { ...first, shipmentRegion: '광저우' }
  for (const [subject, role] of [['', 'anon'], [disabled], [ids.planner], [ids.outsider]]) {
    await actor(subject, role)
    await assert.rejects(list(), { code: '42501' })
    await assert.rejects(get(), { code: '42501' })
    await assert.rejects(save(first, 0), { code: '42501' })
  }

  await actor(ids.china)
  assert.deepEqual(await list(), [])
  assert.equal(await get(), null)
  await assert.rejects(list(foreignCompany), { code: '42501' })
  await assert.rejects(get(details.fileId, foreignCompany), { code: '42501' })
  await assert.rejects(save(first, 0, foreignCompany), { code: '42501' })
  await assert.rejects(db.query('select * from app.china_shipment_documents'), { code: '42501' })
  await assert.rejects(db.query('select app.validate_china_shipment_document(null,null)'), { code: '42501' })
  await assert.rejects(save({ ...first, shippedOn: '2026-02-30' }, 0), { code: '22023' })
  await assert.rejects(save({ ...first, ownerId: manager }, 0), { code: '22023' })
  await assert.rejects(save(first, 0, company, crypto.randomUUID()), { code: '22023' })
  const duplicateMerges = { ...first, draft: { ...draft, merges: [merge, merge] } }
  await assert.rejects(save(duplicateMerges, 0), { code: '22023' })

  const initial = await Promise.allSettled([save(first, 0), save(standby, 0)])
  assert.equal(initial.filter(result => result.status === 'fulfilled').length, 1)
  assert.equal(initial.find(result => result.status === 'rejected').reason.code, 'PT409')
  assert.deepEqual(await get(), wire(first))
  assert.deepEqual(await save(first, 0), wire(first))
  assert.deepEqual(await list(), [{
    ...details, updatedAt: at, finalizedAt: null, pendingLabelChange: null, boxCount: 0,
  }])
  await actor(manager)
  assert.deepEqual(await list(), [])
  assert.equal(await get(), null)
  assert.deepEqual(await save(standby, 0), wire(standby))
  assert.deepEqual(await get(), wire(standby))
  await actor(ids.china)
  assert.deepEqual(await get(), wire(first))

  const issued = step(first, { type: 'issue', consumeLineIds: [line.productId], boxes: [[label, label], [label]] })
  const editedElsewhere = step(first, { type: 'save' }, { ...draft, lines: [{ ...line, quantity: 'invalid' }] })
  const ignoredBox = structuredClone(issued)
  ignoredBox.boxes[1].sd = 7
  await assert.rejects(save(ignoredBox, 1), { code: '22023' })
  const brokenSd = structuredClone(issued)
  brokenSd.history[0].after[1].sd = 4
  await assert.rejects(save(brokenSd, 1), { code: '22023' })
  assert.equal((await get()).revision, 1)
  const writes = await Promise.allSettled([save(issued, 1), save(editedElsewhere, 1)])
  assert.equal(writes.filter(result => result.status === 'fulfilled').length, 1)
  assert.equal(writes.find(result => result.status === 'rejected').reason.code, 'PT409')
  assert.deepEqual(await save(issued, 1), wire(issued))
  assert.deepEqual(await get(), wire(issued))

  const corrected = step(issued, { type: 'correct', sd: 1, sourceItemIndexes: [0], items: [{ sku: 'M0123', name: '정정 견본', quantity: 5 }] })
  const forged = structuredClone(corrected)
  forged.boxes[0].items[0].imageUrl = '/different.png'
  forged.history[1].after[0].items[0].imageUrl = '/different.png'
  await assert.rejects(save(forged, 2), { code: '22023' })
  assert.deepEqual(await save(corrected, 2), wire(corrected))
  assert.equal((await list())[0].boxCount, 2)
  assert.deepEqual((await list())[0].pendingLabelChange, { kind: 'correction', sd: 1 })
  const replay = step(corrected, { type: 'reprint', sds: [1] })
  const rewritesHistory = structuredClone(replay)
  rewritesHistory.history[0].id = crypto.randomUUID()
  await assert.rejects(save(rewritesHistory, 3), { code: '22023' })
  const blocked = step({ ...corrected, pendingLabelChange: null }, { type: 'exclude', sd: 2 })
  await assert.rejects(save(blocked, 3), { code: '22023' })
  assert.deepEqual(await save(replay, 3), wire(replay))

  const confirmed = step(replay, { type: 'confirm' })
  const replacement = step(confirmed, { type: 'exclude', sd: 1 })
  const replacementConfirmed = step(replacement, { type: 'confirm' })
  const finalized = step(replacementConfirmed, { type: 'finalize' })
  const reprinted = step(finalized, { type: 'reprint', sds: [1] })
  for (const document of [confirmed, replacement, replacementConfirmed, finalized, reprinted]) {
    assert.deepEqual(await save(document, document.revision - 1), wire(document))
  }
  assert.equal(replacement.boxes[0].id, issued.boxes[1].id)
  assert.equal(replacement.boxes[0].items[0].imageUrl, photo)
  assert.equal(replacement.boxes[0].items[0].factory.name, factory.name)
  const afterFinal = { ...reprinted, revision: reprinted.revision + 1 }
  await assert.rejects(save(afterFinal, reprinted.revision), { code: '22023' })

  const localFile = crypto.randomUUID()
  const local = { ...reprinted, fileId: localFile, revision: reprinted.revision + 4 }
  assert.deepEqual(await save(local, 0), wire(local))
  assert.deepEqual(await save(local, 0), wire(local))
  assert.deepEqual(await get(localFile), wire(local))
  await assert.rejects(save({ ...local, shipmentRegion: '겹치는 로컬 자료' }, 0), { code: 'PT409' })
  const badImport = structuredClone({ ...local, fileId: crypto.randomUUID() })
  badImport.boxes[0].items[0].quantity = 0
  await assert.rejects(save(badImport, 0), { code: '22023' })
  await assert.rejects(save({ ...local, revision: local.revision + 5 }, local.revision), { code: '22023' })
  const summaries = await list()
  assert.equal(summaries.length, 2)
  assert.deepEqual(Object.keys(summaries[0]).sort(),
    ['fileId', 'shipmentRegion', 'shippedOn', 'createdOn', 'updatedAt', 'finalizedAt', 'pendingLabelChange', 'boxCount'].sort())
  assert.equal(summaries[0].boxCount, 1)
  assert.equal(summaries[0].finalizedAt, at)

  const localDraft = { ...editedElsewhere, fileId: crypto.randomUUID(), revision: 7 }
  assert.deepEqual(await save(localDraft, 0), wire(localDraft))
  assert.equal((await get(localDraft.fileId)).draft.lines[0].quantity, 'invalid')
  assert.equal((await get(localDraft.fileId)).draft.merges[0][1].offset, '1')

  const tailFile = createShipmentDocument({ ...details, fileId: crypto.randomUUID() })
  const tailIssued = step(tailFile, { type: 'issue', consumeLineIds: [line.productId], boxes: [[label], [label], [label]] }, { lines: [line], merges: [] })
  const tailExcluded = step(tailIssued, { type: 'exclude', sd: 3 })
  assert.deepEqual(await save(tailIssued, 0), wire(tailIssued))
  assert.deepEqual(await save(tailExcluded, 1), wire(tailExcluded))
  assert.equal(tailExcluded.pendingLabelChange, null)
  await admin()
  const stored = await scalar('select count(*)::int from app.china_shipment_documents')
  assert.equal(stored, 5)
  console.log('China shipment server: account and company scope, compact list, mixed draft and BigInt, conflict, retries, history and local import passed')
} finally {
  await db.close()
}
