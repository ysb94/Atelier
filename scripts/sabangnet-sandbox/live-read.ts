import { liveReadOperations, type LiveReadId, type LiveReadInputKey, type LiveReadItem, type LiveReadRequest, type LiveReadsResult } from '../../src/features/sabangnet/live-read-contract.ts'
import type { JsonValue } from '../../src/features/sabangnet/sandbox-product-contract.ts'
import { sandboxClaimResponseItems, sandboxOrderResponseItems } from './response-fields.ts'

const dayMs = 86_400_000
const pageSize = 100
const seoulDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' })
const noticeTypes = new Set(`WEAR SHOES BAG FASHION_ITEMS BEDDING FURNITURE VIDEO_APPLIANCES HOUSEHOLD_APPLIANCES SEASONAL_APPLIANCES OFFICE_APPLIANCES OPTICAL_INSTRUMENTS SMALL_ELECTRONICS CELLPHONES NAVIGATION CAR_SUPPLIES MEDICAL_DEVICE KITCHENWARE COSMETICS JEWELRY AGRICULTURAL PROCESSED_FOOD HEALTH_FOOD CHILDREN MUSICAL_INSTRUMENTS SPORTS_EQUIPMENT BOOKS HOTEL_RESERVATION TRAVEL_PACKAGE AIR_TICKET CAR_RENTAL_SERVICE GOODS_RENTAL_SERVICE GOODS_RENTAL_SERVICE_2 DIGITAL_CONTENT COUPONS ETC CHEMICAL BIOLOGICAL`.split(' '))
const largeCategories = new Set(`FURNITURE_INTERIOR BOOKS DIGITAL_APPLIANCES LIFE_HEALTH SPORTS_LEISURE FOOD LEISURE_CONVENIENCE BIRTH_PARENTING FASHION_CLOTHES FASHION_ACCESSORIES BEAUTY`.split(' '))

function validDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(value + 'T00:00:00Z')
  return !Number.isNaN(+date) && date.toISOString().slice(0, 10) === value
}

function validId(value: string) {
  return /^\d{1,19}$/.test(value) && BigInt(value) > 0n && BigInt(value) <= 9223372036854775807n
}

function validIds(value: string) {
  const values = value.split(',')
  return values.length <= 100 && values.every(id => validId(id.trim()))
}

const safeCode = (value: string) => /^[\p{L}\p{N}][\p{L}\p{N}._:+-]{0,99}$/u.test(value)
const validQueryCode = (value: string) => value.length <= 100 && !/\p{Cc}/u.test(value)
const validators: Record<LiveReadInputKey, (value: string) => boolean> = {
  page: value => /^\d{1,10}$/.test(value) && Number(value) >= 1 && Number(value) <= 2147483647,
  startDate: validDate, endDate: validDate, warehouseDate: validDate,
  productCode: value => /^\d{1,40}$/.test(value),
  customProductCode: validQueryCode, skuCode: validQueryCode,
  noticeType: value => noticeTypes.has(value), categoryCode: safeCode,
  standardLargeCategory: value => largeCategories.has(value), standardCategoryCode: safeCode,
  shippingProductId: validId, shippingProductIds: validIds, receivingPlanId: validId, releaseIds: validIds, memberId: validId,
  shippingOrderInfoId: validId,
  releaseCodes: value => {
    const codes = value.split(',')
    return codes.length <= 100 && codes.every(code => safeCode(code.trim()))
  },
}

type Inputs = LiveReadRequest & { page: number; startDate: string; endDate: string; warehouseDate: string }
type Query = Record<string, string | number | string[] | undefined>
type Request = { method: 'GET' | 'POST'; path: string; body?: Record<string, JsonValue> }
type Operation = { required?: LiveReadInputKey[]; oneOf?: LiveReadInputKey[]; maxDays?: number; request: (input: Inputs) => Request }
type ReadCall = { id: LiveReadId; area: 'order' | 'warehouse'; page?: number; request: Request }

function get(path: string, values: Query = {}): Request {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) continue
    for (const item of Array.isArray(value) ? value : [value]) query.append(key, String(item))
  }
  return { method: 'GET', path: query.size ? `${path}?${query}` : path }
}

function post(path: '/v3/sb/order' | '/v3/sb/cs' | '/v3/sb/claim', body: Record<string, JsonValue>): Request {
  return { method: 'POST', path, body }
}

const compactDate = (value: string) => value.replaceAll('-', '')
const ids = (value: string | undefined) => value?.split(',').map(id => id.trim())
const omsPage = ({ page }: Inputs) => ({ page, perPage: pageSize })
const wmsPage = ({ page, memberId }: Inputs) => ({ page, member_id: memberId })
const period = ({ startDate, endDate }: Inputs) => ({ startDate: compactDate(startDate), endDate: compactDate(endDate) })
const releaseQuery = (i: Inputs) => ({ release_ids: ids(i.releaseIds), shipping_order_info_id: i.shippingOrderInfoId, release_codes: ids(i.releaseCodes) })
const releaseKeys: LiveReadInputKey[] = ['releaseIds', 'shippingOrderInfoId', 'releaseCodes']

// Operating requests have their own allowlist. Fixed sandbox identifiers never feed these builders.
const operations: Record<LiveReadId, Operation> = {
  product: { oneOf: ['productCode', 'customProductCode'], request: i => get('/v3/sb/product', { productCode: i.productCode, customProductCode: i.customProductCode }) },
  sku: { required: ['skuCode'], request: i => get('/v3/sb/sku', { skuCode: i.skuCode }) },
  notice: { required: ['noticeType'], request: i => get(`/v3/sb/product-info-notice/${i.noticeType}`) },
  'mall-chop': { request: () => get('/v3/sb/mall/CHOP') },
  'mall-shop': { request: () => get('/v3/sb/mall/SHOP') },
  'mall-global': { request: () => get('/v3/sb/mall/GLOBAL') },
  'category-list': { request: () => get('/v3/sb/category') },
  'category-one': { required: ['categoryCode'], request: i => get(`/v3/sb/category/${encodeURIComponent(i.categoryCode!)}`) },
  'standard-list': { request: i => get('/v3/sb/standard-category', { ...omsPage(i), largeCategory: i.standardLargeCategory }) },
  'standard-one': { required: ['standardCategoryCode'], request: i => get(`/v3/sb/standard-category/${encodeURIComponent(i.standardCategoryCode!)}`) },
  orders: { maxDays: 60, request: i => post('/v3/sb/order', {
    ...omsPage(i), ...period(i), dateSearchCondition: 2, updateOrderStsYn: 'N', responseItems: sandboxOrderResponseItems,
  }) },
  inquiries: { request: i => post('/v3/sb/cs', {
    ...omsPage(i), startDate: `${compactDate(i.startDate)}000000`, endDate: `${compactDate(i.endDate)}235959`,
  }) },
  claims: { maxDays: 180, request: i => post('/v3/sb/claim', { ...omsPage(i), ...period(i), responseItems: sandboxClaimResponseItems }) },
  'warehouse-shipping-products': { request: i => get('/v3/sbf/product/shipping_products', wmsPage(i)) },
  'warehouse-sales-products': { request: i => get('/v3/sbf/product/sales_products', wmsPage(i)) },
  'warehouse-stock': { required: ['shippingProductId'], request: i => get(`/v3/sbf/inventory/stock/${i.shippingProductId}`) },
  'warehouse-stocks': { request: i => get('/v3/sbf/inventory/stocks', { ...wmsPage(i), shipping_product_ids: ids(i.shippingProductIds) }) },
  'warehouse-location-stock': { required: ['shippingProductIds'], request: i => get('/v3/sbf/inventory/stock/locations', { shipping_product_ids: ids(i.shippingProductIds) }) },
  'warehouse-expiring-stock': { required: ['shippingProductIds'], request: i => get('/v3/sbf/inventory/stock_expire', { ...wmsPage(i), shipping_product_ids: ids(i.shippingProductIds) }) },
  'warehouse-receiving-plans': { request: i => get('/v3/sbf/inventory/receiving_plans', wmsPage(i)) },
  'warehouse-receiving-plan-result': { required: ['receivingPlanId'], request: i => get(`/v3/sbf/inventory/receiving_plan_result/${i.receivingPlanId}`) },
  'warehouse-receiving-work': { required: ['memberId'], request: i => get('/v3/sbf/inventory/receiving_works', { ...wmsPage(i), start_dt: compactDate(i.startDate), end_dt: compactDate(i.endDate) }) },
  'warehouse-orders': { request: i => get('/v3/sbf/request/orders', wmsPage(i)) },
  'warehouse-releases': { request: i => get('/v3/sbf/releases', { ...wmsPage(i), ...releaseQuery(i) }) },
  'warehouse-release-items': { oneOf: releaseKeys, request: i => get('/v3/sbf/release/items', { page: i.page, ...releaseQuery(i) }) },
  'warehouse-release-item-stock': { oneOf: releaseKeys, request: i => get('/v3/sbf/release/item_stocks', { page: i.page, ...releaseQuery(i) }) },
  'warehouse-shipping-work': { request: i => get('/v3/sbf/release/shipping_work', { ...wmsPage(i), order_date: compactDate(i.warehouseDate) }) },
  'warehouse-shipping-codes': { request: i => get('/v3/sbf/release/shipping_codes', { ...wmsPage(i), request_shipping_dt: compactDate(i.warehouseDate) }) },
  'warehouse-returns': { request: i => get('/v3/sbf/release_return/searchs', { ...wmsPage(i), start_request_dt: compactDate(i.startDate), end_request_dt: compactDate(i.endDate) }) },
  'warehouse-locations': { request: i => get('/v3/sbf/locations', { page: i.page }) },
}

function invalidInput(reason: string): Extract<LiveReadsResult, { error: string }> {
  return { error: 'invalid_input', reason }
}

export function planLiveReads(params: URLSearchParams, now: number): { plan: (LiveReadItem | ReadCall)[] } | Extract<LiveReadsResult, { error: string }> {
  const operation = params.get('operation') as LiveReadRequest['operation'] | null
  if (!operation || (operation !== 'all' && !Object.hasOwn(operations, operation))) return invalidInput('조회 항목을 확인해 주세요.')
  const accepted: [string, string][] = []
  for (const [key, value] of params) {
    if (params.getAll(key).length !== 1) return invalidInput('같은 조회 입력을 한 번만 보내 주세요.')
    if (key === 'operation') continue
    if (!Object.hasOwn(validators, key)) return invalidInput('허용되지 않는 조회 입력입니다.')
    const trimmed = value.trim()
    if (!trimmed) continue
    if (!validators[key as LiveReadInputKey](trimmed)) return invalidInput(`${key} 입력 형식을 확인해 주세요.`)
    accepted.push([key, trimmed])
  }
  const values = Object.fromEntries(accepted)
  const endDate = values.endDate ?? seoulDate.format(now)
  const startDate = values.startDate ?? new Date(Date.parse(endDate) - 6 * dayMs).toISOString().slice(0, 10)
  const days = (Date.parse(endDate) - Date.parse(startDate)) / dayMs + 1
  if (days < 1) return invalidInput('조회 시작일은 종료일보다 늦을 수 없습니다.')
  if (!validDate(startDate)) return invalidInput('조회 시작일을 확인해 주세요.')
  const input: Inputs = { ...values, operation, startDate, endDate, page: Number(values.page ?? 1), warehouseDate: values.warehouseDate ?? endDate }
  const plan: (LiveReadItem | ReadCall)[] = []
  for (const { id, area, paged } of liveReadOperations) {
    if (operation !== 'all' && id !== operation) continue
    const spec = operations[id]
    const needOne = spec.oneOf && !spec.oneOf.some(key => values[key]) ? spec.oneOf : undefined
    const missing = needOne ?? spec.required?.filter(key => !values[key]) ?? []
    const issue = spec.maxDays && days > spec.maxDays ? `조회 기간은 최대 ${spec.maxDays}일입니다.`
      : id === 'warehouse-expiring-stock' && (ids(input.shippingProductIds)?.length ?? 0) > 50 ? '출고상품 ID는 최대 50개입니다.' : undefined
    if (issue) {
      if (operation !== 'all') return invalidInput(issue)
      plan.push({ id, state: 'failed', reason: issue })
    } else if (missing.length) {
      plan.push({ id, state: 'skipped', missing, reason: needOne ? '대체 조회 입력 중 하나를 입력해 주세요.' : '조회에 필요한 입력이 없습니다.' })
    } else {
      plan.push({ id, area, ...(paged ? { page: input.page } : {}), request: spec.request(input) })
    }
  }
  return { plan }
}

function object(value: JsonValue | undefined) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : undefined
}

function count(value: JsonValue | undefined) {
  const normalized = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value
  return typeof normalized === 'number' && Number.isSafeInteger(normalized) && normalized >= 0 ? normalized : undefined
}

export function liveReadResponse(call: ReadCall, status: number, data: JsonValue): LiveReadItem {
  const envelope = object(data)
  const rawCode = envelope?.code
  const responseCode = typeof rawCode === 'number' || typeof rawCode === 'string' ? String(rawCode) : undefined
  const message = typeof envelope?.message === 'string' ? envelope.message.trim() : undefined
  const base = { id: call.id, status, responseCode, data, page: call.page }
  const warehouse = call.area === 'warehouse'
  const payload = warehouse ? envelope?.response : envelope && Object.hasOwn(envelope, 'data') ? envelope.data : data
  const body = object(payload)
  const rows = Array.isArray(payload) ? payload : warehouse ? body?.data_list : body?.results
  const totalPages = count(warehouse ? body?.total_page : body?.totalPage ?? envelope?.totalPage)
  const totalCount = count(warehouse ? body?.total_count : body?.totalItemCnt ?? body?.totalCount ?? envelope?.totalItemCnt ?? envelope?.totalCount)
  const emptyWms = warehouse && responseCode === '4115' && (status === 400 || status === 200)
  const emptyMall = call.id.startsWith('mall-') && status === 400 && responseCode === '400' && body?.totalCount === 0
    && (body.malls === null || (Array.isArray(body.malls) && body.malls.length === 0))
  const emptyOms = !warehouse && call.page === 1 && status === 404 && (responseCode === undefined || responseCode === '404')
    && Array.isArray(rows) && rows.length === 0 && totalCount === 0 && totalPages === 0 && body?.hasNext === false
  if (emptyWms || emptyOms || emptyMall) return { ...base, state: 'ok', reason: '조회 결과가 없습니다.', totalCount: 0, totalPages: 0, hasNextPage: false }

  const successCode = warehouse ? '9999' : '200'
  const failedRows = count(body?.failCount) ?? 0
  const failedBatch = failedRows > 0 && (count(body?.successCount) === 0 || (Array.isArray(rows) && failedRows >= rows.length))
  if (status < 200 || status >= 300 || (responseCode !== undefined && responseCode !== successCode) || envelope?.success === false
    || body?.success === false || body?.status === false || failedBatch) {
    return { ...base, state: 'failed', reason: message || '사방넷 조회에 실패했습니다.' }
  }
  const hasPayload = Array.isArray(payload) || Boolean(body && Object.keys(body).some(key => !['code', 'message', 'timestamp', 'path', 'success'].includes(key)))
  if (!hasPayload || (warehouse && responseCode !== successCode)) return { ...base, state: 'failed', reason: '조회 응답에 데이터 본문이 없습니다.' }
  if (call.page === undefined) return { ...base, state: 'ok' }

  const page = count(warehouse ? body?.current_page : body?.page ?? envelope?.page) || call.page
  const explicitNext = body?.hasNext ?? envelope?.hasNext
  const hasNextPage = typeof explicitNext === 'boolean' ? explicitNext : totalPages !== undefined ? page < totalPages
    : !warehouse && totalCount !== undefined ? page * pageSize < totalCount : undefined
  return { ...base, state: 'ok', page, hasNextPage, totalPages, totalCount }
}
