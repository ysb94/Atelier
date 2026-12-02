import { isColorSampleComplete, resolveColorSampleRounds } from '@/lib/drafts/draft-flow'
import type { ProductDraftSummary } from '@/lib/supabase/product-drafts'
import type { WorkOrderGroup } from './work-order-types'

type SampleCounts = { awaitingShipment: number; incomplete: number }

export function chinaAssigneeSampleCounts(
  drafts: readonly ProductDraftSummary[],
  groups: readonly WorkOrderGroup[],
) {
  const counts = new Map<string, SampleCounts>()
  const seen = new Set<string>()
  const groupsByDraft = new Map(groups.map(group => [group.draft.id, group]))
  for (const draft of drafts) {
    if (seen.has(draft.id)) continue
    seen.add(draft.id)
    const assigneeId = draft.specs.chinaWorkAssignment?.assigneeId
    if (!assigneeId || draft.status !== 'open') continue
    const latestColor = resolveColorSampleRounds(draft).at(-1)
    if (latestColor && isColorSampleComplete(latestColor, draft.colors, draft.specs.colorSampleDone?.[latestColor.id])) continue

    const count = counts.get(assigneeId) ?? { awaitingShipment: 0, incomplete: 0 }
    count.incomplete++
    if (groupsByDraft.get(draft.id)?.rows.some(row => {
      if (!row.china || (row.overviewState !== 'waiting' && row.overviewState !== 'working')) return false
      if (row.assigneeId === assigneeId) return true
      // A date-less compatibility upload with no receipt or direct assignee is still a draft.
      return !row.legacyTransfer && !row.assigneeId && Boolean(row.shippedAt || row.fileCheckedAt || row.assigneeCheckedAt)
    })) count.awaitingShipment++
    counts.set(assigneeId, count)
  }
  return counts
}
