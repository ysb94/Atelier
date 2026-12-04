import type { ChinaOutboundBoxQuantities } from '@/lib/supabase/china-outbound-purchases'
import { CHINA_PURCHASE_PREVIEW_AVAILABLE } from '@/lib/workspace/china-shipment-preview-navigation'
export { CHINA_PURCHASE_PREVIEW_AVAILABLE }

export type ChinaPurchaseTab = 'purchase' | 'outbound' | 'purchaseRequests'
export type ChinaPurchaseAudience = 'manager' | 'worker'

export const CHINA_PURCHASE_TABS = ([
  { value: 'purchase', label: '발주서' },
  { value: 'outbound', label: '출고작업' },
  { value: 'purchaseRequests', label: '확인요청' },
] satisfies { value: ChinaPurchaseTab; label: string }[])
  .filter(tab => CHINA_PURCHASE_PREVIEW_AVAILABLE || tab.value === 'outbound')

export type ChinaPurchaseBrand = {
  id: string
  code: string
  name: string
  tone: 'mas' | 'nee' | 'voy' | 'kb' | 'neutral'
}

export type ChinaPurchaseFolder = {
  id: string
  name: string
  brandId: string
  openedOn?: string
  plannedProductCount?: number
}

export type ChinaPurchaseReceipt = {
  id: string
  shippedOn: string
  quantity: number
  documentNo?: string
  trackingNumber?: string
  shipmentRegion?: ChinaShipmentRegion
}

export type ChinaPurchaseRound = {
  id: string
  number: number
  source: 'planning' | 'purchase-management'
  folderId?: string
  orderedOn: string
  orderedQuantity: number
  receipts: readonly ChinaPurchaseReceipt[]
  closed?: boolean
}

export type ChinaPurchaseProduct = {
  id: string
  brandId: string
  sku: string
  name: string
  imageUrl?: string
  representativeImagePath?: string
  chineseName?: string
  boxQuantities?: ChinaOutboundBoxQuantities
  factoryIds?: readonly string[]
  settingsRevision?: string | null
  rounds: readonly ChinaPurchaseRound[]
}

export type ChinaPurchaseRequest = {
  roundId: string
  status: 'pending' | 'answered' | 'completed'
  comments?: readonly { authorName: string; createdAt: string; body: string }[]
}

export type ChinaPurchaseData = {
  brands: readonly ChinaPurchaseBrand[]
  folders: readonly ChinaPurchaseFolder[]
  products: readonly ChinaPurchaseProduct[]
  requests: readonly ChinaPurchaseRequest[]
}

export type ChinaShipmentRegion = { id: string; name: string }
export type ChinaShipmentStart = { shippedOn: string; shipmentRegion: ChinaShipmentRegion }

export type ChinaPurchaseDeliveryDraft = {
  shippedOn: string
  shipmentRegion?: ChinaShipmentRegion
  trackingNumber: string
  items: { key: string; roundId: string; quantity: string }[]
}

const dayInMilliseconds = 86_400_000
export const PURCHASE_OVERDUE_DAYS = 60
const quantityFormat = new Intl.NumberFormat('ko-KR')
const isoDate = /^\d{4}-\d{2}-\d{2}$/

export function validPurchaseShippingDate(value: string) {
  if (!isoDate.test(value)) return false
  const date = new Date(value)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

export function purchaseReceived(round: ChinaPurchaseRound) {
  return round.receipts.reduce((sum, receipt) => sum + receipt.quantity, 0)
}

export function purchaseRemaining(round: ChinaPurchaseRound) {
  return Math.max(0, round.orderedQuantity - purchaseReceived(round))
}

export function purchaseOpenQuantity(round: ChinaPurchaseRound) {
  return round.closed ? 0 : purchaseRemaining(round)
}

export function purchaseHasOpenFirstPlanningRound(product: ChinaPurchaseProduct) {
  return product.rounds.some(round =>
    round.number === 1 && round.source === 'planning' && purchaseOpenQuantity(round) > 0)
}

export function purchaseElapsedDays(startDate: string, endDate: string) {
  if (!isoDate.test(startDate) || !isoDate.test(endDate)) return 0
  const ms = Date.parse(endDate) - Date.parse(startDate)
  return Number.isFinite(ms) ? Math.max(0, Math.floor(ms / dayInMilliseconds)) : 0
}

export function purchaseIsOverdue(round: ChinaPurchaseRound, today: string) {
  return !round.closed && purchaseRemaining(round) > 0 && purchaseElapsedDays(round.orderedOn, today) > PURCHASE_OVERDUE_DAYS
}

export function purchaseShortDate(value: string) {
  return isoDate.test(value) ? value.slice(2).replaceAll('-', '.') : '—'
}

export function formatPurchaseQuantity(value: number) {
  return quantityFormat.format(value)
}
