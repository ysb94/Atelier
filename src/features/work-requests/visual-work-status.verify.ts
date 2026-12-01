import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { VisualWorkStatusPill } from './VisualWorkStatusPill'
import type { VisualCategoryStep } from './visual-category-workflow'
import type { RequestStatus } from './work-request-types'
import { VISUAL_WORK_STATUS_META, visualWorkStatusForCategory, visualWorkStatusForRequest, type VisualWorkStatus } from './visual-work-status'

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
  [{ state: 'working', version: 10, workState: 'working', revisionRequested: true }, 'revision'],
  [{ state: 'working', version: 10, workState: 'paused', revisionRequested: true }, 'paused'],
  [{ state: 'supervisor_review', version: 11 }, 'completionPending'],
  [{ state: 'requester_review', version: 12 }, 'completionPending'],
  [{ state: 'confirmed', version: 13, workState: 'paused' }, 'completed'],
]
for (const [step, status] of categories) assert.equal(visualWorkStatusForCategory(step), status)

const activeRequests: RequestStatus[] = ['requested', 'reviewing', 'accepted', 'inProgress', 'waiting',
  'completionReview', 'completionConfirm', 'cancelled', 'rejected']
for (const status of activeRequests) assert.equal(visualWorkStatusForRequest(status), 'working')
assert.equal(visualWorkStatusForRequest('completed'), 'completed')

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
