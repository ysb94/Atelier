import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { createWorkTestDb, ids } from './work-request-test-db.mjs'

const company = 'e0000000-0000-4000-8000-000000000001'
const brand = 'b0000000-0000-4000-8000-000000000001'
const otherCompany = 'e0000000-0000-4000-8000-000000000002'
const otherBrand = crypto.randomUUID()
const bucket = 'product-representative-images'
const migration = async name => (await readFile(new URL('../supabase/migrations/' + name + '.sql', import.meta.url), 'utf8')).replaceAll('\r\n', '\n')
const pathFor = (styleId, digit, brandId = brand, companyId = company) =>
  [companyId, 'style', brandId, styleId, digit.repeat(64) + '.webp'].join('/')

async function verifyDatabase() {
  const db = await createWorkTestDb()
  const scalar = async (query, params = []) => Object.values((await db.query(query, params)).rows[0])[0]
  const admin = () => db.exec('reset role')
  const actor = async (user, role = 'authenticated') => {
    await admin()
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user])
    await db.exec('set role ' + role)
  }
  const list = () => scalar('select public.list_china_outbound_purchase_products()')
  const photo = id => scalar('select public.get_china_outbound_purchase_photo($1)', [id])
  const canRead = path => scalar('select count(*)::int from storage.objects where bucket_id=$1 and name=$2', [bucket, path])
  try {
    await db.exec(`
      create role service_role bypassrls;
      grant usage on schema public,app,storage to service_role;
      create table public.department_workforce_policies(company_id uuid,department_id uuid,mode text,contact_ids uuid[]);
      alter table storage.buckets add column allowed_mime_types text[];
      alter table storage.objects add unique(bucket_id,name);
      alter table public.product_drafts add unique(company_id,id);
      alter table public.styles add unique(brand_id,style_no);
    `)
    const china = await migration('20261106120000_china_assigned_work_orders')
    await db.exec(china.slice(0, china.indexOf('-- Shared by the scoped read')))
    for (const name of [
      '20261109044448_draft_price_requests', '20261118062623_draft_information_temporary',
      '20261118071459_save_draft_colors', '20261122161836_draft_visual_html',
      '20261122163508_draft_team_work', '20261123053353_draft_visual_assignments_and_status',
      '20261123062029_draft_shared_color_photos', '20261124135402_draft_folder_opening_date_and_order_confirmation',
      '20261125054155_brand_style_number_issuance', '20261126081745_draft_planning_collaboration',
      '20261202151000_china_outbound_purchase_products', '20261202160500_china_outbound_purchase_settings',
    ]) await db.exec(await migration(name))
    await db.query("update public.brands set slug='mas', name='MAS' where id=$1", [brand])
    await db.query("insert into public.brands(id,company_id,slug,name) values($1,$2,'other','Other')", [otherBrand, otherCompany])

    const issued = crypto.randomUUID()
    const catalog = crypto.randomUUID()
    const fallback = crypto.randomUUID()
    const webpOnly = crypto.randomUUID()
    const foreign = crypto.randomUUID()
    const forged = crypto.randomUUID()
    const draftLinked = crypto.randomUUID()
    const draftLinkedPath = [company, 'draft', crypto.randomUUID(), crypto.randomUUID(), '8'.repeat(64) + '.webp'].join('/')
    const legacyUrl = 'https://example.invalid/legacy.png'
    for (const [id, brandId, sku, values] of [
      [issued, brand, 'M 0100', { imageUrl: legacyUrl }],
      [catalog, brand, 'M0100', { imageUrl: 'https://example.invalid/catalog-original.png' }],
      [fallback, brand, 'M0101', { imageUrl: 'https://example.invalid/old.png' }],
      [webpOnly, brand, 'M0102', {}],
      [foreign, otherBrand, 'M0100', {}],
      [forged, brand, 'M0103', { productImagePath: pathFor(issued, 'a') }],
      [draftLinked, brand, 'M0104', { productImagePath: draftLinkedPath }],
    ]) {
      await db.query("insert into public.styles(id,brand_id,style_no,name,values) values($1,$2,$3,$3,$4)", [id, brandId, sku, values])
    }
    for (const [companyId, brandId, sku, styleId] of [
      [company, brand, 'M0100', issued], [company, brand, 'M0101', foreign],
      [company, brand, 'M0102', null], [company, brand, 'M0103', null],
      [company, brand, 'M0104', null],
      [otherCompany, otherBrand, 'M0100', foreign],
    ]) {
      await db.query('insert into app.china_outbound_purchase_skus(company_id,brand_id,sku,style_id) values($1,$2,$3,$4)',
        [companyId, brandId, sku, styleId])
    }
    await actor(ids.china)
    const baseline = await list()
    const first = baseline.find(row => row.sku === 'M0100')
    assert.equal(first.imageUrl, legacyUrl)
    assert.equal(await photo(first.id), legacyUrl)
    assert.equal(baseline.length, 5)
    assert.equal(baseline.find(row => row.sku === 'M0102').lookupPending, true)
    await admin()
    await db.exec(await migration('20261204075000_product_representative_images'))
    await db.query('insert into storage.objects(bucket_id,name,metadata) values($1,$2,$3)',
      [bucket, draftLinkedPath, { mimetype: 'image/webp', size: 200 }])
    const installed = new Map()
    for (const [styleId, sku, char] of [[issued, 'M 0100', 'a'], [catalog, 'M0100', 'b'], [fallback, 'M0101', 'c'], [webpOnly, 'M0102', 'd']]) {
      const path = pathFor(styleId, char)
      await db.query('insert into storage.objects(bucket_id,name,metadata) values($1,$2,$3)',
        [bucket, path, { mimetype: 'image/webp', size: 200 }])
      installed.set(styleId, path)
      await actor(ids.developer)
      assert.equal(await scalar('select public.set_migrated_product_representative_image($1,$2,$3,$4)', [brand, styleId, sku, path]), 'linked')
      await admin()
    }
    const foreignPath = pathFor(foreign, 'e', otherBrand, otherCompany)
    await db.query('insert into storage.objects(bucket_id,name,metadata) values($1,$2,$3)',
      [bucket, foreignPath, { mimetype: 'image/webp', size: 200 }])
    await actor('', 'service_role')
    assert.equal(await scalar('select public.set_migrated_product_representative_image($1,$2,$3,$4)', [otherBrand, foreign, 'M0100', foreignPath]), 'linked')
    await admin()
    const detailBefore = await scalar("select pg_get_functiondef('app.get_china_outbound_purchase_photo(uuid)'::regprocedure)")
    await db.exec(await migration('20261204081100_china_outbound_representative_images'))
    assert.equal(await scalar("select pg_get_functiondef('app.get_china_outbound_purchase_photo(uuid)'::regprocedure)"), detailBefore)
    for (const user of [ids.china, ids.developer]) {
      await actor(user)
      const result = await list()
      assert.deepEqual(result.map(({ representativeImagePath: _representativeImagePath, ...row }) => row), baseline)
      const photos = new Map(result.map(row => [row.sku, row.representativeImagePath]))
      assert.equal(photos.get('M0100'), installed.get(issued))
      assert.equal(photos.get('M0101'), installed.get(fallback))
      assert.equal(photos.get('M0102'), installed.get(webpOnly))
      assert.equal(photos.get('M0103'), undefined)
      assert.equal(photos.get('M0104'), draftLinkedPath)
      for (const path of photos.values()) if (path) assert.equal(await canRead(path), 1)
      assert.equal(await canRead(foreignPath), 0)
      assert.equal(await photo(first.id), legacyUrl)
    }
    for (const [user, role] of [[ids.planner], [ids.outsider], ['', 'anon']]) {
      await actor(user, role)
      await assert.rejects(list(), { code: '42501' })
      await assert.rejects(photo(first.id), { code: '42501' })
    }
    console.log('Outbound representative image DB: optional path, stable legacy payload and detail, exact SKU, live RLS predicate and scopes passed')
  } finally {
    await db.close()
  }
}

async function verifyBrowser() {
  const ui = await readFile(new URL('../src/features/china/purchase-orders/ChinaPurchaseOutboundView.tsx', import.meta.url), 'utf8')
  const photos = ui.slice(ui.indexOf('const photoVisibility ='), ui.indexOf('function ProductFactoryFields'))
  assert.ok(photos.includes('function OutboundProductPhoto'))
  const source = fileURLToPath(new URL('../src', import.meta.url))
  const out = await build({
    configFile: false, envFile: false, logLevel: 'silent',
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    resolve: { alias: { '@': source } },
    plugins: [{
      name: 'outbound-photo-fixture', enforce: 'pre',
      resolveId(id) {
        if (id.replaceAll('\\', '/').endsWith('/outbound-photo-entry') || id === 'outbound-photo-entry') return '\0outbound-photo-entry.tsx'
        if (id === 'virtual:outbound-photo-auth') return '\0outbound-photo-auth'
        if (id === 'virtual:outbound-photo-client') return '\0outbound-photo-client'
      },
      transform(code, id) {
        if (id.replaceAll('\\', '/').endsWith('/lib/supabase/product-representative-images.ts')) {
          return code.replace("'./auth'", "'virtual:outbound-photo-auth'").replace("'./client'", "'virtual:outbound-photo-client'")
        }
      },
      load(id) {
        if (id === '\0outbound-photo-auth') {
          return 'export const useAuth = () => ({ ready:true, session:{ user:{id:"staff"}, access_token:"fake" } })'
        }
        if (id === '\0outbound-photo-client') {
          return 'export const getSupabase = () => ({ auth: { getSession: async () => ({ data:{session:{user:{id:"staff"},access_token:"fake"}} }) }, storage: { from: () => ({ setHeader: () => ({ createSignedUrls: paths => window.testPhoto.sign(paths) }) }) } })'
        }
        if (id !== '\0outbound-photo-entry.tsx') return
        return [
          'import React, { createElement, useEffect, useRef, useState } from "react";',
          'import { createRoot } from "react-dom/client";',
          'import { ImageOff } from "lucide-react";',
          'import { productRepresentativeImagePath, useProductRepresentativeUrl } from "@/lib/supabase/product-representative-images";',
          'const useWorkspaceTabActivity = () => window.testPhoto.active;',
          'function useChinaOutboundPurchasePhoto(productId) {',
          '  useEffect(() => { window.testPhoto.details.push(productId) }, [productId]);',
          '  return { data: "/detail.png" };',
          '}',
          photos,
          'const root = createRoot(document.getElementById("app"));',
          'window.mountPhoto = props => root.render(createElement(OutboundProductPhoto, props));',
        ].join('\n')
      },
    }],
    build: { write: false, lib: { entry: 'outbound-photo-entry', formats: ['es'], fileName: 'fixture' } },
  })
  const bundle = (Array.isArray(out) ? out[0] : out).output.find(item => item.type === 'chunk').code
  assert.doesNotMatch(bundle, /@supabase\/supabase-js/)
  const origin = 'https://outbound-photo.test'
  const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jQioAAAAASUVORK5CYII=', 'base64')
  const browser = await chromium.launch({
    executablePath: process.env.ATELIER_CHROMIUM_BIN || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true,
  })
  try {
    for (const [label, options] of [
      ['primary success', { path: true, imageUrl: '/legacy.png', legacyPhotoAvailable: true, primary: '/new.webp' }],
      ['signing failed', { path: true, imageUrl: '/legacy.png', legacyPhotoAvailable: true, primary: null }],
      ['signing failed with photo RPC available', { path: true, legacyPhotoAvailable: true, primary: null }],
      ['image failed', { path: true, legacyPhotoAvailable: true, primary: '/broken.webp' }],
      ['image failed with direct legacy', { path: true, imageUrl: '/legacy.png', legacyPhotoAvailable: true, primary: '/broken.webp' }],
      ['inactive', { path: true, imageUrl: '/legacy.png', legacyPhotoAvailable: true, primary: '/new.webp', inactive: true }],
      ['invalid representative path', { path: '/legacy.png', imageUrl: '/legacy.png', legacyPhotoAvailable: true }],
      ['legacy direct', { imageUrl: '/legacy.png', legacyPhotoAvailable: true }],
      ['legacy lazy', { legacyPhotoAvailable: true }],
    ]) {
      const context = await browser.newContext()
      const page = await context.newPage()
      const images = []
      await context.route('**/*', route => {
        const url = route.request().url()
        if (url === origin + '/') return route.fulfill({ contentType: 'text/html', body: '<div id="app"></div><script type="module" src="/fixture.js"></script>' })
        if (url === origin + '/fixture.js') return route.fulfill({ contentType: 'text/javascript', body: bundle })
        images.push(url)
        if (url === origin + '/broken.webp') return route.fulfill({ status: 404 })
        return route.fulfill({ contentType: 'image/png', body: image })
      })
      await page.addInitScript(({ inactive, primary }) => {
        const observers = new Map()
        window.IntersectionObserver = class {
          constructor(callback) { this.callback = callback }
          observe(node) { observers.set(node, this.callback) }
          unobserve(node) { observers.delete(node) }
        }
        window.testPhoto = {
          active: !inactive, details: [], signs: [],
          hasObserver: () => observers.size > 0,
          visible() { for (const [node, callback] of observers) callback([{ target: node, isIntersecting: true }]) },
          sign(paths) {
            this.signs.push(...paths)
            return new Promise(resolve => {
              this.completeSigning = () => resolve(primary
                ? { data: paths.map(path => ({ path, signedUrl: primary })) }
                : { error: new Error('No signed URL') })
            })
          },
        }
      }, options)
      await page.goto(origin)
      await page.waitForFunction(() => Boolean(window.mountPhoto))
      const path = pathFor('10000000-0000-4000-8000-000000000001', '7')
      await page.evaluate(({ options, path }) => window.mountPhoto({
        productId: 'outbound-item', imageUrl: options.imageUrl,
        representativeImagePath: options.path === true ? path : options.path, canLoad: options.legacyPhotoAvailable,
      }), { options, path })
      await page.locator('#app > span').waitFor()

      if (options.inactive) {
        assert.equal(await page.evaluate(() => window.testPhoto.hasObserver()), false)
        assert.equal(await page.locator('img').count(), 0)
      } else if (options.path || !options.imageUrl) {
        await page.waitForFunction(() => window.testPhoto.hasObserver())
        assert.deepEqual(await page.evaluate(() => [window.testPhoto.signs.length, window.testPhoto.details.length]), [0, 0])
        assert.deepEqual(images, [])
        await page.evaluate(() => window.testPhoto.visible())
      }

      const shouldSign = options.path === true && !options.inactive
      const brokenResponse = options.primary === '/broken.webp'
        ? page.waitForResponse(response => response.url() === origin + '/broken.webp') : null
      if (shouldSign) {
        await page.waitForFunction(() => Boolean(window.testPhoto.completeSigning))
        assert.equal(await page.locator('img').count(), 0)
        assert.deepEqual(images, [])
        assert.deepEqual(await page.evaluate(() => window.testPhoto.details), [])
        await page.evaluate(() => window.testPhoto.completeSigning())
      }
      const legacyImage = options.imageUrl ?? (options.legacyPhotoAvailable ? '/detail.png' : null)
      const finalImage = options.inactive ? null : options.path
        ? (options.primary && options.primary !== '/broken.webp' ? options.primary : null)
        : legacyImage
      if (finalImage) {
        await page.locator('img[src="' + finalImage + '"]').waitFor()
        await page.waitForFunction(() => document.querySelector('img')?.naturalWidth > 0)
      } else {
        if (brokenResponse) await brokenResponse
        await page.locator('#app svg').waitFor()
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
        assert.equal(await page.locator('img').count(), 0, label)
      }
      const results = await page.evaluate(() => ({ signs: window.testPhoto.signs, details: window.testPhoto.details }))
      assert.deepEqual(results.signs, shouldSign ? [path] : [], label)
      assert.deepEqual(results.details, finalImage === '/detail.png' ? ['outbound-item'] : [], label)
      assert.deepEqual(images.map(url => new URL(url).pathname),
        brokenResponse ? ['/broken.webp'] : finalImage ? [finalImage] : [], label)
      await context.close()
    }
    console.log('Outbound representative image browser: visible signed WebP only, no legacy request after failure, inactive and unmigrated rows passed')
  } finally {
    await browser.close()
  }
}

await verifyDatabase()
await verifyBrowser()
