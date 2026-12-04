import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { build } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { chromium } from 'playwright-core'

const company = 'e0000000-0000-4000-8000-000000000001'
const account = 'e0000000-0000-4000-8000-000000000002'
const otherAccount = 'e0000000-0000-4000-8000-000000000003'
const origin = 'http://localhost:5173'
const workspaceUrl = origin + '/china/work-orders'
const documents = new Map()
const brandId = 'e0000000-0000-4000-8000-000000000010'
const labelPhoto = 'data:image/png;base64,' + (await readFile(new URL('../public/ej-icon-192.png', import.meta.url))).toString('base64')
const factoryId = 'e0000000-0000-4000-8000-000000000011'
const purchaseProduct = { id: 'purchase-probe', brandId, brandCode: 'MAS', brandName: 'Masmarulez',
  sku: 'M9910', name: '품번 검수 상품', imageUrl: labelPhoto, factoryIds: [factoryId],
  rounds: [{ id: 'round-1', number: 1, orderedOn: '2026-12-01', orderedQuantity: 10 }] }
const fixture = {
  name: 'china-shipment-device-fixture',
  enforce: 'pre',
  resolveId(source, importer) {
    const normalized = source.replaceAll('\\', '/')
    const caller = importer?.replaceAll('\\', '/') ?? ''
    if (source === 'shipment-device-entry') return '\0shipment-device-entry'
    if (normalized.endsWith('/china-shipment-unit-prices')) return '\0shipment-device-unit-prices'
    if (/\/supabase\/auth(?:\.tsx?)?$/.test(normalized) || (source === './auth' && caller.includes('/lib/supabase/'))) return '\0shipment-device-auth'
    if (/\/supabase\/client(?:\.ts)?$/.test(normalized) || (source === './client' && caller.includes('/lib/supabase/'))) return '\0shipment-device-client'
  },
  load(id) {
    if (id === '\0shipment-device-unit-prices') return `
      export const chinaShipmentPriceKey = (brandId, sku) => JSON.stringify([brandId, sku]);
      export const listChinaShipmentUnitPrices = async () => ({ prices:new Map(), unavailableBrands:new Set() });`
    if (id === '\0shipment-device-auth') return `
      const id = window.shipmentTestAccount;
      export const useAuth = () => ({ profile: { id, status:'active', companyId:'${company}', capabilities:[], roles:[] }, session:{ user:{ id } } });`
    if (id === '\0shipment-device-client') return `
      export const isSupabaseConfigured = true;
      export const getSupabase = () => ({
      auth: { getSession: async () => ({ data: { session: { user:{ id:window.shipmentTestAccount }, access_token:'mock-session' } }, error:null }) },
      rpc(name, args) {
        const request = window.shipmentTestRpc(name, args);
        request.abortSignal = () => request;
        request.setHeader = () => request;
        return request;
      } });`
    if (id === '\0shipment-device-entry') return `
      import { createElement as h } from 'react';
      import { createRoot } from 'react-dom/client';
      import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
      import { BrowserRouter, Routes, Route } from 'react-router-dom';
      import { ChinaPurchaseWorkspace } from '@/features/china/purchase-orders/ChinaPurchaseWorkspace';
      import { ChinaShipmentFilePreviewRoute } from '@/features/china/purchase-orders/ChinaShipmentFilePreviewRoute';
      import '@/index.css';
      createRoot(document.getElementById('root')).render(h(QueryClientProvider, { client: new QueryClient() },
        h(BrowserRouter, null, h(Routes, null,
          h(Route, { path:'/china/work-orders', element:h(ChinaPurchaseWorkspace,{ tab:'outbound', audience:'worker' }) }),
          h(Route, { path:'/china/work-orders/shipment-preview/:fileId', element:h(ChinaShipmentFilePreviewRoute) })
        ))));`
  },
}

const bundle = await build({ configFile: false, envFile: false, logLevel: 'error',
  define: { 'import.meta.env.DEV': 'true' }, plugins: [fixture, react(), tailwindcss()],
  resolve: { alias: { '@': path.join(process.cwd(), 'src') } },
  build: { write: false, cssCodeSplit: false, rolldownOptions: { input: 'shipment-device-entry' } },
})
const assets = (Array.isArray(bundle) ? bundle[0] : bundle).output
const entry = assets.find(asset => asset.type === 'chunk' && asset.isEntry)
const stylesheet = assets.find(asset => asset.fileName.endsWith('.css'))
assert.ok(entry && stylesheet)
const byPath = new Map(assets.map(asset => ['/' + asset.fileName, asset]))
const openErrors = []
const ok = data => ({ data, error: null })

function rpc(actor, name, args) {
  if (name === 'get_my_china_work_orders') return ok({ role: 'worker', orders: [] })
  if (name === 'list_china_outbound_factories') return ok([{ id: factoryId, name: '검수 공장', inUse: true, revision: factoryId }])
  if (name === 'list_china_outbound_purchase_products') return ok([purchaseProduct])
  assert.equal(args.p_company_id, company)
  if (name === 'list_china_shipment_purchase_sources') return ok({ unavailableDispatchCount: 0, products: [purchaseProduct] })
  const key = actor + ':' + args.p_file_id
  if (name === 'list_china_shipment_documents') return ok([...documents].filter(([id]) => id.startsWith(actor + ':'))
    .map(([, { fileId, shipmentRegion, shippedOn, createdOn, updatedAt, finalizedAt, pendingLabelChange, boxes }]) =>
      ({ fileId, shipmentRegion, shippedOn, createdOn, updatedAt, finalizedAt, pendingLabelChange, boxCount: boxes.length })))
  if (name === 'get_china_shipment_document') return ok(documents.get(key) ?? null)
  assert.equal(name, 'save_china_shipment_document')
  if ((documents.get(key)?.revision ?? 0) !== args.p_expected_revision) {
    return { data: null, error: { code: 'PT409', message: 'stale revision' } }
  }
  documents.set(key, args.p_document)
  return ok(args.p_document)
}

const browser = await chromium.launch({ executablePath: process.env.ATELIER_CHROMIUM_BIN
  || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
try {
  async function device(actor = account) {
    const context = await browser.newContext({ viewport: { width: 1450, height: 950 } })
    await context.addInitScript(id => {
      window.shipmentTestAccount = id
      window.printedShipments = []
      window.printedPhotos = []
      function intercept(frame) {
        if (frame.contentWindow) frame.contentWindow.print = () => {
          window.printedShipments.push(frame.contentDocument.body.innerText)
          window.printedPhotos.push([...frame.contentDocument.querySelectorAll('.shipment-label-photo')].map(photo => photo.src))
        }
      }
      document.addEventListener('load', event => {
        if (event.target instanceof HTMLIFrameElement) intercept(event.target)
      }, true)
      new MutationObserver(() => document.querySelectorAll('iframe').forEach(intercept))
        .observe(document, { childList: true, subtree: true })
    }, actor)
    await context.exposeBinding('shipmentTestRpc', (_, name, args) => rpc(actor, name, args))
    await context.route('**/*', route => {
      const url = new URL(route.request().url())
      if (url.origin !== origin) return route.abort()
      if (route.request().isNavigationRequest()) return route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: `<!doctype html><link rel="stylesheet" href="/${stylesheet.fileName}"><div id="root"></div><script type="module" src="/${entry.fileName}"></script>`,
      })
      const asset = byPath.get(url.pathname)
      if (!asset) return route.fulfill({ status: 404 })
      return route.fulfill({ contentType: asset.type === 'chunk' ? 'text/javascript' : 'text/css', body: asset.type === 'chunk' ? asset.code : asset.source })
    })
    const page = await context.newPage()
    page.setDefaultTimeout(10000)
    page.on('pageerror', error => openErrors.push(error.message))
    return page
  }

  const button = (parent, name) => parent.getByRole('button', { name, exact: true })
  const packing = page => page.locator('.shipment-file-lines')
  const spin = (page, name, field) => packing(page).getByRole('spinbutton', { name: name + ' ' + field, exact: true })
  const output = page => page.getByRole('dialog', { name: '출력파일 생성', exact: true })
  const folder = page => page.getByRole('region', { name: '출고 파일 미리보기', exact: true })
  async function setPacking(page, name, quantity, perBox, boxes) {
    await spin(page, name, '납품수량').fill(quantity)
    await spin(page, name, '박스당 수량').fill(perBox)
    await spin(page, name, '박스수').fill(boxes)
  }
  async function newManual(page, name) {
    await button(packing(page), '제품 직접등록').click()
    await packing(page).getByRole('textbox').fill(name)
    await packing(page).getByRole('textbox').press('Enter')
  }
  async function openList(page) {
    await page.goto(workspaceUrl)
    await button(page, '저장된 납품서').click()
    return page.locator('[aria-label="저장된 납품서 목록"]')
  }
  async function openIssue(page, name) {
    await button(folder(page), '출력파일 생성').click()
    await output(page).getByRole('tab', { name: '신규 발행' }).click()
    const line = output(page).getByRole('checkbox', { name: new RegExp(name) })
    if (!(await line.isChecked())) await line.check()
  }
  async function printed(page, sds) {
    await page.waitForFunction(() => window.printedShipments.length === 1)
    const print = await page.evaluate(() => window.printedShipments[0])
    assert.deepEqual([...print.matchAll(/SD[ -](\d+)/g)].map(match => Number(match[1])), sds.flatMap(sd => [sd, sd]))
  }

  const first = await device()
  await first.goto(workspaceUrl)
  await button(first, '출고장 추가').click()
  const add = first.getByRole('dialog', { name: '출고장 추가' })
  await add.locator('input[type=date]').fill('2026-12-04')
  await button(add, '광저우').click()
  await button(add, '확인').click()
  await folder(first).waitFor()
  const fileId = new URL(first.url()).pathname.split('/').at(-1)
  const documentKey = account + ':' + fileId
  await newManual(first, '가방')
  await newManual(first, '테스트 원단')
  await setPacking(first, '가방', '20', '10', '2')
  await setPacking(first, '테스트 원단', '6', '6', '')
  await button(folder(first), '저장').click()
  await first.getByText('납품서를 저장했습니다.', { exact: true }).waitFor()
  await openIssue(first, '가방')
  await button(output(first), '라벨 발행 및 인쇄').click()
  await printed(first, [1, 2])
  assert.equal(documents.get(documentKey).draft.lines[0].boxCount, '')

  const second = await device()
  const other = await device(otherAccount)
  const otherList = await openList(other)
  await otherList.getByText('저장된 납품서가 없습니다.', { exact: true }).waitFor()
  const secondList = await openList(second)
  await secondList.getByRole('link', { name: /광저우 출고 파일/ }).click()
  await folder(second).waitFor()
  assert.equal(second.url(), first.url())
  assert.equal(await spin(second, '테스트 원단', '납품수량').inputValue(), '6')
  assert.equal(await spin(second, '테스트 원단', '박스당 수량').inputValue(), '6')
  assert.equal(await spin(second, '테스트 원단', '박스수').inputValue(), '')
  await packing(second).getByText('1차 출력', { exact: true }).waitFor()
  await spin(second, '테스트 원단', '박스수').fill('1')
  await openIssue(second, '테스트 원단')
  await button(output(second), '라벨 발행 및 인쇄').click()
  await printed(second, [3])
  assert.deepEqual(documents.get(documentKey).boxes.map(box => box.sd), [1, 2, 3])

  await first.keyboard.press('Escape')
  await folder(first).waitFor()
  await spin(first, '테스트 원단', '박스수').fill('1')
  await openIssue(first, '테스트 원단')
  await button(output(first), '라벨 발행 및 인쇄').click()
  await output(first).getByRole('alert').filter({ hasText: /다른.*(?:기기|컴퓨터|탭)/ }).waitFor()
  assert.equal(await first.evaluate(() => window.printedShipments.length), 1)
  assert.deepEqual(documents.get(documentKey).boxes.map(box => box.sd), [1, 2, 3])

  const entryDevice = await device()
  const entryFile = crypto.randomUUID()
  const shipmentUrl = workspaceUrl + '/shipment-preview/' + entryFile + '?region=' + encodeURIComponent('이우') + '&shippedOn=2026-12-04&createdOn=2026-12-04'
  await entryDevice.goto(shipmentUrl)
  await entryDevice.getByRole('checkbox', { name: 'M9910 담기' }).check()
  await setPacking(entryDevice, 'M9910', '10', '5', '2')
  await newManual(entryDevice, '추가 견본')
  await setPacking(entryDevice, '추가 견본', '1', '1', '1')
  const openNote = async page => {
    await button(folder(page), '납품서 바로가기').click()
    return page.getByRole('region', { name: '납품서 미리보기', exact: true })
  }
  const note = await openNote(entryDevice)
  await note.getByRole('textbox', { name: 'M9910 1차 납품수량' }).fill('8')
  await note.getByRole('textbox', { name: '추가 견본 단가' }).fill('0')
  await button(note, '저장').click()
  await note.getByText('납품서를 저장했습니다.', { exact: true }).waitFor()
  const purchaseKey = JSON.stringify([JSON.stringify([brandId, 'M9910']), 1])
  const document = documents.get(account + ':' + entryFile)
  assert.deepEqual(document.draft.deliveryQuantities, { [purchaseKey]: '8' })
  assert.deepEqual(Object.values(document.draft.manualUnitPrices), [0])
  const reopened = await device()
  await reopened.goto(shipmentUrl)
  const reopenedNote = await openNote(reopened)
  assert.equal(await reopenedNote.getByRole('textbox', { name: 'M9910 1차 납품수량' }).inputValue(), '8')
  assert.equal(await reopenedNote.getByRole('textbox', { name: 'M9910 납품수량 확인' }).inputValue(), '2')
  assert.equal(await reopenedNote.getByRole('textbox', { name: '추가 견본 단가' }).inputValue(), '0')
  await reopenedNote.getByRole('textbox', { name: 'M9910 1차 납품수량' }).fill('')
  await button(reopenedNote, '저장').click()
  await reopenedNote.getByText('납품서를 저장했습니다.', { exact: true }).waitFor()
  assert.equal(documents.get(account + ':' + entryFile).draft.deliveryQuantities, undefined)
  assert.deepEqual(Object.values(documents.get(account + ':' + entryFile).draft.manualUnitPrices), [0])
  await button(reopenedNote, '출고작업').click()
  await openIssue(reopened, 'M9910')
  await button(output(reopened), '라벨 발행 및 인쇄').click()
  await printed(reopened, [1, 2])
  const photoDocument = documents.get(account + ':' + entryFile)
  const photoItem = photoDocument.boxes[0].items[0]
  assert.equal(photoItem.brandId, brandId)
  assert.equal(photoItem.imageUrl, undefined)
  assert.equal(photoDocument.history.at(-1).labelImages[photoItem.imageRef], labelPhoto)
  assert.deepEqual(await reopened.evaluate(() => window.printedPhotos[0]), Array(4).fill(labelPhoto))
  const printDevice = await device()
  await printDevice.goto(shipmentUrl)
  await button(folder(printDevice), '출력파일 생성').click()
  await output(printDevice).getByRole('tab', { name: '발행 관리' }).click()
  await output(printDevice).getByRole('button', { name: '라벨 재출력' }).first().click()
  await printed(printDevice, [1])
  assert.deepEqual(await printDevice.evaluate(() => window.printedPhotos[0]), Array(2).fill(labelPhoto))
  assert.deepEqual(openErrors, [])
  console.log('PASS separate browser contexts share incomplete drafts, preserve identical photos and SDs on reprint, block stale printing and other-account lists, and persist per-round quantity and manual price')
} catch (error) {
  for (const context of browser.contexts()) {
    for (const page of context.pages()) {
      console.error(page.url(), await page.locator('body').innerText())
    }
  }
  if (openErrors.length) console.error(openErrors.join('\n'))
  throw error
} finally {
  await browser.close()
}
