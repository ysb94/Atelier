import assert from 'node:assert/strict'
import { build } from 'esbuild'

const bundle = await build({
  stdin: {
    contents: `
      export { chinaAssigneeSampleCounts } from './src/features/china/china-assignee-sample-counts'
      export { classifyChinaSampleGroup } from './src/features/china/china-sample-overview'
    `,
    resolveDir: process.cwd(),
  },
  alias: { '@': './src' },
  bundle: true,
  write: false,
  platform: 'node',
  format: 'esm',
})
const { chinaAssigneeSampleCounts, classifyChinaSampleGroup } = await import(
  `data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`
)

const assignedAt = '2026-11-19T00:00:00Z'
const earlier = '2026-11-18T00:00:00Z'
const later = '2026-11-20T00:00:00Z'
const colors = [{ id: 'red', name: 'Red' }, { id: 'blue', name: 'Blue' }]
const color = (id, fields = {}) => ({ id, round: 1, url: 'new-color.xlsx', name: 'color', ...fields })
const legacyColorDone = color('legacy-color', {
  round: 0, url: '', originCountry: '중국', passed: true, legacyTransfer: { state: 'received', assigneeName: '' },
})
const draft = (id, assigneeId, fields = {}) => ({
  id, status: 'open', colors, ...fields,
  specs: { chinaWorkAssignment: assigneeId ? { assigneeId, assignedAt } : undefined, ...fields.specs },
})
const round = (draft, fields = {}) => ({
  draft, kind: 'sample', china: true, assigneeId: draft.specs.chinaWorkAssignment?.assigneeId,
  shippedAt: earlier, url: 'order.xlsx', ...fields,
})

function counts(drafts, groups, { workflow = false, pending = new Set(), eligible = null } = {}) {
  const classified = groups.map(group => classifyChinaSampleGroup(group, workflow, eligible, pending.has(group.draft.id)))
  return chinaAssigneeSampleCounts(drafts, classified)
}

const drafts = Array.from({ length: 40 }, (_, index) => draft(`plan-${index}`, 'employee-a'))
const groups = drafts.slice(0, 28).map((item, index) => ({
  draft: item, rows: [round(item, { receivedAt: index >= 25 ? later : undefined })],
}))
groups[0].rows.push(round(drafts[0], { assigneeCheckedAt: later }))
groups[1].rows[0] = round(drafts[1], { url: null, shippedAt: null, legacyTransfer: { state: 'working', assigneeName: '담당자' } })
for (const index of [36, 37, 38]) {
  drafts[index].specs.colorSampleRounds = [color('complete', { receivedAt: later })]
  drafts[index].specs.colorSampleDone = { complete: ['red', 'blue'] }
}
drafts[39].colors = []
drafts[39].specs.colorSampleRounds = [legacyColorDone]

for (const workflow of [false, true]) {
  assert.deepEqual(counts([...drafts, drafts[0]], groups, { workflow }).get('employee-a'), { awaitingShipment: 25, incomplete: 36 })
}

const edges = [
  draft('partial-color', 'employee-b', { specs: { colorSampleRounds: [color('partial', { receivedAt: later })], colorSampleDone: { partial: ['red'] } } }),
  draft('waiting-receipt', 'employee-b', { specs: { colorSampleRounds: [color('waiting')], colorSampleDone: { waiting: ['red', 'blue'] } } }),
  draft('newer-color', 'employee-b', {
    specs: { colorSampleRounds: [color('old', { receivedAt: earlier }), color('new', { round: 2 })], colorSampleDone: { old: ['red', 'blue'] } },
  }),
  draft('old-assignee', 'employee-b'),
  draft('external', 'employee-b'),
  draft('unpublished', 'employee-b'),
  draft('late-handoff', 'employee-b'),
  draft('pending-assignment', 'employee-b'),
  draft('already-shipped', 'employee-b'),
  draft('no-assignee', null),
  draft('confirmed', 'employee-b', { status: 'confirmed' }),
  draft('dropped', 'employee-b', { status: 'dropped' }),
  draft('dated-by-receipt', 'employee-b'),
  draft('dated-by-assignment', 'employee-b'),
]
const edgeRows = [
  {}, { assigneeCheckedAt: later }, {}, { assigneeId: 'employee-a' }, { china: false },
  { shippedAt: null, assigneeId: null }, { shippedAt: later }, { managerPending: true }, { returnedAt: later }, {},
  {}, {}, { shippedAt: null, assigneeId: null, fileCheckedAt: later }, { shippedAt: null },
]
const edgeGroups = edges.map((item, index) => ({ draft: item, rows: [round(item, edgeRows[index])] }))
edgeGroups[7].rows.push(round(edges[7], { assigneeId: null }))
assert.deepEqual(counts(edges, edgeGroups).get('employee-b'), { awaitingShipment: 6, incomplete: 11 })
assert.deepEqual(counts(edges, edgeGroups, { workflow: true, pending: new Set(['pending-assignment']) }).get('employee-b'),
  { awaitingShipment: 5, incomplete: 11 })
assert.deepEqual(counts(edges, edgeGroups, { workflow: true, eligible: new Set() }).get('employee-b'), { awaitingShipment: 0, incomplete: 11 })
assert.equal(counts(edges, edgeGroups).size, 1)
assert.deepEqual(counts([edges[5]], [edgeGroups[5]]).get('employee-b'), { awaitingShipment: 0, incomplete: 1 })
for (const index of [12, 13]) {
  assert.deepEqual(counts([edges[index]], [edgeGroups[index]]).get('employee-b'), { awaitingShipment: 1, incomplete: 1 })
}
assert.equal(counts(edges.slice(10, 12), edgeGroups.slice(10, 12)).size, 0)
assert.deepEqual(counts([edges[7]], [edgeGroups[7]], { workflow: true, pending: new Set(['pending-assignment']) }).get('employee-b'),
  { awaitingShipment: 1, incomplete: 1 })
console.log('China sample assignment counts: 25/36 fixture, obligation/delivery stages, distinct drafts, existing/new workflow and exclusions passed.')
