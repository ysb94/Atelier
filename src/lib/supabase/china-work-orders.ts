import { getSupabase } from './client'
import { getProductDraftById } from './product-drafts'
import type { ProductDraft } from '../types'
import { diagnosticQuery } from './diagnostic-query'
import type { DiagnosticContext } from '@/lib/diagnostics/workflow-trace'

export async function applyChinaWorkOrder(draft: ProductDraft, orderId: string, kind: 'sample' | 'color', action: 'assign' | 'check' | 'ship' | 'handoff' | 'confirm', assigneeId: string | null = null, context?: DiagnosticContext) {
  await diagnosticQuery<void>('app', 'china_work_order_save', getSupabase().rpc('apply_china_work_order', {
    p_draft: draft.id, p_order: orderId, p_kind: kind, p_action: action, p_assignee: assigneeId, p_revision: draft.updatedAt,
  }), context)
  const updated = await getProductDraftById(draft.id)
  if (!updated) throw new Error('저장한 지시서를 다시 조회하지 못했습니다.')
  return updated
}
