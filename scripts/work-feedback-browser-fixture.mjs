import assert from 'node:assert/strict'
import path from 'node:path'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'

const modules = {
  auth: 'export const useAuth=()=>({profile:{id:"worker",status:"active",capabilities:[],memberships:[]},session:{user:{id:"worker"}}})',
  client: `let reads=0;
    const channel={on(){return channel},subscribe(){return channel}};
    export const getSupabase=()=>({channel:()=>channel,removeChannel:async()=>{},rpc:async name=>{
      if(name!=='list_department_work')throw Error('Unexpected read '+name);
      const attempt=++reads;
      await new Promise(resolve=>setTimeout(resolve,650));
      return attempt===2?{data:[],error:null}:{data:null,error:{message:'모의 부서 목록 실패 '+attempt}};
    }})`,
  'company-notices': 'export const listCompanyNotices=async()=>[];export const saveCompanyNotice=async()=>{throw Error("Unexpected write")}',
  'visual-category-workflow': `window.attempts={writes:0,reads:0};
    export function getVisualWorkflowReview(){window.attempts.reads++;return Promise.resolve({role:'worker',entries:[],assignments:[],reviewRounds:true})}
    export async function changeVisualCategoryWork(){window.attempts.writes++;throw Error('모의 분류 저장 실패')}`,
  'work-request-visual-comments': `const unexpected=async()=>{throw Error('Unexpected comment or attachment request')};
    export const submitVisualWorkFiles=unexpected, downloadVisualWorkCommentFile=unexpected, postVisualWorkComment=unexpected;
    export const validateVisualCommentFiles=()=>null, listVisualWorkComments=async()=>[], MAX_VISUAL_COMMENT_LENGTH=10000;`,
  'use-visual-workflow-notices': 'export const useReadVisualWorkflowNotices=()=>({});export const visualWorkflowNoticesKey=()=>["work-feedback-fixture"]',
}

export async function verifyWorkFeedbackBrowser(mode) {
  const root = process.cwd()
  const entry = `
    import {createRoot} from 'react-dom/client'
    import {BrowserRouter} from 'react-router-dom'
    import {QueryClientProvider,QueryClient,useQuery} from '@tanstack/react-query'
    import {DepartmentWorkBoard} from './src/features/work-requests/DepartmentWorkBoard'
    import {VisualCategoryWorkflowPanel} from './src/features/work-requests/VisualCategoryWorkflowPanel'
    const client=new QueryClient({defaultOptions:{queries:{retry:false}}})
    const category={id:'banner',label:'배너',assignment:{assigneeId:'manager'}}
    const step={state:'working',workerId:'worker'}
    function VisualFixture(){
      useQuery({queryKey:['work-requests','worker'],queryFn:async()=>++window.attempts.reads})
      return <VisualCategoryWorkflowPanel request={{id:'request',requesterId:'requester',revision:1,status:'inProgress'}}
      workflow={{receivedAt:'2026-11-30T00:00:00Z',categories:{banner:step}}} category={category} step={step}
      viewerId="worker" members={[{id:'worker',name:'검증 직원'}]} supervisors={[]} memberName={id=>id}
      canManage={false} requesterOnly={false} confirmationHost={null} feedbackHost={null}/>
    }
    createRoot(document.querySelector('#root')).render(<BrowserRouter><QueryClientProvider client={client}>
      {${JSON.stringify(mode)}==='visual'?<VisualFixture/>:<DepartmentWorkBoard owner="planning" activeSupervisorIds={[]} finalApprovalEnabled={false} directoryMembers={[]}/>}
    </QueryClientProvider></BrowserRouter>)`
  const bundle = await build({
    stdin: { contents: entry, resolveDir: root, sourcefile: 'work-feedback.tsx', loader: 'tsx' },
    bundle: true, write: false, format: 'iife', platform: 'browser', jsx: 'automatic',
    loader: { '.css': 'empty' }, alias: { '@': path.join(root, 'src') },
    define: { 'import.meta.env': '{}', 'process.env.NODE_ENV': '"production"' },
    plugins: [{
      name: 'work-feedback-fixture',
      setup(build) {
        build.onResolve({ filter: /(?:\/(?:auth|client|company-notices|visual-category-workflow|work-request-visual-comments)|^\.\/use-visual-workflow-notices)$/ }, ({ path }) => {
          const name = path.split('/').at(-1)
          if (path.includes('/supabase/') || name === 'use-visual-workflow-notices') return { path: name, namespace: 'work-feedback' }
        })
        build.onLoad({ filter: /.*/, namespace: 'work-feedback' }, ({ path }) => ({ contents: modules[path], loader: 'js' }))
      },
    }],
  })
  const browser = await chromium.launch({ headless: true, executablePath: process.env.ATELIER_CHROMIUM_BIN || 'C:/Program Files/Google/Chrome/Application/chrome.exe' })
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(10000)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.route('**/*', route => route.request().isNavigationRequest()
      ? route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><meta charset="utf-8"><div id="root"></div></html>' })
      : route.abort())
    await page.goto('https://atelier-feedback.invalid/', { waitUntil: 'domcontentloaded' })
    await page.addScriptTag({ content: bundle.outputFiles[0].text })
    const dialog = page.getByRole('alertdialog')
    if (mode === 'visual') {
      await page.getByRole('region', { name: '배너 작업 진행' }).waitFor().catch(error => {
        throw new Error(`Visual panel did not render. Browser errors ${JSON.stringify(errors)}`, { cause: error })
      })
      await page.getByRole('textbox', { name: '결과 내용' }).fill('검증할 시안')
      await page.getByRole('button', { name: '결과물 제출' }).click()
      await dialog.getByText(/분류 업무 처리 결과를 확인하지 못했습니다/).waitFor()
      await dialog.getByRole('button', { name: '닫기', exact: true }).click()
      await page.getByRole('alert').filter({ hasText: '모의 분류 저장 실패' }).waitFor()
      const beforeRetry = await page.evaluate(() => window.attempts.reads)
      await page.getByRole('button', { name: '업무 다시 조회', exact: true }).click()
      await page.waitForFunction(before => window.attempts.reads > before, beforeRetry)
      assert.equal(await page.evaluate(() => window.attempts.writes), 1)
    } else {
      await page.getByText('부서 업무를 불러오는 중입니다.', { exact: true }).waitFor()
      await dialog.getByText(/부서 업무를 불러오지 못했습니다/).waitFor()
      await dialog.getByRole('button', { name: '닫기', exact: true }).click()
      await page.getByRole('alert').filter({ hasText: '모의 부서 목록 실패 1' }).waitFor()
      await page.getByRole('button', { name: '다시 조회', exact: true }).click()
      await page.getByRole('table', { name: '부서별 팀 업무 목록' }).waitFor()
      await page.evaluate(() => window.dispatchEvent(new Event('online')))
      await page.getByRole('alert').filter({ hasText: '모의 부서 목록 실패 3' }).waitFor()
      assert.equal(await dialog.count(), 0)
      await page.getByRole('button', { name: '다시 조회', exact: true }).click()
      await dialog.waitFor()
    }
    assert.deepEqual(errors, [])
    console.log('PASS ' + mode + ' feedback in mocked Chromium')
  } finally {
    await browser.close()
  }
}
