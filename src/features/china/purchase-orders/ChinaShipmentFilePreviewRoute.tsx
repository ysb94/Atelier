import { useQuery } from '@tanstack/react-query'
import { Navigate, useLocation } from 'react-router-dom'
import { useWorkspaceTabActivity } from '@/components/layout/workspace-tab-activity'
import { usePagePreview } from '@/lib/company/page-preview-context'
import { sharedReadPolicy } from '@/lib/query/shared-read-policy'
import { useAuth } from '@/lib/supabase/auth'
import { getMyChinaWorkOrders } from '@/lib/supabase/china-assigned-work-orders'
import { CHINA_WORK_ORDERS_PATH, chinaShipmentPreviewDetails } from '@/lib/workspace/china-shipment-preview-navigation'
import { CHINA_PURCHASE_PREVIEW_AVAILABLE } from './china-purchase-model'
import { useChinaPurchasePreviewState } from './china-purchase-preview-state'
import { ChinaShipmentFilePreview } from './ChinaShipmentFilePreview'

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

  if (!CHINA_PURCHASE_PREVIEW_AVAILABLE || !details) return <Navigate to={CHINA_WORK_ORDERS_PATH} replace />
  if (canView) {
    if (purchasePreview.isError) return <p role="alert">예시 발주서를 불러오지 못했습니다.</p>
    if (!purchasePreview.data) return <p role="status">예시 발주서를 불러오는 중입니다.</p>
    return <ChinaShipmentFilePreview key={JSON.stringify([profile?.companyId, accountId, details.fileId])} shipmentRegion={details.shipmentRegion}
      shippedOn={details.shippedOn} createdOn={details.createdOn} data={purchasePreview.data.purchasePreviewData} />
  }
  if (eligible && (existingScreen.isError || screen.isError)) return <p role="alert">중국 업무 접근을 확인하지 못했습니다.</p>
  if (eligible && !role && screen.isPending) return <p role="status">중국 업무 접근을 확인하는 중입니다.</p>
  return <p role="status">중국 업무를 볼 수 있는 계정이 아닙니다.</p>
}
