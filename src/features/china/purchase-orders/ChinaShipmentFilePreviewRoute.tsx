import { useQuery } from '@tanstack/react-query'
import { Navigate, useLocation } from 'react-router-dom'
import { useWorkspaceTabActivity } from '@/components/layout/workspace-tab-activity'
import { usePagePreview } from '@/lib/company/page-preview-context'
import { sharedReadPolicy } from '@/lib/query/shared-read-policy'
import { useAuth } from '@/lib/supabase/auth'
import { getMyChinaWorkOrders } from '@/lib/supabase/china-assigned-work-orders'
import { CHINA_WORK_ORDERS_PATH, chinaShipmentPreviewBrowserIdentity, chinaShipmentPreviewDetails } from '@/lib/workspace/china-shipment-preview-navigation'
import { Button } from '@/components/ui/button'
import { outboundFactoryDirectoryKey, readOutboundFactories } from './china-outbound-local-factories'
import { outboundLocalImportKey } from './china-outbound-local-import'
import { CHINA_PURCHASE_PREVIEW_AVAILABLE } from './china-purchase-model'
import { useChinaPurchasePreviewState } from './china-purchase-preview-state'
import { ChinaShipmentFilePreview } from './ChinaShipmentFilePreview'
import { createShipmentDocument, type ShipmentStorageScope } from './china-shipment-documents'
import { getShipmentDocument } from './china-shipment-document-storage'

export function ChinaShipmentFilePreviewRoute() {
  const { pathname, search } = useLocation()
  const { profile, session } = useAuth()
  const accountId = session?.user.id
  const active = useWorkspaceTabActivity()
  const preview = usePagePreview()
  const details = chinaShipmentPreviewDetails(pathname, search)
  const eligible = CHINA_PURCHASE_PREVIEW_AVAILABLE && Boolean(details && accountId && profile?.companyId && profile.id === accountId
    && profile.status === 'active' && !preview?.active)
  const existingScreen = useQuery({
    queryKey: ['china-work-screen', accountId],
    queryFn: getMyChinaWorkOrders,
    enabled: false,
  })
  const screen = useQuery({
    ...sharedReadPolicy,
    queryKey: ['china-shipment-preview-access', profile?.companyId, accountId],
    queryFn: getMyChinaWorkOrders,
    select: data => data.role,
    enabled: eligible && active && !existingScreen.data && !existingScreen.isError,
  })

  const role = existingScreen.data?.role ?? screen.data
  const canView = eligible && !existingScreen.isError && !screen.isError && (role === 'manager' || role === 'worker')
  const purchasePreview = useChinaPurchasePreviewState(profile?.companyId ?? undefined, accountId, canView)
  const companyId = profile?.companyId ?? ''
  const scope: ShipmentStorageScope | undefined = canView && accountId && companyId ? { companyId, accountId } : undefined
  const savedDocument = useQuery({
    queryKey: ['china-shipment-document', companyId, accountId, details?.fileId],
    enabled: Boolean(active && scope && details && purchasePreview.data),
    gcTime: 0,
    staleTime: Infinity,
    retry: false,
    queryFn: async () => {
      if (!scope || !details) throw new Error('납품서를 열 수 없습니다.')
      return await getShipmentDocument(scope, details.fileId) ?? createShipmentDocument(details)
    },
  })

  if (!CHINA_PURCHASE_PREVIEW_AVAILABLE || !details) return <Navigate to={CHINA_WORK_ORDERS_PATH} replace />
  if (scope) {
    if (purchasePreview.isError) return <p role="alert">예시 발주서를 불러오지 못했습니다.</p>
    if (!purchasePreview.data) return <p role="status">예시 발주서를 불러오는 중입니다.</p>
    if (savedDocument.isError) return <div className="flex items-center gap-2">
      <p role="alert">저장된 납품서를 불러오지 못했습니다.</p>
      <Button type="button" variant="outline" size="sm" onClick={() => void savedDocument.refetch()} disabled={savedDocument.isFetching}>다시 조회</Button>
    </div>
    const shipment = savedDocument.data
    if (!shipment) return <p role="status">납품서를 불러오는 중입니다.</p>
    const localIdentity = import.meta.env.DEV ? outboundLocalImportKey(window.location.hostname, companyId, scope.accountId) : undefined
    const identity = chinaShipmentPreviewBrowserIdentity(companyId, scope.accountId, localIdentity)
    const factories = readOutboundFactories(identity ? outboundFactoryDirectoryKey(identity) : undefined)
    return <ChinaShipmentFilePreview key={JSON.stringify([companyId, accountId, details.fileId])} shipmentRegion={shipment.shipmentRegion}
      shippedOn={shipment.shippedOn} createdOn={shipment.createdOn} data={purchasePreview.data.purchasePreviewData}
      document={shipment} storageScope={scope} factories={factories} />
  }
  if (eligible && (existingScreen.isError || screen.isError)) return <p role="alert">중국 업무 접근을 확인하지 못했습니다.</p>
  if (eligible && !role && screen.isPending) return <p role="status">중국 업무 접근을 확인하는 중입니다.</p>
  return <p role="status">중국 업무를 볼 수 있는 계정이 아닙니다.</p>
}
