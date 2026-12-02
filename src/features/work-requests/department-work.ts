import type { RequestStatus } from './work-request-types'
import type { VisualFinalApproval } from './visual-final-approval'
import { visualWorkStatusesForRequest, type VisualCategoryStatusSnapshot, type VisualCategorySummary, type VisualWorkStatus } from './visual-work-status.ts'

export type DepartmentWork = {
  id: string; kind: 'request' | 'internal'; title: string; requesterId: string
  requesterName: string; requesterDepartment: string; assigneeIds: string[]
  assigneeNames: string[]; status: RequestStatus; createdAt: string; dueDate: string
  brandId: string; brandName: string
  visualMiddleManagerIds?: string[] | null
  cancellation?: { state: string } | null
  visualFinalApproval?: VisualFinalApproval | null
  visualCategoryReview?: { approverId?: string | null; pending: boolean } | null
  visualCategoryStates?: VisualCategoryStatusSnapshot[] | null
  visualCategorySummaries?: VisualCategorySummary[] | null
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
type LegacyDepartmentWorkStage = typeof DEPARTMENT_WORK_STAGES[number]['value']
export type DepartmentWorkStage = LegacyDepartmentWorkStage | VisualWorkStatus
export function inDepartmentWorkScope(row: Pick<DepartmentWork, 'requesterId' | 'assigneeIds' | 'visualCategorySummaries'>, scope: DepartmentWorkScope, actor: string) {
  return scope === 'team' || row.requesterId === actor || row.assigneeIds.includes(actor)
    || Boolean(row.visualCategorySummaries?.some(category => category.workerId === actor || category.middleManagerId === actor))
}
export function inDepartmentWorkStage(status: RequestStatus, stage: DepartmentWorkStage) {
  if (stage === 'all') return !['completed', 'cancelled', 'rejected'].includes(status)
  const stages: Partial<Record<Exclude<DepartmentWorkStage, 'all'>, readonly RequestStatus[]>> = {
    unconfirmed: ['requested', 'reviewing'],
    progress: ['accepted', 'inProgress', 'waiting'],
    feedback: ['completionReview'],
    completion: ['completionConfirm'],
  }
  return stages[stage]?.includes(status) ?? false
}
type VisualDepartmentWork = Pick<DepartmentWork, 'status' | 'visualCategoryStates' | 'visualCategorySummaries'>

export function visualDepartmentWorkStatuses(row: VisualDepartmentWork) {
  return visualWorkStatusesForRequest(row.status, row.visualCategorySummaries?.length ? row.visualCategorySummaries : row.visualCategoryStates)
}

export function inVisualDepartmentWorkStage(row: VisualDepartmentWork, stage: DepartmentWorkStage) {
  return stage === 'all' ? inDepartmentWorkStage(row.status, stage) : visualDepartmentWorkStatuses(row).some(status => status === stage)
}
export function needsVisualReceipt(row: Pick<DepartmentWork, 'status' | 'visualReceiptPending' | 'visualCategoryReview'>) {
  // A missing flag is possible on older servers. An explicit false takes precedence over the request status.
  return row.visualReceiptPending ?? (row.visualCategoryReview != null && row.status === 'requested')
}
type DepartmentAssignmentKey = 'assigneeIds' | 'visualMiddleManagerIds'

export function departmentWorkAssigneeFilterValues(row: DepartmentWork, assignmentKey: DepartmentAssignmentKey) {
  if (assignmentKey === 'visualMiddleManagerIds' && row.visualCategorySummaries?.length) {
    return row.visualCategorySummaries.map(category => category.middleManagerId || 'unassigned')
  }
  const assignees = row[assignmentKey]
  return assignees?.length === 0 ? ['unassigned'] : assignees ?? []
}

export function filterDepartmentWork(rows: DepartmentWork[], filters: WorkFilters, search: string, assignmentKey: DepartmentAssignmentKey = 'assigneeIds', deleted = false, stage: DepartmentWorkStage = 'all') {
  const visual = assignmentKey === 'visualMiddleManagerIds'
  function matchesStatus(row: DepartmentWork) {
    if (deleted) return row.status === 'cancelled'
    if (filters.status.length) {
      return visual && row.status !== 'rejected'
        ? visualDepartmentWorkStatuses(row).some(status => filters.status.includes(status))
        : filters.status.includes(row.status)
    }
    return visual ? inVisualDepartmentWorkStage(row, stage) : inDepartmentWorkStage(row.status, stage)
  }
  return rows.filter(row => {
    return (!search || row.title.toLocaleLowerCase().includes(search.toLocaleLowerCase()))
      && (!filters.requester.length || filters.requester.includes(row.requesterId))
      && (!filters.assignee.length || departmentWorkAssigneeFilterValues(row, assignmentKey).some(id => filters.assignee.includes(id)))
      && (!filters.brand.length || filters.brand.includes(row.brandId || 'undecided'))
      && matchesStatus(row)
  })
}
