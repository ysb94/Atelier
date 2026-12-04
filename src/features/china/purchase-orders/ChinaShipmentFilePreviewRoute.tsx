import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Navigate, useLocation } from 'react-router-dom'
import { useWorkspaceTabActivity } from '@/components/layout/workspace-tab-activity'
import { usePagePreview } from '@/lib/company/page-preview-context'
import { useRenderWatch } from '@/lib/diagnostics'
import { sharedReadPolicy } from '@/lib/query/shared-read-policy'
import { useAuth } from '@/lib/supabase/auth'
import { getMyChinaWorkOrders } from '@/lib/supabase/china-assigned-work-orders'
import { CHINA_WORK_ORDERS_PATH, chinaShipmentPreviewDetails } from '@/lib/workspace/china-shipment-preview-navigation'
import { Button } from '@/components/ui/button'
import { CHINA_PURCHASE_PREVIEW_AVAILABLE } from './china-purchase-model'
import { useChinaPurchasePreviewState } from './china-purchase-preview-state'
import { ChinaShipmentFilePreview } from './ChinaShipmentFilePreview'
import { ChinaShipmentIssuedBoxes } from './ChinaShipmentIssuedBoxes'
import { printShipmentLabels } from './ChinaShipmentLabelPrint'
import { createShipmentDocument, isLegacyExampleShipmentDocument, type ShipmentDocument, type ShipmentStorageScope } from './china-shipment-documents'
import { getShipmentDocument } from './china-shipment-document-storage'
import { useChinaShipmentRealPurchases } from './china-shipment-real-purchases'
import { useChinaOutboundFactories } from './use-china-outbound-catalog'
import type { ChinaPurchaseData } from './china-purchase-model'

const emptyFactories: never[] = []
const emptyOrders: ChinaPurchaseData = { brands: [], folders: [], products: [], requests: [] }
const readOnly = async () => null

function SavedShipmentRecovery({ document, accountId, companyId, message }: {
  document: ShipmentDocument
  accountId: string
  companyId: string
  message: string
}) {
  const legacy = useChinaPurchasePreviewState(companyId, accountId, true)
  const legacyProducts = new Map(legacy.data?.purchasePreviewData.products.map(product => [product.id, product]))
  const [printing, setPrinting] = useState(false)
  const [printError, setPrintError] = useState(false)
  const reprintable = document.boxes.filter(box => box.sd !== document.pendingLabelChange?.sd)
  async function reprint() {
    if (printing) return
    setPrinting(true)
    setPrintError(false)
    try {
      await printShipmentLabels(document, reprintable)
    } catch {
      setPrintError(true)
    } finally {
      setPrinting(false)
    }
  }
  return <section aria-label="저장된 납품서" className="min-w-0 space-y-3 p-3">
    <h2 className="text-base font-semibold">{document.shipmentRegion} 납품서 · {document.shippedOn}</h2>
    <p role="status" className="text-sm text-muted-foreground">{message}</p>
    {document.draft.lines.length > 0 && <div className="overflow-x-auto">
      <table aria-label="저장된 포장 입력" className="w-full text-left text-sm">
        <thead><tr>{['저장된 품목', '납품수량', '박스당 수량', '박스수'].map(label =>
          <th scope="col" key={label} className="p-2">{label}</th>)}</tr></thead>
        <tbody>{document.draft.lines.map(line => {
          const id = line.catalogProductId ?? line.productId
          const product = legacyProducts.get(id)
          return <tr key={line.productId} className="border-t border-border">
            <th scope="row" className="p-2">{line.manualName ?? (product ? `${product.sku} · ${product.name}` : id)}</th>
            <td className="p-2 tabular-nums">{line.quantity || '—'}</td>
            <td className="p-2 tabular-nums">{[line, ...(line.additionalPacks ?? (line.secondPack ? [line.secondPack] : []))]
              .map(pack => pack.perBox || '—').join(' / ')}</td>
            <td className="p-2 tabular-nums">{[line, ...(line.additionalPacks ?? (line.secondPack ? [line.secondPack] : []))]
              .map(pack => pack.boxCount || '—').join(' / ')}</td>
          </tr>
        })}</tbody>
      </table>
    </div>}
    {reprintable.length > 0 && <Button type="button" variant="outline" size="sm" disabled={printing}
      onClick={() => void reprint()}>저장된 SD 라벨 재출력</Button>}
    {printError && <p role="alert" className="text-sm text-danger">저장된 라벨을 인쇄하지 못했습니다.</p>}
    <ChinaShipmentIssuedBoxes document={document} busy onAction={readOnly} />
  </section>
}

export function ChinaShipmentFilePreviewRoute() {
  useRenderWatch('ChinaShipmentFilePreviewRoute')
  const { pathname, search } = useLocation()
  const { profile, session } = useAuth()
  const accountId = session?.user.id
  const active = useWorkspaceTabActivity()
  const preview = usePagePreview()
  const details = chinaShipmentPreviewDetails(pathname, search)
  const example = new URLSearchParams(search).get('purchasePreview') === '1'
  const eligible = CHINA_PURCHASE_PREVIEW_AVAILABLE && Boolean(details && accountId && profile?.companyId && profile.id === accountId
    && profile.status === 'active' && !preview?.active && !example)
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
  const companyId = profile?.companyId ?? ''
  const scope: ShipmentStorageScope | undefined = canView && accountId && companyId ? { companyId, accountId } : undefined
  const savedDocument = useQuery({
    queryKey: ['china-shipment-document', companyId, accountId, details?.fileId],
    enabled: Boolean(active && scope && details),
    gcTime: 0,
    staleTime: Infinity,
    retry: false,
    queryFn: async () => {
      if (!scope || !details) throw new Error('납품서를 열 수 없습니다.')
      const document = await getShipmentDocument(scope, details.fileId)
      return document ? { document, legacyExample: await isLegacyExampleShipmentDocument(document) } : null
    },
  })
  const saved = savedDocument.data?.document
  const legacyExample = savedDocument.data?.legacyExample === true
  const editableSource = Boolean(active && scope && savedDocument.isSuccess && !legacyExample)
  const purchaseSources = useChinaShipmentRealPurchases(companyId, accountId ?? '', editableSource)
  const factories = useChinaOutboundFactories(companyId, accountId, editableSource)

  if (!CHINA_PURCHASE_PREVIEW_AVAILABLE || !details) return <Navigate to={CHINA_WORK_ORDERS_PATH} replace />
  if (example) return <p role="status">예시 발주서에서는 납품서를 저장할 수 없습니다.</p>
  if (scope) {
    if (savedDocument.isError) return <div className="flex items-center gap-2">
      <p role="alert">저장된 납품서를 불러오지 못했습니다.</p>
      <Button type="button" variant="outline" size="sm" onClick={() => void savedDocument.refetch()} disabled={savedDocument.isFetching}>다시 조회</Button>
    </div>
    if (savedDocument.isPending) return <p role="status">납품서를 불러오는 중입니다.</p>
    if (saved && legacyExample) return <SavedShipmentRecovery document={saved} companyId={companyId} accountId={scope.accountId}
      message="예시 발주로 작성된 납품서입니다. 저장된 내용과 발행 이력을 확인할 수 있습니다." />
    const sources = purchaseSources.data
    const unavailable = purchaseSources.missing ? '실제 발주 조회 서버 연결을 기다리고 있습니다.'
      : purchaseSources.isError ? '실제 발주를 불러오지 못했습니다.'
        : sources && !sources.data.products.length ? sources.unavailableDispatchCount
          ? '발주 당시 확정 수량을 확인할 수 있는 전송 기록이 없습니다.'
          : '중국팀으로 전송된 발주 품목이 없습니다.' : undefined
    const retry = purchaseSources.isError && <Button type="button" variant="outline" size="sm"
      onClick={() => void purchaseSources.refetch()} disabled={purchaseSources.isFetching}>다시 조회</Button>
    if (!sources && !unavailable) return <p role="status">실제 발주를 불러오는 중입니다.</p>
    if (saved) {
      const ids = new Set(sources?.data.products.map(product => product.id))
      if (saved.draft.lines.some(line => line.manualName === undefined && !ids.has(line.catalogProductId ?? line.productId))) {
        return <div>
          <SavedShipmentRecovery document={saved} companyId={companyId} accountId={scope.accountId}
            message="현재 발주에서 찾을 수 없는 품목이 있어 저장된 내용을 읽기 전용으로 표시합니다." />
          {retry}
        </div>
      }
    }
    const shipment = saved ?? createShipmentDocument(details)
    return <>
      {unavailable && <div className="flex flex-wrap items-center gap-2 px-2">
        <p role={purchaseSources.isError ? 'alert' : 'status'} className="text-sm text-muted-foreground">{unavailable}</p>{retry}
      </div>}
      {!!sources?.unavailableDispatchCount && !unavailable && <p role="status" className="text-sm text-muted-foreground">
        이전 전송 {sources.unavailableDispatchCount}건은 발주 당시 수량을 확인할 수 없습니다.
      </p>}
      <ChinaShipmentFilePreview key={JSON.stringify([companyId, accountId, details.fileId])} shipmentRegion={shipment.shipmentRegion}
        shippedOn={shipment.shippedOn} createdOn={shipment.createdOn} data={sources?.data ?? emptyOrders}
        document={shipment} storageScope={scope} factories={factories.data ?? emptyFactories} />
    </>
  }
  if (eligible && (existingScreen.isError || screen.isError)) return <p role="alert">중국 업무 접근을 확인하지 못했습니다.</p>
  if (eligible && !role && screen.isPending) return <p role="status">중국 업무 접근을 확인하는 중입니다.</p>
  return <p role="status">중국 업무를 볼 수 있는 계정이 아닙니다.</p>
}
