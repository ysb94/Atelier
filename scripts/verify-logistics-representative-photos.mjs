import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { chromium } from 'playwright-core'
import { build } from 'vite'

const src = fileURLToPath(new URL('../src/', import.meta.url))
const uuid = number => '00000000-0000-4000-8000-' + String(number).padStart(12, '0')
const [company, brand, account] = [1, 2, 3].map(uuid)
const origin = 'https://logistics-representative.test'
const source = id => `${origin}/photo/${id}.webp`
const rows = Array.from({ length: 40 }, (_, index) => {
  const id = uuid(index + 10)
  return { id, brand_id: brand, style_no: 'M' + (101 + index), representative_path: `${company}/style/${brand}/${id}/${'a'.repeat(64)}.webp` }
})
const finderCard = (row, index) => ({
  positionId: 'position-' + index, styleId: row.id, styleNo: row.style_no, productName: '상품 ' + index,
  reviewFlags: [], locationBase: 'A1', locationDisplay: 'A1', inboundCount: 2, receivedOnLabel: '12/04',
  usagePriority: 'fifo', quantityStatus: 'unknown',
})
const lines = rows.map((row, index) => ({
  id: row.id, no: String(index + 1), styleNo: row.style_no, name: '상품 ' + index,
  qty: '3', perBox: '3', boxes: '1', photo: '', note: '', requestNote: '',
}))
lines.push({ ...lines[0], id: 'manual', no: '41', styleNo: '', name: '수기 상품', photo: origin + '/manual.png' })

const fixtures = {
  'logistics-entry': `
    import { useState } from 'react'
    import { createRoot } from 'react-dom/client'
    import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
    import { BrowserRouter } from 'react-router-dom'
    import { BrandScope } from '@/components/layout/brand-context'
    import { CargoInspectionDialog } from '@/features/logistics/CargoInspectionDialog'
    import { WarehouseFinderPage } from '@/features/logistics/WarehouseFinderPage'
    const query = new QueryClient()
    const brand = { id: '${brand}', companyId: '${company}', name: '검증 브랜드', slug: 'fixture' }
    window.photoReads = []
    window.signedPaths = []
    window.prints = []
    window.print = () => {
      window.prints.push([...document.querySelectorAll('.cargo-inspection-print img')].map(image => ({
        src: image.src, ready: image.complete && image.naturalWidth > 0,
      })))
      window.dispatchEvent(new Event('afterprint'))
    }
    function Fixture() {
      const [inspection, setInspection] = useState(true)
      return inspection
        ? <CargoInspectionDialog title="입고 검수" brandId={brand.id} brandName={brand.name} lines={${JSON.stringify(lines)}} onClose={() => setInspection(false)} />
        : <WarehouseFinderPage />
    }
    createRoot(document.querySelector('#root')).render(<BrowserRouter><QueryClientProvider client={query}>
      <BrandScope brand={brand}><Fixture /></BrandScope>
    </QueryClientProvider></BrowserRouter>)
  `,
  'logistics-auth': `export const useAuth = () => ({ ready: true, session: { user: { id: '${account}' } }, profile: { id: '${account}', companyId: '${company}', status: 'active' } })`,
  'logistics-api': `
    export const getActiveWarehouseInventorySet = async () => null
    export const getBrands = async () => []
    export const searchWarehouseFinder = async () => ({ items: ${JSON.stringify(rows.slice(0, 2).map(finderCard))} })
    export const listWarehouseFinderInbounds = async () => ${JSON.stringify(rows.slice(1, 3).map((row, index) => finderCard(row, index + 1)))}
    export const subscribeWarehouseInventorySetChanges = () => () => {}
  `,
  'logistics-lists': 'export const CompanyWarehouseList = () => null',
  'logistics-client': `
    const rows = ${JSON.stringify(rows)}
    export const getSupabase = () => ({
      from(table) {
        let key, values, scope
        return {
          select() { return this }, eq(...pair) { scope = pair; return this }, in(column, keys) { key = column; values = keys; return this },
          async abortSignal() {
            window.photoReads.push({ table, scope, key, values })
            if (key === 'id' && values.includes('${rows[2].id}')) await new Promise(resolve => { window.finishInboundPhotos = resolve })
            return { data: rows.filter(row => values.includes(row[key])) }
          },
        }
      },
      auth: { getSession: async () => ({ data: { session: { user: { id: '${account}' }, access_token: 'fixture' } } }) },
      storage: { from: () => ({ setHeader() { return this }, async createSignedUrls(paths) {
        window.signedPaths.push(...paths)
        if (paths.includes('${rows.at(-1).representative_path}')) await new Promise(resolve => { window.finishPrintSigning = resolve })
        return { data: paths.map(path => ({ path, signedUrl: '${origin}/photo/' + path.split('/')[3] + '.webp' })) }
      } }) },
    })
  `,
}
const aliases = {
  '@/lib/api': 'logistics-api', '@/lib/supabase/auth': 'logistics-auth', '@/lib/supabase/client': 'logistics-client',
  '@/features/workspace/company-operation-lists': 'logistics-lists',
}
const artifact = await build({
  configFile: false, envDir: false, logLevel: 'error', define: { 'process.env.NODE_ENV': '"production"' },
  resolve: { alias: [...Object.entries(aliases).map(([find, replacement]) => ({ find, replacement })), { find: '@', replacement: src }] },
  plugins: [{
    name: 'logistics-representative-fixture', enforce: 'pre',
    resolveId(id, importer) {
      let fixture = Object.hasOwn(fixtures, id) ? id : undefined
      const absolute = importer && id.startsWith('.') ? path.resolve(path.dirname(importer), id) : ''
      if (absolute === path.join(src, 'lib/supabase/auth')) fixture = 'logistics-auth'
      if (absolute === path.join(src, 'lib/supabase/client')) fixture = 'logistics-client'
      if (id.endsWith(`${path.sep}logistics-entry`)) fixture = 'logistics-entry'
      if (fixture) return `\0${fixture}.tsx`
    },
    load: id => id.startsWith('\0logistics-') ? fixtures[id.slice(1, -4)] : null,
  }, react()],
  build: { write: false, minify: false, lib: { entry: 'logistics-entry', name: 'LogisticsFixture', formats: ['iife'] } },
})
const bundle = (Array.isArray(artifact) ? artifact[0] : artifact).output.find(item => item.type === 'chunk').code
const browser = await chromium.launch({ executablePath: process.env.ATELIER_CHROMIUM_BIN
  || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined) })
try {
  const page = await browser.newPage({ viewport: { width: 1150, height: 800 } })
  page.setDefaultTimeout(10_000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64')
  await page.route('**/*', route => {
    const url = route.request().url()
    if (url === origin + '/') return route.fulfill({ contentType: 'text/html', body:
      '<meta charset="utf-8"><style>.hidden{display:none}[aria-modal] .overflow-auto{height:235px;overflow:auto} article img{width:40px;height:40px}</style><div id="root"></div><script src="/fixture.js"></script>' })
    if (url === origin + '/fixture.js') return route.fulfill({ contentType: 'application/javascript', body: bundle })
    if (url.startsWith(origin + '/photo/') || url === origin + '/manual.png') return route.fulfill({ contentType: 'image/png', body: pixel })
    return route.abort()
  })
  await page.goto(origin)
  await page.waitForFunction(() => document.querySelector('[aria-modal] img')?.naturalWidth)
  const before = await page.evaluate(() => window.signedPaths.length)
  assert.ok(before > 0 && before < rows.length, 'initial signing follows the actual scroll viewport')
  await page.getByRole('row').filter({ hasText: 'M120' }).first().scrollIntoViewIfNeeded()
  await page.waitForFunction(url => [...document.images].some(image => image.src === url && image.naturalWidth), source(rows[19].id))
  assert.equal(await page.evaluate(last => window.signedPaths.includes(last), rows.at(-1).representative_path), false)

  await page.getByRole('button', { name: '인쇄', exact: true }).click()
  await page.waitForFunction(() => Boolean(window.finishPrintSigning))
  assert.equal(await page.evaluate(() => window.prints.length), 0)
  await page.evaluate(() => window.finishPrintSigning())
  await page.waitForFunction(() => Boolean(window.prints[0]))
  const printed = await page.evaluate(() => window.prints[0])
  assert.deepEqual(printed, [...rows.map(row => source(row.id)), origin + '/manual.png'].map(src => ({ src, ready: true })))
  assert.equal(await page.evaluate(() => window.signedPaths.length), rows.length)

  await page.getByRole('button', { name: '검수용 닫기', exact: true }).click()
  await page.getByRole('textbox').first().fill('M101')
  await page.getByRole('button', { name: '검색', exact: true }).click()
  const mainCard = page.getByRole('article').first()
  await mainCard.locator('img').waitFor()
  await mainCard.getByRole('button', { name: '상품 이미지' }).click()
  await page.locator('img.object-contain').waitFor()
  await page.getByRole('button', { name: '닫기', exact: true }).click()
  await mainCard.getByRole('button', { name: 'A1', exact: true }).click()
  await page.waitForFunction(() => Boolean(window.finishInboundPhotos))
  assert.equal(await mainCard.locator('img').getAttribute('src'), source(rows[0].id))
  await page.evaluate(() => window.finishInboundPhotos())
  await page.getByRole('article').last().locator('img').waitFor()
  assert.deepEqual(await page.evaluate(() => window.photoReads.filter(read => read.key === 'id')), [
    { table: 'styles', scope: ['brand_id', brand], key: 'id', values: rows.slice(0, 2).map(row => row.id) },
    { table: 'styles', scope: ['brand_id', brand], key: 'id', values: [rows[2].id] },
  ])
  assert.deepEqual(errors, [])
  console.log(`PASS: ${before}/${rows.length} signed initially, all 41 printed images ready, Finder reads only 2 search + 1 new inbound SKU`)
} finally {
  await browser.close()
}
