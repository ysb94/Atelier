import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { clearWorkFilters, departmentWorkAssigneeFilterValues, filterDepartmentWork, inDepartmentWorkScope, inVisualDepartmentWorkStage, visualDepartmentWorkStatuses, type DepartmentWork } from './department-work'
import { VisualWorkStatusPill } from './VisualWorkStatusPill'
import type { VisualCategoryStep } from './visual-category-workflow'
import type { RequestStatus } from './work-request-types'
import { orderedVisualCategoryLabels, replaceVisualWorkDate, visualWorkDate, visualWorkDetail } from './visual-work-detail'
import { VISUAL_WORK_STATUS_META, VISUAL_WORK_STATUS_ORDER, visualWorkStatusForCategory, visualWorkStatusForCategoryInRequest, visualWorkStatusesForRequest, type VisualCategoryStatusSnapshot, type VisualCategorySummary, type VisualWorkStatus } from './visual-work-status'

const categories: [VisualCategoryStep | undefined, VisualWorkStatus][] = [
  [undefined, 'unconfirmed'],
  [{ state: 'assignment', version: 1 }, 'unconfirmed'],
  [{ state: 'working', version: 2 }, 'working'],
  [{ state: 'working', version: 3, workState: 'queued' }, 'queued'],
  [{ state: 'working', version: 4, workState: 'working' }, 'working'],
  [{ state: 'working', version: 5, workState: 'paused' }, 'paused'],
  [{ state: 'middle_review', version: 6 }, 'feedback'],
  [{ state: 'middle_revision', version: 7 }, 'revision'],
  [{ state: 'supervisor_revision', version: 8 }, 'revision'],
  [{ state: 'working', version: 9, roundId: 'review-return' }, 'revision'],
  [{ state: 'working', version: 10, roundId: 'review-return', workState: 'working' }, 'working'],
  [{ state: 'working', version: 10, roundId: 'review-return', revisionRequested: false }, 'working'],
  [{ state: 'working', version: 10, workState: 'queued', revisionRequested: true }, 'revision'],
  [{ state: 'working', version: 10, workState: 'working', revisionRequested: true }, 'working'],
  [{ state: 'working', version: 10, workState: 'paused', revisionRequested: true }, 'paused'],
  [{ state: 'supervisor_review', version: 11 }, 'completionPending'],
  [{ state: 'requester_review', version: 12 }, 'completionPending'],
  [{ state: 'confirmed', version: 13, workState: 'paused' }, 'completed'],
]
for (const [step, status] of categories) assert.equal(visualWorkStatusForCategory(step), status)

const activeRequests: RequestStatus[] = ['requested', 'reviewing', 'accepted', 'inProgress', 'waiting',
  'completionReview', 'completionConfirm', 'cancelled', 'rejected']
const legacyStatuses = [['unconfirmed'], ['unconfirmed'], ['queued'], ['working'], ['paused'],
  ['feedback'], ['completionPending'], [], []]
for (const [index, status] of activeRequests.entries()) {
  assert.deepEqual(visualWorkStatusesForRequest(status), legacyStatuses[index])
  assert.deepEqual(visualWorkStatusesForRequest(status, []), legacyStatuses[index])
  assert.deepEqual(visualWorkStatusesForRequest(status, null), legacyStatuses[index])
}

assert.deepEqual(VISUAL_WORK_STATUS_ORDER.map(status => VISUAL_WORK_STATUS_META[status].label),
  ['미확인', '작업 대기', '진행 중', '피드백', '수정 요청', '완료 대기', '보류', '완료'])
assert.equal(visualWorkStatusForCategory({ state: 'working', hasReviewRound: true }), 'revision')
assert.equal(visualWorkStatusForCategory({ state: 'working', hasReviewRound: true, revisionRequested: false }), 'working')
assert.equal(visualWorkStatusForCategory({ state: 'working', hasReviewRound: true, workState: 'working' }), 'working')
assert.equal(visualWorkStatusForCategory({ state: 'working', hasReviewRound: true, workState: 'queued' }), 'queued')

const mixedSteps = [
  { state: 'confirmed' }, { state: 'middle_review' }, { state: 'working', workState: 'queued' },
  { state: 'middle_review' }, { state: 'supervisor_review' }, { state: 'requester_review' },
] as const satisfies readonly VisualCategoryStatusSnapshot[]
assert.deepEqual(visualWorkStatusesForRequest('inProgress', mixedSteps), ['queued', 'feedback', 'completionPending'])
assert.deepEqual(visualWorkStatusesForRequest('inProgress', [{ state: 'confirmed' }]), ['working'])
assert.deepEqual(visualWorkStatusesForRequest('completed', mixedSteps), ['completed'])
assert.deepEqual(visualWorkStatusesForRequest('cancelled', mixedSteps), [])
assert.deepEqual(visualWorkStatusesForRequest('rejected', mixedSteps), [])

function row(id: string, status: RequestStatus, visualCategoryStates?: VisualCategoryStatusSnapshot[]): DepartmentWork {
  return { id, kind: 'request', title: id, status, requesterId: 'actor', requesterName: '직원', requesterDepartment: 'Visual',
    assigneeIds: [], assigneeNames: [], createdAt: '', dueDate: '', brandId: '', brandName: '',
    visualCategoryStates, visualMiddleManagerIds: [] }
}
const rows = [
  row('mixed', 'inProgress', [...mixedSteps]), row('legacy', 'accepted'),
  row('done', 'completed', [{ state: 'confirmed' }]), row('deleted', 'cancelled'), row('returned', 'rejected'),
]
const visualFilter = (status: string[] = [], stage: Parameters<typeof inVisualDepartmentWorkStage>[1] = 'all', deleted = false) =>
  filterDepartmentWork(rows, { ...clearWorkFilters(), status }, '', 'visualMiddleManagerIds', deleted, stage).map(row => row.id)
assert.deepEqual(visualFilter(), ['mixed', 'legacy'])
assert.deepEqual(visualFilter(['queued', 'feedback']), ['mixed', 'legacy'])
assert.deepEqual(visualFilter(['completed']), ['done'])
assert.deepEqual(visualFilter(['completionPending', 'completed']), ['mixed', 'done'])
assert.deepEqual(visualFilter(['rejected']), ['returned'])
assert.deepEqual(visualFilter([], 'feedback'), ['mixed'])
assert.deepEqual(visualFilter([], 'completed'), ['done'])
assert.deepEqual(visualFilter([], 'all', true), ['deleted'])
assert.equal(rows.filter(row => inVisualDepartmentWorkStage(row, 'queued')).length, 2)
assert.equal(rows.filter(row => inVisualDepartmentWorkStage(row, 'feedback')).length, 1)
assert.equal(rows.filter(row => inVisualDepartmentWorkStage(row, 'completed')).length, 1)

const summary = {
  ...row('new-summary', 'inProgress', [{ state: 'supervisor_review' }]),
  status: 'inProgress' as const,
  visualCategorySummaries: [
    { categoryId: 'video', categoryLabel: '저장 영상', state: 'confirmed', workerId: 'worker' },
    { categoryId: 'banner', categoryFallbackLabel: '이전 배너', state: 'working', workState: 'queued', middleManagerId: 'middle' },
    { categoryId: 'older', categoryFallbackLabel: '이전' },
  ] satisfies VisualCategorySummary[],
}
assert.deepEqual(visualDepartmentWorkStatuses(summary), ['queued', 'working'])
assert.deepEqual(visualDepartmentWorkStatuses({ ...summary, visualCategorySummaries: [] }), ['completionPending'])
assert.equal(visualWorkStatusForCategoryInRequest(summary.status, summary.visualCategorySummaries[0]), 'completed')
assert.equal(visualWorkStatusForCategoryInRequest(summary.status, summary.visualCategorySummaries[2]), 'working')
assert.equal(inVisualDepartmentWorkStage(summary, 'completed'), false)
assert.equal(inVisualDepartmentWorkStage({ ...summary, status: 'completed' }, 'completed'), true)
assert.equal(inDepartmentWorkScope(summary, 'mine', 'worker'), true)
assert.equal(inDepartmentWorkScope(summary, 'mine', 'middle'), true)
assert.deepEqual(departmentWorkAssigneeFilterValues(summary, 'visualMiddleManagerIds'), ['unassigned', 'middle', 'unassigned'])
for (const assignee of ['unassigned', 'middle']) {
  assert.deepEqual(filterDepartmentWork([summary], { ...clearWorkFilters(), assignee: [assignee] }, '', 'visualMiddleManagerIds'), [summary])
}

const configured = [{ id: 'banner', label: '현재 배너' }, { id: 'video', label: '현재 영상' }]
const boardCategories = orderedVisualCategoryLabels(
  summary.visualCategorySummaries.map(category => ({
    id: category.categoryId, savedLabel: category.categoryLabel, fallbackLabel: category.categoryFallbackLabel,
  })),
  configured,
)
const detail = visualWorkDetail({
  values: {
    title: '', requester: '', requesterPosition: '', dueDate: '', referenceFiles: [],
    blocks: [
      { id: 'visual-request-section:video', type: 'text', text: '영상 예전 본문 요청' },
      { id: 'visual-request-section:banner', type: 'text', text: '이전 배너 작업 요청' },
      { id: 'visual-request-section:older', type: 'text', text: '이전 작업 요청' },
    ],
    visualRequest: { categories: [{ id: 'video', label: '저장 영상', fields: {} }] },
  },
  visualCategoryWorkflow: { categories: {
    'z-workflow': { state: 'assignment', version: 1 },
    'a-workflow': { state: 'assignment', version: 1 },
  } },
}, configured)
assert.deepEqual(detail.sections.slice(0, 3).map(({ id, label }) => [id, label]), boardCategories.map(({ id, label }) => [id, label]))
assert.deepEqual(boardCategories.map(({ id }) => id), ['video', 'banner', 'older'])
assert.deepEqual(detail.sections.map(({ id }) => id), ['video', 'banner', 'older', 'a-workflow', 'z-workflow'])
assert.equal(detail.sections[2].title, '이전 작업 요청')
assert.deepEqual(orderedVisualCategoryLabels([{ id: 'unused-a' }, { id: 'unused-b' }], configured).map(category => category.displayLabel),
  ['이전 분류 (1)', '이전 분류 (2)'])

const midnightSeoul = { isoDate: '2026-12-03', shortDate: '12/03', fullDate: '2026.12.03', time: '00:30' }
assert.deepEqual(visualWorkDate('2026-12-02T15:30:00Z'), midnightSeoul)
assert.deepEqual(visualWorkDate('2026-12-03T00:30:00+09:00'), midnightSeoul)
assert.deepEqual(visualWorkDate('2026-12-03T00:30:00'), midnightSeoul)
assert.deepEqual(visualWorkDate('2026-12-03'), { ...midnightSeoul, time: '' })
assert.equal(visualWorkDate('2026-02-30'), null)
assert.equal(replaceVisualWorkDate('2026-12-02T15:30:00.4Z', '2026-12-04'), '2026-12-03T15:30:00.4Z')
assert.equal(replaceVisualWorkDate('2026-12-02T15:30:00.4Z', '2026-12-03'), '2026-12-02T15:30:00.4Z')
assert.equal(replaceVisualWorkDate('2026-12-03', '2026-12-04'), '2026-12-04')

for (const status of Object.keys(VISUAL_WORK_STATUS_META) as VisualWorkStatus[]) {
  const markup = renderToStaticMarkup(createElement(VisualWorkStatusPill, { status }))
  const { label, description } = VISUAL_WORK_STATUS_META[status]
  assert.ok(markup.includes('rounded-full'))
  assert.ok(markup.includes('h-7 w-[5.875rem]'))
  assert.ok(markup.includes('justify-center'))
  assert.ok(markup.includes('background-color:light-dark('))
  assert.ok(markup.includes(`>${label}</span>`))
  assert.ok(markup.includes(`title="${description}"`))
}

console.log('Visual work status: category, request and shared pill rendering passed.')
