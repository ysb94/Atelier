import type { VisualCategoryStep } from './visual-category-workflow'
import type { RequestStatus } from './work-request-types'

export type VisualWorkStatus = 'unconfirmed' | 'queued' | 'working' | 'feedback' | 'revision' | 'completionPending' | 'paused' | 'completed'

export const VISUAL_WORK_STATUS_META = {
  unconfirmed: { label: '미확인', description: '담당자 미지정 (각 관리자 확인 필요)' },
  queued: { label: '작업 대기', description: '담당자 지정 후 작업 대기 중' },
  working: { label: '진행 중', description: '담당자가 작업 중' },
  feedback: { label: '피드백', description: '관리자에게 검수 요청' },
  revision: { label: '수정 요청', description: '검수 후 수정 필요' },
  completionPending: { label: '완료 대기', description: '팀장 확인 대기' },
  paused: { label: '보류', description: '작업 일시 중단' },
  completed: { label: '완료', description: '최종 완료' },
} as const satisfies Record<VisualWorkStatus, { label: string; description: string }>

const CATEGORY_STATUS = {
  assignment: 'unconfirmed',
  middle_review: 'feedback',
  supervisor_review: 'completionPending',
  requester_review: 'completionPending',
  supervisor_revision: 'revision',
  middle_revision: 'revision',
  confirmed: 'completed',
} as const satisfies Record<Exclude<VisualCategoryStep['state'], 'working'>, VisualWorkStatus>

export function visualWorkStatusForCategory(step?: VisualCategoryStep): VisualWorkStatus {
  if (!step) return 'unconfirmed'
  if (step.state !== 'working') return CATEGORY_STATUS[step.state]
  if (step.workState === 'paused') return 'paused'
  if (step.revisionRequested) return 'revision'
  // Existing review returns move the category back to working and retain the review round ID.
  return step.workState ?? (step.revisionRequested === undefined && step.roundId ? 'revision' : 'working')
}

export function visualWorkStatusForRequest(status: RequestStatus): VisualWorkStatus {
  return status === 'completed' ? 'completed' : 'working'
}
