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
      import { DraftSheetRow } from './src/features/drafts/DraftSheetRow'
      import { emptyDraftInput } from './src/lib/drafts/empty-draft'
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

      const stub = async () => {}
      const order = { ...attached, assigneeId: 'regular-worker', assigneeName: '일반 담당' }
      const color = { ...attached, id: 'color-new', shippedAt: '2026-12-04', assigneeId: 'color-worker', assigneeName: '컬러 담당' }
      function AssigneeExample({ label, mode = 'table', sampleWorkOrders = [], colorSampleRounds = [], assignment }) {
        const input = emptyDraftInput()
        const row = <DraftSheetRow mode={mode} readOnly releaseFolders={[]} teamWork={{ ready: false }} visualBoard={{ ready: false }}
          draft={{ ...input, id: label, draftNo: 'PL-TEST', nameEn: label, companyId: 'company', createdAt: '2026-12-01',
            updatedAt: '2026-12-01', originCountry: '중국', colors: [], sampleWorkOrders,
            specs: { ...input.specs, colorSampleRounds, chinaWorkAssignment: assignment } }}
          onOpen={stub} onReceiveSample={stub} onReceiveColorSample={stub} />
        return <article aria-label={label}>{mode === 'card' ? row : <table><tbody>{row}</tbody></table>}</article>
      }

      createRoot(document.getElementById('root')!).render(<>
        <Example label="이관 일반" initial={legacy} />
        <Example label="이관 컬러" kind="color" initial={{ ...legacy, id: 'color', round: 0 }} />
        <Example label="첨부 등록" initial={attached} />
        <Example label="기수령 이관" initial={{ ...legacy, receivedAt, legacyTransfer: { ...transfer, state: 'received' } }} />
        <Example label="수령일 없는 이전 이력" initial={{ ...legacy, passed: true, legacyTransfer: { ...transfer, state: 'received' } }} />
        <Example label="날짜 없는 이전 이력" initial={{ ...legacy, passed: true, legacyTransfer: { state: 'received', assigneeName: '담당자' } }} />
        <AssigneeExample label="기획안 실제 배정" sampleWorkOrders={[order]} colorSampleRounds={[color]}
          assignment={{ assigneeId: 'draft-worker', assigneeName: '기획안 담당' }} />
        <AssigneeExample label="신규 일반 담당" sampleWorkOrders={[order]} />
        <AssigneeExample label="신규 컬러 담당" mode="card" sampleWorkOrders={[order]} colorSampleRounds={[color]} />
        <AssigneeExample label="이관 이름 표시" sampleWorkOrders={[legacy]} />
        <AssigneeExample label="이관 회차 재배정" sampleWorkOrders={[{ ...legacy, assigneeId: 'worker-new', assigneeName: '재배정 담당' }]} />
        <AssigneeExample label="최신 미배정" sampleWorkOrders={[{ ...order, receivedAt }, { ...attached, id: 'new', round: 2, assigneeId: null }]}
          assignment={{ assigneeId: null, assigneeName: '미배정 표시 금지' }} />
        <AssigneeExample label="외부 샘플" sampleWorkOrders={[{ ...order, originCountry: 'CN-EXT' }]} />
      </>)
    `,
  },
  tsconfig: 'tsconfig.app.json',
  bundle: true,
  outdir: 'build',
  write: false,
  define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
  plugins: [{
    name: 'isolate-unrelated-draft-services',
    setup(plugin) {
      const mocks = {
        './DraftLoading': 'export function useDraftLoading() {}',
        './useSamplePackDownload': 'export function useSamplePackDownload() { return { dialog: null } }',
        './use-draft-list': 'export function useDraftListPhoto() { return {} }',
        './DraftMdTeamCell': 'export function DraftMdTeamCell() { return null }',
        '@/lib/supabase/product-representative-images': 'export function useProductRepresentativeUrl() { return null }',
      }
      plugin.onResolve({ filter: /^(\.\/|@\/)/ }, ({ path }) => Object.hasOwn(mocks, path) ? { path, namespace: 'fixture' } : null)
      plugin.onLoad({ filter: /./, namespace: 'fixture' }, ({ path }) => ({ contents: mocks[path] }))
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
  for (const [label, name] of [['기획안 실제 배정', '기획안 담당'], ['신규 일반 담당', '일반 담당'],
    ['신규 컬러 담당', '컬러 담당'], ['이관 이름 표시', '담당자'], ['이관 회차 재배정', '재배정 담당']]) {
    const row = page.getByRole('article', { name: label, exact: true })
    const registration = row.locator('.draft-sheet-registered')
    const assignee = registration.getByText('담당자 : ' + name, { exact: true })
    await assignee.waitFor()
    assert.equal(await row.locator('.draft-sample-assignee').count(), 1)
    assert.equal(await row.locator('.draft-sample-round').getByText('담당자 : ' + name, { exact: true }).count(), 0)
    const [lineBox, dateBox, nameBox] = await Promise.all([
      registration.boundingBox(), registration.getByText('등록일 : 26.12.01', { exact: true }).boundingBox(), assignee.boundingBox(),
    ])
    assert.ok(nameBox.x > dateBox.x + dateBox.width && Math.abs(nameBox.x + nameBox.width - lineBox.x - lineBox.width) < 1)
  }
  for (const label of ['최신 미배정', '외부 샘플']) {
    const row = page.getByRole('article', { name: label, exact: true })
    assert.equal(await row.locator('.draft-sample-assignee').count(), 0)
  }
  console.log('PASS draft sample receipt and top-level assignee display: table, card, current assignment, old rounds and unassigned')
} finally {
  await browser.close()
}
