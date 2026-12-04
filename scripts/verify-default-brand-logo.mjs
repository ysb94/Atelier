import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'
import { tsImport } from 'tsx/esm/api'

const { createDefaultBrandLogo, isDefaultBrandLogo } = await tsImport('../src/lib/brand-logo.ts', import.meta.url)
const decode = url => decodeURIComponent(url.slice(url.indexOf(',') + 1))

const basic = createDefaultBrandLogo('  Atelier', ' #2c3e50 ')
const svg = decode(basic)
assert.equal(basic, createDefaultBrandLogo('ATELIER', '#2C3E50'))
assert.ok(isDefaultBrandLogo(basic))
assert.match(svg, /data-atelier-brand-logo="v1"/)
assert.match(svg, /<rect[^>]+rx="14"[^>]+fill="#2C3E50"/)
assert.match(svg, /<text[^>]+fill="#FFFFFF"[^>]+font-weight="700"[^>]*>AT<\/text>/)
assert.match(decode(createDefaultBrandLogo('éclair', '#abcdef')), />ÉC<\/text>/)
assert.equal(createDefaultBrandLogo('e\u0301clair', '#abcdef'), createDefaultBrandLogo('éclair', '#abcdef'))
assert.match(decode(createDefaultBrandLogo('한글 브랜드', '#ABCDEF')), />한글<\/text>/)
assert.match(decode(createDefaultBrandLogo('👩‍🎨a', '#ABCDEF')), />👩‍🎨A<\/text>/)
assert.match(decode(createDefaultBrandLogo(' \n\u202E\uD800', '#FFFFFF')), />BR<\/text>/)
assert.match(decode(createDefaultBrandLogo('A&J', '#FFFFFF')), />A&amp;<\/text>/)
const unsafe = decode(createDefaultBrandLogo('<script>alert("X")</script>', '#ABCDEF" onload="alert(1)'))
assert.match(unsafe, /fill="#1A1A1A"/)
assert.match(unsafe, />&lt;S<\/text>/)
assert.doesNotMatch(unsafe, /<script|onload=/)
assert.ok(createDefaultBrandLogo('A' + '\u035c'.repeat(10000), '#ABCDEF').length < 1600)

const custom = 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64')
assert.equal(isDefaultBrandLogo(custom), false)
assert.equal(isDefaultBrandLogo('data:image/svg+xml;charset=utf-8,' + encodeURIComponent('<svg/>')), false)
assert.equal(isDefaultBrandLogo(null), false)

const entry = fileURLToPath(new URL('../src/lib/supabase/brands.ts', import.meta.url))
const bundle = await build({
  configFile: false, envFile: false, logLevel: 'silent',
  resolve: { alias: { '@': fileURLToPath(new URL('../src', import.meta.url)) } },
  plugins: [{
    name: 'brand-store-fixture', enforce: 'pre',
    transform: (source, id) => id.replaceAll('\\', '/').endsWith('/src/lib/supabase/brands.ts')
      ? source.replace('@/lib/supabase/client', 'virtual:brand-store-client') : undefined,
    resolveId: source => source === 'virtual:brand-store-client' ? '\0brand-store-client' : undefined,
    load: id => id === '\0brand-store-client' ? 'export const getSupabase = () => globalThis.brandStoreFixture' : undefined,
  }],
  build: { write: false, lib: { entry, formats: ['es'], fileName: 'brand-store' } },
})
const code = (Array.isArray(bundle) ? bundle[0] : bundle).output.find(output => output.type === 'chunk').code
assert.ok(code.includes('brandStoreFixture'))
assert.ok(!code.includes('@supabase/supabase-js'))

const writes = []
const originalFetch = globalThis.fetch
globalThis.fetch = () => { throw new Error('Network access is disabled in the brand logo fixture') }
let saved
globalThis.brandStoreFixture = {
  from(table) {
    assert.equal(table, 'brands')
    return {
      insert(payload) {
        writes.push(payload)
        saved = { ...payload, id: 'test-brand' }
        return { select: () => ({ single: async () => ({ data: saved, error: null }) }) }
      },
      update(payload) {
        writes.push(payload)
        saved = { ...saved, ...payload }
        return {
          eq: (column, id) => {
            assert.equal(column, 'id')
            assert.equal(id, saved.id)
            return { select: () => ({ maybeSingle: async () => ({ data: saved, error: null }) }) }
          },
        }
      },
    }
  },
}

try {
  const { createBrand, updateBrand } = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'))
  const input = { name: 'Atelier', nameKo: '아틀리에', slug: 'atelier', description: '테스트', color: '#2c3e50', foundedYear: 2018 }
  const created = await createBrand(input)
  assert.equal(created.logoUrl, basic)
  assert.equal(writes.at(-1).logo_url, basic)
  const renamed = await updateBrand(created.id, { ...input, name: 'Voyatton', color: '#D22110', logoUrl: basic })
  assert.equal(renamed.logoUrl, createDefaultBrandLogo('Voyatton', '#D22110'))
  const uploaded = await updateBrand(created.id, { ...input, name: 'Masmarulez', logoUrl: custom })
  assert.equal(uploaded.logoUrl, custom)
  assert.equal(writes.at(-1).logo_url, custom)
  const omitted = await updateBrand(created.id, { ...input, name: 'Neeoru' })
  assert.equal(omitted.logoUrl, custom)
  assert.equal(Object.hasOwn(writes.at(-1), 'logo_url'), false)
  const reset = await updateBrand(created.id, { ...input, name: 'Neeoru', logoUrl: null })
  assert.equal(reset.logoUrl, createDefaultBrandLogo('Neeoru', input.color))
  assert.equal((await createBrand({ ...input, logoUrl: custom })).logoUrl, custom)
  assert.equal((await createBrand({ ...input, logoUrl: '  ' })).logoUrl, basic)
} finally {
  delete globalThis.brandStoreFixture
  globalThis.fetch = originalFetch
}

console.log('default brand logo: deterministic SVG, Unicode and escaping, create/update payload, regeneration and upload retention passed')
