import type { ProductDraft } from '@/lib/types'
import type { ChinaSampleRoundKey } from '@/lib/supabase/china-assigned-work-orders'

export type ChinaSampleRoundState = 'unassigned' | 'waiting' | 'working' | 'inTransit' | 'received' | 'history'

export function chinaSampleRoundKey({ draftId, orderId, kind }: ChinaSampleRoundKey) {
  return `${draftId}:${kind}:${orderId}`
}

export type WorkOrderRow = {
  draft: ProductDraft
  rowId: string
  kind: 'sample' | 'color'
  sampleStage?: 'numbered' | 'final'
  stageLabel: string
  url: string | null
  fileName: string
  shipped: boolean
  shippedAt: string | null
  returnedAt: string | null
  receivedAt: string | null
  passed: boolean
  failReason: string
  focusReason: string
  colorName: string
  sortRound: number
  assigneeId: string | null
  assigneeName: string
  fileCheckedAt: string | null
  assigneeCheckedAt: string | null
  china: boolean
  managerPending?: boolean
  initialReceipt?: boolean
  overviewState?: ChinaSampleRoundState
}

export type WorkOrderGroup = { draft: ProductDraft; rows: WorkOrderRow[]; inProgressAssigneeId?: string }
