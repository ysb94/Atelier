import assert from 'node:assert/strict'
import path from 'node:path'
import { chromium } from 'playwright-core'
import { build } from 'esbuild'

// 실제 AuthProvider·전환 라이브러리·직원 선택 UI를 사용하고 외부 인증/업무 저장만 대체한다.
const clientSource = `
const operatorId='d0000000-0000-4000-8000-000000000001',staffId='10000000-0000-4000-8000-000000000002'
const company='e0000000-0000-4000-8000-000000000001'
const sessionFor=id=>({user:{id,email:id===operatorId?'dev@atelier.local':'staff@example.invalid'},access_token:id===operatorId?'operator-token':'staff-token',refresh_token:id===operatorId?'operator-refresh':'staff-refresh'})
const current=()=>JSON.parse(localStorage.getItem('test:session')||'null')
if(!localStorage.getItem('test:initialized')){localStorage.setItem('test:initialized','1');localStorage.setItem('test:session',JSON.stringify(sessionFor(new URLSearchParams(location.search).has('staff')?staffId:operatorId)))}
const listeners=new Set()
function emit(){for(const callback of listeners)callback('SIGNED_IN',current())}
function setSession(value){localStorage.setItem('test:session',JSON.stringify(value));emit()}
window.addEventListener('storage',event=>{if(event.key==='test:session')emit()})
const audit=()=>JSON.parse(localStorage.getItem('test:audit')||'[]')
function record(value){localStorage.setItem('test:audit',JSON.stringify([...audit(),value]))}
export async function getMyProfile(){const s=current();if(!s)return null;const operator=s.user.id===operatorId;return {id:s.user.id,email:s.user.email,displayName:operator?'검증 개발자':'검증 직원',status:'active',companyId:company,departmentId:'test-department',departmentName:operator?'개발팀':'물류팀',position:'사원',jobGrade:'사원',capabilities:[],memberships:[],isAdmin:operator,permissionMode:'assigned',permissionGrants:(operator?['basic.use','preview.use']:['basic.use']).map(permission=>({permission,scopeKind:'company',scopeId:company}))}}
const client={auth:{
getSession:async()=>({data:{session:current()},error:null}),getUser:async()=>({data:{user:current()?.user},error:null}),
onAuthStateChange:callback=>{listeners.add(callback);return {data:{subscription:{unsubscribe(){listeners.delete(callback)}}}}},
verifyOtp:async()=>{if(sessionStorage.getItem('test:otp-error'))return {data:{session:null},error:{message:'expired'}};setSession(sessionFor(staffId));return {data:{session:current()},error:null}},
setSession:async()=>{if(sessionStorage.getItem('test:restore-error'))return {data:{session:null},error:{message:'expired'}};setSession(sessionFor(operatorId));return {data:{session:current()},error:null}},
signOut:async options=>{record({action:'signOut',scope:options.scope,id:current()?.user.id});setSession(null);return {error:null}}},
channel:()=>{const channel={on:()=>channel,subscribe:()=>channel};return channel},removeChannel:async()=> 'ok',
from:table=>{if(table!=='employee_departure_signals')throw new Error('Unexpected fixture table: '+table);return {select:()=>({eq:()=>({maybeSingle:async()=>({data:null,error:null})})})}},
functions:{invoke:async(_name,options)=>{const action=options.body.action;record({action,id:current()?.user.id});if(sessionStorage.getItem('test:deny'))return {data:null,error:{context:{status:403,json:async()=>({error:'전환 불가'})}}};if(action==='list')return {data:{targets:[{id:operatorId,name:'검증 개발자',department:'개발팀',position:'사원'},{id:staffId,name:'검증 직원',department:'업무 파트 a0000000-0000-4000-8000-000000000011',position:'사원'},{id:'legacy',name:'이전 파트 직원',department:'기획_[BAG]'},{id:'unknown',name:'미일치 부서 직원',department:'a0000000-0000-4000-8000-000000000012'},{id:'ordinary',name:'일반 부서 직원',department:'물류팀'},{id:'managed-part',name:'정상 이름 부서 직원',department:'업무 파트 관리'}]},error:null};if(action==='start')return {data:{tokenHash:'hash',eventId:'20000000-0000-4000-8000-000000000001',target:{id:staffId,name:'검증 직원',department:'물류팀',position:'사원'}},error:null};return {data:{ok:true},error:null}}},
rpc:async name=>{record({action:name,id:current()?.user.id});return {data:true,error:null}}
}
export const getSupabase=()=>client
export const isSupabaseConfigured=()=>true
Object.assign(window,{__impersonationFixture:{audit,current}})
`
const entry = `
import React from 'react'
import {createRoot} from 'react-dom/client'
import {AuthProvider,useAuth} from '@/lib/supabase/auth'
import {DeveloperPreviewProvider,DeveloperPreviewPage,DeveloperPreviewBar} from '@/components/layout/DeveloperPreview'
import {getSupabase} from '@/lib/supabase/client'
const activeDepartments=[
  {id:'group',name:'상품기획팀',organizationGroup:'기획팀'},
  {id:'part',name:'업무 파트 a0000000-0000-4000-8000-000000000011',organizationGroup:'기획팀',organizationPart:'APPAREL'},
  {id:'logistics',name:'물류팀'},
]
function Screen(){const auth=useAuth();const [departments,setDepartments]=React.useState([]);if(!auth.ready)return <p>불러오는 중</p>;return <><DeveloperPreviewProvider><DeveloperPreviewPage><DeveloperPreviewBar departments={departments}/><p data-testid="account">{auth.profile?.displayName||'로그아웃'}</p><DeveloperPreviewBar scope="chat"/><button onClick={()=>setDepartments(activeDepartments)}>부서 응답 도착</button><button onClick={()=>void getSupabase().rpc('work-write')}>검증용 저장</button><button onClick={()=>void auth.signOut()}>로그아웃</button></DeveloperPreviewPage></DeveloperPreviewProvider></>}
createRoot(document.getElementById('root')).render(<AuthProvider><Screen/></AuthProvider>)
`
const root = process.cwd()
const { outputFiles } = await build({
  stdin: { contents: entry, loader: 'tsx', resolveDir: root },
  bundle: true, write: false, jsx: 'automatic', tsconfig: path.join(root, 'tsconfig.app.json'),
  define: { 'import.meta.env': '{}', 'process.env.NODE_ENV': '"production"' },
  plugins: [{
    name: 'impersonation-offline',
    setup(builder) {
      const supabase = path.join(root, 'src/lib/supabase')
      builder.onResolve({ filter: /client|profiles/ }, args => {
        const target = args.path.startsWith('@/') ? path.join(root, 'src', args.path.slice(2))
          : args.path.startsWith('.') ? path.resolve(args.resolveDir, args.path) : ''
        if ([path.join(supabase, 'client'), path.join(supabase, 'profiles')].includes(target.replace(/\.tsx?$/, ''))) {
          return { path: 'supabase-client', namespace: 'fixture' }
        }
      })
      builder.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: clientSource, loader: 'ts' }))
    },
  }],
})
const origin = 'http://127.0.0.1:5197'
const markup = '<!doctype html><html><head><meta charset="utf-8"></head><body><div id="root"></div><script src="/__impersonation_entry.js"></script></body></html>'
let browser, page
const errors = [], remote = []
async function mockBrowserRequests(context) {
  await context.route('**/*', route => {
    const url = route.request().url()
    if (!url.startsWith(origin + '/')) {
      remote.push(url)
      return route.abort()
    }
    if (url === origin + '/__impersonation_entry.js') return route.fulfill({ contentType: 'text/javascript', body: outputFiles[0].text })
    if (route.request().isNavigationRequest()) return route.fulfill({ contentType: 'text/html', body: markup })
    return route.abort()
  })
}
try {
  browser = await chromium.launch({ executablePath: process.env.ATELIER_CHROMIUM_BIN || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
  const context = await browser.newContext()
  await mockBrowserRequests(context)
  page = await context.newPage()
  page.setDefaultTimeout(15000)
  page.setDefaultNavigationTimeout(90000)
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
  const account = (name, target = page) => target.getByTestId('account').filter({ hasText: name }).waitFor({ timeout: 90000 })
  const bar = () => page.getByRole('region', { name: '직원 계정 전환' })
  const employeeButton = name => bar().getByRole('button').filter({ has: page.getByText(name, { exact: true }) })
  await page.goto(origin + '/settings/profile', { waitUntil: 'commit' })
  await account('검증 개발자')
  await bar().getByRole('button', { name: '직원 계정', exact: true }).click()
  await bar().getByText('물류팀', { exact: true }).waitFor()
  await bar().getByText('기획 · BAG', { exact: true }).waitFor()
  await bar().getByText('부서명 확인 필요', { exact: true }).waitFor()
  assert.equal(await bar().getByText(/a0000000-/).count(), 0)
  await bar().getByText('업무 파트 관리', { exact: true }).waitFor()
  await page.getByRole('button', { name: '부서 응답 도착' }).click()
  await bar().getByText('상품기획팀 · APPAREL', { exact: true }).waitFor()
  assert.equal(await bar().getByText('부서명 확인 필요', { exact: true }).count(), 1)
  assert.equal(await page.evaluate(() => window.__impersonationFixture.audit().filter(row => row.action === 'list').length), 1)
  assert.equal(await employeeButton('검증 개발자').getAttribute('aria-pressed'), 'true')
  assert.equal(await page.getByRole('group', { name: '표시 역할' }).count(), 0)
  await employeeButton('검증 직원').click()
  await account('검증 직원')
  await page.getByText(/검증 직원 계정으로 사용 중/).waitFor()
  await page.getByRole('button', { name: '검증용 저장' }).click()
  assert.equal(await page.evaluate(() => window.__impersonationFixture.audit().find(row => row.action === 'work-write').id), '10000000-0000-4000-8000-000000000002')
  await page.reload(); await account('검증 직원')
  const second = await context.newPage(); await second.goto(origin + '/'); await account('검증 직원', second)
  await bar().getByRole('button', { name: '내 계정으로 돌아가기' }).click()
  await account('검증 개발자'); await account('검증 개발자', second)
  assert.equal(await page.evaluate(() => localStorage.getItem('atelier:impersonation')), null)
  await second.close()
  await bar().getByRole('button', { name: '직원 계정', exact: true }).click()
  await page.evaluate(() => sessionStorage.setItem('test:otp-error', '1'))
  await employeeButton('검증 직원').click()
  await page.getByRole('alert').getByText('전환 링크가 만료되었습니다. 다시 선택해 주세요.').waitFor()
  await account('검증 개발자')
  await page.evaluate(() => sessionStorage.removeItem('test:otp-error'))
  await employeeButton('검증 직원').click()
  await account('검증 직원')
  await page.getByRole('button', { name: '로그아웃', exact: true }).click()
  await account('로그아웃')
  assert.equal(await page.evaluate(() => localStorage.getItem('atelier:impersonation')), null)
  const staffContext = await browser.newContext(), staff = await staffContext.newPage()
  await mockBrowserRequests(staffContext)
  await staff.goto(origin + '/?staff'); await account('검증 직원', staff)
  assert.equal(await staff.getByRole('region', { name: '직원 계정 전환' }).count(), 0)
  assert.equal(await staff.evaluate(() => window.__impersonationFixture.audit().some(row => row.action === 'list')), false)
  await staffContext.close()
  assert.deepEqual(errors, []); assert.deepEqual(remote, [])
  console.log('impersonation-browser: 실제 선택 UI·AuthProvider·직원 이름 저장·새로고침·다른 탭 동기화·원래 계정 복귀·만료 오류·완전 로그아웃·일반 직원 비노출 통과 (외부 연결 없음)')
} catch (error) { console.error({ errors, url: page?.url(), body: (await page?.locator('body').innerText().catch(() => ''))?.slice(0, 1600) }); throw error }
finally { await browser?.close() }
