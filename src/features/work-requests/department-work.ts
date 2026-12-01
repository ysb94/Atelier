import type { RequestStatus } from './work-request-types'
import type { VisualFinalApproval } from './visual-final-approval'

export type DepartmentWork = {
  id: string; kind: 'request' | 'internal'; title: string; requesterId: string
  requesterName: string; requesterDepartment: string; assigneeIds: string[]
  assigneeNames: string[]; status: RequestStatus; createdAt: string; dueDate: string
  brandId: string; brandName: string
  visualMiddleManagerIds?: string[] | null
  cancellation?: { state: string } | null
  visualFinalApproval?: VisualFinalApproval | null
  visualCategoryReview?: { approverId?: string | null; pending: boolean } | null
  visualReceiptPending?: boolean | null
}
export type WorkFilters = { requester: string[]; assignee: string[]; status: string[]; brand: string[] }
export const clearWorkFilters = (): WorkFilters => ({ requester: [], assignee: [], status: [], brand: [] })
export type DepartmentWorkScope = 'mine' | 'team'
export const DEPARTMENT_WORK_STAGES = [
  { value: 'all', label: '전체' },
  { value: 'unconfirmed', label: '미확인' },
  { value: 'progress', label: '진행 중' },
  { value: 'feedback', label: '피드백' },
  { value: 'completion', label: '완료 대기' },
] as const
export type DepartmentWorkStage = typeof DEPARTMENT_WORK_STAGES[number]['value']
export function inDepartmentWorkScope(row: Pick<DepartmentWork, 'requesterId' | 'assigneeIds'>, scope: DepartmentWorkScope, actor: string) {
  return scope === 'team' || row.requesterId === actor || row.assigneeIds.includes(actor)
}
export function inDepartmentWorkStage(status: RequestStatus, stage: DepartmentWorkStage) {
  if (stage === 'all') return !['completed', 'cancelled', 'rejected'].includes(status)
  const stages: Record<Exclude<DepartmentWorkStage, 'all'>, readonly RequestStatus[]> = {
    unconfirmed: ['requested', 'reviewing'],
    progress: ['accepted', 'inProgress', 'waiting'],
    feedback: ['completionReview'],
    completion: ['completionConfirm'],
  }
  return stages[stage].includes(status)
}
export function needsVisualReceipt(row: Pick<DepartmentWork, 'status' | 'visualReceiptPending' | 'visualCategoryReview'>) {
  // The first version of the workflow summary omitted receipt state. A new workflow stays requested until receipt.
  return row.visualReceiptPending ?? (row.visualCategoryReview != null && row.status === 'requested')
}
export function filterDepartmentWork(rows: DepartmentWork[], filters: WorkFilters, search: string, assignmentKey: 'assigneeIds' | 'visualMiddleManagerIds' = 'assigneeIds', deleted = false) {
  return rows.filter(row => {
    const assignees = row[assignmentKey]
    return (!search || row.title.toLocaleLowerCase().includes(search.toLocaleLowerCase()))
      && (!filters.requester.length || filters.requester.includes(row.requesterId))
      && (!filters.assignee.length || (assignees != null && (assignees.length ? assignees.some(id => filters.assignee.includes(id)) : filters.assignee.includes('unassigned'))))
      && (!filters.brand.length || filters.brand.includes(row.brandId || 'undecided'))
      && (deleted ? row.status === 'cancelled' : filters.status.length ? filters.status.includes(row.status) : !['completed', 'cancelled', 'rejected'].includes(row.status))
  })
}
