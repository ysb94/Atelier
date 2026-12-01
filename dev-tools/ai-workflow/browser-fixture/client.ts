// Offline data adapter. Unexpected mutations fail; there is no remote client.
import { DEFAULT_MY_ATTENDANCE_NOTICE } from '@/lib/company/company-notices'
export const isSupabaseConfigured = () => true
const navigationFixture=['data-menu','brand-info'].includes(new URLSearchParams(location.search).get('fixture')??'')
const styleRow={id:'fixture-style',brand_id:'fixture-brand',season_id:null,style_no:'F-M001',name:'검증 상품',category:'상의',gender:'U',colors:[],target_cost:null,planned_qty:null,retail_price:null,status:'draft',thumbnail_color:'#222222',description:'합성 상품',values:{},custom_fields:{},created_at:'2020-01-01',updated_at:'2020-01-01'}
const fixtureProfiles = ['fixture-bag','fixture-apparel'].map((department_id,index) => ({
  id: `member-${index}`, email: `member-${index}@example.invalid`, display_name: '배치 검증 직원', department_id,
  company_id: 'e0000000-0000-4000-8000-000000000001', status: 'active', position: '사원', job_grade: null, is_admin: false,
}))
export function getSupabase() {
  return {
    auth:{getUser:async()=>({data:{user:{id:'fixture-user'}},error:null})},
    // Offline realtime subscriptions never emit events or open a connection.
    channel() {const channel={on:()=>channel,subscribe:()=>channel};return channel},
    removeChannel:async()=> 'ok',
    from(table: string) {
      const audit=window as unknown as {__atelierFixtureReads?:string[]}
      ;(audit.__atelierFixtureReads??=[]).push(table)
      const memberFixture=location.pathname==='/__fixture/members'
      const local=window as unknown as {__fixtureDepartments:Record<string,unknown>[];__fixtureDepartmentCalls:unknown[];__fixtureDepartmentFailure:boolean;__fixtureChartApprovers?:Record<string,unknown>[]}
      const data = table === 'company_notices'
        ? [{ id: 'fixture-notice', slot: 'my-attendance', department_id: null, title: DEFAULT_MY_ATTENDANCE_NOTICE.title, body: DEFAULT_MY_ATTENDANCE_NOTICE.body, starts_on: null, ends_on: null, published: true, updated_at: '2026-02-24T00:00:00.000Z' }]
        : table === 'departments'&&memberFixture?local.__fixtureDepartments:table==='department_request_approvers'&&memberFixture?local.__fixtureChartApprovers??[]:table === 'brands' ? [{ id: 'fixture-brand', slug: 'fixture', name: '검증 브랜드', name_ko: '검증 브랜드', color: '#222', founded_year: 2020 }] : table==='styles'&&navigationFixture?[styleRow]:[]
      const chain: Record<string, unknown> = {}
      let single=false
      for (const name of ['select','eq','in','gte','lte','gt','lt','order','limit','is','neq','range','or']) chain[name] = () => chain
      for(const name of ['single','maybeSingle'])chain[name]=()=>{single=true;return chain}
      if(table==='profiles'&&memberFixture&&new URLSearchParams(location.search).has('member-editor')) {
        const audit=window as unknown as {__fixtureMemberWrites?:unknown[]}
        const filters=new Map<string,unknown>()
        let patch:Record<string,unknown>|null=null
        chain.eq=(key:string,value:unknown)=>{filters.set(key,value);return chain}
        chain.is=chain.eq
        chain.in=(key:string,value:unknown[])=>{filters.set(key,value);return chain}
        chain.update=(value:Record<string,unknown>)=>{patch=value;return chain}
        chain.then=(resolve:(value:unknown)=>unknown)=>{
          let rows=[...fixtureProfiles]
          if(patch) {
            rows=rows.filter(row=>Array.from(filters).every(([key,value])=>Array.isArray(value)?value.includes(row[key as keyof typeof row]):row[key as keyof typeof row]===value))
            ;(audit.__fixtureMemberWrites??=[]).push({profileId:filters.get('id'),patch,previousDepartmentId:filters.get('department_id')})
            for(const row of rows)Object.assign(row,patch)
          }
          return Promise.resolve({data:single?rows[0]??null:rows,error:null}).then(resolve)
        }
        return chain
      }
      if(table==='departments'&&memberFixture){
        let inserted:Record<string,unknown>|null=null,patch:Record<string,unknown>|null=null,targetId:unknown,activeOnly=false
        chain.insert=(value:Record<string,unknown>)=>{inserted=value;return chain}
        chain.update=(value:Record<string,unknown>)=>{patch=value;return chain}
        chain.eq=(column:string,value:unknown)=>{if(column==='id')targetId=value;if(column==='is_active')activeOnly=value===true;return chain}
        chain.then=(resolve:(value:unknown)=>unknown)=>{
          if((inserted||patch)&&local.__fixtureDepartmentFailure)return Promise.resolve({data:null,error:{message:'synthetic department failure'}}).then(resolve)
          let rows=local.__fixtureDepartments
          if(inserted){const row={id:'synthetic-'+rows.length,personnel_scope:null,...inserted};rows.push(row);local.__fixtureDepartmentCalls.push({kind:'insert',value:inserted});rows=[row]}
          if(patch){const row=rows.find(row=>row.id===targetId);if(!row)throw new Error('Unknown synthetic department');Object.assign(row,patch);local.__fixtureDepartmentCalls.push({kind:'update',id:targetId,value:patch});rows=[row]}
          if(inserted||patch)sessionStorage.setItem('fixture-departments',JSON.stringify(local.__fixtureDepartments))
          if(!inserted&&!patch&&activeOnly)rows=rows.filter(row=>row.is_active)
          return Promise.resolve({data:single?rows[0]??null:[...rows],count:rows.length,error:null}).then(resolve)
        }
        return chain
      }
      chain.then = (resolve: (value: unknown) => unknown) => Promise.resolve({ data:single?data[0]??null:data, count:data.length,error: null }).then(resolve)
      return chain
    },
    rpc(name: string,args?:Record<string,unknown>) {
      if(name==='save_member_department_assignments'&&location.pathname==='/__fixture/members'&&args) {
        const audit=window as unknown as {__fixtureAssignmentBatches?:unknown[];__fixtureAssignmentConflict?:boolean}
        const changes=args.p_changes as {profile_id:string;previous_department_id:string|null;department_id:string|null}[]
        ;(audit.__fixtureAssignmentBatches??=[]).push(changes)
        const targets=changes.map(change=>fixtureProfiles.find(row=>row.id===change.profile_id&&row.department_id===change.previous_department_id))
        if(audit.__fixtureAssignmentConflict||targets.some(row=>!row))return Promise.resolve({data:null,error:{message:'테스트 배치 충돌'}})
        targets.forEach((row,index)=>{if(row)Object.assign(row,{department_id:changes[index].department_id})})
        return Promise.resolve({data:changes.length,error:null})
      }
      if(name==='save_department_work_part'&&location.pathname==='/__fixture/members'&&args) {
        const fixture=window as unknown as {__fixtureDepartments:Record<string,unknown>[];__fixtureDepartmentCalls:unknown[];__fixtureDepartmentFailure:boolean}
        if(fixture.__fixtureDepartmentFailure)return Promise.resolve({data:null,error:{message:'테스트 저장 실패'}})
        const rows=fixture.__fixtureDepartments
        const reference=rows.find(row=>row.id===args.p_reference_id)
        if(!reference)throw new Error('Unknown synthetic department')
        const legacy=/^(.+)_\[([^\]]+)\]$/.exec(String(reference.name))
        const group=(reference.organization_group??legacy?.[1]??reference.name) as string
        const fields={organization_group:group,organization_part:args.p_part_name,is_active:args.p_is_active}
        let id=reference.id
        if(args.p_previous_name!==null)Object.assign(reference,fields)
        else {
          if(!reference.organization_group&&!legacy)reference.organization_group=group
          id='part-'+rows.length
          rows.push({...reference,...fields,id,name:'업무 파트 '+id})
        }
        fixture.__fixtureDepartmentCalls.push({kind:'part',id,args})
        sessionStorage.setItem('fixture-departments',JSON.stringify(rows))
        return Promise.resolve({data:id,error:null})
      }
      if(name==='is_my_attendance_exempt')return Promise.resolve({data:!new URLSearchParams(location.search).has('identity'),error:null})
      if(name==='list_company_attendance_exempt')return Promise.resolve({data:[],error:null})
      const fixture=window as unknown as {__fixtureDirectoryMode?:string;__fixtureRpcCalls?:unknown[];__fixtureChartMembers?:Record<string,unknown>[]}
      if(name==='list_org_chart_members') {
        if(fixture.__fixtureDirectoryMode==='loading')return new Promise(()=>{})
        if(fixture.__fixtureDirectoryMode==='error')return Promise.resolve({data:null,error:{message:'synthetic directory failure'}})
        if(fixture.__fixtureDirectoryMode==='ready')return Promise.resolve({data:[{id:'member-0',display_name:'검증 사원',position:'사원',job_grade:'사원',department_id:'fixture-department',hire_date:'2020-01-01'}],error:null})
        if(new URLSearchParams(location.search).has('chart')&&fixture.__fixtureChartMembers)return Promise.resolve({data:fixture.__fixtureChartMembers,error:null})
      }
      if(name==='save_attendance_start_settings'&&location.pathname.startsWith('/__fixture/')) {
        ;(fixture.__fixtureRpcCalls??=[]).push({name,args})
        return Promise.resolve({data:1,error:null})
      }
      if (!name.startsWith('list_') && !name.startsWith('get_')) throw new Error(`Fixture forbids RPC mutation: ${name}`)
      return Promise.resolve({ data: [], error: null })
    },
  }
}
