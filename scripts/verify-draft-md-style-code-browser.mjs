import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'

const clientFixture = `
  export function getSupabase() {
    return {
      from(table) {
        if (table !== 'draft_team_work') throw Error(table)
        return { select: () => ({ in: () => ({ abortSignal: signal => fetch('/team', { signal }).then(r => r.json()) }) }) }
      },
      rpc(name, args) {
        if (name !== 'save_draft_team_work') throw Error(name)
        return fetch('/team', { method: 'POST', body: JSON.stringify(args) }).then(r => r.json())
      },
    }
  }
`

const fixture = await build({
  stdin: {
    resolveDir: process.cwd(), loader: 'tsx',
    contents: `
      import { createRoot } from 'react-dom/client'
      import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
      import { DraftMdOptionsProvider, DraftMdTeamCell } from './src/features/drafts/DraftMdTeamCell'
      import { useDraftTeamWork } from './src/features/drafts/use-draft-team-work'
      import { emptyDraftInput } from './src/lib/drafts/empty-draft'
      import './src/features/drafts/draft-board.css'

      const draft = { ...emptyDraftInput(), id: 'md-draft', draftNo: 'PL-TEST', colors: [] }
      function Example() {
        const team = useDraftTeamWork('md-user', [draft])
        return <DraftMdOptionsProvider><table><tbody><tr>
          <DraftMdTeamCell draft={draft} teamWork={team.forDraft(draft.id)} readOnly={location.search === '?read-only'}
            hidden={false} chinaTeamOrder={false} orderRequirements="" />
        </tr></tbody></table></DraftMdOptionsProvider>
      }
      createRoot(document.getElementById('root')!).render(<QueryClientProvider client={new QueryClient()}>
        <Example />
      </QueryClientProvider>)
    `,
  },
  tsconfig: 'tsconfig.app.json', bundle: true, write: false, outdir: 'build',
  define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
  plugins: [{
    name: 'draft-team-transport',
    setup(plugin) {
      const mocks = {
        '@/lib/supabase/auth': 'export const useAuth = () => ({ profile: null, session: null });',
        '@/components/layout/workspace-tab-activity': 'export const useWorkspaceTabActivity = () => true;',
        '@/lib/supabase/profiles': 'export const listOrgChartMembers = async () => []; export const getMyProfile = async () => null;',
        './DraftLoading': 'export const useDraftLoading = () => {};',
      }
      plugin.onResolve({ filter: /^(\.\/|@\/)/ }, ({ path, importer }) => {
        if (path === './client' && importer.endsWith('draft-team-work.ts')) return { path: 'client', namespace: 'fixture' }
        if (Object.hasOwn(mocks, path)) return { path, namespace: 'fixture' }
        return null
      })
      plugin.onLoad({ filter: /./, namespace: 'fixture' }, ({ path }) => ({ contents: path === 'client' ? clientFixture : mocks[path] }))
    },
  }],
  logLevel: 'error',
})

const browser = await chromium.launch({
  executablePath: process.env.CHROME_EXECUTABLE_PATH ||
    (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined),
})
try {
  const page = await browser.newPage()
  page.setDefaultTimeout(8000)
  page.on('pageerror', error => console.error(error))
  const writes = []
  let oldSchema = true
  let row
  await page.route('**/*', async route => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.origin !== 'https://fixture.invalid') return route.abort()
    if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><div id="root"></div>' })
    if (url.pathname !== '/team') return route.fulfill({ status: 404 })
    if (request.method() === 'GET') return route.fulfill({ json: { data: row ? [row] : [] } })
    const args = request.postDataJSON()
    writes.push(args)
    if (oldSchema && Object.hasOwn(args.p_payload, 'styleCode')) {
      return route.fulfill({ json: { error: { code: '22023' } } })
    }
    if (args.p_revision !== (row?.revision ?? null)) return route.fulfill({ json: { error: { code: '40001' } } })
    row = { draft_id: args.p_draft_id, section: args.p_section, payload: args.p_payload, confirmed: args.p_confirmed, revision: 'revision-' + writes.length }
    return route.fulfill({ json: { data: [row] } })
  })
  async function open(suffix = '') {
    await page.goto('https://fixture.invalid/' + suffix)
    await page.addStyleTag({ content: fixture.outputFiles.find(file => file.path.endsWith('.css')).text })
    await page.addScriptTag({ content: fixture.outputFiles.find(file => file.path.endsWith('.js')).text })
  }

  const style = page.getByRole('textbox', { name: '스타일 코드' })
  const options = page.getByRole('combobox', { name: '옵션유무' })
  const save = page.getByRole('button', { name: '제조국 및 옵션 저장' })
  await open()
  await options.selectOption('option-none')
  assert.equal(await style.inputValue(), '')
  assert.equal(await style.evaluate(input => input.closest('.draft-md-field').previousElementSibling.classList.contains('draft-md-option-field')), true)
  const [selectBox, fieldBox, labelBox] = await Promise.all([options.boundingBox(), style.boundingBox(), page.getByText('스타일 코드', { exact: true }).boundingBox()])
  assert.ok(fieldBox.y > selectBox.y && Math.abs(fieldBox.x - selectBox.x) < 1, 'style code is below the option select with the same input alignment')
  assert.ok(labelBox.x + labelBox.width <= fieldBox.x, 'label fits before the input')
  const savedRequest = () => page.waitForResponse(response => response.url().endsWith('/team') && response.request().method() === 'POST')
  await Promise.all([savedRequest(), save.click()])
  assert.equal(Object.hasOwn(writes[0].p_payload, 'styleCode'), false)
  assert.equal(row.payload.type.id, 'option-none')

  oldSchema = false
  await style.fill('26FW-02-BAG-003 / 수동')
  await page.getByRole('button', { name: '제조국 및 옵션 확정' }).click()
  await page.getByRole('button', { name: '제조국 및 옵션 수정' }).waitFor()
  assert.equal(row.payload.styleCode, '26FW-02-BAG-003 / 수동')
  assert.equal(await style.isDisabled(), true)
  await open()
  await page.getByRole('button', { name: '제조국 및 옵션 수정' }).waitFor()
  assert.equal(await style.inputValue(), row.payload.styleCode)
  await page.getByRole('button', { name: '제조국 및 옵션 수정' }).click()
  await style.fill('')
  await Promise.all([savedRequest(), save.click()])
  assert.equal(writes.at(-1).p_payload.styleCode, '')
  await open('?read-only')
  await style.waitFor()
  assert.equal(await style.inputValue(), '')
  assert.equal(await style.isDisabled(), true)
  console.log('PASS MD style code browser: placement, legacy empty payload, save, reload, clear and read-only')
} finally {
  await browser.close()
}
