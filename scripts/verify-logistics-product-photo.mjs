import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'
import react from '@vitejs/plugin-react'
import { chromium } from 'playwright-core'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const scratch = path.join(root, '.tmp')
await mkdir(scratch, { recursive: true })
const temporary = await mkdtemp(path.join(scratch, 'logistics-photo-'))
const origin = 'http://localhost:5324'
const brand = '00000000-0000-4000-8000-000000000001'
const company = '00000000-0000-4000-8000-000000000002'
const other = '00000000-0000-4000-8000-000000000003'
const account = '00000000-0000-4000-8000-000000000004'
const ids = ['11', '12', '13', '14', '15', '16', '17', '18'].map(value => '00000000-0000-4000-8000-0000000000' + value)
const representativePath = id => `${company}/style/${brand}/${id}/${'a'.repeat(64)}.webp`
const direct = 'https://photo-fixture.invalid/direct.jpg'
const original = 'https://photo-fixture.invalid/original.jpg'
const blockedOriginal = 'https://photo-fixture.invalid/blocked-original.jpg'
const signed = id => 'https://photo-fixture.invalid/signed/' + representativePath(id)
const cdn = 'https://cdn2.auchee.com/Prod_Images'
const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64')
const inlinePhoto = 'data:image/png;base64,' + pixel.toString('base64')

const rows = ids.map((id, index) => ({
  id, brand_id: index === 3 ? other : brand, style_no: 'M000' + (index + 1),
  representative_path: index === 5 ? null : index === 6 ? representativePath(id).replace(company, other) : representativePath(id),
  original_url: index === 5 ? original : [2, 4, 6].includes(index) ? blockedOriginal : null,
}))

let browser
try {
  const auth = path.join(temporary, 'auth.ts')
  const client = path.join(temporary, 'client.ts')
  const api = path.join(temporary, 'api.ts')
  const lists = path.join(temporary, 'lists.ts')
  const entry = path.join(temporary, 'entry.tsx')
  await Promise.all([
    writeFile(auth, `export const useAuth = () => ({
      ready: true, session: { user: { id: '${account}' } },
      profile: { id: '${account}', companyId: '${company}', status: 'active' },
    })`),
    writeFile(client, `
      const rows = ${JSON.stringify(rows)}
      export const getSupabase = () => ({
        from(table) {
          let key, values, scope
          return {
            select() { return this },
            eq(column, value) { scope = [column, value]; return this },
            in(column, ids) { key = column; values = ids; return this },
            async abortSignal(signal) {
              window.fixtureReads.push({ table, scope, key, values })
              if (signal.aborted) throw signal.reason
              return { data: rows.filter(row => values.includes(row[key])), error: null }
            },
          }
        },
        auth: { getSession: async () => ({ data: { session: { user: { id: '${account}' }, access_token: 'fixture' } } }) },
        storage: { from(bucket) {
          return { setHeader() { return this }, async createSignedUrls(paths) {
            window.fixtureSigns.push({ bucket, paths })
            return { data: paths.map(path => path === '${representativePath(ids[4])}'
              ? { path, error: 'permission denied' }
              : { path, signedUrl: 'https://photo-fixture.invalid/signed/' + path }) }
          } }
        } },
      })
    `),
    writeFile(api, `
      const items = ${JSON.stringify(rows.slice(1, 3).map((row, index) => ({
        positionId: 'position' + index, styleId: row.id, styleNo: row.style_no,
        productName: '창고 상품 ' + (index + 2), reviewFlags: [], locationBase: 'A1',
        locationDisplay: 'A1', inboundCount: 1, receivedOnLabel: '', usagePriority: 'fifo',
        quantityStatus: 'unknown',
      })))}
      export const getActiveWarehouseInventorySet = async () => null
      export const getBrands = async () => []
      export const searchWarehouseFinder = async () => ({ items })
      export const listWarehouseFinderInbounds = async () => items
      export const subscribeWarehouseInventorySetChanges = () => () => undefined
    `),
    writeFile(lists, 'export const CompanyWarehouseList = () => null'),
    writeFile(entry, `
      import React, { useState } from 'react'
      import { createRoot } from 'react-dom/client'
      import { BrowserRouter } from 'react-router-dom'
      import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
      import { BrandScope } from '@/components/layout/brand-context'
      import { WorkspaceTabActivityContext } from '@/components/layout/workspace-tab-activity'
      import { CargoInboundRequestDialog } from '@/features/logistics/CargoInboundRequestDialog'
      import { CargoInspectionDialog } from '@/features/logistics/CargoInspectionDialog'
      import { WarehouseFinderPage } from '@/features/logistics/WarehouseFinderPage'
      const lines = ${JSON.stringify(rows.map((row, index) => ({
        id: row.id, no: String(index + 1), name: '입고 상품 ' + (index + 1),
        photo: index === 0 ? direct : index === 7 ? inlinePhoto : '', styleNo: row.style_no, qty: '2', perBox: '2',
        boxes: '1', note: '', requestNote: '',
      })))}
      const brand = { id: '${brand}', companyId: '${company}', name: '예제 브랜드', slug: 'fixture' }
      const query = new QueryClient()
      window.fixtureReads = []
      window.fixtureSigns = []
      window.print = () => {
        window.fixturePrint = {
          active: document.documentElement.classList.contains('printing-cargo-inspection'),
          images: [...document.querySelectorAll('.cargo-inspection-print img')].map(image => image.src),
          landscape: document.getElementById('cargo-inspection-print-style').textContent.includes('A4 landscape'),
        }
        window.dispatchEvent(new Event('afterprint'))
      }
      function Fixture() {
        const [view, setView] = useState('request')
        const [active, setActive] = useState(true)
        const props = { title: '입고 검증', brandId: brand.id, brandName: brand.name, lines, onClose: () => setView('') }
        return <><button onClick={() => setView('request')}>요청 fixture</button>
          <button onClick={() => setView('inspection')}>검수 fixture</button>
          <button onClick={() => setView('finder')}>파인더 fixture</button>
          <button onClick={() => setActive(value => !value)}>탭 활동</button>
          <WorkspaceTabActivityContext.Provider value={active}>
            {view === 'request' && <CargoInboundRequestDialog {...props} onSave={async () => undefined} />}
            {view === 'inspection' && <CargoInspectionDialog {...props} />}
            {view === 'finder' && <WarehouseFinderPage />}
          </WorkspaceTabActivityContext.Provider></>
      }
      createRoot(document.getElementById('root')).render(<BrowserRouter><QueryClientProvider client={query}>
        <BrandScope brand={brand}><Fixture /></BrandScope>
      </QueryClientProvider></BrowserRouter>)
    `),
  ])
  const supabaseRoot = path.join(root, 'src/lib/supabase')
  const artifact = await build({
    root, configFile: false, envDir: false, logLevel: 'error',
    plugins: [{
      name: 'fixtures',
      enforce: 'pre',
      resolveId(source, importer) {
        const absolute = importer && source.startsWith('.') ? path.resolve(path.dirname(importer), source) : ''
        if (absolute === path.join(supabaseRoot, 'auth')) return auth
        if (absolute === path.join(supabaseRoot, 'client')) return client
      },
    }, react()],
    resolve: { alias: [
      { find: '@/lib/supabase/auth', replacement: auth },
      { find: '@/lib/supabase/client', replacement: client },
      { find: '@/lib/api', replacement: api },
      { find: '@/features/workspace/company-operation-lists', replacement: lists },
      { find: '@', replacement: path.join(root, 'src') },
    ] },
    define: { 'process.env.NODE_ENV': '"production"' },
    build: { write: false, minify: false, lib: { entry, name: 'LogisticsPhotoFixture', formats: ['iife'] } },
  })
  const code = artifact[0].output.find(item => item.type === 'chunk').code
  browser = await chromium.launch({
    executablePath: process.env.ATELIER_CHROMIUM_BIN
      || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined),
  })
  const page = await browser.newPage()
  page.setDefaultTimeout(10_000)
  const loaded = []
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', async route => {
    const url = route.request().url()
    if (url === origin + '/') return route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: '<meta charset="utf-8"><div id="root"></div><script src="/fixture.js"></script>',
    })
    if (url === origin + '/fixture.js') return route.fulfill({ contentType: 'application/javascript', body: code })
    if (route.request().resourceType() !== 'image') return route.abort()
    loaded.push(url)
    const available = [direct, original, blockedOriginal, signed(ids[1]), cdn + '/Clean/M0004.jpg'].includes(url)
    return available ? route.fulfill({ contentType: 'image/png', body: pixel }) : route.fulfill({ status: 404 })
  })

  const shows = async (locator, source) => {
    await locator.waitFor()
    await page.waitForFunction(({ alt, source }) => [...document.images].some(image =>
      image.alt === alt && image.src === source && image.complete && image.naturalWidth > 0),
    { alt: await locator.getAttribute('alt'), source })
  }
  await page.goto(origin + '/')
  const requested = index => page.getByRole('img', { name: '입고 상품 ' + index, exact: true }).first()
  await shows(requested(1), direct)
  await shows(requested(2), signed(ids[1]))
  await shows(requested(4), cdn + '/Clean/M0004.jpg')
  await shows(requested(6), original)
  await shows(requested(8), inlinePhoto)
  const emptyPhoto = index => page.getByRole('row').filter({ hasText: '입고 상품 ' + index }).first().locator('td').nth(1).locator('svg')
  for (const index of [3, 5, 7]) await emptyPhoto(index).waitFor()
  assert.ok(loaded.includes(signed(ids[2])), 'stale WebP URL must be attempted')
  const initialSigns = await page.evaluate(() => window.fixtureSigns.flatMap(batch => batch.paths))
  assert.deepEqual(initialSigns.sort(), [1, 2, 4].map(index => representativePath(ids[index])).sort())
  const legacyProductRequests = () => loaded.filter(url => url.startsWith(cdn + '/Clean/') || url === blockedOriginal)
  assert.ok(legacyProductRequests().includes(cdn + '/Clean/M0004.jpg'))
  assert.ok(legacyProductRequests().every(url => url === cdn + '/Clean/M0004.jpg'))
  const initialReads = await page.evaluate(() => window.fixtureReads)
  assert.deepEqual(initialReads, [{ table: 'styles', scope: ['brand_id', brand], key: 'style_no',
    values: rows.map(row => row.style_no) }])

  await page.getByRole('button', { name: '검수 fixture' }).click()
  await shows(requested(2), signed(ids[1]))
  await page.locator('#cargo-inspection-print-orientation').selectOption('landscape')
  await page.getByRole('button', { name: '인쇄', exact: true }).click()
  await page.waitForFunction(() => window.fixturePrint?.active)
  const print = await page.evaluate(() => window.fixturePrint)
  assert.equal(print.landscape, true)
  assert.ok(print.images.includes(direct))
  assert.ok(print.images.includes(signed(ids[1])))
  assert.equal(await page.evaluate(() => window.fixtureReads.length), 1, 'identical cargo lookup uses the cache')

  await page.getByRole('button', { name: '파인더 fixture' }).click()
  await page.getByRole('textbox').first().fill('M0002')
  await page.getByRole('button', { name: '검색', exact: true }).click()
  const card = page.getByRole('article').first()
  await card.getByRole('button', { name: '상품 이미지' }).click()
  await page.waitForFunction(source => [...document.querySelectorAll('img.object-contain')].some(image =>
    image.src === source && image.naturalWidth > 0), signed(ids[1]))
  const reads = await page.evaluate(() => window.fixtureReads)
  assert.deepEqual(reads[1], { table: 'styles', scope: ['brand_id', brand], key: 'id', values: ids.slice(1, 3) })
  assert.equal(reads.length, 2, 'zoom shares the search batch')
  await page.getByRole('button', { name: '탭 활동' }).click()
  assert.equal(await page.locator('img.object-contain').count(), 0)
  assert.ok(legacyProductRequests().every(url => url === cdn + '/Clean/M0004.jpg'))
  assert.deepEqual(loaded.filter(url => url.includes('/M_code/')), [], 'no generated M_code requests')
  assert.deepEqual(errors, [])
  console.info('PASS: cargo request, print and finder keep manual and unmigrated photos, WebP-only on failure, zero generated M_code requests')
} finally {
  await browser?.close()
  if (path.dirname(path.resolve(temporary)) === scratch) await rm(temporary, { recursive: true, force: true })
}
