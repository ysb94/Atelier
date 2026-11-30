import { readFile, writeFile, mkdir, unlink } from 'node:fs/promises'
import { spawn } from 'node:child_process'

if (process.argv.includes('--feedback-only')) {
  await (await import('./work-feedback-browser-fixture.mjs')).verifyWorkFeedbackBrowser('department')
  process.exit(0)
}

const original=(await readFile('scripts/verify-work-requests-browser.mjs','utf8')).replace(/\r\n/g,'\n')
const scenarioStart=original.indexOf('\n async function command(actor,name,args)')
if(scenarioStart<0)throw new Error('Department browser fixture setup boundary not found')
const fixtureName=`department-work-client-${process.pid}.ts`
let setup=original.slice(0,scenarioStart)
setup=setup.replace("from './work-request-test-db.mjs'", "from '../../scripts/work-request-test-db.mjs'").replaceAll('5196','5198')
  .replace("const origin='http://127.0.0.1:5198'", "let origin")
  .replace('strictPort:true','strictPort:false')
  .replace('await server.listen();','await server.listen();origin="http://127.0.0.1:"+server.httpServer.address().port;')
  .replace('node_modules/.cache/work-live-vite','node_modules/.cache/department-work-vite')
  .replaceAll("path.join(root,'dev-tools/ai-workflow/browser-fixture/work-live-client.ts')",`path.join(root,'node_modules/.tmp/${fixtureName}')`)
setup=setup.replace("'get_my_basic_work_access','begin_work_request'", "'save_department_work','list_department_work','get_department_work','begin_department_work','publish_department_work','complete_department_work','get_work_request_settings','list_visual_work_category_comments','get_my_basic_work_access','begin_work_request'")
setup=setup.replace("if(body.name==='list_org_chart_members')", "if(body.name==='list_brand_directory'||body.name==='list_company_attendance_exempt')data=[];else if(body.name==='list_org_chart_members')")
setup=setup.replace(/!\[[^\n]+?\]\.includes\(body\.name\)(?=\)for\(const stream of events\))/, "!/^(get|list)_/.test(body.name)")
setup=setup.replace("if(!['brands'", "if(body.table==='company_notices'){const data=[['notice-one','10월 윈터 잡화 발매','공지 본문 검증'],['notice-two','룩북 컨셉 회의 일정','두번째 공지 본문']].map(([id,title,body])=>({id,title,body,slot:'department',department_id:departments.planning,published:true,starts_on:null,ends_on:null,updated_at:'2026-11-02T00:00:00Z'}));res.setHeader('Content-Type','application/json');res.end(JSON.stringify({data,error:null}));return}if(!['brands'")
const migrations=[
  '20261102034546_work_request_category_settings',
  '20261102043240_work_request_explicit_managers',
  '20261102093634_department_work_board',
  '20261102114206_work_request_cancellation',
  '20261109052445_visual_work_category_comments',
  '20261109062457_visual_work_final_approval',
  '20261109074836_visual_department_work_role_columns',
]
setup=setup.replace("try{\n await db.exec('reset role');", "try{\n for(const name of "+JSON.stringify(migrations)+")await db.exec((await readFile('supabase/migrations/'+name+'.sql','utf8')).replace(/\\r\\n/g,'\\n'));\n await db.exec('reset role');")
setup=setup.replace('page.setDefaultTimeout(15000)', 'page.setDefaultTimeout(30000);page.setDefaultNavigationTimeout(45000)')
const checks=String.raw`
 page.on('console',message=>{if(message.type()==='warning'||message.type()==='error')console.warn('[department-browser]',message.text())})
 let failList=true
 const failInitialList=async route=>{
   if(failList&&route.request().postDataJSON().name==='list_department_work'){
     await route.fulfill({status:200,json:{data:null,error:{message:'부서 목록 응답 실패 검증',code:'57014'}}})
   }else await route.continue()
 }
 await page.route('**/__work-test/rpc',failInitialList)
 await page.goto(origin+'/work-requests/planning?actor=planner',{waitUntil:'domcontentloaded'})
 const listErrorDialog=page.getByRole('alertdialog')
 await listErrorDialog.getByText(/부서 업무를 불러오지 못했습니다/).waitFor()
 await listErrorDialog.getByRole('button',{name:'닫기',exact:true}).click()
 const inlineListError=page.getByRole('alert').filter({hasText:'부서 목록 응답 실패 검증'})
 await inlineListError.waitFor()
 failList=false
 await inlineListError.locator('..').getByRole('button',{name:'다시 조회',exact:true}).click()
 await page.getByRole('table',{name:'부서별 팀 업무 목록'}).waitFor()
 await page.unroute('**/__work-test/rpc',failInitialList)
 assert.equal(await listErrorDialog.count(),0)
 console.log('PASS department feedback: first failure, close preserves inline error, read retry recovers')
 await page.getByText('10월 윈터 잡화 발매',{exact:true}).click()
 await page.getByText('공지 본문 검증',{exact:true}).waitFor()
 await page.getByRole('button',{name:'팀 공지 접기',exact:true}).click()
 assert.equal(await page.getByText('10월 윈터 잡화 발매',{exact:true}).isVisible(),false)
 await page.getByRole('button',{name:'팀 공지 펼치기',exact:true}).click()
 await page.getByText('공지 본문 검증',{exact:true}).waitFor()
 const summary=page.getByRole('region',{name:'업무 현황',exact:true})
 assert.equal(await summary.getByRole('button',{pressed:true}).count(),2)
 await summary.getByRole('button',{name:/내 업무/}).click()
 await summary.getByRole('button',{name:/팀 업무/}).click()
 const table=page.getByRole('table',{name:'부서별 팀 업무 목록'})
 await table.waitFor()
 assert.equal(await table.getByText('등록된 업무가 없습니다.',{exact:true}).count(),0)
 for(const department of ['Visual','MD','기획','물류'])assert.equal(await table.getByRole('rowgroup',{name:department+' 요청 업무',exact:true}).count(),0)
 const stages=page.getByRole('group',{name:'업무 상태',exact:true})
 const scopes=page.getByRole('group',{name:'업무 범위',exact:true})
 const counts=async expected=>{for(const [label,count] of Object.entries(expected))assert.equal(await stages.getByRole('button',{name:new RegExp(label)}).locator('p').filter({hasText:/^\d+$/}).innerText(),String(count))}
 await db.exec('reset role')
 const fixtures=[['미접수 업무','requested',ids.planner2,ids.planner2,[]],['내가 요청한 업무','inProgress',ids.planner,ids.planner2,[]],['내가 담당한 업무','inProgress',ids.planner2,ids.planner,[]],['협업 피드백 업무','completionReview',ids.planner2,ids.planner2,[ids.planner]],['요청자 확인 업무','completionConfirm',ids.planner2,ids.planner2,[]],['완료 기록 업무','completed',ids.planner,ids.planner2,[]]]
 const fixtureIds=[]
 for(const [title,status,requester,assignee,collaborators] of fixtures){const id=crypto.randomUUID();fixtureIds.push(id);await db.query("insert into public.work_requests(id,company_id,owner,requester_id,status,data) values($1,'e0000000-0000-4000-8000-000000000001','planning',$2,$3,$4)",[id,requester,status,{values:{title,dueDate:'2030-01-01',blocks:[],referenceFiles:[]},assignee,collaborators}])}
 await page.reload()
 await page.getByRole('link',{name:'협업 피드백 업무',exact:true}).waitFor()
 await counts({'전체':5,'미확인':1,'진행 중':2,'피드백':1,'완료 대기':1})
 await scopes.getByRole('button',{name:/내 업무/}).click()
 await counts({'전체':3,'미확인':0,'진행 중':2,'피드백':1,'완료 대기':0})
 assert.equal(await page.getByRole('link',{name:'미접수 업무',exact:true}).count(),0)
 await stages.getByRole('button',{name:/피드백/}).click()
 await page.getByRole('link',{name:'협업 피드백 업무',exact:true}).waitFor()
 assert.equal(await page.getByRole('link',{name:'내가 요청한 업무',exact:true}).count(),0)
 await scopes.getByRole('button',{name:/팀 업무/}).click()
 assert.equal(await stages.getByRole('button',{name:/피드백/}).getAttribute('aria-pressed'),'true')
 await stages.getByRole('button',{name:/완료 대기/}).click()
 await page.getByRole('link',{name:'요청자 확인 업무',exact:true}).waitFor()
 await page.getByRole('button',{name:'상태 필터',exact:true}).click()
 await page.getByRole('dialog',{name:'상태 필터 선택'}).getByRole('checkbox',{name:'완료',exact:true}).check()
 await page.getByRole('button',{name:'선택한 1개 필터 적용'}).click()
 await page.getByRole('link',{name:'완료 기록 업무',exact:true}).waitFor()
 assert.equal(await stages.getByRole('button',{name:/전체/}).getAttribute('aria-pressed'),'true')
 await db.exec('reset role');await db.query('delete from public.work_requests where id=any($1::uuid[])',[fixtureIds])
 await page.getByRole('button',{name:'초기화',exact:true}).click()
 await page.getByRole('button',{name:'업무 등록',exact:true}).click()
 await page.waitForURL(url=>url.pathname==='/work-requests/planning'&&url.searchParams.get('mode')==='new')
 await page.locator('#work-request-title').fill('부서 자체 업무 브라우저 검증')
 await page.locator('input[type=date]').first().fill('2030-01-01')
 await page.locator('[contenteditable=true]').first().fill('같은 부서에서 공유할 업무 내용')
 await page.getByRole('button',{name:'업무 등록 · 바로 시작',exact:true}).click()
 await page.waitForURL(/requestId=/)
 await page.getByText('같은 부서에서 공유할 업무 내용',{exact:true}).first().waitFor()
 await page.getByRole('button',{name:'상세 닫기',exact:true}).last().click()
 await page.getByRole('link',{name:'부서 자체 업무 브라우저 검증',exact:true}).waitFor()
 await page.getByRole('button',{name:'담당자 필터',exact:true}).click()
 await page.getByRole('dialog',{name:'담당자 필터 선택'}).getByRole('checkbox',{name:'미정',exact:true}).check()
 await page.getByRole('button',{name:'선택한 1개 필터 적용'}).click()
 await page.getByText('조건에 맞는 업무가 없습니다.',{exact:true}).waitFor()
 assert.equal(await table.getByRole('rowgroup',{name:/요청 업무$/}).count(),0)
 await page.getByRole('button',{name:'초기화',exact:true}).click()
 await page.getByRole('link',{name:'부서 자체 업무 브라우저 검증',exact:true}).click()
 const requestId=new URL(page.url()).searchParams.get('requestId')
 await page.goto(origin+'/work-requests/planning?actor=planner2&requestId='+requestId)
 await page.getByText('같은 부서에서 공유할 업무 내용',{exact:true}).first().waitFor()
 assert.equal(await page.getByRole('button',{name:'업무 완료',exact:true}).count(),0)
 await page.getByRole('button',{name:'상세 닫기',exact:true}).last().click()
 await page.screenshot({path:'node_modules/.tmp/department-work-desktop.png',fullPage:true})
 await page.setViewportSize({width:390,height:844})
 await page.getByRole('link',{name:'부서 자체 업무 브라우저 검증',exact:true}).waitFor()
 await page.screenshot({path:'node_modules/.tmp/department-work-mobile.png',fullPage:true})
 await page.goto(origin+'/work-requests/planning?actor=planner&requestId='+requestId)
 page.once('dialog',dialog=>dialog.accept('작업 결과'))
 await page.getByRole('button',{name:'업무 완료',exact:true}).click()
 await page.reload()
 await page.getByText('완료',{exact:true}).first().waitFor()
 await db.exec('reset role')
 assert.equal((await db.query('select kind from public.work_requests where id=$1',[requestId])).rows[0].kind,'internal')

 const hubRpcs=[]
 function observeHubRequest(request){
   if(request.url().endsWith('/__work-test/rpc'))hubRpcs.push(request.postDataJSON().name)
 }
 const hub=origin+'/settings/profile?part=work&actor=planner'
 const onHub=url=>url.pathname==='/settings/profile'&&url.searchParams.get('part')==='work'
 await page.setViewportSize({width:1440,height:1000})
 await page.goto(hub)
 page.on('request',observeHubRequest)
 assert.equal(await page.getByRole('link',{name:'기획에 요청하기',exact:true}).count(),0)
 assert.equal(await page.getByRole('link',{name:'물류에 요청하기',exact:true}).count(),0)
 assert.equal(await page.getByRole('link',{name:'MD에 요청하기',exact:true}).count(),0)
 await page.getByRole('link',{name:'디자인에 요청하기',exact:true}).click()
 await page.waitForURL(url=>onHub(url)&&url.searchParams.get('workOwner')==='design')
 await page.locator('#work-request-title').waitFor()
 await page.waitForFunction(()=>Array.from(document.querySelectorAll('button[type=submit]')).some(button=>button.textContent.trim()==='작업 요청 등록'&&!button.disabled))
 await page.getByRole('button',{name:'돌아가기',exact:true}).click()
 await page.waitForURL(url=>onHub(url)&&!url.searchParams.has('workOwner'))
 await page.goto(origin+'/settings/profile?part=work&actor=planner&workOwner=md&mode=new')
 await page.waitForURL(url=>onHub(url)&&url.searchParams.get('workOwner')==='md'&&url.searchParams.get('mode')==='new')
 await page.locator('#work-request-title').fill('My home 타 부서 요청 검증')
 await page.locator('input[type=date]').first().fill('2030-01-02')
 await page.locator('[contenteditable=true]').first().fill('MD 담당자에게 전달할 내용')
 await page.locator('input[type=file]').first().setInputFiles({name:'md-reference.txt',mimeType:'text/plain',buffer:Buffer.from('MD 요청 첨부 검증')})
 await page.getByRole('button',{name:'작업 요청 등록',exact:true}).click()
 await page.waitForURL(url=>onHub(url)&&url.searchParams.has('requestId')&&!url.searchParams.has('mode'))
 const sentId=new URL(page.url()).searchParams.get('requestId')
 await page.getByText('MD 담당자에게 전달할 내용',{exact:true}).first().waitFor()
 await page.getByText('md-reference.txt',{exact:true}).first().waitFor()
 await db.exec('reset role')
 assert.deepEqual((await db.query('select kind,owner,requester_id,status from public.work_requests where id=$1',[sentId])).rows[0],
   {kind:'request',owner:'md',requester_id:ids.planner,status:'requested'})
 await page.getByRole('button',{name:'수정',exact:true}).last().click()
 await page.waitForURL(url=>onHub(url)&&url.searchParams.get('mode')==='edit')
 await page.locator('#work-request-title').fill('My home에서 수정한 요청')
 await page.getByRole('button',{name:'수정 내용 저장',exact:true}).click()
 await page.waitForURL(url=>onHub(url)&&url.searchParams.get('requestId')===sentId&&!url.searchParams.has('mode'))
 await page.setViewportSize({width:390,height:844})
 await page.reload()
 await page.getByText('MD 담당자에게 전달할 내용',{exact:true}).first().waitFor()
 await page.getByRole('button',{name:'상세 닫기',exact:true}).last().click()
 await page.waitForURL(url=>onHub(url)&&!url.searchParams.has('workOwner'))
 await page.getByRole('link',{name:/My home에서 수정한 요청/}).click()
 await page.waitForURL(url=>onHub(url)&&url.searchParams.get('requestId')===sentId)
 await page.getByText('MD 담당자에게 전달할 내용',{exact:true}).first().waitFor()
 await page.getByRole('combobox',{name:'직원 계정 전환'}).selectOption('planner2')
 await page.getByText('MD 담당자에게 전달할 내용',{exact:true}).first().waitFor({state:'hidden'})
 assert.equal(await page.getByRole('link',{name:/My home에서 수정한 요청/}).count(),0)
 await page.goto(hub+'&workOwner=planning&mode=new')
 await page.waitForURL(url=>onHub(url)&&!url.searchParams.has('workOwner'))
 assert.equal(await page.locator('#work-request-title').count(),0)
 for(const rpc of ['get_department_work','begin_work_request','save_work_request'])assert.ok(hubRpcs.includes(rpc),rpc)
 assert.equal(hubRpcs.includes('list_department_work'),false)
 page.off('request',observeHubRequest)

 await page.goto(origin+'/work-requests/planning?actor=ceo&mode=new')
 await page.waitForURL(url=>url.pathname==='/work-requests/planning'&&!url.searchParams.has('mode'))
 assert.equal(await page.getByRole('button',{name:'업무 등록',exact:true}).count(),0)

 await db.exec('reset role')
 const aiCoeDepartment=crypto.randomUUID()
 const cancelledId=crypto.randomUUID()
 const activeId=crypto.randomUUID()
 await db.query("insert into public.departments(id,company_id,name,is_active) select $1,company_id,'AI CoE',true from public.departments where id=$2",[aiCoeDepartment,departments.design])
 await db.query('update public.profiles set department_id=$1 where id=$2',[aiCoeDepartment,ids.ordinary])
 await db.query("update public.work_request_settings s set supervisor_ids=array[$1::uuid] from public.profiles p where p.id=$1 and s.company_id=p.company_id and s.owner='design'",[ids.manager])
 const cancellation={state:'cancelled',requestedAt:'2026-11-09T00:00:00Z'}
 const visualFixtures=[
   [cancelledId,ids.ordinary,'cancelled',{values:{title:'AI CoE 취소 이력'},cancellation,cancellationHistory:[cancellation]}],
   [activeId,ids.planner,'inProgress',{
     values:{title:'기획에서 요청한 진행 업무',requester:'planner',dueDate:'2030-01-01',blocks:[],referenceFiles:[]},
     assignee:ids.manager,
     categoryAssignments:[
       {categoryId:'banner',label:'배너',assigneeId:ids.design,formFields:[]},
       {categoryId:'image',label:'이미지',assigneeId:ids.design,formFields:[]},
     ],
   }],
 ]
 for(const [id,requester,status,data] of visualFixtures){
   await db.query("insert into public.work_requests(id,company_id,owner,requester_id,status,data) select $1,company_id,'design',id,$3,$4 from public.profiles where id=$2",[id,requester,status,data])
 }
 const readCancelled=async()=> (await db.query('select status,revision,data from public.work_requests where id=$1',[cancelledId])).rows[0]
 const originalCancellation=await readCancelled()
 await page.goto(origin+'/work-requests/design?actor=design')
 const planningGroup=table.getByRole('rowgroup',{name:'기획 요청 업무',exact:true})
 const aiCoeGroup=table.getByRole('rowgroup',{name:'AI CoE 요청 업무',exact:true})
 const visualLink=planningGroup.getByRole('link',{name:'기획에서 요청한 진행 업무',exact:true})
 await visualLink.waitFor()
 const columnLabels=(await table.getByRole('columnheader').allTextContents()).map(label=>label.replace(/[↑↓]/g,'').trim())
 assert.deepEqual(columnLabels,['업무명','요청자','총괄 관리자','중간 관리자','작업자','상태','요청 날짜','마감 날짜','브랜드'])
 const visualRow=planningGroup.getByRole('row').filter({hasText:'기획에서 요청한 진행 업무'})
 assert.deepEqual((await visualRow.getByRole('cell').allTextContents()).slice(2,5),['manager','design','—'])
 await visualLink.click()
 const visualSummary=page.locator('dl[aria-label="업무 기본 정보"]')
 await visualSummary.waitFor()
 assert.deepEqual((await visualSummary.locator('dt').allTextContents()).slice(0,3),columnLabels.slice(2,5))
 assert.deepEqual((await visualSummary.locator('dd').allTextContents()).slice(0,3),['manager','design','—'])
 await page.getByRole('button',{name:'상세 닫기',exact:true}).last().click()
 await page.getByRole('button',{name:'중간 관리자 필터',exact:true}).click()
 const middleManagerFilter=page.getByRole('dialog',{name:'중간 관리자 필터 선택'})
 assert.equal(await middleManagerFilter.getByRole('checkbox',{name:'manager',exact:true}).count(),0)
 await middleManagerFilter.getByRole('checkbox',{name:'design',exact:true}).check()
 await page.getByRole('button',{name:'선택한 1개 필터 적용'}).click()
 await visualLink.waitFor()
 await page.getByRole('button',{name:'초기화',exact:true}).click()
 assert.equal(await aiCoeGroup.count(),0)
 await page.getByRole('button',{name:'상태 필터',exact:true}).click()
 await page.getByRole('dialog',{name:'상태 필터 선택'}).getByRole('checkbox',{name:'취소',exact:true}).check()
 await page.getByRole('button',{name:'선택한 1개 필터 적용'}).click()
 await aiCoeGroup.getByRole('link',{name:'AI CoE 취소 이력',exact:true}).waitFor()
 assert.equal(await planningGroup.count(),0)
 await page.getByRole('button',{name:'초기화',exact:true}).click()
 await planningGroup.waitFor()
 assert.equal(await aiCoeGroup.count(),0)
 await db.exec('reset role')
 assert.deepEqual(await readCancelled(),originalCancellation)
 console.log('PASS department browser: Visual list/detail role columns match, middle-manager filter is role-specific, and cancelled history remains available')
 assert.deepEqual(errors,[])
 console.log('PASS department browser: department board and internal registration, same-tab My home create/edit/detail, reload, own-department gate, desktop/mobile; production network blocked')
}finally{for(const stream of events)stream.end();await browser?.close();await server?.close();await db.close()}
`
await mkdir('node_modules/.tmp',{recursive:true})
const generated=`node_modules/.tmp/department-work-browser-${process.pid}.mjs`
const clientFixture=`node_modules/.tmp/${fixtureName}`
// The real client multiplexes its subscriptions over one connection.
const fixture=(await readFile('dev-tools/ai-workflow/browser-fixture/work-live-client.ts','utf8'))
  .replace("from './work-live-auth'", "from '../../dev-tools/ai-workflow/browser-fixture/work-live-auth'")
  .replace('const channels=new Map<unknown,EventSource>()', 'const channels=new Map<unknown,EventSource>();let sharedEvents:EventSource|undefined')
  .replace("const events=new EventSource('/__work-test/events')", "const events=sharedEvents??=new EventSource('/__work-test/events')")
  .replace("events.onopen=()=>status?.('SUBSCRIBED');events.onmessage=()=>callbacks.forEach(callback=>callback());", "const receive=()=>callbacks.forEach(callback=>callback());events.addEventListener('message',receive);")
  .replace('channels.set(channel,events);', 'channels.set(channel,events);Object.assign(channel,{receive});')
  .replace('channels.get(channel)?.close();channels.delete(channel)', "channels.get(channel)?.removeEventListener('message',(channel as {receive:()=>void}).receive);channels.delete(channel);if(!channels.size){sharedEvents?.close();sharedEvents=undefined}")
  .replace('subscribe:(status?:(value:string)=>void)=>', 'subscribe:()=>')
await writeFile(clientFixture,fixture)
const browserChecks=checks.replace(/\.(goto|reload)\((origin\+[^;\n]+?|)\)(?=$|\n)/gm,(match,method,args)=>
  match.includes('waitUntil')?match:'.'+method+'('+ (args?args+',':'')+"{waitUntil:'domcontentloaded'})")
await writeFile(generated,setup+browserChecks)
try {
  const child=spawn(process.execPath,[generated],{stdio:'inherit'})
  process.exitCode=await new Promise((resolve,reject)=>{child.on('error',reject);child.on('exit',code=>resolve(code??1))})
} finally {
  await Promise.all([unlink(generated),unlink(clientFixture)])
}
