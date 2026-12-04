import assert from 'node:assert/strict'
import { mkdir, mkdtemp, unlink, rmdir, writeFile } from 'node:fs/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { join } from 'node:path'
import react from '@vitejs/plugin-react'
import { build } from 'vite'

const source = fileURLToPath(new URL('../src', import.meta.url))
const output = await build({
  configFile: false, logLevel: 'silent', resolve: { alias: { '@': source } },
  plugins: [{
    name: 'outbound-brand-logo-fixture', enforce: 'pre',
    resolveId(source) {
      const id = source.replaceAll('\\', '/')
      if (id.endsWith('/outbound-brand-logo-entry') || id === 'outbound-brand-logo-entry') return '\0outbound-brand-logo-entry'
      if (/\/lib\/api(?:\/index\.ts)?$/.test(id)) return '\0outbound-brand-logo-api'
      if (/\/lib\/supabase\/auth(?:\.tsx)?$/.test(id)) return '\0outbound-brand-logo-auth'
      if (id === 'outbound-brand-logo-state') return '\0outbound-brand-logo-state'
    },
    transform(code, id) {
      if (id.replaceAll('\\', '/').endsWith('/BrandAvatar.tsx')) {
        return code.replace("import { useState } from 'react'", "import { useState } from 'outbound-brand-logo-state'")
      }
    },
    load(id) {
      if (id === '\0outbound-brand-logo-state') return `
        import { useState as reactState } from 'react';
        let testState;
        let active = false;
        export const useState = () => active ? [testState, value => { testState = value; }] : reactState();
        export function withState(test) {
          active = true;
          try { test(); } finally { active = false; testState = undefined; }
        }
      `
      if (id === '\0outbound-brand-logo-api') return `export const getBrands = () => { throw Error('Unexpected brand fetch'); };`
      if (id === '\0outbound-brand-logo-auth') return `export const useAuth = () => ({ profile: null, session: null });`
      if (id !== '\0outbound-brand-logo-entry') return
      return `
        import { createElement as h } from 'react';
        import { renderToStaticMarkup } from 'react-dom/server';
        import { MemoryRouter } from 'react-router-dom';
        import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
        import { CompanyBrandScopeProvider } from '@/components/layout/company-brand-scope';
        import { BrandAvatar } from '@/components/brand/BrandAvatar';
        import { ChinaPurchaseOutboundView } from '@/features/china/purchase-orders/ChinaPurchaseOutboundView';
        export { BrandAvatar };
        export { withState } from 'outbound-brand-logo-state';
        export function render(data, brands) {
          const client = new QueryClient();
          if (brands) client.setQueryData(['brands'], brands);
          const view = h(ChinaPurchaseOutboundView, { data, preview: false, loading: false });
          return renderToStaticMarkup(h(MemoryRouter, null, h(QueryClientProvider, { client },
            brands ? h(CompanyBrandScopeProvider, null, view) : view)));
        }
      `
    },
  }, react()],
  build: { ssr: 'outbound-brand-logo-entry', write: false },
})
const bundle = (Array.isArray(output) ? output[0] : output).output.find(item => item.type === 'chunk')
const tempRoot = fileURLToPath(new URL('../.tmp/', import.meta.url))
await mkdir(tempRoot, { recursive: true })
const temporary = await mkdtemp(join(tempRoot, 'outbound-brand-logo-'))
const fixturePath = join(temporary, 'fixture.mjs')
try {
  await writeFile(fixturePath, bundle.code)
  const { render, BrandAvatar, withState } = await import(pathToFileURL(fixturePath).href)
  const brandId = 'b0000000-0000-4000-8000-000000000001'
  const unmatched = 'b0000000-0000-4000-8000-000000000002'
  const brand = { id: brandId, name: 'Masmarulez', slug: 'masmarulez', color: '#245678', logoUrl: null }
  const preview = { id: 'voy', name: 'Voyatton', slug: 'voyatton', color: '#344543', logoUrl: '/alias.svg' }
  const data = {
    brands: [{ id: brandId, name: '중국 이전 명칭', code: 'MAS', tone: 'mas' },
      { id: unmatched, name: 'Masmarulez', code: 'UNMATCHED', tone: 'mas' },
      { id: 'voy', name: 'Voyatton', code: 'VOY', tone: 'voy' }],
    products: [brandId, unmatched, 'voy', 'missing'].map((id, i) => ({
      id: `product-${i}`, sku: `M000${i}`, brandId: id, rounds: [], name: `상품 ${i}`,
    })),
    folders: [], requests: [],
  }
  const row = (html, sku) => [...html.matchAll(/<tr\b[^>]*>[\s\S]*?<\/tr>/g)].find(match => match[0].includes(sku))?.[0] ?? ''
  const fallback = render(data, [brand, { ...preview, id: 'b0000000-0000-4000-8000-000000000003' }])
  assert.match(row(fallback, 'M0000'), /class="[^"]*china-po-mark[^"]*" style="background-color:#245678"><span>MA<\/span>/)
  assert.match(row(fallback, 'M0000'), /aria-label="Masmarulez" title="Masmarulez"/)
  assert.doesNotMatch(row(fallback, 'M0000'), />MAS<|중국 이전 명칭/)
  assert.match(row(fallback, 'M0001'), />UNMATCHED</)
  assert.match(row(fallback, 'M0002'), /src="\/alias.svg"/)
  assert.match(row(fallback, 'M0003'), />—<\/span>/)

  const logo = render(data, [{ ...brand, logoUrl: '/configured.svg' }])
  assert.match(row(logo, 'M0000'), /src="\/configured.svg"/)
  assert.doesNotMatch(row(logo, 'M0001'), /configured.svg/)
  assert.match(row(render(data), 'M0000'), />MAS</)

  withState(() => {
    const configured = { ...brand, logoUrl: '/broken.svg' }
    const image = BrandAvatar({ brand: configured, label: brand.name }).props.children
    assert.equal(image.props.src, '/broken.svg')
    image.props.onError()
    const afterError = BrandAvatar({ brand: configured, label: brand.name })
    assert.equal(afterError.props.children.props.children, 'MA')
    assert.equal(afterError.props.style.backgroundColor, brand.color)
    const replacement = BrandAvatar({ brand: { ...brand, logoUrl: '/replacement.svg' } }).props.children
    assert.equal(replacement.props.src, '/replacement.svg')
    assert.equal(replacement.props.alt, 'Masmarulez 로고')
  })
  console.log('China outbound brand: shared cache, exact UUID, common fallback, configured logo, preview alias and image failure passed')
} finally {
  await unlink(fixturePath)
  await rmdir(temporary)
}
