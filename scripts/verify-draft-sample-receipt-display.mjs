import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'

const fixture = await build({
  absWorkingDir: process.cwd(),
  stdin: {
    resolveDir: process.cwd(),
    loader: 'tsx',
    contents: `
      import { useState } from 'react'
      import { createRoot } from 'react-dom/client'
      import { DraftSampleProgress } from './src/features/drafts/DraftSampleProgress'
      import { receiveSample } from './src/lib/drafts/sample-receipt'
      import { receiveColorSample } from './src/lib/drafts/draft-flow'

      const receivedAt = '2026-12-05T12:00:00+09:00'
      const transfer = { state: 'working' as const, assigneeName: '담당자', sourceDate: '2026-12-01' }
      const legacy = {
        id: 'sample', round: 1, url: null, name: '', originCountry: '중국',
        shippedAt: null, returnedAt: '2026-12-03', shipped: true, passed: false, legacyTransfer: transfer,
      }
      const attached = { ...legacy, id: 'attached', url: '/sample.pdf', name: 'sample.pdf', shippedAt: '2026-12-02' }

      function Example({ label, kind = 'sample', initial }) {
        const [orders, setOrders] = useState([initial])
        return <article aria-label={label}><DraftSampleProgress orders={orders} kind={kind} originCountry="중국"
          onReceive={async id => setOrders(kind === 'color'
            ? receiveColorSample(orders, id, '중국', receivedAt)
            : receiveSample(orders, id, '중국', receivedAt))} /></article>
      }

      createRoot(document.getElementById('root')!).render(<>
        <Example label="이관 일반" initial={legacy} />
        <Example label="이관 컬러" kind="color" initial={{ ...legacy, id: 'color', round: 0 }} />
        <Example label="첨부 등록" initial={attached} />
        <Example label="기수령 이관" initial={{ ...legacy, receivedAt, legacyTransfer: { ...transfer, state: 'received' } }} />
        <Example label="수령일 없는 이전 이력" initial={{ ...legacy, passed: true, legacyTransfer: { ...transfer, state: 'received' } }} />
        <Example label="날짜 없는 이전 이력" initial={{ ...legacy, passed: true, legacyTransfer: { state: 'received', assigneeName: '담당자' } }} />
      </>)
    `,
  },
  tsconfig: 'tsconfig.app.json',
  bundle: true,
  outdir: 'build',
  write: false,
  define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
  plugins: [{
    name: 'isolate-download-and-loading',
    setup(plugin) {
      plugin.onResolve({ filter: /^\.\/(DraftLoading|useSamplePackDownload)$/ }, ({ path }) => ({ path, namespace: 'fixture' }))
      plugin.onLoad({ filter: /./, namespace: 'fixture' }, ({ path }) => ({
        contents: path === './DraftLoading' ? 'export function useDraftLoading() {}'
          : 'export function useSamplePackDownload() { return { dialog: null } }',
      }))
    },
  }],
  logLevel: 'error',
})

const browser = await chromium.launch({
  executablePath: process.env.CHROME_EXECUTABLE_PATH ||
    (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined),
})
try {
  const page = await browser.newPage({ timezoneId: 'Asia/Seoul' })
  page.setDefaultTimeout(5000)
  page.on('pageerror', error => console.error(error))
  await page.clock.setFixedTime(new Date('2026-12-05T12:00:00+09:00'))
  await page.setContent('<div id="root"></div>')
  await page.addStyleTag({ content: ':root{--color-primary:#980000;--color-card-foreground:#242424}' })
  await page.addStyleTag({ content: fixture.outputFiles.find(file => file.path.endsWith('.css')).text })
  await page.addScriptTag({ content: fixture.outputFiles.find(file => file.path.endsWith('.js')).text })

  for (const [label, day, days] of [['이관 일반', '12.01', 4], ['이관 컬러', '12.01', 4], ['첨부 등록', '12.02', 3]]) {
    const row = page.getByRole('article', { name: label, exact: true })
    const heading = row.locator('.draft-sample-heading')
    const elapsed = row.locator('.draft-sample-registered-elapsed')
    await row.getByText('본사로 이동 중', { exact: true }).waitFor()
    assert.ok((await heading.innerText()).includes(day))
    assert.equal(await elapsed.innerText(), '+' + days + ' day')
    assert.equal(await elapsed.evaluate(el => getComputedStyle(el).color), 'rgb(152, 0, 0)')
    await row.getByRole('button', { name: '수령 확인' }).click()
    await row.getByText('수령 완료', { exact: true }).waitFor()
    assert.ok((await heading.innerText()).includes(day))
    assert.equal(await elapsed.innerText(), days + ' day')
    assert.equal(await elapsed.evaluate(el => getComputedStyle(el).color), 'rgb(36, 36, 36)')
  }

  const previouslyReceived = page.getByRole('article', { name: '기수령 이관', exact: true })
  assert.ok((await previouslyReceived.locator('.draft-sample-heading').innerText()).includes('12.01'))
  assert.equal(await previouslyReceived.locator('.draft-sample-registered-elapsed').innerText(), '4 day')

  const undatedReceipt = page.getByRole('article', { name: '수령일 없는 이전 이력', exact: true })
  assert.doesNotMatch(await undatedReceipt.locator('.draft-sample-heading').innerText(), /\d{2}\.\d{2}/)
  assert.equal(await undatedReceipt.locator('.draft-sample-registered-elapsed').count(), 0)

  const undated = page.getByRole('article', { name: '날짜 없는 이전 이력', exact: true })
  assert.doesNotMatch(await undated.locator('.draft-sample-heading').innerText(), /\d{2}\.\d{2}/)
  assert.equal(await undated.locator('.draft-sample-registered-elapsed').count(), 0)
  console.log('PASS draft sample receipt display: regular, color, attached and undated history')
} finally {
  await browser.close()
}
