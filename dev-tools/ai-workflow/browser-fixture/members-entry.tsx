import React from 'react'
import {createRoot} from 'react-dom/client'
import {QueryClient,QueryClientProvider} from '@tanstack/react-query'
import {BrowserRouter} from 'react-router-dom'
import {MembersPage} from '@/features/settings/MembersPage'
import {OperationsPeoplePanel} from '@/features/operations-support/OperationsPeoplePanel'
import {OrgChartPage} from '@/features/org/OrgChartPage'
import '@/index.css'
const fixture=window as unknown as {__fixtureDepartments:Record<string,unknown>[];__fixtureDepartmentCalls:unknown[];__fixtureDepartmentFailure:boolean;__fixtureChartMembers:Record<string,unknown>[];__fixtureChartApprovers:Record<string,unknown>[]}
const params=new URLSearchParams(location.search)
const departments=[
  ['fixture-department','기존 부서'],['fixture-bag','기획팀_[BAG]'],['fixture-apparel','기획팀_[APPAREL]'],
  ['fixture-md','MD Team'],['fixture-operations','운영지원팀'],
]
const employees=[
  ['fixture-user','가방 담당','fixture-bag','부장'],
  ['fixture-bag-member','가방 팀원','fixture-bag','과장'],
  ['fixture-apparel-member','의류 담당','fixture-apparel','부장'],
  ['fixture-approver','공통 승인자','fixture-operations','부장'],
]
if(params.has('extra-parts')) {
  departments.push(['fixture-planning','기획팀'],['fixture-shoes','기획팀_[SHOES]'])
  employees.push(['fixture-planning-member','기획 공통 직원','fixture-planning','대리'])
}
const initialDepartments=departments.map(([id,name],sort_order)=>({id,company_id:'fixture-company',name,sort_order,is_active:true,personnel_scope:null}))
const savedDepartments=params.has('persist-departments')?sessionStorage.getItem('fixture-departments'):null
fixture.__fixtureDepartments=savedDepartments?JSON.parse(savedDepartments):initialDepartments
fixture.__fixtureChartMembers=employees.map(([id,display_name,department_id,position])=>({id,display_name,department_id,position,job_grade:null,hire_date:'2020-01-01'}))
fixture.__fixtureChartApprovers=['fixture-apparel','fixture-bag'].flatMap(department_id=>['leave','overtime'].map(request_type=>({department_id,request_type,
  approver_id:params.has('split-approvers')&&department_id==='fixture-bag'?'fixture-user':'fixture-approver',substitute_id:null,updated_at:'2020-01-01'})))
fixture.__fixtureDepartmentCalls=[];fixture.__fixtureDepartmentFailure=false
const client=new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}})
createRoot(document.getElementById('root')!).render(<QueryClientProvider client={client}><BrowserRouter>{params.has('chart')?<OrgChartPage/>:params.has('people')?<OperationsPeoplePanel/>:<MembersPage/>}</BrowserRouter></QueryClientProvider>)
