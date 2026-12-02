import type { DraftLegacySampleTransfer } from '@/lib/types'
import type { ProductDraftSummary } from '@/lib/supabase/product-drafts'
import type { AssignedChinaOrder, ChinaSampleRoundKey } from '@/lib/supabase/china-assigned-work-orders'

export type ChinaSampleRoundState = 'unassigned' | 'waiting' | 'working' | 'inTransit' | 'received' | 'history'
export type ChinaLegacySampleTransfer = DraftLegacySampleTransfer
export type ChinaAssignedSampleOrder = AssignedChinaOrder & { legacyTransfer?: ChinaLegacySampleTransfer; passed?: boolean }

export function chinaSampleRoundKey({ draftId, orderId, kind }: ChinaSampleRoundKey) {
  return `${draftId}:${kind}:${orderId}`
}

export type WorkOrderRow = {
  draft: ProductDraftSummary
  rowId: string
  kind: 'sample' | 'color'
  sampleStage?: 'numbered' | 'final'
  stageLabel: string
  url: string | null
  legacyTransfer?: ChinaLegacySampleTransfer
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

export type WorkOrderGroup = { draft: ProductDraftSummary; rows: WorkOrderRow[]; inProgressAssigneeId?: string }
