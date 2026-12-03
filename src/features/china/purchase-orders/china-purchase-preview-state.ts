import { useCallback } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'

export const purchasePreviewDate = '2026-12-02'

type PurchasePreviewState = Pick<typeof import('./china-purchase-preview'), 'purchasePreviewData' | 'purchasePreviewUnreadFolderIds'>

export function useChinaPurchasePreviewState(companyId: string | undefined, accountId: string | undefined, enabled: boolean) {
  const client = useQueryClient()
  const scopeEnabled = Boolean(enabled && companyId && accountId)
  const query = useQuery({
    queryKey: ['china-purchase-preview', companyId, accountId],
    queryFn: async (): Promise<PurchasePreviewState> => {
      const { purchasePreviewData, purchasePreviewUnreadFolderIds } = await import('./china-purchase-preview')
      return { purchasePreviewData, purchasePreviewUnreadFolderIds }
    },
    enabled: scopeEnabled,
    staleTime: Infinity,
    gcTime: Infinity,
    retry: false,
  })
  const update = useCallback((change: (current: PurchasePreviewState) => PurchasePreviewState) => {
    if (!scopeEnabled) return
    client.setQueryData<PurchasePreviewState>(['china-purchase-preview', companyId, accountId], current => current && change(current))
  }, [accountId, client, companyId, scopeEnabled])

  return { data: scopeEnabled ? query.data : undefined, isError: scopeEnabled && query.isError, update }
}
