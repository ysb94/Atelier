import type { ChinaSampleRoundState, WorkOrderGroup, WorkOrderRow } from './work-order-types'

export type ChinaSampleView = 'all' | 'active' | 'unassigned'

export function chinaSampleRoundClosed(row: Pick<WorkOrderRow, 'shipped' | 'returnedAt' | 'receivedAt' | 'passed' | 'legacyTransfer'>) {
  return Boolean(row.shipped || row.returnedAt || row.receivedAt || row.passed || row.legacyTransfer?.state === 'received')
}

export function legacyChinaRoundHandedOff(row: WorkOrderRow, assignedAt: string | null | undefined) {
  const assigned = Date.parse(assignedAt ?? '')
  const registered = Date.parse(row.shippedAt ?? '')
  return !Number.isNaN(assigned) && (Number.isNaN(registered) || registered <= assigned)
}

function chinaSampleRoundState(row: WorkOrderRow, sampleWorkflow: boolean, eligible: ReadonlySet<string> | null): ChinaSampleRoundState {
  if (row.receivedAt || row.legacyTransfer?.state === 'received' || (row.kind === 'color' && row.legacyTransfer && row.passed)) return 'received'
  if (row.shipped || row.returnedAt) return 'inTransit'
  if (row.passed || !row.china || (row.url ? sampleWorkflow && !row.shippedAt : row.legacyTransfer?.state !== 'working')
    || row.draft.status === 'confirmed') return 'history'
  const assignment = row.draft.specs.chinaWorkAssignment
  const matchesAssignment = sampleWorkflow ? row.assigneeId === assignment?.assigneeId : legacyChinaRoundHandedOff(row, assignment?.assignedAt)
  const assignee = row.legacyTransfer?.state === 'working' ? row.assigneeId : matchesAssignment ? assignment?.assigneeId : null
  if (!assignee || (eligible && !eligible.has(assignee))) return 'unassigned'
  return row.assigneeCheckedAt ? 'working' : 'waiting'
}

export const chinaSampleRoundLabels: Record<ChinaSampleRoundState, string> = {
  unassigned: '담당자 배정 대기', waiting: '파일 받기 대기', working: '작업 중',
  inTransit: '본사로 이동 중', received: '본사 수령 완료', history: '이전 기록',
}

export function chinaSampleRoundLabel(row: WorkOrderRow) {
  return row.overviewState === 'waiting' && !row.url && row.legacyTransfer?.state === 'working'
    ? '기존 지시서 확인 대기' : chinaSampleRoundLabels[row.overviewState ?? 'history']
}

function isInProgress(row: WorkOrderRow) {
  return row.overviewState === 'waiting' || row.overviewState === 'working'
}

export function classifyChinaSampleGroup(group: WorkOrderGroup, sampleWorkflow: boolean, eligible: ReadonlySet<string> | null, serverPending: boolean): WorkOrderGroup {
  let rows = group.rows.map(row => ({ ...row, overviewState: chinaSampleRoundState(row, sampleWorkflow, eligible) }))
  if (sampleWorkflow && serverPending && !rows.some(row => !row.legacyTransfer && row.overviewState === 'unassigned')) {
    const open = rows.filter(row => !row.legacyTransfer && isInProgress(row))
    // The server reports pending by draft. Open rounds in managerPendingRounds are known to be assigned.
    const unknown = open.filter(row => !row.managerPending)
    const legacyCandidates = unknown.filter(row => !legacyChinaRoundHandedOff(row, group.draft.specs.chinaWorkAssignment?.assignedAt))
    const pending = new Set(legacyCandidates.length ? legacyCandidates : unknown.length ? unknown : open)
    rows = rows.map(row => pending.has(row) ? { ...row, overviewState: 'unassigned' } : row)
  }
  const inProgressAssigneeId = rows.some(row => !row.legacyTransfer && isInProgress(row)) ? group.draft.specs.chinaWorkAssignment?.assigneeId : undefined
  return { ...group, rows, inProgressAssigneeId }
}

export function chinaSampleOverview(groups: readonly WorkOrderGroup[], view: ChinaSampleView): WorkOrderGroup[] {
  const unassigned: WorkOrderGroup[] = []
  const active: WorkOrderGroup[] = []
  const history: WorkOrderGroup[] = []
  for (const group of groups) {
    const { rows } = group
    const inProgress = rows.filter(isInProgress)
    if (view === 'unassigned') {
      const displayed = rows.filter(row => row.overviewState === 'unassigned')
      if (displayed.length) unassigned.push({ ...group, rows: displayed })
    } else if (view === 'active') {
      if (inProgress.length) active.push({ ...group, rows: inProgress })
    } else if (rows.some(row => row.overviewState === 'unassigned')) {
      unassigned.push(group)
    } else if (inProgress.length) {
      active.push(group)
    } else {
      history.push(group)
    }
  }
  return [...unassigned, ...active, ...history]
}
