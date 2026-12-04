type ImportedSku = { sku: string; chineseName: string }
export type LocalOutboundImport = {
  rows: ImportedSku[]
  lastSkuCount: number
  lastNameCount: number
}

const emptyImport: LocalOutboundImport = { rows: [], lastSkuCount: 0, lastNameCount: 0 }
const skuPattern = /^[MV]\d{4}$/

export function outboundLocalImportKey(hostname: string, companyId: string, actorId: string) {
  if (!['localhost', '127.0.0.1', '[::1]', '::1'].includes(hostname) || !companyId || !actorId) return
  return `atelier:china-outbound-import:v1:${companyId}:${actorId}`
}

export function readOutboundLocalImport(key?: string): LocalOutboundImport {
  if (!key) return emptyImport
  try {
    const stored = JSON.parse(window.localStorage.getItem(key) ?? 'null') as LocalOutboundImport | null
    if (stored && Array.isArray(stored.rows) && stored.rows.every(row =>
      typeof row?.sku === 'string' && skuPattern.test(row.sku) && typeof row.chineseName === 'string')
      && Number.isSafeInteger(stored.lastSkuCount) && Number.isSafeInteger(stored.lastNameCount)) return stored
  } catch {
    // A blocked or unavailable browser store starts with the sample list.
  }
  return emptyImport
}

export function saveOutboundLocalImport(key: string, text: string): LocalOutboundImport {
  const incoming = parseOutboundImport(text)
  const merged = new Map(readOutboundLocalImport(key).rows.map(row => [row.sku, row]))
  for (const row of incoming) {
    if (row.chineseName || !merged.has(row.sku)) merged.set(row.sku, row)
  }
  const result = {
    rows: [...merged.values()],
    lastSkuCount: incoming.length,
    lastNameCount: incoming.filter(row => row.chineseName).length,
  }
  window.localStorage.setItem(key, JSON.stringify(result))
  return result
}

export function parseOutboundImport(text: string): ImportedSku[] {
  const [header, ...lines] = text.replace(/^\uFEFF/, '').trimEnd().split(/\r\n|\n|\r/)
  const columns = readTsvLine(header)
  const skuColumn = columns.indexOf('품번')
  const nameColumn = columns.indexOf('중국명')
  const colorColumn = columns.indexOf('컬러명')
  if ([skuColumn, nameColumn, colorColumn].includes(-1)) {
    throw new Error('TSV 파일의 품번, 중국명, 컬러명 머리글을 확인해 주세요.')
  }

  const rows = new Map<string, ImportedSku>()
  for (const line of lines) {
    const fields = readTsvLine(line)
    const sku = fields[skuColumn]?.normalize('NFKC').toUpperCase() ?? ''
    if (!skuPattern.test(sku)) continue
    const chineseName = [fields[nameColumn], fields[colorColumn]].filter(Boolean).join(' ')
    if (chineseName || !rows.has(sku)) rows.set(sku, { sku, chineseName })
  }
  if (!rows.size) throw new Error('가져올 M 또는 V 품번이 없습니다.')
  return [...rows.values()]
}

function readTsvLine(line: string) {
  const values = ('\t' + line).match(/\t(?:"(?:[^"]|"")*"(?=\t|$)|[^\t]*)/g) ?? []
  return values.map(value => value.replace(/^\t/, '').trim().replace(/^"((?:[^"]|"")*)"$/, (_quoted, contents: string) =>
    contents.replaceAll('""', '"').trim()))
}
