import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'

const bundle = await build({
  stdin: { resolveDir: process.cwd(), loader:'tsx', contents:`
    import { useState } from 'react'
    import { createRoot } from 'react-dom/client'
    import { BrowserRouter, useLocation } from 'react-router-dom'
    import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
    import { useMyScheduleMeetings } from '@/features/settings/use-my-schedule-meetings'
    import { MyScheduleMeetingLink } from '@/features/settings/MyScheduleMeetingLink'
    import { useMeetingRealtime } from '@/features/meetings/use-meeting-realtime'
    const cache = new QueryClient({defaultOptions:{queries:{retry:false}}})
    function Schedule() {
      const [scope, setScope] = useState({person:'a',company:'company',month:'2035-01',active:true})
      const url = useLocation()
      window.fixture.scope = scope
      window.changeScope = patch => setScope(current => ({...current,...patch}))
      useMeetingRealtime(true,scope.person,scope.company)
      const schedule = useMyScheduleMeetings(scope.person,scope.company,true,scope.active,scope.month)
      return <main>
        <output aria-label="상세 주소">{url.pathname + url.search}</output>
        {schedule.error && <p role="alert">회의 재조회</p>}
        {schedule.events.map(event => <MyScheduleMeetingLink key={event.id} meeting={event} />)}
      </main>
    }
    createRoot(document.getElementById('root')).render(<QueryClientProvider client={cache}><BrowserRouter><Schedule /></BrowserRouter></QueryClientProvider>)
  ` },
  bundle:true,jsx:'automatic',format:'esm',write:false,tsconfig:'tsconfig.app.json',
  define:{'import.meta.env.DEV':'false','process.env.NODE_ENV':'"production"'},
  plugins:[{name:'my-schedule-rpc-fixture',setup(builder) {
    builder.onResolve({filter:/^(\.\/client|@\/lib\/supabase\/client)$/},args => {
      if(args.path.startsWith('@') || args.importer.replaceAll('\\','/').includes('/lib/supabase/')) return {path:'client',namespace:'schedule'}
    })
    builder.onLoad({filter:/.*/,namespace:'schedule'},()=>({contents:`
      window.fixture = {calls:[],missing:location.search.includes('legacy'),denied:location.search.includes('denied'),
        title:'첫 일정', listeners:new Map()}
      const fixture=window.fixture
      function rpc(name,args) {
        const scope={...fixture.scope}
        fixture.calls.push({name,args,person:scope.person,company:scope.company})
        if (name==='list_my_schedule_meetings') {
          const title=scope.person==='a'?fixture.title:'다른 계정 일정'
          const data=[{id:scope.person+'-round',seriesId:scope.person+'-series',date:scope.month+'-05',start:'10:00',end:'10:30',
            kind:'meeting',title,hostName:'호스트',isHost:true,round:1}]
          return {abortSignal:async()=>fixture.missing?{data:null,error:{code:'PGRST202',message:'Could not find list_my_schedule_meetings'}}:
            fixture.denied?{data:null,error:{code:'42501',message:'no permission for list_my_schedule_meetings'}}:{data,error:null}}
        }
        if (name==='list_company_meetings') return Promise.resolve({error:null,data:[
          {id:scope.person+'-series', title:'이전 DB 일정', host:{id:scope.person,name:'호스트'},kind:'meeting',phase:'published',
            durationMinutes:30,members:[],rounds:[{id:scope.person+'-round',startsAt:scope.month+'-05T10:00',round:1}]}
        ]})
        return Promise.reject(Error(name))
      }
      const makeChannel = () => {
        const channel = {
          on(type,filter,handler) {if(type==='postgres_changes') { fixture.listeners.set(filter.table,handler) } return channel},
          subscribe(handler) {handler('SUBSCRIBED');return channel}
        }
        return channel
      }
      export const getSupabase=()=>({rpc,channel:makeChannel,removeChannel:async()=>{}})
      export const isSupabaseConfigured=()=>false
    `} ))
  }}],
})

const origin='https://my-schedule-fixture.invalid'
const browser=await chromium.launch({channel:'chrome',headless:true})
const page=await browser.newPage()
const errors=[]
page.on('pageerror',error=>errors.push(error.message))
page.setDefaultTimeout(10_000)
await page.route('**/*',route=>{
  const url=new URL(route.request().url())
  if(url.origin!==origin) return route.abort()
  return route.fulfill(url.pathname==='/calendar.js'
    ? {body:bundle.outputFiles[0].text,contentType:'application/javascript'}
    : {body:'<!doctype html><meta charset="utf-8"><div id="root"></div><script type="module" src="/calendar.js"></script>',contentType:'text/html; charset=utf-8'})
})
const calls=()=>page.evaluate(()=>window.fixture.calls)
const scope=patch=>page.evaluate(value=>window.changeScope(value),patch)
const modern='list_my_schedule_meetings',legacy='list_company_meetings'
try {
  await page.clock.install({time:new Date('2035-01-05T01:00:00Z')})
  await page.goto(origin)
  await page.getByRole('link',{name:/첫 일정/}).waitFor()
  await page.clock.runFor(1000)
  assert.deepEqual((await calls()).map(call=>call.name),[modern])
  assert.deepEqual((await calls())[0].args,{p_month:'2035-01-01'})
  await page.clock.runFor(13_300)
  assert.equal((await calls()).length,1)
  await page.clock.runFor(1200)
  assert.deepEqual((await calls()).map(call=>call.name),[modern,modern],'15-second poll loads calendar only')
  await page.evaluate(()=>{
    window.fixture.title='초대 갱신 일정'
    window.fixture.listeners.get('meeting_invitations')()
  })
  await page.clock.runFor(1000)
  await page.getByRole('link',{name:/초대 갱신 일정/}).waitFor()
  assert.equal((await calls()).length,3,'invite refresh refetches the current calendar key once')
  await scope({active:false})
  await page.clock.runFor(31_000)
  assert.equal((await calls()).length,3,'inactive calendar neither polls nor loads full list')
  await scope({active:true,month:'2035-02'})
  await page.waitForFunction(()=>window.fixture.calls.at(-1)?.args?.p_month==='2035-02-01')
  await scope({person:'b',company:'other'})
  const other=page.getByRole('link',{name:/다른 계정 일정/})
  await other.waitFor()
  assert.equal(await page.getByRole('link',{name:/초대 갱신 일정/}).count(),0)
  assert.deepEqual((await calls()).at(-1),{name:modern,args:{p_month:'2035-02-01'},person:'b',company:'other'})
  assert.equal(await other.getAttribute('href'),'/settings/profile?part=meetings&meeting=b-series&round=b-round')
  await other.click()
  assert.match(await page.getByLabel('상세 주소').textContent(),/part=meetings&meeting=b-series&round=b-round/)
  await page.goto(origin+'/?legacy')
  await page.getByRole('link',{name:/이전 DB 일정/}).waitFor()
  assert.deepEqual((await calls()).map(call=>call.name),[modern,legacy])
  await page.clock.runFor(16_000)
  const fallback=(await calls()).map(call=>call.name)
  assert.equal(fallback.filter(name=>name===modern).length,1,'old API capability is checked only once per fallback window')
  assert.ok(fallback.filter(name=>name===legacy).length>=2,'calendar remains refreshed on the old DB')
  await page.goto(origin+'/?denied')
  await page.getByRole('alert').waitFor()
  assert.deepEqual((await calls()).map(call=>call.name),[modern],'permission errors do not read the broad RPC')
  assert.deepEqual(errors,[])
  console.log('PASS My Schedule browser: monthly narrow calls (15s), invite realtime, hidden tab, account/company switch, detail URL, old API and permission failure')
} finally {await browser.close()}
