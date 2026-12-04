import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { fileURLToPath } from 'node:url'

const statePath = fileURLToPath(new URL('../src/features/china/purchase-orders/china-shipment-documents.ts', import.meta.url)).replaceAll('\\', '/')
const storagePath = fileURLToPath(new URL('../src/features/china/purchase-orders/china-shipment-document-storage.ts', import.meta.url)).replaceAll('\\', '/')
const output = await build({
  configFile: false, logLevel: 'silent',
  plugins: [{
    name: 'shipment-document-fixture',
    enforce: 'pre',
    resolveId: id => id === 'shipment-document-fixture' || id.replaceAll('\\', '/').endsWith('/shipment-document-fixture')
      ? '\0fixture' : undefined,
    load: id => id === '\0fixture' ? `
      import * as state from ${JSON.stringify(statePath)};
      import * as storage from ${JSON.stringify(storagePath)};
      window.fixture = { ...state, ...storage };
    ` : undefined,
  }],
  build: { write: false, lib: { entry: 'shipment-document-fixture', formats: ['es'], fileName: 'fixture' } },
})
const bundle = (Array.isArray(output) ? output[0] : output).output.find(entry => entry.type === 'chunk').code
const origin = 'https://shipment-document.test'
const browser = await chromium.launch({
  executablePath: process.env.ATELIER_CHROMIUM_BIN || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
})
try {
  const context = await browser.newContext()
  const requests = []
  await context.route('**/*', route => {
    const url = route.request().url()
    if (url === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<script type="module" src="/fixture.js"></script>' })
    if (url === origin + '/fixture.js') return route.fulfill({ contentType: 'text/javascript', body: bundle })
    requests.push(url)
    return route.abort()
  })
  const first = await context.newPage()
  const second = await context.newPage()
  for (const page of [first, second]) {
    await page.goto(origin)
    await page.waitForFunction(() => Boolean(window.fixture))
  }

  const outcome = await first.evaluate(async () => {
    const { applyShipmentDocumentAction: transition, createShipmentDocument: create } = fixture
    const details = { fileId: 'shipment-one', shipmentRegion: '이우', shippedOn: '2026-12-04', createdOn: '2026-12-04' }
    const factory = { id: 'assembly', name: '조립 공장' }
    const otherFactory = { id: 'sewing', name: '봉제 공장' }
    const line = (productId, assignedFactory, perBox, boxCount, quantity) => ({ productId, factory: assignedFactory, perBox, boxCount, quantity })
    const a = line('a', factory, '3', '2', '8')
    a.secondPack = { perBox: '2', boxCount: '1' }
    const b = { ...line('b', otherFactory, '4', '1', '4'), catalogProductId: 'shared-sku' }
    a.catalogProductId = 'shared-sku'
    const c = line('c', otherFactory, '2', '2', '4')
    const d = { productId: 'manual:d', manualName: '직접 등록 견본', perBox: '1', boxCount: '1', quantity: '1' }
    const ref = (productId, packIndex = 0, offset = 0n) => ({ productId, packIndex, offset })
    const merge = [ref('a'), ref('b'), ref(d.productId)]
    const otherMerge = [ref('c'), ref('c', 0, 1n)]
    const draft = { lines: [a, b, c, d], merges: [merge, otherMerge] }
    const item = (lineId, quantity) => ({ lineId, name: lineId, sku: 'SKU-' + lineId, quantity })
    const manual = { lineId: d.productId, name: d.manualName, quantity: 1 }
    const issue = { type: 'issue', consumeLineIds: ['a', 'b', d.productId],
      boxes: [[item('a', 3), item('b', 4), manual], [item('a', 3)], [item('a', 2)]] }
    const at = '2026-12-04T03:04:05.000Z'
    let sequence = 0
    const context = { at, newId: () => 'record-' + (++sequence) }
    const act = (doc, action, edited = doc.draft) => transition(doc, edited, action, context)
    const expectError = (call, pattern) => {
      try { call() } catch (error) { if (pattern.test(error.message)) return; throw error }
      throw Error('Rejected action unexpectedly passed')
    }
    const initial = create(details)
    const saved = act(initial, { type: 'save' }, draft)
    expectError(() => create({ ...details, shippedOn: '2026-02-30' }), /날짜/)
    expectError(() => act(initial, { type: 'finalize' }), /상자/)
    expectError(() => act(saved, issue, { ...draft, lines: [a, a, c] }), /중복/)
    expectError(() => act(saved, { ...issue, consumeLineIds: ['a', 'a'] }), /중복/)
    expectError(() => act(saved, { ...issue, consumeLineIds: ['a', 'missing'] }), /품목을 찾을 수 없습니다/)
    expectError(() => act(saved, { ...issue, consumeLineIds: ['a', 'c'] }), /발행하지 않는/)
    expectError(() => act(saved, { ...issue, boxes: Array(1001).fill(issue.boxes[0]) }), /1,000/)
    expectError(() => act(saved, { ...issue, boxes: issue.boxes.slice(1) }), /라벨 수/)
    expectError(() => act(saved, issue, { ...draft, merges: [[ref('a'), ref('c')]] }), /발행하지 않는/)
    expectError(() => act(saved, issue, { ...draft, merges: [[ref('a', 0, 2n), ref('b')]] }), /번호/)
    expectError(() => act(saved, { ...issue, boxes: [[item('a', 4), item('b', 4), manual], [item('a', 2)], [item('a', 2)]] }), /실제 포장/)
    expectError(() => act(saved, { ...issue, boxes: [[item('c', 3), item('b', 4)], ...issue.boxes.slice(1)] }), /없는 상품/)
    expectError(() => act(saved, issue, { ...draft, lines: [{ ...a, quantity: '9' }, b, c, d] }), /출고 수량/)
    expectError(() => act(saved, issue, { ...draft, lines: [{ ...a, perBox: '1e1' }, b, c, d] }), /양의 정수/)
    const issued = act(saved, issue)
    if (issued.boxes.length !== 3 || issued.draft.lines[0].productId !== 'c' || issued.draft.merges[0][1].offset !== 1n)
      throw Error('Issuing selected rows changed retained draft')
    if (issued.boxes.some(box => 'factory' in box) || 'factory' in issued.history.at(-1)
      || 'lineId' in issued.boxes[0].items[0] || issued.boxes[0].items[2].name !== d.manualName)
      throw Error('Mixed issue stored factory or line metadata or lost the manual item')
    expectError(() => act(issued, { type: 'finalize' }), /작성 중/)
    const more = act(issued, { type: 'issue', consumeLineIds: ['c'], boxes: [[item('c', 2), item('c', 2)]] })
    if (more.boxes.at(-1).sd !== 4 || more.draft.lines.length || more.draft.merges.length) throw Error('Append invariant failed')
    expectError(() => act(more, { type: 'correct', sd: 1, items: [item('a', 0)] }), /수량/)
    const corrected = act(more, { type: 'correct', sd: 1, items: [{ name: '정정 품목', quantity: 2 }] })
    for (const prohibited of [issue, { type: 'correct', sd: 1, items: issue.boxes[1] }, { type: 'exclude', sd: 3 }, { type: 'finalize' }])
      expectError(() => act(corrected, prohibited), /교체한 라벨/)
    const reprinted = act(corrected, { type: 'reprint', sds: [1] })
    if (reprinted.history.at(-1).after[0].items[0].name !== '정정 품목' || reprinted.pendingLabelChange.kind !== 'correction')
      throw Error('Reprint did not capture latest label')
    const confirmed = act(reprinted, { type: 'confirm' })
    const replaced = act(confirmed, { type: 'exclude', sd: 2 })
    if (replaced.boxes[1].id !== more.boxes[3].id || replaced.boxes[1].sd !== 2 || replaced.boxes.length !== 3
      || replaced.pendingLabelChange.previousSd !== 4 || replaced.history.at(-1).before.length !== 2)
      throw Error('Physical tail did not replace the excluded middle box')
    const replacedConfirmed = act(replaced, { type: 'confirm' })
    const excluded = act(replacedConfirmed, { type: 'exclude', sd: 3 })
    if (excluded.pendingLabelChange || excluded.history.at(-1).kind !== 'exclude') throw Error('Direct tail exclusion requires no pending label')
    const nextIssue = act(excluded, { type: 'issue', consumeLineIds: ['new'], boxes: [[item('new', 3)]] },
      { lines: [line('new', factory, '3', '1', '3')], merges: [] })
    if (nextIssue.boxes.at(-1).sd !== 3 || nextIssue.boxes.at(-1).id === more.boxes[2].id)
      throw Error('A reused SD must have a newly issued physical ID')
    const finalized = act(excluded, { type: 'finalize' })
    expectError(() => act(finalized, { type: 'save' }), /재출력만/)
    expectError(() => act(finalized, { type: 'reprint', sds: [1, 1] }), /상자 번호/)
    expectError(() => act(finalized, { type: 'reprint', sds: [3] }), /상자 번호/)
    const finalReprint = act(finalized, { type: 'reprint', sds: [2, 1] })
    if (finalReprint.history.some(entry => 'factory' in entry)) throw Error('Factory metadata was added to a new label event')
    const legacy = { ...finalized, boxes: finalized.boxes.map(box => ({ ...box, factory })) }
    if (act(legacy, { type: 'reprint', sds: [2] }).history.at(-1).after[0].factory.name !== factory.name)
      throw Error('Legacy factory metadata was lost on reprint')
    return { events: finalReprint.history.map(event => event.kind), physical: finalReprint.boxes.map(({ id }) => id),
      originallyIssued: [more.boxes[0].id, more.boxes[3].id], printed: finalReprint.history.at(-1).after.map(box => box.sd) }
  })
  assert.deepEqual(outcome.events, ['issue', 'issue', 'correction', 'reprint', 'confirm', 'replace', 'confirm', 'exclude', 'finalize', 'reprint'])
  assert.deepEqual(outcome.physical, outcome.originallyIssued)
  assert.deepEqual(outcome.printed, [2, 1])

  const scope = { companyId: 'company-one', accountId: 'account-one' }
  const otherAccount = { ...scope, accountId: 'account-two' }
  const otherCompany = { ...scope, companyId: 'company-two' }
  const details = { fileId: 'persisted-one', shipmentRegion: '이우', shippedOn: '2026-12-04', createdOn: '2026-12-04' }
  for (const page of [first, second]) await page.evaluate(({ scope, otherAccount, otherCompany }) => {
    window.counts = { matching: 0, account: 0, company: 0 }
    window.stop = [
      fixture.watchShipmentDocuments(scope, () => counts.matching++),
      fixture.watchShipmentDocuments(otherAccount, () => counts.account++),
      fixture.watchShipmentDocuments(otherCompany, () => counts.company++),
    ]
  }, { scope, otherAccount, otherCompany })
  assert.deepEqual(await second.evaluate(scope => fixture.listShipmentDocuments(scope), scope), [])
  assert.equal(await second.evaluate(({ scope, details }) => fixture.getShipmentDocument(scope, details.fileId), { scope, details }), undefined)

  const concurrent = page => page.evaluate(async ({ scope, details }) => {
    const draft = fixture.createShipmentDocument(details)
    const line = { productId: 'p', perBox: '1', boxCount: '3', quantity: '3', factory: { id: 'a', name: '함께' } }
    draft.draft = { lines: [line], merges: [[{ productId: 'p', packIndex: 0, offset: 0n }, { productId: 'p', packIndex: 0, offset: 2n }]] }
    try {
      const result = await fixture.commitShipmentDocument(scope, draft, { type: 'save' })
      return { revision: result.revision }
    } catch (error) {
      return { error: error.name }
    }
  }, { scope, details })
  const contenders = await Promise.all([concurrent(first), concurrent(second)])
  assert.equal(contenders.filter(result => result.revision === 1).length, 1)
  assert.equal(contenders.filter(result => result.error === 'ShipmentRevisionConflictError').length, 1)
  for (const page of [first, second]) {
    await page.waitForFunction(() => counts.matching === 1)
    assert.deepEqual(await page.evaluate(() => counts), { matching: 1, account: 0, company: 0 })
  }
  assert.deepEqual(await second.evaluate(({ scope, details }) => fixture.getShipmentDocument(scope, details.fileId)
    .then(doc => [doc.revision, typeof doc.draft.merges[0][1].offset]), { scope, details }), [1, 'bigint'])
  for (const isolated of [otherAccount, otherCompany]) {
    assert.deepEqual(await second.evaluate(scope => fixture.listShipmentDocuments(scope), isolated), [])
    assert.equal(await second.evaluate(({ scope, details }) => fixture.getShipmentDocument(scope, details.fileId), { scope: isolated, details }), undefined)
  }

  const committed = await first.evaluate(async ({ scope, details }) => {
    const stored = await fixture.getShipmentDocument(scope, details.fileId)
    const label = (quantity) => ({ lineId: 'p', name: '연결 품목', quantity })
    return fixture.commitShipmentDocument(scope, { ...stored, shipmentRegion: 'changed', boxes: [], history: [], finalizedAt: 'forged' }, {
      type: 'issue', consumeLineIds: ['p'], boxes: [[label(2)], [label(1)]],
    })
  }, { scope, details })
  assert.equal(committed.shipmentRegion, details.shipmentRegion)
  assert.equal(committed.finalizedAt, null)
  assert.equal(committed.revision, 2)
  assert.equal(committed.boxes.length, 2)
  await second.waitForFunction(() => counts.matching === 2)
  await first.evaluate(() => window.stop.forEach(unsubscribe => unsubscribe()))
  const attempt = await second.evaluate(async ({ scope, details }) => {
    const doc = await fixture.getShipmentDocument(scope, details.fileId)
    try {
      await fixture.commitShipmentDocument(scope, doc, { type: 'correct', sd: 1, items: [{ name: '확인', quantity: 0 }] })
    } catch (error) {
      const saved = await fixture.getShipmentDocument(scope, details.fileId)
      return { message: error.message, revision: saved.revision, history: saved.history.length }
    }
  }, { scope, details })
  assert.match(attempt.message, /라벨의 상품명과 수량/)
  assert.equal(attempt.revision, 2)
  assert.equal(attempt.history, 1)
  assert.equal(await second.evaluate(() => counts.matching), 2)

  const reprint = (page, sd) => page.evaluate(async ({ scope, committed, sd }) => {
    try {
      return await fixture.commitShipmentDocument(scope, committed, { type: 'reprint', sds: [sd] })
    } catch (error) {
      return { error: error.name }
    }
  }, { scope, committed, sd })
  const reprints = await Promise.all([reprint(first, 1), reprint(second, 2)])
  assert.equal(reprints.filter(result => result.error === 'ShipmentRevisionConflictError').length, 1)
  const latest = reprints.find(result => result.revision === 3)
  assert.equal(latest.history.length, 2)
  assert.equal(latest.history.at(-1).kind, 'reprint')
  assert.deepEqual(latest.boxes, committed.boxes)
  await second.waitForFunction(() => counts.matching === 3)
  assert.equal(await first.evaluate(() => counts.matching), 2)
  await second.reload()
  await second.waitForFunction(() => Boolean(window.fixture))
  assert.deepEqual(await second.evaluate(scope => fixture.listShipmentDocuments(scope), scope), [latest])
  assert.deepEqual(requests, [])
  console.log('shipment documents: lifecycle, label totals, atomic two-tab revisions, local and cross-tab notifications, scope, BigInt and reload passed')
} finally {
  await browser.close()
}
