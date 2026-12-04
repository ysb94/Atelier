import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { compile } from '@tailwindcss/node'
import { Scanner } from '@tailwindcss/oxide'
import { build } from 'esbuild'
import ExcelJS from 'exceljs'
import { chromium, webkit } from 'playwright-core'

const root = process.cwd()
const src = path.join(root, 'src')

const { outputFiles: linkCheck } = await build({
  stdin: {
    resolveDir: root,
    contents: `
import assert from 'node:assert/strict'
import { listProductCodes } from '@/lib/supabase/product-codes'
import { listSabangnetProducts } from '@/lib/supabase/sabangnet-products'
import { singleCodeStyleId } from '@/features/data/sheet-linked-codes'
import { ranges } from 'link-api'
const codes = await listProductCodes('brand', 'own')
const products = await listSabangnetProducts('brand')
const own = codes.find(code => code.id === 'target')
const sabangnet = products.find(product => product.id === 'target')
assert.deepEqual(own.components.map(component => component.styleId), ['first', 'last'])
assert.deepEqual(sabangnet.styles.map(style => style.styleId), ['first', 'last'])
assert.equal(singleCodeStyleId(own), undefined)
for (const table of ['product_code_components', 'sabangnet_product_styles']) {
  assert.deepEqual(ranges.filter(call => call.table === table).map(call => call.range), [[0, 999], [1000, 1999]])
  assert.ok(ranges.filter(call => call.table === table).every(call => call.orders.join() === 'sort_order,id'))
}
console.log('Passed stable pagination of 1,001 links in each shared reader.')
`,
  },
  bundle: true,
  platform: 'node',
  format: 'esm',
  write: false,
  plugins: [{
    name: 'link-pagination-fixture',
    setup(builder) {
      builder.onResolve({ filter: /^(link-api|@\/lib\/supabase\/client)$/ }, () => ({ path: 'link-api', namespace: 'fixture' }))
      builder.onResolve({ filter: /^@\// }, ({ path: name }) =>
        builder.resolve(path.join(src, name.slice(2)), { kind: 'import-statement', resolveDir: root }))
      builder.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
        loader: 'js',
        contents: `
export const ranges = []
const markers = ['first', ...Array.from({ length: 999 }, (_, i) => 'set-' + i), 'last']
const connected = markers.map((style_id, sort_order) => {
  const product = style_id === 'first' || style_id === 'last' ? 'target' : 'set'
  return { product_code_id: product, product_id: product, style_id, sort_order, style_no: style_id, qty: 1 }
})
const products = ['target', 'set'].map((id) => ({ id, brand_id: 'brand', code: id, name: id,
  kind: 'own', values: {}, created_at: '2026-01-01', updated_at: '2026-01-01' }))
const data = {
  product_codes: products,
  sabangnet_products: products,
  product_code_components: connected,
  sabangnet_product_styles: connected,
  styles: markers.map(id => ({ id, style_no: id, name: id })),
}
export function getSupabase() {
  return { from(table) {
    let rows = data[table]
    let range
    let counted
    const orders = []
    const query = {
      select(_, options) { counted = options?.count === 'exact'; return query },
      eq(key, value) { rows = rows.filter(row => row[key] === value); return query },
      in(key, values) { rows = rows.filter(row => values.includes(row[key])); return query },
      order(key) { orders.push(key); return query },
      range(from, to) { range = [from, to]; return query },
      then(resolve) {
        if (range) ranges.push({ table, range, orders })
        const [from, to] = range ?? [0, 999]
        return Promise.resolve({ data: rows.slice(from, to + 1), error: null, count: counted ? rows.length : null }).then(resolve)
      },
    }
    return query
  } }
}
`,
      }))
    },
  }],
})
await import('data:text/javascript;base64,' + Buffer.from(linkCheck[0].contents).toString('base64'))

const source = {
  fixture: `
import { useSearchParams } from 'react-router-dom'
export const brands = [{ id: 'a', slug: 'fixture-a', name: '브랜드 A' }, { id: 'b', slug: 'fixture-b', name: '브랜드 B' }]
const byId = new Map(brands.map(brand => [brand.id, brand]))
export function useCompanyBrandScope() {
  const [params, setParams] = useSearchParams()
  const slugs = params.get('brands')?.split(',')
  const current = slugs ? brands.filter(brand => slugs.includes(brand.slug)) : brands
  function setSelectedSlugs(nextSlugs) {
    const next = new URLSearchParams(params)
    if (nextSlugs.length === brands.length) next.delete('brands')
    else next.set('brands', nextSlugs.join(','))
    next.delete('page')
    setParams(next, { replace: true })
  }
  return { brands, selectedBrands: current,
    selection: { canEdit: current.length === 1, isAll: current.length === brands.length },
    brandById: byId, setSelectedSlugs, loading: false, error: false }
}
const style = (brandId, id, styleNo, name) => ({
  brandId, id, styleNo, name, seasonId: 'season-' + brandId, category: '', gender: 'U', status: 'confirmed', colors: [], values: {}, customFields: {}
})
const styles = [
  { ...style('a', 'sku', 'M0001', '첫 상품'), planner: '담당 있음', values: { onHand: 12 } },
  style('a', 'blank', 'M0002', '빈 상품'),
  ...Array.from({ length: 60 }, (_, i) => style('a', 'rest-' + i, 'M1' + String(i).padStart(3, '0'), '나머지 ' + i)),
  style('b', 'sku', 'M0001', '다른 브랜드 상품 · ' + '아주 긴 상품명 테스트 '.repeat(20))
]
const field = (brandId, systemKey, label, owner, order) => ({
  id: brandId + '-' + systemKey, brandId, systemKey, label, owner, order, type: 'text', required: false, level: 'style', options: []
})
export async function getBrandFields(brandId) {
  return [
    field(brandId, 'styleNo', 'M번호', 'common', 0), field(brandId, 'name', '상품명(한글)', 'common', 1),
    field(brandId, 'sabangnetCode', '사방넷 코드', 'common', 2), field(brandId, 'planner', '기획 담당', 'planning', 3)
  ]
}
export async function getSeasonsByBrand(brandId) { return [{ id: 'season-' + brandId, brandId, code: 'FIXTURE', name: '시즌', status: 'active' }] }
export async function getStylesByBrand(brandId) { return styles.filter(row => row.brandId === brandId) }
export async function getStylesFilteredForBrands(ids, filter = {}) {
  return styles.filter(row => ids.includes(row.brandId)
    && (!filter.status || row.status === filter.status)
    && (!filter.seasonId || row.seasonId === filter.seasonId)
    && (!filter.search || [row.name, row.styleNo].some(text => text.toLowerCase().includes(filter.search.toLowerCase()))))
}
export async function getStylesPageForBrands(ids, filter, offset, size) {
  const all = await getStylesFilteredForBrands(ids, filter)
  return { rows: all.slice(offset, offset + size), total: all.length }
}
function component(styleId = 'sku', qty = 1) { return { styleId, styleNo: styleId === 'sku' ? 'M0001' : 'M0002', qty } }
function barcode(brandId, code, kind, targetId, values = {}, components = [component()]) {
  return { brandId, id: brandId + '-' + code, code, name: '이름 ' + code, kind, usageTargetId: targetId,
    values, components, weightG: 0, widthCm: 11, heightCm: 12, depthCm: 13, note: '' }
}
let codes = [
  barcode('a', '001', 'own', null, { 'batch-a': 'A 등록값' }),
  barcode('a', '002', 'own', null),
  barcode('a', '003', 'own', null, { 'batch-a': '표시하면 안 됨' }, [component('sku', 2)]),
  barcode('a', '004', 'own', null, {}, [component(), component('blank')]),
  barcode('b', '005', 'own', null, { 'batch-b': 'B 등록값' }),
  barcode('a', 'P01', 'partner', 'partner-a', { 'partner-field-a': 'A 업체값' }),
  barcode('a', 'P02', 'partner', 'partner-a', {}, [component('sku', 2)]),
  barcode('b', 'P01', 'partner', 'partner-b', { 'partner-field-b': 'B 업체값' }),
  barcode('a', 'PACK', 'partner', 'pack-only', {}, [component(), component('blank')]),
]
export const calls = []
export async function getProductCodes(brandId, kind, targetId) {
  calls.push([brandId, kind, targetId ?? null])
  return codes.filter(code => code.brandId === brandId && code.kind === kind && (!targetId || code.usageTargetId === targetId))
}
function target(brandId, id, name) { return { brandId, id, name, displayName: name, active: true } }
export const partner = target('a', 'partner-a', '테스트 업체')
const targets = [partner, target('b', 'partner-b', '테스트 업체'), target('a', 'pack-only', '세트 전용')]
export async function getCodeUsageTargets(brandId) { return targets.filter(target => target.brandId === brandId) }
export async function getPartnerBarcodeFields(brandId) {
  return [{ id: 'partner-field-' + brandId, label: '업체 메모', type: 'text', order: 1 }]
}
export async function replacePartnerCodes(brandId, targetId, updated) {
  codes = codes.filter(code => code.brandId !== brandId || code.usageTargetId !== targetId)
    .concat(updated.map(row => ({ ...row, brandId, usageTargetId: targetId, kind: 'partner' })))
}
export async function replacePartnerBarcodeFields() { throw new Error('헤더를 쓰지 않아야 합니다') }
const sabangnetProduct = (brandId, code, refs, values = {}) => ({
  brandId, id: brandId + '-' + code, code, name: '사방넷 ' + code, styles: refs.map(ref => component(ref)), values
})
const sabangnet = [
  sabangnetProduct('a', '0001', ['sku'], { 'sb-note-a': '사방넷 원문' }),
  sabangnetProduct('a', '0002', ['sku'], { 'sb-note-a': '두 번째 원문' }),
  sabangnetProduct('a', '0003', ['sku', 'blank']),
  sabangnetProduct('b', '0004', ['sku']),
]
export async function getSabangnetProducts(brandId) { return sabangnet.filter(row => row.brandId === brandId) }
export async function getSabangnetStyleCodes(brandId) {
  calls.push(['legacy', brandId])
  return sabangnet.filter(row => row.brandId === brandId).flatMap(row => row.styles.map(({ styleId }) => ({ styleId, code: row.code })))
}
function registered(brandId, table) {
  const row = (id, label, system_key, sort_order, type = 'text') => ({ id, label, system_key, sort_order, type })
  if (table === 'barcode_fields') return [
    row('own-code', '88코드', 'code', 0), row('own-name', '바코드 상품명', 'name', 1),
    row('own-weight', '무게(g)', 'weightG', 2, 'number'), row('batch-' + brandId, '바코드 메모', null, 3)
  ]
  if (table !== 'sabangnet_fields') throw new Error('Unexpected read: ' + table)
  return [row('sb-code', '사방넷 코드', 'code', 0), row('sb-name', '사방넷 상품명', 'name', 1),
    row('sb-ref', 'M번호 리스트', 'styles', 2), row('sb-note-' + brandId, '사방넷 메모', null, 3)]
}
export function getSupabase() {
  return { from: (table) => ({ select: () => ({ eq: (_, id) => ({ order: async () => ({ data: registered(id, table), error: null }) }) }) }) }
}
const indexes = new Map()
export function useStyleCategoryIndexes() { return { indexes } }
export function isSupabaseConfigured() { return false }
`,
  entry: `
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { BrowserRouter, Route, Routes, useLocation } from 'react-router-dom'
import { DataSheetPage } from '@/features/data/DataSheetPage'
import { PartnerCodeListPanel } from '@/features/codes/PartnerCodeListPanel'
import { WorkspaceTabActivityContext } from '@/components/layout/workspace-tab-activity'
import { calls, partner } from 'fixture'
const query = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000, refetchOnWindowFocus: false } } })
window.sheetCalls = calls
function Detail() { return <div data-testid="detail">{useLocation().pathname}</div> }
function App() {
  const [upload, setUpload] = useState(false)
  return <><button onClick={() => setUpload((current) => !current)}>{upload ? '시트 복귀' : '업로드 열기'}</button>
    {upload ? <PartnerCodeListPanel brandId="a" partner={partner} /> : null}
    <div hidden={upload} style={{ paddingInline: 16 }}><WorkspaceTabActivityContext.Provider value={!upload}><Routes>
      <Route path="/data/:owner" element={<DataSheetPage />}><Route path=":brand/:style" element={<Detail />} /></Route>
    </Routes></WorkspaceTabActivityContext.Provider></div>
  </>
}
createRoot(document.getElementById('root')).render(<QueryClientProvider client={query}><BrowserRouter><App /></BrowserRouter></QueryClientProvider>)
`,
}

const mocked = new Set([
  'lib/api', 'lib/supabase/client', 'lib/products/use-style-category-index', 'components/layout/company-brand-scope',
])
const { outputFiles } = await build({
  entryPoints: ['sheet-entry'],
  bundle: true,
  format: 'esm',
  jsx: 'automatic',
  write: false,
  define: { 'import.meta.env': '{"DEV":false}', 'process.env.NODE_ENV': '"production"' },
  plugins: [{
    name: 'sheet-browser-fixture',
    setup(builder) {
      builder.onResolve({ filter: /^(sheet-entry|fixture)$/ }, ({ path: name }) => ({
        path: name === 'sheet-entry' ? 'entry' : 'fixture', namespace: 'fixture',
      }))
      builder.onResolve({ filter: /^(@\/|\.\/)/ }, ({ path: name, importer }) => {
        const relative = name.startsWith('@/') ? name.slice(2)
          : path.relative(src, path.resolve(path.dirname(importer), name)).replaceAll(path.sep, '/')
        if (mocked.has(relative)) return { path: 'fixture', namespace: 'fixture' }
        if (name.startsWith('@/')) return builder.resolve(path.join(src, relative), { kind: 'import-statement', resolveDir: root })
      })
      builder.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path: name }) => ({
        contents: source[name], loader: 'tsx', resolveDir: root,
      }))
    },
  }],
})

const scanner = new Scanner({ sources: [
  { base: path.join(src, 'features/data'), pattern: '**/*.{ts,tsx}', negated: false },
  { base: path.join(src, 'components'), pattern: '**/*.{ts,tsx}', negated: false },
] })
const tailwind = await compile(await readFile(path.join(src, 'index.css'), 'utf8'), { base: src, onDependency() {} })
const css = tailwind.build(scanner.scan())
const site = 'https://sheet.example.test'
const fixtureHtml = '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script type="module" src="/app.js"></script>'
const engine = process.env.ATELIER_TEST_BROWSER === 'webkit' ? webkit : chromium
const browser = await engine.launch({
  executablePath: engine === chromium
    ? process.env.ATELIER_TEST_CHROMIUM || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined)
    : undefined,
})
try {
  const page = await browser.newPage({ viewport: { width: 840, height: 760 } })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.origin !== site) return route.abort()
    if (url.pathname === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: outputFiles[0].text })
    if (url.pathname === '/app.css') return route.fulfill({ contentType: 'text/css', body: css })
    return route.fulfill({ contentType: 'text/html; charset=utf-8', body: fixtureHtml })
  })
  await page.goto(site + '/data/all')
  const table = page.locator('table').first()
  const first = table.locator('tbody tr').filter({ hasText: '첫 상품' })
  await first.getByText('A 등록값', { exact: true }).waitFor()
  await table.getByText('B 업체값', { exact: true }).waitFor()
  assert.equal(await table.locator('thead tr').count(), 2)
  for (const name of ['상품 기본 정보', '88코드 관리', '사방넷코드 관리', '거래처 · 테스트 업체 (브랜드 A)', '거래처 · 테스트 업체 (브랜드 B)']) {
    const group = table.getByRole('columnheader', { name, exact: true })
    assert.ok(Number(await group.getAttribute('colspan')) > 1, name)
  }
  assert.equal(await first.getByText('001', { exact: true }).count(), 1)
  assert.equal(await first.getByText('002', { exact: true }).count(), 1)
  assert.equal(await first.getByText('B 등록값', { exact: true }).count(), 0)
  assert.equal(await first.getByText('B 업체값', { exact: true }).count(), 0)
  assert.equal(await table.getByText(/^(003|004|0003|P02|PACK|세트 전용)$/).count(), 0)
  const noteLines = first.locator('td').filter({ has: page.getByText('A 등록값', { exact: true }) }).locator('div')
  assert.deepEqual(await noteLines.allTextContents(), ['A 등록값', '—'])
  assert.equal(await first.getByText('0', { exact: true }).count(), 2)
  assert.equal(await first.getByText('두 번째 원문', { exact: true }).count(), 1)
  const lineTop = async (value) => (await first.getByText(value, { exact: true }).boundingBox()).y
  assert.equal(await lineTop('001'), await lineTop('A 등록값'))
  assert.equal(await lineTop('0002'), await lineTop('두 번째 원문'))
  assert.equal(await table.locator('tbody tr').filter({ hasText: '빈 상품' }).getByText('—', { exact: true }).count() > 3, true)
  assert.equal(await page.evaluate(() => window.sheetCalls.some(([kind]) => kind === 'legacy')), false)

  const filters = page.getByRole('region', { name: '상품 검색 및 필터' })
  const settings = page.getByRole('region', { name: '표 표시 설정' })
  const scroller = table.locator('..')
  for (const width of [1440, 1024, 768, 390]) {
    await page.setViewportSize({ width, height: 740 })
    const [filterBox, settingsBox, tableBox] = await Promise.all([
      filters.boundingBox(), settings.boundingBox(), scroller.boundingBox()
    ])
    assert.ok(filterBox.y < settingsBox.y && settingsBox.y < tableBox.y, `reading order at ${width}px`)
    assert.ok(Math.abs(filterBox.x - tableBox.x) <= 1, `toolbar and table alignment at ${width}px`)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `page overflow at ${width}px`)
  }
  const stockHeader = table.getByRole('columnheader', { name: '총재고', exact: true })
  assert.equal(await stockHeader.evaluate(element => getComputedStyle(element).textAlign), 'right')
  const stockCell = first.getByRole('cell', { name: '12', exact: true })
  assert.equal(await stockCell.evaluate(element => getComputedStyle(element).fontVariantNumeric), 'tabular-nums')
  await page.setViewportSize({ width: 840, height: 760 })

  await table.evaluate(element => { element.parentElement.scrollLeft = 420; element.parentElement.scrollTop = 260 })
  const boxes = await table.evaluate(element => {
    const scroller = element.parentElement
    const top = scroller.getBoundingClientRect()
    const [group, columns] = element.tHead.rows
    const first = columns.cells[0].getBoundingClientRect()
    const second = columns.cells[1].getBoundingClientRect()
    const cell = element.tBodies[0].rows[10].cells[1].getBoundingClientRect()
    return { sx: scroller.scrollLeft, sy: scroller.scrollTop, x: top.x, y: top.y,
      groupTop: group.getBoundingClientRect().y, groupBottom: group.getBoundingClientRect().bottom, first, second, cell }
  })
  assert.ok(boxes.sx > 0 && boxes.sy > 0)
  assert.ok(Math.abs(boxes.groupTop - boxes.y) <= 2)
  assert.ok(Math.abs(boxes.first.y - boxes.groupBottom) <= 1)
  assert.ok(Math.abs(boxes.first.x - boxes.x) <= 2)
  assert.ok(Math.abs(boxes.second.x - boxes.first.right) <= 1)
  assert.ok(Math.abs(boxes.cell.x - boxes.second.x) <= 1)
  await page.setViewportSize({ width: 390, height: 740 })
  await table.evaluate(element => { element.parentElement.scrollLeft = 430; element.parentElement.scrollTop = 0 })
  await page.waitForFunction(() => {
    const table = document.querySelector('table')
    const area = table.parentElement.getBoundingClientRect()
    const [number, name] = table.tHead.rows[1].cells
    const first = number.getBoundingClientRect()
    const second = name.getBoundingClientRect()
    const visible = document.elementFromPoint(area.right - 24, second.y + second.height / 2)?.closest('th')
    return area.right <= innerWidth && second.right <= area.right - 70
      && Math.abs(second.x - first.right) <= 1 && table.tHead.rows[1].contains(visible) && visible !== number && visible !== name
  })
  await page.setViewportSize({ width: 840, height: 760 })
  await table.evaluate(element => { element.parentElement.scrollLeft = 0; element.parentElement.scrollTop = 0 })
  await first.getByText('첫 상품', { exact: true }).click()
  assert.equal(await page.getByTestId('detail').textContent(), '/data/all/fixture-a/M0001')
  await table.getByRole('button', { name: '상품명', exact: true }).focus()
  await page.keyboard.press('Enter')
  await table.locator('thead th[aria-sort="ascending"]').filter({ hasText: '상품명' }).waitFor()
  assert.equal(await table.getByRole('columnheader', { name: '상품명', exact: true }).getAttribute('aria-sort'), 'ascending')

  const before = await page.evaluate(() => window.sheetCalls.filter(call => call[0] === 'a' && call[1] === 'partner' && call[2] === null).length)
  await page.getByRole('button', { name: '업로드 열기' }).click()
  await page.getByText('A 업체값', { exact: true }).filter({ visible: true }).waitFor()
  await page.locator('input[type=file]').setInputFiles({
    name: 'fixture.csv', mimeType: 'text/csv',
    buffer: Buffer.from('테스트 업체 바코드,업체 메모,구성\nP99,업로드 반영,M0001\n'),
  })
  await page.getByText('업로드 반영', { exact: true }).filter({ visible: true }).waitFor()
  await page.getByRole('button', { name: '시트 복귀' }).click()
  await first.getByText('업로드 반영', { exact: true }).waitFor()
  assert.equal(await first.getByText('P99', { exact: true }).count(), 1)
  assert.equal(await first.getByText('P01', { exact: true }).count(), 0)
  assert.equal(await table.locator('tbody tr').filter({ hasText: '다른 브랜드 상품' }).getByText('P01', { exact: true }).count(), 1)
  assert.equal(await page.evaluate(() => window.sheetCalls.filter(call => call[0] === 'a' && call[1] === 'partner' && call[2] === null).length), before + 1)

  // Check the single-brand sheet has the original department columns and the one canonical Sabangnet code column.
  await page.goto(site + '/data/all?brands=fixture-a')
  await table.getByText('88코드 관리', { exact: true }).waitFor()
  await page.locator('select').filter({ has: page.locator('option[value="fixture-a"]') }).selectOption('fixture-a')
  await table.getByRole('columnheader', { name: '기획', exact: true }).waitFor()
  assert.equal(await table.getByRole('button', { name: '사방넷 코드', exact: true }).count(), 1)
  const exported = page.waitForEvent('download')
  await page.getByRole('button', { name: '내보내기', exact: true }).click()
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.read(await (await exported).createReadStream())
  const headers = workbook.worksheets[0].getRow(1).values
  assert.ok(headers.includes('M번호') && headers.includes('상품명(한글)') && headers.includes('사방넷 코드'))
  assert.ok(!headers.includes('바코드 메모') && !headers.includes('업체 메모'))
  await page.getByRole('link', { name: '기획', exact: true }).click()
  await table.locator('thead tr').nth(1).waitFor({ state: 'detached' })
  await table.getByRole('button', { name: '기획 담당', exact: true }).waitFor()
  assert.equal(await table.locator('thead tr').count(), 1)
  assert.equal(await table.getByText('88코드 관리', { exact: true }).count(), 0)

  const applied = filters.getByRole('group', { name: '적용한 조건' })
  const search = filters.getByRole('textbox', { name: '검색', exact: true })
  const toggleColumns = () => settings.getByRole('button', { name: /^열 표시/ })
  const field = () => page.getByRole('checkbox', { name: /기획 담당/ })
  const column = () => table.getByRole('button', { name: '기획 담당', exact: true })
  const chooseOwner = name => settings.getByRole('navigation', { name: '열 범위' }).getByRole('link', { name, exact: true }).click()
  await chooseOwner('전체')
  await settings.getByRole('status').filter({ hasText: '표시 62행 · 전체 62건' }).waitFor()
  await settings.getByRole('combobox', { name: '페이지당 행' }).selectOption('50')
  await settings.getByRole('status').filter({ hasText: '표시 50행 · 전체 62건' }).waitFor()
  await page.getByRole('button', { name: '다음', exact: true }).click()
  await settings.getByRole('status').filter({ hasText: '표시 12행 · 전체 62건' }).waitFor()
  await column().click()
  await applied.getByRole('button', { name: '정렬 해제' }).getByText('기획 담당 · 오름차순').waitFor()
  await filters.getByRole('combobox', { name: '빈칸 항목' }).selectOption('planner')
  await applied.getByRole('button', { name: '빈칸 해제' }).getByText('기획 담당').waitFor()
  await settings.getByRole('status').filter({ hasText: '표시 50행 · 전체 61건' }).waitFor()
  await toggleColumns().click()
  await field().uncheck()
  await column().waitFor({ state: 'detached' })
  await page.keyboard.press('Escape')
  await page.getByRole('dialog', { name: '열 표시 설정' }).waitFor({ state: 'hidden' })
  assert.equal(await column().count(), 0)
  assert.equal(await applied.getByRole('button', { name: '정렬 해제' }).count(), 1)
  assert.equal(await applied.getByRole('button', { name: '빈칸 해제' }).count(), 1)
  const hiddenExport = page.waitForEvent('download')
  await page.getByRole('button', { name: '내보내기', exact: true }).click()
  const hiddenWorkbook = new ExcelJS.Workbook()
  await hiddenWorkbook.xlsx.read(await (await hiddenExport).createReadStream())
  assert.ok(hiddenWorkbook.worksheets[0].getRow(1).values.includes('기획 담당'), 'display-only hiding does not remove export columns')
  await applied.getByRole('button', { name: '정렬 해제' }).click()
  await applied.getByRole('button', { name: '빈칸 해제' }).click()
  await chooseOwner('기획')
  await column().waitFor()
  await chooseOwner('전체')
  assert.equal(await column().count(), 0, 'column setting stays scoped to owner')
  await filters.getByRole('combobox', { name: '브랜드', exact: true }).selectOption('fixture-b')
  await column().waitFor()
  await filters.getByRole('combobox', { name: '브랜드', exact: true }).selectOption('fixture-a')
  await table.getByText('첫 상품', { exact: true }).waitFor()
  assert.equal(await column().count(), 0, 'column setting stays scoped to brand')

  await filters.getByRole('combobox', { name: '출시 기획', exact: true }).selectOption('season-a')
  await filters.getByRole('combobox', { name: '상태', exact: true }).selectOption('confirmed')
  await applied.getByRole('button', { name: '출시 기획 해제' }).waitFor()
  await applied.getByRole('button', { name: '상태 해제' }).waitFor()
  await search.dispatchEvent('compositionstart')
  await search.fill('없는 상품')
  await page.waitForTimeout(325)
  assert.equal(new URL(page.url()).searchParams.has('q'), false, 'IME does not submit partial text')
  await search.dispatchEvent('compositionend')
  await page.getByText('조건에 맞는 상품이 없습니다').waitFor()
  await settings.getByRole('status').filter({ hasText: '표시 0행 · 전체 0건' }).waitFor()
  await applied.getByRole('button', { name: '검색 해제' }).click()
  assert.equal(await search.inputValue(), '')
  await search.fill('M0001')
  await settings.getByRole('status').filter({ hasText: '표시 1행 · 전체 1건' }).waitFor()
  await applied.getByRole('button', { name: '조건 초기화' }).click()
  await settings.getByRole('status').filter({ hasText: '표시 50행 · 전체 63건' }).waitFor()
  assert.equal(await applied.count(), 0)
  assert.deepEqual(errors, [])
  console.log('Passed linked codes, export, upload refresh, four viewport layouts, numeric alignment, keyboard sorting, sticky layout, scoped column visibility, IME, conditions, pagination and empty results.')
} finally {
  await browser.close()
}
