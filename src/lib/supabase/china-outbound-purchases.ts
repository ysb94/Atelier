import { diagnosticOperation } from '@/lib/diagnostics/workflow-trace'
import { getSupabase } from './client'
import { diagnosticQuery } from './diagnostic-query'
import { isMissingRpc } from './map-error'

export type ChinaOutboundBoxQuantities = readonly [number | null, number | null]
export type ChinaOutboundFactory = { id: string; name: string; inUse: boolean; revision: string }
export type ChinaOutboundProductSettings = {
  id: string
  chineseName: string
  boxQuantities: ChinaOutboundBoxQuantities
  factoryIds: readonly string[]
  settingsRevision: string | null
}
export type ChinaOutboundEditor = {
  factories: readonly ChinaOutboundFactory[]
  saveFactory: (input: { id: string; name: string; expectedRevision: string | null }) => Promise<void>
  deleteFactory: (input: { id: string; expectedRevision: string }) => Promise<void>
  saveProduct: (input: Omit<ChinaOutboundProductSettings, 'settingsRevision'> & { expectedRevision: string | null }) =>
    Promise<ChinaOutboundProductSettings>
}

export type ChinaOutboundPurchaseProduct = {
  id: string
  brandId: string
  sku: string
  brandName: string | null
  brandCode: string | null
  name: string | null
  chineseName?: string | null
  imageUrl: string | null
  representativeImagePath?: string
  photoAvailable?: boolean
  lookupPending: boolean
  sentAt: string | null
  boxQuantities?: ChinaOutboundBoxQuantities
  factoryIds?: readonly string[]
  settingsRevision?: string | null
}

export const chinaOutboundPurchaseProductsPrefix = ['china-outbound-purchase-products'] as const
export const chinaShipmentPurchaseSourcesPrefix = ['china-shipment-purchase-sources'] as const

export type ChinaShipmentPurchaseSources = {
  unavailableDispatchCount: number
  products: readonly (Pick<ChinaOutboundPurchaseProduct, 'id' | 'brandId' | 'sku' | 'brandCode' | 'brandName' | 'name'
    | 'imageUrl' | 'boxQuantities' | 'factoryIds'> & {
      rounds: readonly { id: string; number: number; orderedOn: string; orderedQuantity: number }[]
    })[]
}

export async function listChinaShipmentPurchaseSources(companyId: string, actorId: string, signal: AbortSignal) {
  const db = getSupabase()
  const { data: { session }, error } = await db.auth.getSession()
  if (error || session?.user.id !== actorId) throw new Error('같은 계정으로 다시 로그인해 주세요.')
  return diagnosticQuery<ChinaShipmentPurchaseSources>('app', 'list_china_shipment_purchase_sources',
    db.rpc('list_china_shipment_purchase_sources', { p_company_id: companyId })
      .setHeader('Authorization', `Bearer ${session.access_token}`).abortSignal(signal))
}

export function chinaOutboundPurchaseProductsKey(companyId?: string, actorId?: string) {
  return [...chinaOutboundPurchaseProductsPrefix, companyId ?? '', actorId ?? ''] as const
}

export function listChinaOutboundPurchaseProducts(signal?: AbortSignal) {
  const query = getSupabase().rpc('list_china_outbound_purchase_products')
  return diagnosticQuery<ChinaOutboundPurchaseProduct[]>('app', 'list_china_outbound_purchase_products',
    signal ? query.abortSignal(signal) : query)
}

export function chinaOutboundPurchasePhotosKey(companyId?: string, actorId?: string) {
  return ['china-outbound-purchase-photo', companyId ?? '', actorId ?? ''] as const
}

export function chinaOutboundPurchasePhotoKey(companyId?: string, actorId?: string, productId?: string) {
  return [...chinaOutboundPurchasePhotosKey(companyId, actorId), productId ?? ''] as const
}

export function getChinaOutboundPurchasePhoto(productId: string, signal?: AbortSignal) {
  const query = getSupabase().rpc('get_china_outbound_purchase_photo', { p_item_id: productId })
  return diagnosticQuery<string | null>('app', 'get_china_outbound_purchase_photo',
    signal ? query.abortSignal(signal) : query)
}

export function chinaOutboundFactoriesKey(companyId?: string, actorId?: string) {
  return ['china-outbound-factories', companyId ?? '', actorId ?? ''] as const
}

export function listChinaOutboundFactories(signal: AbortSignal) {
  return diagnosticQuery<ChinaOutboundFactory[]>('app', 'list_china_outbound_factories',
    getSupabase().rpc('list_china_outbound_factories').abortSignal(signal))
}

export function chinaOutboundWriteErrorCode(error: unknown) {
  const failure = error as { code?: string; cause?: { code?: string } } | undefined
  return failure?.code ?? failure?.cause?.code
}

type ChinaOutboundWriteRpc = 'save_china_outbound_factory' | 'delete_china_outbound_factory' | 'save_china_outbound_product_settings'

function outboundWriteMessage(code: string | undefined, action: ChinaOutboundWriteRpc) {
  switch (code) {
    case 'PT409': return '다른 직원이 먼저 변경했습니다. 최신 내용을 확인한 뒤 다시 저장해 주세요.'
    case '23503': return '품목에 지정된 공장은 삭제할 수 없습니다. 공장 지정부터 변경해 주세요.'
    case '23505': return '같은 이름의 공장이 이미 있습니다.'
    case '22023': return action === 'save_china_outbound_product_settings'
      ? '공장을 하나 이상 선택하고 박스당 수량은 양의 정수로 입력해 주세요.'
      : '공장 이름이나 선택한 공장을 확인해 주세요.'
    case '42501':
    case 'PGRST301': return '현재 계정에서 이 출고 정보를 변경할 수 없습니다.'
    default: return isMissingRpc({ code })
      ? '출고 정보 저장 서버가 아직 연결되지 않았습니다.'
      : '저장 결과를 확인하지 못했습니다. 최신 내용을 확인한 뒤 다시 시도해 주세요.'
  }
}

async function writeChinaOutbound<T>(
  action: ChinaOutboundWriteRpc,
  args: Record<string, unknown>,
) {
  try {
    return await diagnosticOperation('app', action, trace => trace.run('save',
      context => diagnosticQuery<T>('app', action, getSupabase().rpc(action, args), context)))
  } catch (error) {
    const code = chinaOutboundWriteErrorCode(error)
    throw Object.assign(new Error(outboundWriteMessage(code, action), { cause: error }), { code })
  }
}

export function saveChinaOutboundFactory(input: Parameters<ChinaOutboundEditor['saveFactory']>[0]) {
  return writeChinaOutbound<ChinaOutboundFactory>('save_china_outbound_factory', {
    p_factory_id: input.id, p_name: input.name, p_expected_revision: input.expectedRevision,
  })
}

export function deleteChinaOutboundFactory(input: Parameters<ChinaOutboundEditor['deleteFactory']>[0]) {
  return writeChinaOutbound<string>('delete_china_outbound_factory', {
    p_factory_id: input.id, p_expected_revision: input.expectedRevision,
  })
}

export function saveChinaOutboundProductSettings(input: Parameters<ChinaOutboundEditor['saveProduct']>[0]) {
  return writeChinaOutbound<ChinaOutboundProductSettings>('save_china_outbound_product_settings', {
    p_item_id: input.id, p_expected_revision: input.expectedRevision, p_chinese_name: input.chineseName,
    p_box_quantities: input.boxQuantities, p_factory_ids: input.factoryIds,
  })
}
