import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import * as XLSX from 'xlsx'

const src = fileURLToPath(new URL('../src/', import.meta.url))
const company = '00000000-0000-4000-8000-000000000001'
const brand = '00000000-0000-4000-8000-000000000002'
const account = '00000000-0000-4000-8000-000000000003'
const style = '00000000-0000-4000-8000-000000000004'
const objectPath = `${company}/style/${brand}/${style}/${'a'.repeat(64)}.webp`
const origin = 'https://cargo-list-photo.test'
const signedUrl = `${origin}/representative.webp?token=fixture`
const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64')
const lines = ['M0101', 'M0102', 'M0101'].map((styleNo, index) => ({
  id: `line-${index}`, styleNo, no: String(index + 1), name: `상품 ${index + 1}`,
  photo: '', qty: '6', perBox: '6', boxes: '1', note: '', requestNote: '',
}))
const savedRows = lines.map((line, index) => ({
  ...line, brandId: brand, shipmentId: 'shipment', lineId: line.id, rowNo: index + 1, partIndex: 0,
  quantity: 6, unitsPerBox: 6, boxCount: 1, stow: '', shippedAt: '2026-12-01',
  latestSlot: '', latestBoxCount: null, warehouseSlot: `A-${index + 1}`,
}))
const mockedModules = {
  'cargo-entry': `
    import { useState } from 'react'
    import { createRoot } from 'react-dom/client'
    import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
    import { CargoUnloadListDialog } from '@/features/logistics/CargoUnloadListDialog'
    import { CargoWarehouseSlotDialog } from '@/features/logistics/CargoWarehouseSlotDialog'
    const query = new QueryClient()
    function Fixture() {
      const [mode, setMode] = useState('unload')
      const common = { title: '입고 검증', brandId: '${brand}', brandName: '브랜드', shipmentId: 'shipment', onClose: () => setMode('') }
      return <>
        <button onClick={() => setMode('warehouse')}>창고정리 검증</button>
        <button onClick={() => setMode('slot')}>창고자리 검증</button>
        {mode === 'slot' && <CargoWarehouseSlotDialog {...common} onSave={async () => {}} />}
        {(mode === 'unload' || mode === 'warehouse') && <CargoUnloadListDialog key={mode} {...common}
          lines={${JSON.stringify(lines)}} shippedAt="2026-12-01" purpose={mode} tidySavedAt="2026-12-01" />}
      </>
    }
    window.reads = []
    window.signs = []
    window.prints = []
    window.print = () => {
      const root = document.querySelector('.cargo-unload-list-print, .cargo-warehouse-tidy-print')
      window.prints.push({ root: root.classList[0], printing: document.documentElement.className,
        images: [...root.querySelectorAll('td.photo img')].map(img => ({ source: img.src, ready: img.complete && img.naturalWidth > 0, loading: img.loading })) })
      window.dispatchEvent(new Event('afterprint'))
    }
    createRoot(document.querySelector('#root')).render(<QueryClientProvider client={query}><Fixture /></QueryClientProvider>)`,
  'cargo-auth': `export const useAuth = () => ({ ready: true, session: { user: { id: '${account}' } }, profile: { id: '${account}', companyId: '${company}', status: 'active' } })`,
  'cargo-api': `
    export const getActiveWarehouseInventorySet = async () => null
    export const getCargoInboundTidyRows = async () => ${JSON.stringify(savedRows)}
    export const listWarehouseLatestReceivedStockPositions = async () => []
    export const listWarehouseTidyPreviewStockPositions = async () => []
    export const refreshCargoInboundTidyRequestNotes = async () => []`,
  'cargo-labels': 'export const listWarehousePopularProductLabels = async () => []',
  'cargo-client': `export const getSupabase = () => ({
    from(table) {
      let scope, key, values
      return { select() { return this }, eq(...pair) { scope = pair; return this }, in(column, ids) { key = column; values = ids; return this },
        async abortSignal() { window.reads.push({ table, scope, key, values }); return { data: [{ id: '${style}', brand_id: '${brand}', style_no: 'M0101', representative_path: '${objectPath}', original_url: null }] } } }
    },
    auth: { getSession: async () => ({ data: { session: { user: { id: '${account}' }, access_token: 'fixture' } } }) },
    storage: { from(bucket) { return { setHeader() { return this }, createSignedUrls(paths) {
      window.signs.push({ bucket, paths })
      return new Promise(resolve => { window.releaseSigning = () => resolve({ data: paths.map(path => ({ path, signedUrl: '${signedUrl}' })) }) })
    } } } },
  })`,
}

const aliases = {
  '@/lib/api': 'cargo-api', '@/lib/supabase/auth': 'cargo-auth', '@/lib/supabase/client': 'cargo-client',
  '@/lib/supabase/warehouse-popular-product-labels': 'cargo-labels',
}
const artifact = await build({
  configFile: false, envDir: false, logLevel: 'error',
  resolve: { alias: [
    ...Object.entries(aliases).map(([find, replacement]) => ({ find, replacement })),
    { find: '@', replacement: src },
  ] },
  define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [{
    name: 'cargo-list-photo-fixture', enforce: 'pre',
    resolveId(id, importer) {
      let module = Object.hasOwn(mockedModules, id) ? id : undefined
      const absolute = importer && id.startsWith('.') ? path.resolve(path.dirname(importer), id) : ''
      if (absolute === path.join(src, 'lib/supabase/auth')) module = 'cargo-auth'
      if (absolute === path.join(src, 'lib/supabase/client')) module = 'cargo-client'
      if (id === 'cargo-entry' || id.endsWith(`${path.sep}cargo-entry`)) module = 'cargo-entry'
      if (module) return `\0${module}.tsx`
    },
    load: id => id.startsWith('\0cargo-') ? mockedModules[id.slice(1, -4)] : null,
  }, react()],
  build: { write: false, minify: false, lib: { entry: 'cargo-entry', name: 'CargoListFixture', formats: ['iife'] }, inlineDynamicImports: true },
})
const bundle = (Array.isArray(artifact) ? artifact[0] : artifact).output.find(item => item.type === 'chunk').code
const browser = await chromium.launch({ executablePath: process.env.ATELIER_CHROMIUM_BIN
  || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined) })
try {
  const page = await browser.newPage({ viewport: { width: 1450, height: 900 } })
  page.setDefaultTimeout(6_000)
  const imageRequests = []
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', route => {
    const url = route.request().url()
    if (url === `${origin}/`) return route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<style>.hidden{display:none}</style><div id="root"></div><script src="/fixture.js"></script>' })
    if (url === `${origin}/fixture.js`) return route.fulfill({ contentType: 'application/javascript', body: bundle })
    if (route.request().resourceType() === 'image') imageRequests.push(url)
    if (url === signedUrl) return route.fulfill({ contentType: 'image/png', body: pixel })
    return route.abort()
  })
  await page.goto(origin)
  await page.locator('.cargo-unload-list-print').waitFor({ state: 'attached' }).catch(async error => {
    throw new Error(`Cargo lists did not mount: ${errors.join('; ')} ${await page.locator('body').innerText()}`, { cause: error })
  })
  await page.getByRole('button', { name: '인쇄', exact: true }).click()
  await page.getByRole('button', { name: '인쇄 준비 중...', exact: true }).waitFor()
  await page.waitForFunction(() => Boolean(window.releaseSigning))
  assert.equal(await page.evaluate(() => window.prints.length), 0)
  await page.evaluate(() => window.releaseSigning())

  async function checkPrint(index, mode) {
    await page.waitForFunction(index => window.prints.length > index, index)
    const printed = await page.evaluate(index => window.prints[index], index)
    assert.equal(printed.root, `cargo-${mode}-print`)
    assert.equal(printed.printing, `printing-cargo-${mode}`)
    assert.deepEqual(printed.images, Array(2).fill({ source: signedUrl, ready: true, loading: 'eager' }))
  }
  async function checkWorkbook() {
    const downloading = page.waitForEvent('download')
    await page.getByRole('button', { name: '엑셀 다운로드', exact: true }).click()
    const file = await (await downloading).path()
    const workbook = XLSX.read(await readFile(file))
    const [header, ...body] = XLSX.utils.sheet_to_json(workbook.Sheets[workbook.SheetNames[0]], { header: 1, defval: '' })
    const photoColumn = header.indexOf('사진 URL')
    assert.notEqual(photoColumn, -1)
    assert.equal(body.length, 3)
    assert.ok(body.every(row => row[photoColumn] === ''))
    for (const value of ['M0101', 'M0102']) assert.ok(body.some(row => row.includes(value)))
    assert.ok(body.some(row => row.includes(6) || row.includes('6')))
    return body
  }

  await checkPrint(0, 'unload-list')
  await page.getByRole('img', { name: '상품 1', exact: true }).waitFor()
  await page.getByRole('button', { name: '하차용 목록 닫기', exact: true }).last().click()
  await page.getByRole('button', { name: '창고정리 검증', exact: true }).click()
  await page.getByRole('img', { name: '상품 1', exact: true }).waitFor()
  await page.getByRole('button', { name: '인쇄', exact: true }).click()
  await checkPrint(1, 'warehouse-tidy')
  await checkWorkbook()
  await page.getByRole('button', { name: '창고정리용 목록 닫기', exact: true }).last().click()
  await page.getByRole('button', { name: '창고자리 검증', exact: true }).click()
  await page.getByRole('img', { name: '상품 1', exact: true }).waitFor()
  const slotRows = await checkWorkbook()
  assert.ok(slotRows.some(row => row.includes('A-1')))
  assert.deepEqual(await page.evaluate(() => window.reads), [{ table: 'styles', scope: ['brand_id', brand], key: 'style_no', values: ['M0101', 'M0102'] }])
  assert.deepEqual(await page.evaluate(() => window.signs), [{ bucket: 'product-representative-images', paths: [objectPath] }])
  assert.ok(imageRequests.every(url => !url.includes('M_code')))
  assert.deepEqual(errors, [])
  console.log('Cargo lists: 3 screens, 2 print modes and 2 Excel downloads; 1 exact brand/SKU read, 1 signing batch.')
} finally {
  await browser.close()
}
