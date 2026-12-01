import { Buffer } from 'node:buffer'
import type { IncomingMessage } from 'node:http'
import {
  editableLiveProductCode,
  type LiveProductEditCheck,
  type LiveProductEditField,
  type LiveProductEditRequest,
} from '../../src/features/sabangnet/live-product-edit-contract.ts'

export const maxLiveProductEditBytes = 512 * 1024

export function readLiveProductEditBody(req: IncomingMessage, length: number): Promise<unknown> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = []
    let bytes = 0
    const timer = setTimeout(() => finish(), 5_000)

    function finish(value?: unknown) {
      clearTimeout(timer)
      req.off('data', onData)
      req.off('end', onEnd)
      req.off('error', onFailure)
      req.off('aborted', onFailure)
      resolve(value)
    }

    function onFailure() {
      finish()
    }

    function onData(chunk: Buffer) {
      bytes += chunk.length
      if (bytes > length) {
        finish()
        return
      }
      chunks.push(chunk)
    }

    function onEnd() {
      if (bytes !== length) return finish()
      try {
        const text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, bytes))
        finish(JSON.parse(text))
      } catch {
        finish()
      }
    }

    req.on('data', onData)
    req.once('end', onEnd)
    req.once('error', onFailure)
    req.once('aborted', onFailure)
  })
}

export function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

function onlyKeys(value: Record<string, unknown>, keys: readonly string[]) {
  return Object.keys(value).every(key => keys.includes(key))
}

function readField(value: unknown, extra: string[] = []): LiveProductEditField | undefined {
  const row = record(value)
  if (!row || !onlyKeys(row, ['previous', 'next', ...extra]) || typeof row.next !== 'string'
    || (row.previous !== null && typeof row.previous !== 'string')) return undefined
  return { previous: row.previous, next: row.next }
}

export function parseLiveProductEdit(value: unknown): LiveProductEditRequest | undefined {
  const row = record(value)
  if (!row || row.productCode !== editableLiveProductCode
    || !onlyKeys(row, ['productCode', 'printProductName', 'detailHtml', 'optionAliases'])) return undefined
  const edit: LiveProductEditRequest = { productCode: editableLiveProductCode }
  if (Object.hasOwn(row, 'printProductName')) {
    edit.printProductName = readField(row.printProductName)
    if (!edit.printProductName) return undefined
  }
  if (Object.hasOwn(row, 'detailHtml')) {
    edit.detailHtml = readField(row.detailHtml)
    if (!edit.detailHtml?.next.trim()) return undefined
  }
  if (Object.hasOwn(row, 'optionAliases')) {
    if (!Array.isArray(row.optionAliases)) return undefined
    const names = new Set<string>()
    edit.optionAliases = []
    for (const value of row.optionAliases) {
      const name = record(value)?.optionDetailName
      const field = readField(value, ['optionDetailName'])
      if (!field || typeof name !== 'string' || !name.trim() || names.has(name)) return undefined
      names.add(name)
      edit.optionAliases.push({ ...field, optionDetailName: name })
    }
  }
  return edit
}

type ProductEdit = {
  customProductCode: string
  prtProductName?: string
  productDetailDescription?: string
  optionInfo?: { optionEditCode: 'RESET'; options: { optionDetailName: string; abbreviationName: string }[] }
}

function getOptions(product: Record<string, unknown>) {
  const options = record(product.optionInfo)?.options
  return Array.isArray(options) ? options : undefined
}

export function productOptionNames(product: Record<string, unknown>) {
  const names = getOptions(product)?.map(option => record(option)?.optionDetailName)
  if (!names || !names.every(name => typeof name === 'string' && name.trim())) return undefined
  return names.sort()
}

function readActual(product: Record<string, unknown>, field: LiveProductEditCheck['field'], optionDetailName?: string) {
  let value: unknown
  if (field === 'optionAlias') {
    const options = getOptions(product)?.map(record).filter(row => row?.optionDetailName === optionDetailName)
    if (options?.length !== 1) return undefined
    value = options[0]?.abbreviationName
  } else {
    value = product[field === 'printProductName' ? 'prtProductName' : 'productDetailDescription']
  }
  return typeof value === 'string' ? value : value == null ? null : undefined
}

type RequestedEdit = LiveProductEditField & Pick<LiveProductEditCheck, 'field' | 'optionDetailName'>

export function planLiveProductEdit(request: LiveProductEditRequest, product: Record<string, unknown>, customProductCode: string) {
  const fields: RequestedEdit[] = []
  if (request.printProductName) fields.push({ field: 'printProductName', ...request.printProductName })
  if (request.detailHtml) fields.push({ field: 'detailHtml', ...request.detailHtml })
  for (const option of request.optionAliases ?? []) fields.push({ field: 'optionAlias', ...option })

  const requested: RequestedEdit[] = []
  const patch: ProductEdit = { customProductCode }
  for (const field of fields) {
    const actual = readActual(product, field.field, field.optionDetailName)
    if (actual !== field.previous && actual !== field.next) return undefined
    if (field.next !== field.previous) requested.push(field)
    if (field.next === actual) continue
    if (field.field === 'printProductName') patch.prtProductName = field.next
    if (field.field === 'detailHtml') patch.productDetailDescription = field.next
    if (field.field === 'optionAlias' && field.optionDetailName !== undefined) {
      patch.optionInfo ??= { optionEditCode: 'RESET', options: [] }
      patch.optionInfo.options.push({ optionDetailName: field.optionDetailName, abbreviationName: field.next })
    }
  }
  return { patch, requested }
}

export function verifyLiveProductEdit(
  changes: RequestedEdit[],
  product: Record<string, unknown> | undefined,
  redactText: (value: string) => string,
): LiveProductEditCheck[] {
  return changes.map(({ field, next, optionDetailName }) => {
    const actual = product ? readActual(product, field, optionDetailName) : undefined
    return {
      field,
      ...(optionDetailName !== undefined ? { optionDetailName: redactText(optionDetailName) } : {}),
      requested: redactText(next),
      actual: typeof actual === 'string' ? redactText(actual) : null,
      applied: actual === next,
    }
  })
}
