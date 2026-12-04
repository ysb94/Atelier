import { setTimeout as delay } from 'node:timers/promises'
import type { LiveOrderMatrixResult, LiveOrderMatrixRow } from '../../src/features/sabangnet/live-order-matrix-contract.ts'
import type { LiveOrderLink, LiveOrderLinksQuery, LiveOrderLinksResult } from '../../src/features/sabangnet/live-order-links-contract.ts'
import { isLiveProductCode } from '../../src/features/sabangnet/live-product-contract.ts'
import { record } from './live-product-edit.ts'

const seoulDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' })
const dayMs = 86_400_000
const perPage = 1_000
const responseItems = ['SB_PRD_CD', 'SHOP_NM', 'SHOP_PRD_CD']

export function responseProductCode(value: unknown) {
  if (typeof value === 'string') return value
  return typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : undefined
}

function orderWindows(now: number) {
  const today = new Date(seoulDate.format(now) + 'T00:00:00Z')
  const year = today.getUTCFullYear()
  const month = today.getUTCMonth() - 6
  const daysInTargetMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  const start = Date.UTC(year, month, Math.min(today.getUTCDate(), daysInTargetMonth))
  const end = today.getTime()
  const format = (ms: number) => new Date(ms).toISOString().slice(0, 10).replaceAll('-', '')
  const windows = []
  for (let date = start; date <= end; date += 30 * dayMs) {
    windows.push({ startDate: format(date), endDate: format(Math.min(date + 29 * dayMs, end)) })
  }
  return { startDate: format(start), endDate: format(end), windows }
}

function count(value: unknown) {
  const normalized = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value
  return typeof normalized === 'number' && Number.isSafeInteger(normalized) && normalized >= 0 ? normalized : undefined
}

function parseOrderPage(status: number, payload: unknown, page: number) {
  const envelope = record(payload)
  const code = responseProductCode(envelope?.code)
  const data = envelope && Object.hasOwn(envelope, 'data') ? envelope.data : payload
  const body = record(data)
  const rows = Array.isArray(data) ? data : body?.results
  const reportedPage = count(body?.page ?? envelope?.page)
  const totalPages = count(body?.totalPage ?? envelope?.totalPage)
  const totalCount = count(body?.totalItemCnt ?? envelope?.totalItemCnt ?? body?.totalCount ?? envelope?.totalCount)
  const itemCount = count(body?.curItemCnt ?? envelope?.curItemCnt)
  const explicitNext = body?.hasNext ?? envelope?.hasNext
  if (!Array.isArray(rows) || (reportedPage !== undefined && reportedPage !== page)
    || (itemCount !== undefined && itemCount !== rows.length)) return undefined

  if (status === 404 && (code === undefined || code === '404') && page === 1 && reportedPage === 1
    && itemCount === 0 && totalPages === 0 && totalCount === 0 && explicitNext === false && rows.length === 0) {
    return { rows, hasNext: false, pageVerified: true, totalPages, totalCount }
  }
  if (status < 200 || status >= 300 || (code !== undefined && code !== '200')
    || envelope?.success === false || body?.success === false || body?.status === false) return undefined

  const pageSize = count(body?.perPage ?? envelope?.perPage) ?? perPage
  if (pageSize < 1 || pageSize > perPage || rows.length > pageSize) return undefined
  const expectedNext = totalPages !== undefined ? page < totalPages
    : totalCount !== undefined ? page * pageSize < totalCount : undefined
  if ((typeof explicitNext === 'boolean' && expectedNext !== undefined && explicitNext !== expectedNext)
    || (totalPages !== undefined && totalCount !== undefined && totalPages !== Math.ceil(totalCount / pageSize))) return undefined
  const hasNext = typeof explicitNext === 'boolean' ? explicitNext : expectedNext ?? (rows.length === pageSize)
  if (rows.length === 0 && (page !== 1 || hasNext || (totalCount ?? 0) > 0 || (totalPages ?? 0) > 0)) return undefined
  if (totalCount !== undefined && rows.length > 0
    && rows.length !== Math.min(pageSize, totalCount - (page - 1) * pageSize)) return undefined
  if (totalPages !== undefined && rows.length > 0 && page > totalPages) return undefined
  return { rows, hasNext, pageVerified: reportedPage === page, totalPages, totalCount }
}

function orderRow(value: unknown): LiveOrderMatrixRow | undefined {
  const row = record(value)
  const productCode = responseProductCode(row?.SB_PRD_CD ?? row?.sbPrdCd)?.trim()
  const shopName = row?.SHOP_NM ?? row?.shopNm
  const mallProductCode = responseProductCode(row?.SHOP_PRD_CD ?? row?.shopPrdCd)?.trim()
  if (!productCode || !isLiveProductCode(productCode) || typeof shopName !== 'string' || !shopName.trim() || !mallProductCode) return undefined
  return { productCode, shopName: shopName.trim(), mallProductCode }
}

type FetchPage = (body: string) => Promise<Response>

const linkFields = ['SHOP_NM', 'SHOP_LOGIN_ID', 'SHOP_PRD_CD', 'CT_SKU_NM', 'SB_PRD_CD', 'SB_SKU_CD', 'CM_SKU_NM']
const maxLinkPages = 10

export async function collectLiveOrderLinks(
  query: LiveOrderLinksQuery,
  request: FetchPage,
  redact: (value: string) => string,
  signal?: AbortSignal,
): Promise<LiveOrderLinksResult> {
  const rows = new Map<string, LiveOrderLink>()
  const filters = {
    startDate: query.startDate.replaceAll('-', ''), endDate: query.endDate.replaceAll('-', ''),
    dateSearchCondition: 2, perPage, shopPrdCdList: [query.mallProductCode],
    updateOrderStsYn: 'N', responseItems: linkFields,
  }
  let totalPages: number | undefined
  let totalCount: number | undefined
  let previousPage: unknown[] | undefined
  let missingMatchKey = false
  const incomplete = (page: number, error: 'authentication' | 'permission' | 'lookup'): LiveOrderLinksResult =>
    page === 1 ? { error } : { status: 'partial', rows: [...rows.values()] }

  for (let page = 1; page <= maxLinkPages; page++) {
    try {
      signal?.throwIfAborted()
      if (page > 1) await delay(250, undefined, { signal })
      const response = await request(JSON.stringify({ ...filters, page }))
      if (response.status === 401 || response.status === 403 || response.status === 429) {
        await response.body?.cancel().catch(() => undefined)
        return incomplete(page, response.status === 401 ? 'authentication' : response.status === 403 ? 'permission' : 'lookup')
      }
      const payload: unknown = await response.json()
      signal?.throwIfAborted()
      const code = responseProductCode(record(payload)?.code)
      if (code === '401' || code === '403') return incomplete(page, code === '401' ? 'authentication' : 'permission')
      const parsed = parseOrderPage(response.status, payload, page)
      if (!parsed || (totalPages !== undefined && parsed.totalPages !== undefined && totalPages !== parsed.totalPages)
        || (totalCount !== undefined && parsed.totalCount !== undefined && totalCount !== parsed.totalCount)
        || (!parsed.pageVerified && previousPage && JSON.stringify(parsed.rows) === JSON.stringify(previousPage))) {
        return incomplete(page, 'lookup')
      }
      previousPage = parsed.rows
      totalPages ??= parsed.totalPages
      totalCount ??= parsed.totalCount
      if (totalPages !== undefined && parsed.hasNext !== (page < totalPages)) return incomplete(page, 'lookup')
      for (const value of parsed.rows) {
        const row = record(value)
        const mallProductCode = responseProductCode(row?.SHOP_PRD_CD ?? row?.shopPrdCd)?.trim()
        if (!mallProductCode) missingMatchKey = true
        if (mallProductCode !== query.mallProductCode) continue
        const field = (value: unknown) => responseProductCode(value)?.trim() ?? ''
        const link = {
          shopName: field(row?.SHOP_NM ?? row?.shopNm),
          shopAccount: field(row?.SHOP_LOGIN_ID ?? row?.shopLoginId),
          collectedOption: field(row?.CT_SKU_NM ?? row?.ctSkuNm),
          productCode: field(row?.SB_PRD_CD ?? row?.sbPrdCd),
          unitCode: field(row?.SB_SKU_CD ?? row?.sbSkuCd),
          confirmedOption: field(row?.CM_SKU_NM ?? row?.cmSkuNm),
        }
        const key = JSON.stringify(link)
        const existing = rows.get(key)
        if (existing) existing.count++
        else rows.set(key, {
          shopName: redact(link.shopName),
          shopAccount: redact(link.shopAccount),
          collectedOption: redact(link.collectedOption),
          productCode: redact(link.productCode),
          unitCode: redact(link.unitCode),
          confirmedOption: redact(link.confirmedOption),
          count: 1,
        })
      }
      if (!parsed.hasNext) return { status: missingMatchKey ? 'partial' : 'complete', rows: [...rows.values()] }
    } catch {
      return incomplete(page, 'lookup')
    }
  }
  return incomplete(maxLinkPages + 1, 'lookup')
}

export async function collectLiveOrderMatrix(
  now: number,
  request: FetchPage,
  redact: (value: string) => string,
  signal?: AbortSignal,
  wait: (ms: number, signal?: AbortSignal) => Promise<void> = (ms, signal) => delay(ms, undefined, { signal }),
): Promise<LiveOrderMatrixResult> {
  const { startDate, endDate, windows } = orderWindows(now)
  const rows = new Map<string, LiveOrderMatrixRow>()
  let retryAvailable = true
  let successfulPage = false
  let failure: 'authentication' | 'permission' | 'lookup' | undefined
  windows: for (const window of windows) {
    let previousPage: unknown[] | undefined
    let totalPages: number | undefined
    let totalCount: number | undefined
    for (let page = 1; ; page++) {
      const body = JSON.stringify({ ...window, dateSearchCondition: 2, page, perPage, updateOrderStsYn: 'N', responseItems })
      try {
        signal?.throwIfAborted()
        await wait(250, signal)
        signal?.throwIfAborted()
        let response = await request(body)
        const retryAfter = response.headers.get('Retry-After')
        if (response.status === 429 && retryAvailable && (retryAfter === null || /^(0|1)$/.test(retryAfter))) {
          retryAvailable = false
          await response.body?.cancel().catch(() => undefined)
          await wait(1_000, signal)
          signal?.throwIfAborted()
          response = await request(body)
        }
        if (response.status === 401 || response.status === 403 || response.status === 429) {
          await response.body?.cancel().catch(() => undefined)
          failure = response.status === 401 ? 'authentication' : response.status === 403 ? 'permission' : 'lookup'
          break windows
        }
        const payload: unknown = await response.json()
        signal?.throwIfAborted()
        const code = responseProductCode(record(payload)?.code)
        if (code === '401' || code === '403') {
          failure = code === '401' ? 'authentication' : 'permission'
          break windows
        }
        const parsed = parseOrderPage(response.status, payload, page)
        if (!parsed) throw new Error('Invalid order page')
        if (!parsed.pageVerified && previousPage && JSON.stringify(parsed.rows) === JSON.stringify(previousPage)) {
          throw new Error('Repeated order page')
        }
        previousPage = parsed.rows
        totalPages ??= parsed.totalPages
        totalCount ??= parsed.totalCount
        if ((parsed.totalPages !== undefined && parsed.totalPages !== totalPages)
          || (parsed.totalCount !== undefined && parsed.totalCount !== totalCount)
          || (totalPages !== undefined && parsed.hasNext !== (page < totalPages))) {
          throw new Error('Order pagination changed')
        }
        for (const value of parsed.rows) {
          const row = orderRow(value)
          if (!row) continue
          const key = JSON.stringify([row.productCode, row.shopName, row.mallProductCode])
          if (!rows.has(key)) {
            rows.set(key, { productCode: redact(row.productCode), shopName: redact(row.shopName), mallProductCode: redact(row.mallProductCode) })
          }
        }
        successfulPage = true
        if (!parsed.hasNext) break
      } catch {
        failure = 'lookup'
        break
      }
    }
    if (signal?.aborted) break
  }
  if (failure && !successfulPage) return { error: failure }
  return { status: failure ? 'partial' : 'complete', startDate, endDate, rows: [...rows.values()] }
}
