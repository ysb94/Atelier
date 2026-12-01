import { isLiveProductCode } from './live-product-contract.ts'

export type SabangnetSendHistoryRow = { shopName: string; mallProductCode: string }
export type SabangnetSendHistory = { importedAt: string; rows: SabangnetSendHistoryRow[] }

const sendHistoryUrl = 'https://sbadmin01.sabangnet.co.kr/#/popup/views/pages/product/component/product-inquiry/product-send-shma-popup.vue'
const kakaoStyle = '카카오스타일 (지그재그, 포스티)'
const kakaoLogo = /(?:^|[^a-z0-9_])shop0444(?:$|[^a-z0-9_])/i

export function getSabangnetSendHistoryUrl(code: string): string | null {
  if (!isLiveProductCode(code)) return null
  return `${sendHistoryUrl}?${new URLSearchParams({ menuNo: '533', prdNo: code })}`
}

function cleanShopName(value: string) {
  const name = value.trim().replace(/\s+/gu, ' ')
  if (/[<>@]/u.test(name) || /https?:\/\//i.test(name)) return ''
  return kakaoLogo.test(name) ? kakaoStyle : name
}

function cleanMallCode(value: string) {
  const code = value.trim()
  return !code.includes('://') && /^[\p{L}\p{N}][\p{L}\p{N}._:+/-]*$/u.test(code) ? code : ''
}

function normalizeRows(rows: readonly SabangnetSendHistoryRow[]): SabangnetSendHistoryRow[] {
  const unique = new Map<string, SabangnetSendHistoryRow>()
  for (const row of rows) {
    const mallProductCode = cleanMallCode(row.mallProductCode)
    if (!mallProductCode) continue
    const shopName = cleanShopName(row.shopName)
    const key = JSON.stringify([shopName, mallProductCode])
    unique.set(key, { shopName, mallProductCode })
  }
  return [...unique.values()]
}

function headerColumns(row: HTMLTableRowElement) {
  const cells = Array.from(row.cells, cell => (cell.textContent ?? '').replace(/\s+/gu, ''))
  const shopIndex = cells.findIndex(text => text === '쇼핑몰판매ID' || text === '쇼핑몰')
  const codeIndex = cells.findIndex(text => text === '쇼핑몰상품코드상품명' || text === '쇼핑몰상품코드')
  return shopIndex >= 0 && codeIndex > shopIndex
    && cells.some(text => text.includes('송신구분') && /송신No\.?/i.test(text))
    ? { shopIndex, codeIndex, width: cells.length } : null
}

function shopNameFromCell(cell: HTMLTableCellElement) {
  const logos = Array.from(cell.querySelectorAll('img'))
  if (logos.some(logo => ['src', 'alt', 'title'].some(attribute => kakaoLogo.test(logo.getAttribute(attribute) ?? '')))) {
    return kakaoStyle
  }
  const labels = Array.from(new Set([
    ...logos.flatMap(logo => [logo.getAttribute('alt') ?? '', logo.getAttribute('title') ?? '']),
  ].map(cleanShopName).filter(name => name && !/^(?:logo|image|쇼핑몰|판매ID|shop\d+)$/i.test(name))))
  if (labels.length === 1) return labels[0]
  if (logos.length > 0) return ''
  const text = cell.ownerDocument.createTreeWalker(cell, NodeFilter.SHOW_TEXT)
  for (let node = text.nextNode(); node; node = text.nextNode()) {
    if (node.parentElement?.closest('script,style,template') || !node.textContent?.trim()) continue
    const first = cleanShopName(node.textContent.trimStart().split(/\r?\n/u, 1)[0])
    return /[가-힣]/u.test(first) ? first : ''
  }
  return ''
}

function readHtmlRow(row: HTMLTableRowElement, shopIndex: number, codeIndex: number): SabangnetSendHistoryRow | null {
  const links = Array.from(row.cells[codeIndex].querySelectorAll('a'))
  const codes = new Set(links.map(link => cleanMallCode(link.textContent ?? '')).filter(Boolean))
  return codes.size === 1
    ? { shopName: shopNameFromCell(row.cells[shopIndex]), mallProductCode: [...codes][0] }
    : null
}

function hasHtmlSendHistoryMarker(content: DocumentFragment) {
  const text = content.ownerDocument.createTreeWalker(content, NodeFilter.SHOW_TEXT)
  for (let node = text.nextNode(); node; node = text.nextNode()) {
    if (node.textContent?.trim() === '송신내역' && !node.parentElement?.closest('script,style,template')) return true
  }
  return false
}

function rowsFromHtml(html: string, textHasMarker: boolean): SabangnetSendHistoryRow[] | null {
  if (typeof document === 'undefined' || !html) return null
  const template = document.createElement('template')
  template.innerHTML = html
  const tables = Array.from(template.content.querySelectorAll('table')).filter(table => !table.parentElement?.closest('table'))
  let pendingHeader: ReturnType<typeof headerColumns> = null
  let recognized = false
  const rows: SabangnetSendHistoryRow[] = []
  for (const table of tables) {
    let columns = pendingHeader
    pendingHeader = null
    let tableHeader: ReturnType<typeof headerColumns> = null
    let dataRows = 0
    for (const row of Array.from(table.rows)) {
      const header = headerColumns(row)
      if (header) {
        recognized = true
        columns = header
        tableHeader = header
        continue
      }
      if (!columns || row.cells.length !== columns.width || row.querySelector('th')) continue
      dataRows++
      const parsed = readHtmlRow(row, columns.shopIndex, columns.codeIndex)
      if (parsed) rows.push(parsed)
    }
    if (dataRows === 0) pendingHeader = tableHeader
  }
  if (recognized) return rows
  if (!textHasMarker && !hasHtmlSendHistoryMarker(template.content)) return null

  for (const table of tables) {
    const matches: SabangnetSendHistoryRow[] = []
    for (const row of Array.from(table.rows)) {
      if (row.cells.length !== 5 || Array.from(row.cells).some(cell => cell.tagName !== 'TD')) continue
      if (!isLiveProductCode(row.cells[0].textContent?.trim() ?? '')) continue
      const logos = Array.from(row.cells[2].querySelectorAll('img'))
      if (!logos.some(logo => /(?:^|\/)shop\d{4}\.gif(?:$|[?#])/i.test(logo.getAttribute('src') ?? ''))) continue
      const parsed = readHtmlRow(row, 2, 3)
      if (parsed) matches.push(parsed)
    }
    if (matches.length) return matches
  }
  return null
}

export function parseSabangnetSendHistoryPaste(text: string, html?: string): SabangnetSendHistoryRow[] {
  const textHasMarker = text.trimStart().split(/\r?\n/u, 1)[0].trim() === '송신내역'
  const htmlRows = html ? rowsFromHtml(html, textHasMarker) : null
  if (htmlRows) return normalizeRows(htmlRows)
  if (/송신\s*No[\s\S]*쇼핑몰\s*상품\s*코드/i.test(text)) return []
  return normalizeRows(text.split(/\r?\n/u).flatMap(line => {
    const cells = line.split('\t')
    if (cells.length === 1 && !textHasMarker) return [{ shopName: '', mallProductCode: cells[0] }]
    if (cells.length === 2) return [{ shopName: cells[0], mallProductCode: cells[1] }]
    return []
  }))
}

function storageKey(actor: string, code: string) {
  return actor && !/[^a-z0-9_-]/i.test(actor) && isLiveProductCode(code)
    ? `atelier:sabangnet-send-history:v1:${actor}:${code}` : null
}

function storedRow(value: unknown): value is SabangnetSendHistoryRow {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const row = value as Record<string, unknown>
  return Object.keys(row).length === 2 && typeof row.shopName === 'string' && typeof row.mallProductCode === 'string'
    && cleanShopName(row.shopName) === row.shopName && cleanMallCode(row.mallProductCode) === row.mallProductCode
    && row.mallProductCode !== ''
}

export function readSabangnetSendHistory(storage: Storage, actor: string, code: string): SabangnetSendHistory | null {
  const key = storageKey(actor, code)
  if (!key) return null
  try {
    const raw = storage.getItem(key)
    if (raw === null) return null
    const value: unknown = JSON.parse(raw)
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null
    const { importedAt, rows } = value as Record<string, unknown>
    if (Object.keys(value).length !== 2 || typeof importedAt !== 'string'
      || new Date(importedAt).toISOString() !== importedAt || !Array.isArray(rows) || !rows.every(storedRow)) return null
    const normalized = normalizeRows(rows)
    return normalized.length === rows.length ? { importedAt, rows: normalized } : null
  } catch {
    return null
  }
}

export function saveSabangnetSendHistory(
  storage: Storage, actor: string, code: string, rows: readonly SabangnetSendHistoryRow[],
): SabangnetSendHistory {
  const key = storageKey(actor, code)
  if (!key) throw new TypeError('송신내역 저장에 필요한 계정 또는 상품번호가 올바르지 않습니다.')
  const history = { importedAt: new Date().toISOString(), rows: normalizeRows(rows) }
  storage.setItem(key, JSON.stringify(history))
  return history
}
