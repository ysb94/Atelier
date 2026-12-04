export const CHINA_WORK_ORDERS_PATH = '/china/work-orders'
export const CHINA_SHIPMENT_PREVIEW_PATH = CHINA_WORK_ORDERS_PATH + '/shipment-preview'

const fileIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const seoulDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' })

function validDate(value: string) {
  const date = new Date(value)
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

export function isChinaShipmentPreviewPath(pathname: string) {
  return pathname === CHINA_SHIPMENT_PREVIEW_PATH || pathname.startsWith(CHINA_SHIPMENT_PREVIEW_PATH + '/')
}

export function chinaShipmentPreviewDetails(pathname: string, search: string) {
  if (!pathname.startsWith(CHINA_SHIPMENT_PREVIEW_PATH + '/')) return null
  const fileId = pathname.slice(CHINA_SHIPMENT_PREVIEW_PATH.length + 1).replace(/\/$/, '')
  if (!fileIdPattern.test(fileId)) return null
  const params = new URLSearchParams(search)
  const shipmentRegion = params.get('region')?.trim() ?? ''
  const shippedOn = params.get('shippedOn') ?? ''
  const createdOn = params.get('createdOn') ?? ''
  if (!shipmentRegion || !validDate(shippedOn) || !validDate(createdOn)) return null
  return { fileId, shipmentRegion, shippedOn, createdOn }
}

export function chinaShipmentPreviewHref(shipmentRegion: string, shippedOn: string, now = new Date()) {
  const pathname = CHINA_SHIPMENT_PREVIEW_PATH + '/' + crypto.randomUUID()
  const search = new URLSearchParams({ region: shipmentRegion, shippedOn, createdOn: seoulDate.format(now) }).toString()
  return chinaShipmentPreviewDetails(pathname, search) ? pathname + '?' + search : null
}

export function chinaShipmentPreviewTitle({ shipmentRegion, createdOn }: { shipmentRegion: string; createdOn: string }) {
  return `${shipmentRegion} 출고 파일 | ${createdOn.replaceAll('-', '.')}`
}
