import { getSupabase } from './client'
import { getProductDraftById } from './product-drafts'
import type { ProductDraft } from '../types'
import { diagnosticQuery } from './diagnostic-query'
import type { DiagnosticContext } from '@/lib/diagnostics/workflow-trace'

export function isChinaWorkRevisionConflict(error: unknown) {
  const details = error instanceof Error ? error.cause ?? error : error
  if (!details || typeof details !== 'object' || !('code' in details)) return false
  return details.code === 'PT409' || (details.code === '40001' && 'message' in details
    && details.message === '다른 직원이 수정했습니다. 다시 조회해 주세요.')
}

export async function applyChinaWorkOrder(draft: Pick<ProductDraft, 'id' | 'updatedAt'>, orderId: string, kind: 'sample' | 'color', action: 'assign' | 'check' | 'ship' | 'handoff' | 'confirm', assigneeId: string | null = null, context?: DiagnosticContext) {
  await diagnosticQuery<void>('app', 'china_work_order_save', getSupabase().rpc('apply_china_work_order', {
    p_draft: draft.id, p_order: orderId, p_kind: kind, p_action: action, p_assignee: assigneeId, p_revision: draft.updatedAt,
  }), context)
  const updated = await getProductDraftById(draft.id)
  if (!updated) throw new Error('저장한 지시서를 다시 조회하지 못했습니다.')
  return updated
}
