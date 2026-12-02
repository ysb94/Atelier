import { useEffect, useState, type RefObject } from 'react'
import { useQuery, type QueryClient } from '@tanstack/react-query'
import { useWorkspaceTabActivity } from '@/components/layout/workspace-tab-activity'
import { DEFAULT_COMPANY_ID } from '@/lib/company/capabilities'
import { useAuth } from '@/lib/supabase/auth'
import { assertDraftListActor, getDraftListPhoto } from '@/lib/supabase/draft-list-photos'
import { listCompanyProductDraftSummaries } from '@/lib/supabase/product-drafts'
import type { ProductDraft } from '@/lib/types'

type PhotoDraft = Pick<ProductDraft, 'companyId' | 'id' | 'updatedAt'>

export const companyDraftSummaryKey = (companyId: string, actorId?: string) =>
  ['product-drafts', 'company', companyId, actorId] as const

export const productDraftDetailKey = (draftId: string | undefined, actorId: string | undefined, companyId: string) =>
  ['product-draft', draftId, actorId, companyId] as const

export function useCompanyDraftSummaries(companyId: string) {
  const { profile, session } = useAuth()
  const actorId = profile?.status === 'active' && profile.id === session?.user.id
    && (profile.companyId ?? DEFAULT_COMPANY_ID) === companyId ? profile.id : undefined
  return useQuery({
    queryKey: companyDraftSummaryKey(companyId, actorId),
    enabled: Boolean(actorId && companyId),
    queryFn: async ({ signal }) => {
      await assertDraftListActor(actorId!)
      const summaries = await listCompanyProductDraftSummaries(companyId, signal)
      await assertDraftListActor(actorId!)
      return summaries
    },
  })
}

const draftListPhotoKey = (draft: PhotoDraft, actorId?: string) =>
  ['draft-list-photo', draft.companyId, actorId, draft.id, draft.updatedAt] as const

export function cacheDraftListPhoto(cache: QueryClient, draft: ProductDraft, actorId: string) {
  cache.setQueryData(draftListPhotoKey(draft, actorId), draft.imageUrl)
}

export function reuseDraftListPhoto(cache: QueryClient, previous: PhotoDraft, next: PhotoDraft, actorId: string) {
  const photo = cache.getQueryData<string | null>(draftListPhotoKey(previous, actorId))
  if (photo !== undefined) cache.setQueryData(draftListPhotoKey(next, actorId), photo)
}

export function useDraftListPhoto(draft: PhotoDraft, anchor: RefObject<HTMLElement | null>) {
  const { profile, session } = useAuth()
  const active = useWorkspaceTabActivity()
  const actorId = profile?.status === 'active' && profile.id === session?.user.id
    && (profile.companyId ?? DEFAULT_COMPANY_ID) === draft.companyId
    ? profile.id : undefined
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    setVisible(false)
    const element = anchor.current
    if (!active || !actorId || !element) return
    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true)
      return
    }
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { rootMargin: '64px' })
    observer.observe(element)
    return () => observer.disconnect()
  }, [active, actorId, anchor])
  return useQuery({
    queryKey: draftListPhotoKey(draft, actorId),
    enabled: Boolean(active && visible && actorId),
    queryFn: ({ signal }) => getDraftListPhoto(draft.companyId, actorId!, draft.id, signal),
    staleTime: Infinity,
    retry: false,
  })
}
