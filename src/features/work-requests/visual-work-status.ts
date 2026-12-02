import type { VisualCategoryStep } from './visual-category-workflow'
import type { RequestStatus } from './work-request-types'

export type VisualWorkStatus = 'unconfirmed' | 'queued' | 'working' | 'feedback' | 'revision' | 'completionPending' | 'paused' | 'completed'

export const VISUAL_WORK_STATUS_META = {
  unconfirmed: { label: '미확인', description: '담당자 미지정 (각 관리자 확인 필요)' },
  queued: { label: '작업 대기', description: '담당자 지정 후 작업 대기 중' },
  working: { label: '진행 중', description: '담당자가 작업 중' },
  feedback: { label: '피드백', description: '관리자에게 검수 요청' },
  revision: { label: '수정 요청', description: '검수 후 수정 필요' },
  completionPending: { label: '완료 대기', description: '총괄 검수 대기' },
  paused: { label: '보류', description: '작업 일시 중단' },
  completed: { label: '완료', description: '최종 완료' },
} as const satisfies Record<VisualWorkStatus, { label: string; description: string }>

export const VISUAL_WORK_STATUS_ORDER = Object.keys(VISUAL_WORK_STATUS_META) as VisualWorkStatus[]

export type VisualCategoryStatusSnapshot = Pick<VisualCategoryStep, 'state' | 'workState' | 'revisionRequested'> & {
  hasReviewRound?: boolean
}

type VisualCategoryStatusInput = Omit<VisualCategoryStatusSnapshot, 'state'> & {
  state?: VisualCategoryStatusSnapshot['state'] | null
  roundId?: string
}

export type VisualCategorySummary = Omit<VisualCategoryStatusInput, 'roundId'> & {
  categoryId: string
  categoryLabel?: string | null
  categoryFallbackLabel?: string | null
  workerId?: string | null
  middleManagerId?: string | null
}

const CATEGORY_STATUS = {
  assignment: 'unconfirmed',
  middle_review: 'feedback',
  supervisor_review: 'completionPending',
  requester_review: 'completionPending',
  supervisor_revision: 'revision',
  middle_revision: 'revision',
  confirmed: 'completed',
} as const satisfies Record<Exclude<VisualCategoryStep['state'], 'working'>, VisualWorkStatus>

export function visualWorkStatusForCategory(step?: VisualCategoryStatusInput): VisualWorkStatus {
  if (!step?.state) return 'unconfirmed'
  if (step.state !== 'working') return CATEGORY_STATUS[step.state]
  if (step.workState === 'working' || step.workState === 'paused') return step.workState
  if (step.workState === 'queued') return step.revisionRequested ? 'revision' : 'queued'
  // Existing review returns move the category back to working and retain the review round ID.
  return (step.revisionRequested ?? Boolean(step.roundId || step.hasReviewRound)) ? 'revision' : 'working'
}

const LEGACY_REQUEST_STATUS = {
  requested: 'unconfirmed',
  reviewing: 'unconfirmed',
  accepted: 'queued',
  inProgress: 'working',
  waiting: 'paused',
  completionReview: 'feedback',
  completionConfirm: 'completionPending',
  completed: 'completed',
} as const satisfies Record<Exclude<RequestStatus, 'cancelled' | 'rejected'>, VisualWorkStatus>

export function visualWorkStatusForRequest(status: keyof typeof LEGACY_REQUEST_STATUS): VisualWorkStatus {
  return LEGACY_REQUEST_STATUS[status]
}

export function visualWorkStatusForCategoryInRequest(status: keyof typeof LEGACY_REQUEST_STATUS, step?: VisualCategoryStatusInput) {
  return step?.state ? visualWorkStatusForCategory(step) : visualWorkStatusForRequest(status)
}

export function visualWorkStatusesForRequest(
  status: RequestStatus,
  steps?: readonly VisualCategoryStatusInput[] | null,
): VisualWorkStatus[] {
  if (status === 'cancelled' || status === 'rejected') return []
  if (status === 'completed') return ['completed']
  const categoryStatuses = new Set(steps?.map(step => visualWorkStatusForCategoryInRequest(status, step)))
  categoryStatuses.delete('completed')
  return categoryStatuses.size
    ? VISUAL_WORK_STATUS_ORDER.filter(item => categoryStatuses.has(item))
    : [visualWorkStatusForRequest(status)]
}
