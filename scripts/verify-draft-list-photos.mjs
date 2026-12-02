import assert from 'node:assert/strict'
import path from 'node:path'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'

const root = process.cwd()
const companyId = 'e0000000-0000-4000-8000-000000000001'
const auth = `
  import {useSyncExternalStore} from 'react'
  export const companyId=${JSON.stringify(companyId)}
  const listeners = new Set()
  let state={profile:{id:'first',status:'active'},session:{user:{id:'first'}}}
  const subscribe=listener=>{listeners.add(listener);return ()=>listeners.delete(listener)}
  export const readAuth=()=>state
  export const useAuth=()=>useSyncExternalStore(subscribe,readAuth)
  export const changeActor=(actor,status='active',company)=>{state={profile:{id:actor,status,companyId:company},session:{user:{id:actor}}};listeners.forEach(listener=>listener())}
`

const client = `
  import {readAuth,companyId} from 'fixture-auth'
  const oldPhoto='data:image/svg+xml;base64,'+btoa('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/><!--'+'a'.repeat(391347)+'--></svg>')
  export const newPhoto='data:image/svg+xml;base64,'+btoa('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="5"/></svg>')
  const version='2026-12-02T00:00:00.000Z'
  export const rows=Array.from({length:103},(_,index)=>({
    id:'d'+index, company_id:companyId, brand_id:index%2?'brand-b':'brand-a', season_id:null, created_by:'first',
    draft_no:String(1000-index), status:'draft', owner:index?'담당':'', name_ko:'기획안 '+index, name_en:'Draft '+index,
    image_url:oldPhoto, sample_work_order_url:null, sample_work_order_name:'', sample_work_orders:[],
    sample_done:false,order_done:false,order_in_progress:false,photo_sample_done:false,held:false,hold_reason:'',held_at:null,
    target_cost:null,cost_currency:'KRW',cost_confirmed:false,retail_price:null,discount_price:null,origin_country:'', register_type:'',
    open_type:'',open_type_detail:'',release_issue:'',specs:{},has_options:false,note:'',promoted_style_id:null,
    created_at:version,updated_at:version,
  }))
  const alternate={...rows[0],company_id:'other-company',owner:'타사',name_ko:'다른 회사 기획안',image_url:newPhoto}
  rows.push(alternate)
  export const calls=[]
  let rejectSummaryColumn=false
  export const simulateLegacy=()=>{rejectSummaryColumn=true}
  const db={
    auth:{getSession:async()=>({data:{session:readAuth().session},error:null})},
    async rpc(name,args){
      if(name!=='save_product_draft')throw Error('Unexpected RPC: '+name)
      const row=rows.find(item=>item.id===args.p_id&&item.company_id===args.p_company_id)
      calls.push({kind:'save',ids:[args.p_id],expected:args.p_payload.expectedUpdatedAt})
      if(row.updated_at!==args.p_payload.expectedUpdatedAt)return {data:null,error:{code:'PT409',message:'다른 직원이 수정했습니다. 다시 조회해 주세요.'}}
      Object.assign(row,{image_url:args.p_payload.imageUrl,name_ko:args.p_payload.nameKo,updated_at:'2026-12-02T00:05:00.000Z'})
      return {data:row.id,error:null}
    },
    from(table){
      let columns='', single=false, update, abort, filters=[]
      const query={
        select(value){columns=value;return query},
        eq(column,value){filters.push(row=>row[column]===value);return query},
        in(column,values){filters.push(row=>values.includes(row[column]));return query},
        order(){return query},
        update(values){update=values;return query},
        maybeSingle(){single=true;return query},
        abortSignal(signal){abort=signal;return query},
        then(success,failure){
          return Promise.resolve().then(()=>{
            if(abort?.aborted)throw abort.reason
            const {profile}=readAuth()
            if(table!=='product_drafts')return {data:[],error:null}
            if(rejectSummaryColumn&&columns.includes('created_by')&&!columns.includes('image_url')) {
              rejectSummaryColumn=false
              calls.push({kind:'legacy-rejected',columns,ids:[],bytes:0})
              return {data:null,error:{code:'42703',message:'column created_by does not exist'}}
            }
            const company=profile.companyId??companyId
            const result=profile.status==='active'?rows.filter(row=>row.company_id===company&&filters.every(test=>test(row))):[]
            if(update)for(const row of result)Object.assign(row,update,{updated_at:'2026-12-02T00:01:00.000Z'})
            const keys=columns.split(',').map(column=>column.trim())
            const data=result.map(row=>Object.fromEntries(keys.map(key=>[key,row[key]])))
            const kind=update?'update':columns==='id, image_url'?'photo':keys.includes('image_url')?'full':'summary'
            calls.push({kind,columns,ids:result.map(row=>row.id),bytes:data.reduce((sum,row)=>sum+(row.image_url?.length??0),0),actor:profile.id,company,update})
            return {data:single?data[0]??null:data,error:null}
          }).then(success,failure)
        },
      }
      return query
    },
  }
  export const getSupabase=()=>db
  export const isSupabaseConfigured=()=>true
`

const entry = `
  import React,{useState} from 'react'
  import {createRoot} from 'react-dom/client'
  import {QueryClient,QueryClientProvider} from '@tanstack/react-query'
  import {WorkspaceTabActivityContext} from '@/components/layout/workspace-tab-activity'
  import {DraftListPhoto} from '@/features/drafts/DraftSheetRow'
  import {useCompanyDraftSummaries,companyDraftSummaryKey} from '@/features/drafts/use-draft-list'
  import {draftListRevisionMatches,fillDraftOwner,getProductDraftById,listCompanyProductDraftSummaries,toProductDraftSummary,updateProductDraft} from '@/lib/supabase/product-drafts'
  import {draftToInput} from '@/lib/drafts/sample-work-order'
  import {changeActor,useAuth,companyId} from 'fixture-auth'
  import {calls,getSupabase,newPhoto,rows,simulateLegacy} from 'fixture-client'
  const cache=new QueryClient({defaultOptions:{queries:{retry:false,staleTime:30000}}})
  function List(){
    const {profile}=useAuth()
    const [active,setActive]=useState(false)
    const company=profile.companyId??companyId
    const query=useCompanyDraftSummaries(company)
    window.audit={calls,setActive,changeActor,refresh:()=>cache.invalidateQueries({queryKey:companyDraftSummaryKey(company,profile.id),exact:true}),
      baseline:async()=>(await getSupabase().from('product_drafts').select('id, company_id, image_url').eq('company_id',company)).data.length,
      legacy:async()=>{simulateLegacy();return (await listCompanyProductDraftSummaries(company)).length},
      owner:async()=>{const row=query.data.find(item=>item.id==='d0');const saved=await fillDraftOwner(row,'작성자');const full=await getProductDraftById(row.id);
        return {owner:saved.owner,hasPhoto:Object.hasOwn(saved,'imageUrl'),imagePreserved:full.imageUrl===rows[0].image_url,
          saveInputKeepsPhoto:draftToInput(full).imageUrl===rows[0].image_url,summaryHasPhoto:Object.hasOwn(toProductDraftSummary(full),'imageUrl')}},
      changePhoto:()=>Object.assign(rows[0],{image_url:newPhoto,updated_at:'2026-12-02T00:02:00.000Z'}),
      checkConflicts:async()=>{
        const listed=query.data.find(item=>item.id==='d0');
        const current=await getProductDraftById(listed.id);
        const beforeWrite=await getProductDraftById(listed.id);
        Object.assign(rows[0],{name_ko:'다른 직원 변경',updated_at:'2026-12-02T00:04:00.000Z'});
        let staleRejected=false;
        try{await updateProductDraft(listed.id,{...draftToInput(beforeWrite),nameKo:'이전 화면 저장'})}
        catch(error){staleRejected=error.message.includes('다른 직원')}
        return {listedMatches:draftListRevisionMatches(listed,current),staleRejected,name:rows[0].name_ko,photo:rows[0].image_url===newPhoto};
      },
      checkCurrentSave:async()=>{
        const current=await getProductDraftById('d0');
        const updated=await updateProductDraft(current.id,{...draftToInput(current),nameKo:'정상 저장'});
        const replaced=await updateProductDraft(updated.id,{...draftToInput(updated),imageUrl:null});
        return {normal:updated.nameKo,kept:updated.imageUrl===newPhoto,removed:!replaced.imageUrl};
      },
      lookup:()=>query.data?.every(row=>!Object.hasOwn(row,'imageUrl'))??false,
    }
    return <WorkspaceTabActivityContext.Provider value={active}>
      <output>{query.data?.length??0}</output>
      {query.data?.map(draft=><section key={draft.id} id={draft.id} style={{height:130,display:'flex',alignItems:'start',gap:8}}>
        <span>{draft.nameKo}</span><DraftListPhoto draft={draft} name={draft.nameKo}/>
        {draft.id==='d0'&&<DraftListPhoto draft={draft} name="같은 대표사진"/>}
      </section>)}
    </WorkspaceTabActivityContext.Provider>
  }
  createRoot(document.getElementById('root')).render(<QueryClientProvider client={cache}><List/></QueryClientProvider>)
`

const output = await build({
  stdin:{contents:entry,resolveDir:root,loader:'tsx'},bundle:true,write:false,jsx:'automatic',
  define:{'import.meta.env':'{}'},loader:{'.css':'empty'},alias:{'@':path.join(root,'src')},
  plugins:[{name:'draft-list-fixture',setup(build){
    build.onResolve({filter:/^fixture-(auth|client)$/},args=>({path:args.path,namespace:'fixture'}))
    build.onResolve({filter:/@\/|^\./},args=>{
      const target=(args.path.startsWith('@/')?'src/'+args.path.slice(2):path.relative(root,path.resolve(args.resolveDir,args.path)).replace(/\\/g,'/')).replace(/\.(ts|tsx)$/,'')
      if(target==='src/lib/supabase/auth')return {path:'fixture-auth',namespace:'fixture'}
      if(target==='src/lib/supabase/client')return {path:'fixture-client',namespace:'fixture'}
    })
    build.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:args.path==='fixture-auth'?auth:client,loader:'js',resolveDir:root}))
  }}],
})

const browser = await chromium.launch({headless:true,executablePath:process.env.ATELIER_CHROMIUM_BIN??'C:/Program Files/Google/Chrome/Application/chrome.exe'})
try {
  const origin='https://atelier-draft-list.test'
  const page=await browser.newPage({viewport:{width:1280,height:650}})
  const errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  await page.route('**/*',route=>{
    const url=new URL(route.request().url())
    if(url.origin!==origin)return route.abort()
    if(url.pathname==='/app.js')return route.fulfill({contentType:'text/javascript',body:output.outputFiles[0].text})
    return route.fulfill({contentType:'text/html',body:'<!doctype html><style>img{width:45px;height:45px}button{min-height:55px}</style><div id="root"></div><script src="/app.js"></script>'})
  })
  await page.goto(origin)
  await page.getByText('103',{exact:true}).waitFor()
  assert.ok(await page.evaluate(()=>audit.lookup()))
  assert.equal(await page.evaluate(()=>audit.baseline()),103)
  assert.equal(await page.evaluate(()=>audit.legacy()),103)
  const getCalls=()=>page.evaluate(()=>audit.calls)
  const initial=await getCalls()
  const baseline=initial.find(row=>row.kind==='full')
  assert.ok(baseline.bytes>53_700_000&&baseline.bytes<53_850_000)
  assert.equal(initial.filter(row=>row.kind==='photo').length,0)
  assert.ok(initial.filter(row=>['summary','legacy-rejected'].includes(row.kind)).every(row=>!row.columns.includes('image_url')&&row.bytes===0))

  await page.evaluate(()=>audit.setActive(true))
  await page.locator('#d0 img').first().waitFor()
  await page.waitForTimeout(200)
  const first=(await getCalls()).filter(row=>row.kind==='photo')
  const firstIds=first.flatMap(row=>row.ids)
  assert.ok(firstIds.length>0&&firstIds.length<12)
  assert.equal(firstIds.length,new Set(firstIds).size)
  assert.ok(first.every(row=>row.ids.length<=8))
  assert.ok(!firstIds.includes('d90'))
  await page.getByRole('button',{name:'기획안 0 사진 크게 보기',exact:true}).click()
  await page.getByRole('dialog',{name:'기획안 0 사진 크게 보기',exact:true}).getByRole('img').waitFor()
  await page.getByRole('button',{name:'사진 크게 보기 닫기'}).click()
  await page.evaluate(()=>audit.refresh())
  await page.locator('#d0 img').first().waitFor()
  await page.waitForTimeout(120)
  assert.equal((await getCalls()).filter(row=>row.kind==='photo').length,first.length)

  await page.locator('#d90').scrollIntoViewIfNeeded()
  await page.locator('#d90 img').waitFor()
  assert.ok((await getCalls()).filter(row=>row.kind==='photo').some(row=>row.ids.includes('d90')))

  const edited=await page.evaluate(()=>audit.owner())
  assert.deepEqual(edited,{owner:'작성자',hasPhoto:false,imagePreserved:true,saveInputKeepsPhoto:true,summaryHasPhoto:false})
  const ownerUpdate=(await getCalls()).find(row=>row.kind==='update')
  assert.deepEqual(ownerUpdate.update,{owner:'작성자'})
  assert.equal(ownerUpdate.bytes,0)

  await page.locator('#d0').scrollIntoViewIfNeeded()
  await page.evaluate(()=>{audit.changePhoto()})
  assert.deepEqual(await page.evaluate(()=>audit.checkConflicts()),
    {listedMatches:false,staleRejected:true,name:'다른 직원 변경',photo:true})
  assert.equal((await getCalls()).find(row=>row.kind==='save').expected,'2026-12-02T00:02:00.000Z')
  await page.evaluate(()=>audit.refresh())
  await page.waitForFunction(()=>document.querySelector('#d0 img')?.src.length<1000)
  assert.deepEqual(await page.evaluate(()=>audit.checkCurrentSave()),{normal:'정상 저장',kept:true,removed:true})

  await page.evaluate(()=>audit.changeActor('second'))
  await page.waitForFunction(()=>audit.calls.some(row=>row.kind==='photo'&&row.actor==='second'&&row.ids.includes('d0')))
  assert.ok((await getCalls()).some(row=>row.kind==='summary'&&row.actor==='second'&&row.company===companyId))
  await page.evaluate(()=>audit.changeActor('other','active','other-company'))
  await page.locator('#d0').getByText('다른 회사 기획안').waitFor()
  await page.locator('#d0 img').first().waitFor()
  await page.evaluate(()=>audit.changeActor('inactive','inactive','other-company'))
  await page.getByText('0',{exact:true}).waitFor()
  assert.ok(!(await getCalls()).some(row=>row.actor==='inactive'))
  assert.deepEqual(errors,[])
  await page.reload()
  await page.getByText('103',{exact:true}).waitFor()
  await page.evaluate(()=>audit.setActive(true))
  await page.locator('#d0 img').first().waitFor()
  await page.waitForTimeout(150)
  const reloaded=(await getCalls()).filter(row=>row.kind==='photo').flatMap(row=>row.ids)
  assert.deepEqual(reloaded,firstIds)
  console.log(JSON.stringify({
    oldInitialPhotoBytes:baseline.bytes,summaryPhotoBytes:0,
    firstViewportPhotoBytes:first.reduce((sum,row)=>sum+row.bytes,0),
    firstViewportDrafts:firstIds.length,firstViewportRequests:first.length,
    extraPhotoRequestsForSameRevisionRefresh:0,
  }))
  console.log('PASS draft summary/photo separation, legacy projection, viewport, deduplication, large view, actor/company switch, and photo-safe owner update')
} finally {
  await browser.close()
}
