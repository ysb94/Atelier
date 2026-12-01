import type {
  LiveChannelDescriptionError,
  LiveChannelDescriptionRequest,
  LiveChannelDescriptionResult,
  LiveChannelMall,
  LiveChannelMallsResult,
} from '../../src/features/sabangnet/live-channel-description-contract.ts'
import { isLiveProductCode } from '../../src/features/sabangnet/live-product-contract.ts'
import { record } from './live-product-edit.ts'

const mallGroups = ['CHOP', 'SHOP', 'GLOBAL'] as const
const shopCodePattern = /^shop[0-9]+$/

export function parseLiveChannelDescription(body: unknown): LiveChannelDescriptionRequest | undefined {
  const patch = record(body)
  if (!patch || Object.keys(patch).length !== 4) return undefined
  const { productCode, customProductCode, shopCode, detailHtml } = patch
  if (typeof productCode !== 'string' || !isLiveProductCode(productCode)
    || typeof customProductCode !== 'string' || !customProductCode.trim()
    || typeof shopCode !== 'string' || !shopCodePattern.test(shopCode)
    || typeof detailHtml !== 'string' || !detailHtml.trim()) return undefined
  return { productCode, customProductCode, shopCode, detailHtml }
}

type ChannelGet = (path: string) => Promise<Response>

function readEnvelope(payload: unknown) {
  const outer = record(payload)
  const body = outer && Object.hasOwn(outer, 'data') ? record(outer.data) : outer
  const code = typeof outer?.code === 'number' || typeof outer?.code === 'string' ? String(outer.code) : undefined
  return { outer, body, code }
}

function accessError(status: number, code?: string) {
  if (status === 401 || code === '401') return 'authentication'
  if (status === 403 || code === '403') return 'permission'
  return undefined
}

async function readMallGroup(get: ChannelGet, group: typeof mallGroups[number]) {
  try {
    const response = await get('/v3/sb/mall/' + group)
    const denied = accessError(response.status)
    if (denied) {
      await response.body?.cancel().catch(() => undefined)
      return { error: denied } as const
    }
    const { body, code, outer } = readEnvelope(await response.json())
    const deniedByBody = accessError(response.status, code)
    if (deniedByBody) return { error: deniedByBody } as const
    if (response.status === 400 && code === '400' && body?.totalCount === 0
      && (body.malls === null || (Array.isArray(body.malls) && body.malls.length === 0))) {
      return { rows: [] as LiveChannelMall[] }
    }
    if (!response.ok || (code !== undefined && code !== '200') || outer?.success === false
      || body?.success === false || !Array.isArray(body?.malls) || body.totalCount !== body.malls.length) {
      return { error: 'lookup' } as const
    }
    const rows: LiveChannelMall[] = []
    for (const item of body.malls) {
      const row = record(item)
      if (typeof row?.shopCode !== 'string' || !shopCodePattern.test(row.shopCode)
        || typeof row.shopName !== 'string' || !row.shopName.trim()) return { error: 'lookup' } as const
      rows.push({ shopCode: row.shopCode, shopName: row.shopName.trim() })
    }
    return { rows }
  } catch {
    return { error: 'lookup' } as const
  }
}

export async function readChannelMallGroups(get: ChannelGet, redact: (value: string) => string): Promise<LiveChannelMallsResult> {
  const malls = new Map<string, string>()
  const conflicts = new Set<string>()
  const errors: LiveChannelDescriptionError[] = []
  for (const group of mallGroups) {
    const result = await readMallGroup(get, group)
    if (!result.rows) {
      errors.push(result.error)
      continue
    }
    for (const { shopCode, shopName } of result.rows) {
      const existing = malls.get(shopCode)
      if (existing !== undefined && existing !== shopName) conflicts.add(shopCode)
      malls.set(shopCode, shopName)
    }
  }
  if (errors.length === mallGroups.length) {
    const error = errors.includes('permission') ? 'permission'
      : errors.includes('authentication') ? 'authentication' : 'lookup'
    return { error }
  }
  for (const code of conflicts) malls.delete(code)
  return { malls: [...malls].map(([shopCode, name]) => ({ shopCode, shopName: redact(name) })),
    partial: errors.length > 0 || conflicts.size > 0 }
}

export async function verifyChannelDescriptionResponse(
  response: Response,
  { productCode, customProductCode, shopCode }: LiveChannelDescriptionRequest,
): Promise<LiveChannelDescriptionResult> {
  const denied = accessError(response.status)
  if (denied) {
    await response.body?.cancel().catch(() => undefined)
    return { error: denied }
  }
  if (response.status === 408 || response.status === 429 || response.status >= 500) {
    await response.body?.cancel().catch(() => undefined)
    return { error: 'unverified' }
  }
  const { body, code, outer } = readEnvelope(await response.json())
  const deniedByBody = accessError(response.status, code)
  if (deniedByBody) return { error: deniedByBody }
  const result = Array.isArray(body?.results) && body.results.length === 1 ? record(body.results[0]) : undefined
  if (body?.totalCount !== 1 || result?.shopCode !== shopCode || result.customProductCode !== customProductCode) {
    return { error: 'unverified' }
  }
  if (result.status === false && body.successCount === 0 && body.failCount === 1) {
    return { error: 'vendor_rejected', reason: '사방넷이 이 쇼핑몰 상세설명 저장을 거절했습니다.' }
  }
  if (response.status !== 200 || (code !== undefined && code !== '200') || outer?.success === false
    || body.success === false || result.status !== true || body.successCount !== 1 || body.failCount !== 0
    || (result.mode !== 'I' && result.mode !== 'U')) return { error: 'unverified' }
  return { status: result.mode === 'I' ? 'registered' : 'updated', productCode, customProductCode, shopCode }
}
