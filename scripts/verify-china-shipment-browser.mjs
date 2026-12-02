import assert from 'node:assert/strict'
import path from 'node:path'
import { build } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { chromium } from 'playwright-core'

const root = process.cwd()
const fixture = {
  name: 'china-shipment-fixture',
  enforce: 'pre',
  resolveId(source, importer) {
    const normalized = source.replaceAll('\\', '/')
    if (source === 'china-shipment-entry') return '\0china-shipment-entry'
    if (/\/lib\/api(?:\/index\.ts)?$/.test(normalized)) return '\0china-shipment-api'
    if (/\/lib\/supabase\/product-drafts(?:\.ts)?$/.test(normalized) && importer?.endsWith('use-draft-list.ts')) return '\0china-shipment-api'
    if (source === './product-drafts' && importer?.endsWith('china-work-orders.ts')) return '\0china-shipment-api'
    if (/\/lib\/supabase\/client(?:\.ts)?$/.test(normalized)) return '\0china-shipment-client'
    if (/\/supabase\/auth(?:\.tsx?)?$/.test(normalized) || (source === './auth' && importer?.replaceAll('\\', '/').includes('/lib/supabase/'))) return '\0china-shipment-auth'
    if (source === './client' && importer?.replaceAll('\\', '/').includes('/lib/supabase/')) return '\0china-shipment-client'
  },
  load(id) {
    if (id === '\0china-shipment-auth') return `
      const id = new URLSearchParams(location.search).get('scenario')?.endsWith('manager') ? 'manager' : 'worker';
      export const useAuth = () => ({ profile: { id, status: 'active', companyId: 'e0000000-0000-4000-8000-000000000001',
        departmentId: 'bf926822-910c-422f-9c17-5fd3d8ddb3ba', capabilities: [], roles: [] }, session: { user: { id } } });`
    if (id === '\0china-shipment-api') return `
      import '@/lib/supabase/client';
      export const getBrands = async () => [];
      export const getCodeUsageTargetFolders = async () => [];
      export const getCompanyProductDrafts = async () => structuredClone(window.shipment.drafts);
      export const listCompanyProductDraftSummaries = async () => window.shipment.drafts.map(({imageUrl,...draft}) => structuredClone(draft));
      export const getProductDraftById = async id => structuredClone(window.shipment.drafts.find(draft => draft.id === id));`
    if (id === '\0china-shipment-client') return `
      import { emptyDraftInput } from '@/lib/drafts/empty-draft';
      const scenario = new URLSearchParams(location.search).get('scenario');
      const transferKind = scenario?.startsWith('transfer-color-') ? 'color' : 'sample';
      const isTransfer = scenario?.startsWith('transfer-');
      const transferManager = isTransfer && scenario.endsWith('manager');
      const transferWorker = isTransfer && scenario.endsWith('worker');
      const key = 'shipment-' + scenario;
      const packFile = (key, name) => ({ path: key, name, size: 3, sha256: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad' });
      const pack = { id: 'pack', revision: 'p1', published: true, files: [packFile('primary','공통.pdf'), packFile('notes','제작 메모.txt')], notes: '시안 색상 확인' };
      const sample = (id, overrides) => ({id, round: 1, name: '샘플 첨부', url: 'atelier-sample-pack:pack:p1', originCountry: '중국',
        shippedAt: '2026-10-20T00:00:00Z', shipped: false, passed: false, assigneeId: null, assigneeName: '', fileCheckedAt: null, ...overrides});
      const draft = (id,draftNo,samples,specs) => {
        const base = emptyDraftInput();
        return {...base,id,draftNo, nameKo: draftNo + ' 상품', companyId:'e0000000-0000-4000-8000-000000000001',
          createdAt:'2026-10-19T00:00:00Z', updatedAt:'2026-10-20T00:00:00Z', owner:'기획', originCountry:'중국', status:'open',
          sampleWorkOrders:samples, specs:{...base.specs,...specs}};
      };
      const first = draft('first-draft','PL-FIRST',[sample('first',{})]);
      const fixed = {chinaWorkAssignment:{assigneeId:'a',assigneeName:'담당 A',assignedAt:'2026-10-20T00:00:00Z'}};
      const assigned = draft('assigned-draft','PL-ASSIGNED',[
        sample('shipped',{round:2,name:'2차 수령 파일',returnedAt:'2026-11-02T00:00:00Z',receivedAt:'2026-11-03T00:00:00Z',shipped:true,assigneeId:'a',assigneeName:'이전 담당자'}),
        sample('open',{round:3,name:'3차 제작 파일',assigneeId:'a',assigneeName:'담당 A',assigneeCheckedAt:'2026-11-04T00:00:00Z'}),
        sample('domestic',{round:4,name:'국내 미배정 파일',originCountry:'한국'}),
      ],fixed);
      assigned.updatedAt='2026-11-04T00:00:00Z';
      const history = draft('history-draft','PL-HISTORY',[sample('legacy',{returnedAt:'2026-11-10T00:00:00Z',shipped:true})]);
      history.status='confirmed';history.updatedAt='2026-11-20T00:00:00Z';
      const serverOnly = draft('server-draft','PL-SERVER',[
        sample('server-active',{name:'유효 배정 파일',assigneeId:'a',assigneeName:'담당 A'}),
        sample('server-unassigned',{round:2,name:'서버 미배정 파일',assigneeId:'a',assigneeName:'담당 A',shippedAt:'2026-10-22T00:00:00Z'}),
      ],fixed);
      const mismatch = draft('mismatch-draft','PL-MISMATCH',[
        sample('other-person',{name:'배정 불일치 파일',assigneeId:'b',assigneeName:'담당 B'}),
      ],fixed);
      const external = draft('external-draft','PL-EXTERNAL',[sample('external',{originCountry:'CN-EXT'})]);
      const marker = {state:'working',assigneeName:'이관 담당자',sourceDate:'2026-10-19'};
      const transferred = (id,overrides={}) => sample(id,{name:'',url:null,shippedAt:null,
        round:transferKind==='color'?0:1,legacyTransfer:marker,...overrides});
      const transferDraft = (id,no,round) => transferKind==='color' ? draft(id,no,[],{colorSampleRounds:[round]}) : draft(id,no,[round]);
      const complete = transferKind==='color' ? {passed:true,returnedAt:'2026-10-28T00:00:00Z'} : {legacyTransfer:{state:'received',assigneeName:'이전 담당자'}};
      const transferDrafts = [
        transferDraft('transfer-open','PL-TRANSFER',transferred('transfer-unassigned')),
        transferDraft('transfer-other','PL-TRANSFER-OTHER',transferred('transfer-other',{
          assigneeId:'a',assigneeName:'담당 A',legacyTransfer:{state:'working',assigneeName:'이관 담당자'},
        })),
        transferDraft('transfer-history','PL-TRANSFER-HISTORY',transferred('transfer-history',complete)),
      ];
      const regularFirst = transferKind==='color' ? draft('first-color','PL-FIRST-COLOR',[],{colorSampleRounds:[sample('first-color',{name:'컬러 첨부 파일'})]}) : first;
      const roundKey = (draftId,orderId) => ({draftId,orderId,kind:'sample'});
      const state = window.shipment = {
        order: { draftId: 'draft', orderId: 'sample', draftNo: 'PL-SHIP', kind: 'sample', round: 1,
          nameKo: '발송 검증 상품', owner: '기획 담당', fileName: 'sample.txt', revision: 'initial',
          shippedAt: '2026-10-20T00:00:00Z', assigneeCheckedAt: null, closed: false,
          ...(scenario === 'pack-worker' || scenario === 'legacy-pack' ? {packId:'pack',managerChecked:false} : {}),
          ...(transferWorker ? {kind:transferKind,round:transferKind==='color'?0:1,fileName:null,
            shippedAt:transferKind==='color'?'2026-10-21T00:00:00Z':null,legacyTransfer:marker} : {}),
          ...JSON.parse(sessionStorage.getItem(key) ?? '{}') },
        calls: [], transferCalls: [], orderListCalls: [], fileLookups:0, reads: [], holdCheck: false, failCheck: false, failShip: false, failFile: false, confirmed: false,
        drafts:transferManager?[...transferDrafts,regularFirst]:[history,assigned,first,serverOnly,mismatch,external],
      }
      const notice = (id,draftId,orderId,event) => ({ id,draftId,orderId,kind:'sample',event,current:true,readAt:state.reads.includes(id)?'read':null,
        resolvedAt:null,audience:scenario==='manager'?'manager':'worker',title:'샘플 알림',body:event==='reassigned_away'?'새 담당자에게 업무가 넘어갔습니다.':'파일을 확인해 주세요.' });
      const response = data => ({data,error:null});
      export const isSupabaseConfigured = true;
      const members = (transferManager?['a','b','manager']:['a','b']).map((id,index)=>({id, displayName:'담당 '+id.toUpperCase(), departmentId:'bf926822-910c-422f-9c17-5fd3d8ddb3ba', status:'active', sort_order:index}));
      export function getSupabase() {
        function rpc(name, args) {
          const promise = respond(name,args);
          promise.abortSignal=()=>promise;
          return promise;
        }
        async function respond(name, args) {
          const order = state.order
          if (name === 'get_my_china_work_orders') {
            state.orderListCalls.push(args ?? null);
            if (args?.p_include_legacy && !scenario?.startsWith('transfer-')) {
              return {data:null,error:{code:scenario==='legacy-pack'?'42883':'PGRST202',message:'함수 오버로드 미설치'}};
            }
            if (scenario?.startsWith('transfer-') && args?.p_include_legacy!==true) throw Error('legacy opt-in missing');
          }
          if (name === 'get_my_china_work_orders' && transferManager) return response({role:'manager',sampleWorkflowAvailable:false,orders:[],revision:state.drafts.map(d=>d.updatedAt).join(',')});
          if (name === 'get_my_china_work_orders') return response(scenario==='manager'?{
            role:'manager', sampleWorkflowAvailable:true, orders:[], revision:first.updatedAt+assigned.updatedAt,
            pendingAssignmentDraftIds:[serverOnly.id,mismatch.id,...(first.specs.chinaWorkAssignment?[]:[first.id])],
            managerInitialReceiptRounds:first.sampleWorkOrders[0].fileCheckedAt?[]:[roundKey(first.id,'first')],
            managerPendingRounds:[roundKey(serverOnly.id,'server-active'),...(state.confirmed?[]:[roundKey(assigned.id,'shipped')])],
            workloads:members.map(member=>({profileId:member.id,sampleOpen:0,sampleResting:0,materialOpen:0,materialResting:0})),
          }:{role:'worker', sampleWorkflowAvailable:scenario!==null && scenario!=='legacy-pack' && !transferWorker,orders:[{...order}]});
          if (name === 'list_my_china_sample_notices') return response(scenario==='manager'
            ?[notice('first-notice',first.id,'first','assignment_required'),notice('pending',assigned.id,'shipped','submitted')]
            :[notice('new',order.draftId,order.orderId,'assigned'),notice('away',order.draftId,order.orderId,'reassigned_away')]);
          if (name === 'read_china_sample_notice') { state.reads.push(args.p_id); return response(null); }
          if (name === 'get_sample_work_order_pack') return response(pack);
          if (name === 'list_china_sample_work_order_versions') return response([{id:'previous',packId:null,url:'data:text/plain,old',fileName:'이전 단일 파일.txt',publishedAt:'2026-10-21',current:false}]);
          if (name === 'list_org_chart_members') return response(members.map(member=>({id:member.id,display_name:member.displayName,department_id:member.departmentId,status:'active'})));
          if (name === 'list_company_attendance_exempt') return response([]);
          if (name === 'get_my_china_work_order_file') { state.fileLookups++; return response(state.failFile ? '/failed.txt' : 'data:text/plain,work-order'); }
          if (transferManager && name==='apply_china_work_order') {
            const draft = state.drafts.find(d=>d.id===args.p_draft);
            const rows = transferKind==='color' ? draft?.specs.colorSampleRounds : draft?.sampleWorkOrders;
            const row = rows?.find(sample=>sample.id===args.p_order);
            if(!row || args.p_kind!==transferKind || args.p_revision!==draft.updatedAt || row.legacyTransfer.state!=='working' || row.shipped || row.passed) throw Error('invalid transfer action');
            state.transferCalls.push([args.p_order,args.p_action,args.p_assignee]);
            if(args.p_action==='assign' && members.some(member=>member.id===args.p_assignee)) {
              row.assigneeId=args.p_assignee;row.assigneeName=members.find(member=>member.id===args.p_assignee).displayName;row.assigneeCheckedAt=null;
            } else if(row.assigneeId!=='manager') throw Error('not own transfer');
            else if(args.p_action==='check') row.assigneeCheckedAt='2026-12-01T00:00:00Z';
            else if(args.p_action==='ship' && row.assigneeCheckedAt) {row.returnedAt='2026-12-02T00:00:00Z';row.shipped=true;}
            else throw Error('invalid transfer state');
            draft.updatedAt=new Date().toISOString();
            return response(null);
          }
          if (name === 'receive_sample_work_order_pack') {
            state.calls.push('receive_pack');
            if(scenario==='manager'){first.sampleWorkOrders[0].fileCheckedAt='received';first.updatedAt='2026-11-04T00:00:00Z';}
            else {order.assigneeCheckedAt='2026-11-04T00:00:00Z';order.revision=crypto.randomUUID()}
            return response(null);
          }
          if (scenario==='manager' && name==='apply_china_work_order') {
            state.calls.push(args.p_action);
            const draft = state.drafts.find(d=>d.id===args.p_draft);
            if(args.p_action==='handoff') {
              draft.specs.chinaWorkAssignment={assigneeId:args.p_assignee,assigneeName:'담당 '+args.p_assignee.toUpperCase(),assignedAt:'2026-11-05T00:00:00Z'};
              for(const sample of draft.sampleWorkOrders) if(!sample.shipped){sample.assigneeId=args.p_assignee;sample.assigneeName=draft.specs.chinaWorkAssignment.assigneeName;}
            }
            if(args.p_action==='confirm') state.confirmed=true;
            draft.updatedAt=new Date().toISOString();
            return response(null);
          }
          if (name !== 'apply_china_work_order') return { data: null, error: null }
          if (args.p_kind!==order.kind || args.p_order!==order.orderId) throw Error('wrong order');
          state.calls.push(args.p_action)
          if (args.p_revision !== order.revision) return { data: null, error: { code: '40001', message: '이전 상태로 요청했습니다.' } }
          if (args.p_action === 'check') {
            if (state.holdCheck) await new Promise(resolve => { state.releaseCheck = resolve })
            if (state.failCheck) return { data: null, error: { code: '40001', message: '받기 저장 실패' } }
            order.assigneeCheckedAt = new Date().toISOString()
          }
          if (args.p_action === 'ship') {
            if (!order.assigneeCheckedAt) return { data: null, error: { code: '55000', message: '먼저 받기를 눌러 주세요.' } }
            if (state.failShip) return { data: null, error: { code: '40001', message: '다른 직원이 수정했습니다.' } }
            order.returnedAt = '2026-10-28T10:17:23Z'
            order.closed = true
          }
          order.revision = crypto.randomUUID()
          sessionStorage.setItem(key, JSON.stringify(order))
          return { data: null, error: null }
        }
        return {
          auth:{getSession:async()=>response({session:{user:{id:scenario?.endsWith('manager')?'manager':'worker'}}})},
          rpc,
          from: table=>{
            const rows=table==='china_work_assignees'?members.map(member=>({profile_id:member.id,sort_order:member.sort_order})):[];
            const result={select:()=>result,eq:()=>result,in:()=>result,order:()=>result,then:resolve=>resolve(response(rows))}; return result;
          },
          storage:{from:()=>({createSignedUrl:async path=>response({signedUrl:new URL('/files/'+path,location.origin).href})})},
        }
      }`
    if (id === '\0china-shipment-entry') return `
      import { createElement as h } from 'react'
      import { createRoot } from 'react-dom/client'
      import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
      import { BrowserRouter } from 'react-router-dom'
      import { CompanySampleWorkOrderPage } from '@/features/china/SampleWorkOrderPage'
      import { CompanyBrandScopeProvider } from '@/components/layout/company-brand-scope'
      import '@/index.css'
      createRoot(document.getElementById('root')).render(h(QueryClientProvider, { client: new QueryClient() }, h(BrowserRouter, null, h(CompanyBrandScopeProvider, null, h(CompanySampleWorkOrderPage)))))`
  },
}

const bundle = await build({ configFile: false, envFile: false, logLevel: 'error',
  plugins: [fixture, react(), tailwindcss()], resolve: { alias: { '@': path.join(root, 'src') } },
  build: { write: false, cssCodeSplit: false, rolldownOptions: { input: 'china-shipment-entry' } },
})
const { output } = Array.isArray(bundle) ? bundle[0] : bundle
const entry = output.find(asset => asset.type === 'chunk' && asset.isEntry)
const css = output.find(asset => asset.fileName.endsWith('.css'))
assert.ok(entry && css)
const files = new Map(output.map(asset => [`/${asset.fileName}`, asset]))
const origin = 'https://atelier-china-fixture.invalid'

let browser, page
const errors = []
try {
  browser = await chromium.launch({ executablePath: process.env.ATELIER_CHROMIUM_BIN || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
  page = await browser.newPage({ viewport: { width: 1450, height: 950 }, timezoneId: 'Asia/Seoul' })
  await page.clock.setFixedTime(new Date('2026-11-04T12:00:00Z'))
  page.setDefaultTimeout(10000)
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.origin !== origin) return route.abort()
    if (route.request().isNavigationRequest()) return route.fulfill({ contentType: 'text/html; charset=utf-8',
      body: `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/${css.fileName}"><div id="root"></div><script type="module" src="/${entry.fileName}"></script>` })
    if (url.pathname.startsWith('/files/')) return route.fulfill({ body: 'abc' })
    const asset = files.get(url.pathname)
    return asset ? route.fulfill({ contentType: asset.type === 'chunk' ? 'text/javascript' : 'text/css', body: asset.type === 'chunk' ? asset.code : asset.source })
      : route.fulfill({ status: 404 })
  })
  await page.goto(origin)
  const ship = page.getByRole('button', { name: '발송 하기', exact: true })
  const receive = page.getByRole('button', { name: '받기', exact: true })
  const unread = page.getByTitle('미확인 건수')
  await page.getByText('지시서 받기 대기', { exact: true }).waitFor()
  await page.getByText('+ 15 days', { exact: true }).waitFor()
  assert.equal(await unread.textContent(), '1')
  assert.equal(await ship.isDisabled(), true)

  await page.evaluate(() => { window.shipment.holdCheck = true; window.shipment.failCheck = true })
  await receive.click()
  await page.waitForFunction(() => typeof window.shipment.releaseCheck === 'function')
  assert.equal(await ship.isDisabled(), true)
  assert.equal(await unread.textContent(), '1')
  await page.evaluate(() => window.shipment.releaseCheck())
  await page.getByRole('alert').filter({ hasText: '받기 저장 실패' }).waitFor()
  assert.equal(await ship.isDisabled(), true)
  await page.getByRole('alertdialog').getByRole('button', { name: '확인', exact: true }).click()

  await page.evaluate(() => { window.shipment.holdCheck = false; window.shipment.failCheck = false })
  await receive.click()
  await page.getByText('발송 대기', { exact: true }).waitFor()
  assert.equal(await ship.isEnabled(), true)
  assert.equal(await unread.count(), 0)
  await page.reload()
  await ship.waitFor()
  assert.equal(await ship.isEnabled(), true)

  await page.evaluate(() => { window.shipment.failShip = true })
  await ship.click()
  await page.getByRole('alert').filter({ hasText: '다른 직원이 수정했습니다.' }).waitFor()
  assert.equal(await page.evaluate(() => window.shipment.order.closed), false)
  await page.getByRole('alertdialog').getByRole('button', { name: '확인', exact: true }).click()
  await page.evaluate(() => { window.shipment.failShip = false })
  await ship.click()
  await page.getByText('발송 완료', { exact: true }).waitFor()
  await page.getByText('8 days', { exact: true }).waitFor()
  assert.deepEqual(await page.evaluate(() => window.shipment.calls), ['ship', 'ship'])
  await page.reload()
  await page.getByText('발송 완료', { exact: true }).waitFor()

  await page.goto(`${origin}/china/work-orders?scenario=worker&sampleNotice=new`)
  const detail = page.getByRole('dialog', { name: '샘플 작업지시서 상세' })
  await detail.getByText('sample.txt', { exact: true }).waitFor()
  await page.waitForFunction(() => window.shipment.reads.includes('new'))
  assert.deepEqual(await page.evaluate(() => window.shipment.calls), [], '상세 열람은 읽음만 저장')
  await page.evaluate(() => { window.shipment.failFile = true })
  await detail.getByRole('button', { name: '받기', exact: true }).click()
  await detail.getByRole('alert').filter({ hasText: '작업지시서를 받지 못했습니다' }).waitFor()
  assert.deepEqual(await page.evaluate(() => window.shipment.calls), [], '실제 파일 실패 뒤 확인 기록 금지')
  await page.evaluate(() => { window.shipment.failFile = false })
  await detail.getByRole('button', { name: '받기', exact: true }).click()
  await detail.getByText('작업 중', { exact: true }).waitFor()
  await detail.getByRole('button', { name: '발송 하기', exact: true }).click()
  await detail.getByText(/본사로 이동 중/).waitFor()
  assert.deepEqual(await page.evaluate(() => window.shipment.calls), ['check','ship'])

  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`${origin}/china/work-orders?scenario=pack-worker&sampleNotice=new`)
  await detail.getByText('제작 메모.txt', { exact: true }).waitFor()
  assert.equal(await detail.getByText('이전 작업지시서', { exact: true }).count(), 0)
  assert.equal(await detail.evaluate(element => element.scrollWidth > element.clientWidth + 1), false)
  const [zip] = await Promise.all([page.waitForEvent('download'), detail.getByRole('button', { name: '전체 받기', exact: true }).click()])
  assert.equal(await zip.failure(), null)
  assert.match(zip.suggestedFilename(), /\.zip$/)
  await detail.getByText('작업 중', { exact: true }).waitFor()
  await detail.getByRole('button', { name: '발송 하기', exact: true }).click()
  await detail.getByText(/본사로 이동 중/).waitFor()
  assert.deepEqual(await page.evaluate(() => window.shipment.calls), ['receive_pack','ship'])

  await page.goto(`${origin}/china/work-orders?scenario=legacy-pack`)
  await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '전체 받기', exact: true }).click()])
  await page.getByText('총괄 받기 대기', { exact: true }).waitFor()
  assert.equal(await ship.isDisabled(), true, '구 서버는 기존 총괄 받기 조건 유지')
  assert.deepEqual(await page.evaluate(() => window.shipment.orderListCalls.slice(0, 2)), [{p_include_legacy:true}, null])

  await page.goto(`${origin}/china/work-orders?scenario=worker&sampleNotice=away`)
  const away = page.getByRole('dialog', { name: '작업지시서 인계 안내' })
  await away.getByText('새 담당자에게 업무가 넘어갔습니다.', { exact: true }).waitFor()
  await page.waitForFunction(() => window.shipment.reads.includes('away'))
  assert.equal(await away.getByText(/sample\.txt|이전 작업지시서/).count(), 0)

  await page.goto(`${origin}/china/work-orders?scenario=manager&sampleNotice=first-notice`)
  await detail.getByText('제작 메모.txt', { exact: true }).waitFor()
  assert.equal(await detail.getByRole('button', { name: '관리자 확인', exact: true }).count(), 0)
  await Promise.all([page.waitForEvent('download'),detail.getByRole('button', {name:'배정 전 전체 받기',exact:true}).click()])
  await detail.getByRole('button', {name:'전체 다운로드',exact:true}).waitFor()
  await detail.getByRole('button', {name:'닫기',exact:true}).click()
  const overview = page.getByRole('group', {name:'샘플 현황 보기'})
  const groupLabels = () => page.locator('tbody[aria-label]').evaluateAll(groups => groups.map(group => group.getAttribute('aria-label')))
  const first = page.getByRole('rowgroup', {name:'PL-FIRST 상품 묶음'})
  const assigned = page.getByRole('rowgroup', {name:'PL-ASSIGNED 상품 묶음'})
  const serverOnly = page.getByRole('rowgroup', {name:'PL-SERVER 상품 묶음'})
  await page.getByRole('button', {name:/샘플 현황/}).waitFor()
  assert.equal(await overview.getByRole('button', {name:'전체',exact:true}).getAttribute('aria-pressed'), 'true')
  assert.deepEqual((await groupLabels()).slice(-2), ['PL-ASSIGNED 상품 묶음','PL-HISTORY 상품 묶음'])
  assert.equal(await page.getByRole('rowgroup', {name:/PL-EXTERNAL/}).count(),0)
  assert.equal(await assigned.getByText('국내 미배정 파일',{exact:true}).count(),0)
  await assigned.getByText(/본사 수령 완료/).waitFor()
  await assigned.getByText('작업 중',{exact:true}).waitFor()
  await page.getByRole('rowgroup',{name:'PL-HISTORY 상품 묶음'}).getByText(/본사로 이동 중/).waitFor()
  await overview.getByRole('button', {name:'진행 중',exact:true}).click()
  assert.equal(await assigned.getByText('2차 수령 파일',{exact:true}).count(),0)
  await assigned.getByText('3차 제작 파일',{exact:true}).waitFor()
  await serverOnly.getByText('유효 배정 파일',{exact:true}).waitFor()
  assert.equal(await serverOnly.getByText('서버 미배정 파일',{exact:true}).count(),0)
  assert.equal(await assigned.getByRole('button',{name:'업무 배정',exact:true}).count(),0)
  await serverOnly.getByRole('button',{name:'상세 확인',exact:true}).click()
  await detail.getByText('담당자 변경',{exact:true}).click()
  await detail.getByRole('combobox',{name:'새 담당자'}).selectOption('b')
  assert.equal(await detail.getByRole('button',{name:'담당자 변경 저장',exact:true}).isEnabled(),true)
  await detail.getByRole('button',{name:'닫기',exact:true}).click()
  await overview.getByRole('button', {name:'새로운 지시서',exact:true}).click()
  await serverOnly.getByText('서버 미배정 파일',{exact:true}).waitFor()
  assert.equal(await serverOnly.getByText('유효 배정 파일',{exact:true}).count(),0)
  assert.equal(await serverOnly.getByRole('button',{name:'업무 배정',exact:true}).count(),0)
  await page.getByText('배정 불일치 파일',{exact:true}).waitFor()
  await first.getByText('담당자 배정 대기',{exact:true}).waitFor()
  await first.getByRole('combobox', {name:'담당자'}).selectOption('a')
  await first.getByRole('button', {name:'업무 배정',exact:true}).click()
  await first.waitFor({state:'detached'})
  assert.deepEqual(await page.evaluate(() => window.shipment.calls), ['receive_pack','handoff'])
  await overview.getByRole('button', {name:'진행 중',exact:true}).click()
  await first.getByText('파일 받기 대기',{exact:true}).waitFor()
  await page.evaluate(() => {
    const draft = window.shipment.drafts.find(item => item.id === 'assigned-draft')
    Object.assign(draft.sampleWorkOrders[1], {returnedAt:'2026-11-06T00:00:00Z',shipped:true})
    draft.updatedAt='2026-11-06T00:00:00Z'
  })
  await page.getByRole('button',{name:'새로고침',exact:true}).click()
  await assigned.waitFor({state:'detached'})
  await overview.getByRole('button', {name:'전체',exact:true}).click()
  await assigned.getByText(/본사로 이동 중/).waitFor()

  await page.goto(`${origin}/china/work-orders?scenario=manager&sampleNotice=pending`)
  await detail.getByText('본사 수령 완료', { exact: true }).waitFor()
  await detail.getByText('관리자 미확인', { exact: true }).waitFor()
  await detail.getByText('이전 작업지시서', { exact: true }).click()
  await detail.getByText('이전 단일 파일.txt', { exact: true }).waitFor()
  await Promise.all([page.waitForEvent('download'),detail.getByRole('button', {name:'전체 다운로드',exact:true}).click()])
  assert.deepEqual(await page.evaluate(() => window.shipment.calls), [], '관리자 일반 다운로드와 확인은 별개')
  await detail.getByRole('button', {name:'관리자 확인',exact:true}).click()
  await detail.getByText('관리자 미확인', { exact: true }).waitFor({state:'detached'})
  await detail.getByText('담당자 변경',{exact:true}).click()
  await detail.getByRole('combobox', {name:'새 담당자'}).selectOption('b')
  await detail.getByRole('button', {name:'담당자 변경 저장',exact:true}).click()
  await detail.getByText('담당자를 변경했습니다.',{exact:true}).waitFor()
  await detail.getByRole('button', {name:'닫기',exact:true}).click()
  await page.getByRole('button', {name:/담당 B/}).click()
  await assigned.getByText('발송 당시 담당자 · 이전 담당자', {exact:true}).waitFor()
  assert.equal(await assigned.getByRole('combobox',{name:'담당자'}).count(),0)
  assert.deepEqual(await page.evaluate(() => window.shipment.calls), ['confirm','handoff'])

  for (const suffix of ['', '-color']) {
    await page.goto(`${origin}/china/work-orders?scenario=transfer${suffix}-manager`)
    const unassignedTransfer = page.getByRole('rowgroup', { name: 'PL-TRANSFER 상품 묶음' })
    const otherTransfer = page.getByRole('rowgroup', { name: 'PL-TRANSFER-OTHER 상품 묶음' })
    const historicalTransfer = page.getByRole('rowgroup', { name: 'PL-TRANSFER-HISTORY 상품 묶음' })
    await historicalTransfer.getByText('본사 수령 완료', { exact: true }).waitFor()
    assert.equal(await historicalTransfer.getByText(/\d+ days|기간 미등록/).count(), 0)
    if (suffix) {
      await historicalTransfer.getByText('컬러 샘플', { exact: true }).waitFor()
      assert.equal(await page.getByText(/0차 컬러/).count(), 0)
      const fileColor = page.getByRole('rowgroup', { name: 'PL-FIRST-COLOR 상품 묶음' })
      await fileColor.getByText('1차 컬러샘플', { exact: true }).waitFor()
      await fileColor.getByText('컬러 첨부 파일', { exact: true }).waitFor()
      await fileColor.getByText('+ 15 days', { exact: true }).waitFor()
      assert.equal(await fileColor.getByText('기존 방식으로 전달', { exact: true }).count(), 0)
    }
    assert.match(await page.getByRole('button', { name: /샘플 현황/ }).innerText(), /2/)
    assert.equal(await historicalTransfer.getByRole('button', { name: /발송 하기|업무 배정|기존 지시서 확인/ }).count(), 0)
    await overview.getByRole('button', { name: '새로운 지시서', exact: true }).click()
    await unassignedTransfer.getByText('기존 방식으로 전달', { exact: true }).waitFor()
    assert.equal(await historicalTransfer.count(), 0)
    await unassignedTransfer.getByRole('combobox', { name: '담당자', exact: true }).selectOption('manager')
    await unassignedTransfer.getByRole('button', { name: '업무 배정', exact: true }).click()
    await unassignedTransfer.waitFor({ state: 'detached' })
    await page.getByRole('button', { name: /담당 A/ }).click()
    await otherTransfer.getByText('기존 방식으로 전달', { exact: true }).waitFor()
    await otherTransfer.getByText('기간 미등록', { exact: true }).waitFor()
    assert.equal(await otherTransfer.getByRole('button', { name: /발송 하기|기존 지시서 확인/ }).count(), 0)
    await otherTransfer.getByRole('button', { name: '상세', exact: true }).click()
    await detail.getByText('담당자 변경', { exact: true }).click()
    await detail.getByRole('combobox', { name: '새 담당자', exact: true }).selectOption('manager')
    await detail.getByRole('button', { name: '담당자 변경 저장', exact: true }).click()
    await detail.getByRole('button', { name: '기존 지시서 확인', exact: true }).waitFor()
    await detail.getByRole('button', { name: '닫기', exact: true }).click()
    await otherTransfer.waitFor({ state: 'detached' })
    await page.getByRole('button', { name: /담당 MANAGER/ }).click()
    await otherTransfer.getByText('기존 지시서 확인 대기', { exact: true }).waitFor()
    const managerShip = unassignedTransfer.getByRole('button', { name: '발송 하기', exact: true })
    await unassignedTransfer.getByText('+ 16 days', { exact: true }).waitFor()
    assert.equal(await managerShip.isDisabled(), true)
    await unassignedTransfer.getByRole('button', { name: '기존 지시서 확인', exact: true }).click()
    await unassignedTransfer.getByText('작업 중', { exact: true }).waitFor()
    await managerShip.click()
    await unassignedTransfer.getByText(/본사로 이동 중/).waitFor()
    assert.equal(await unassignedTransfer.getByText(/\d+ days|기간 미등록/).count(), 0)
    assert.deepEqual(await page.evaluate(() => window.shipment.transferCalls), [
      ['transfer-unassigned','assign','manager'], ['transfer-other','assign','manager'],
      ['transfer-unassigned','check',null], ['transfer-unassigned','ship',null],
    ])

    await page.goto(`${origin}/china/work-orders?scenario=transfer${suffix}-worker`)
    const workerRow = page.getByRole('row').filter({ hasText: '기존 방식으로 전달' })
    await workerRow.getByText(suffix ? '+ 14 days' : '+ 16 days', { exact: true }).waitFor()
    await page.getByRole('button', { name: '상세', exact: true }).click()
    await detail.getByText('기존 방식으로 전달', { exact: true }).waitFor()
    if (suffix) await detail.getByText(/· 컬러 샘플$/).waitFor()
    const workerShip = detail.getByRole('button', { name: '발송 하기', exact: true })
    assert.equal(await workerShip.isDisabled(), true)
    await detail.getByRole('button', { name: '기존 지시서 확인', exact: true }).click()
    await detail.getByText('작업 중', { exact: true }).waitFor()
    await workerShip.click()
    await detail.getByText(/본사로 이동 중/).waitFor()
    await detail.getByRole('button', { name: '닫기', exact: true }).click()
    assert.equal(await workerRow.getByText(/\d+ days|기간 미등록/).count(), 0)
    assert.deepEqual(await page.evaluate(() => [window.shipment.calls, window.shipment.fileLookups]), [['check','ship'],0])
    assert.equal(await page.evaluate(() => window.shipment.orderListCalls.every(args => args?.p_include_legacy === true)), true)
  }
  assert.deepEqual(errors, [])
  console.log('China shipment browser: files, legacy server, transfer dates, assignments and own check/ship passed')
} catch (error) {
  if (page) console.error({ pageErrors: errors, pageText: await page.locator('body').innerText().catch(() => '') })
  throw error
} finally {
  await browser?.close()
}
