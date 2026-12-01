import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

// Isolated, disposable PostgreSQL. No production URL, employee or data is used.
const db = await PGlite.create()
const company = 'e0000000-0000-4000-8000-000000000001', otherCompany = 'e0000000-0000-4000-8000-000000000002'
const staff = '10000000-0000-4000-8000-000000000001', approver = '10000000-0000-4000-8000-000000000002'
const ops = '10000000-0000-4000-8000-000000000003', peer = '10000000-0000-4000-8000-000000000004', foreign = '10000000-0000-4000-8000-000000000005'
const dept = 'd0000000-0000-4000-8000-000000000001', otherDept = 'd0000000-0000-4000-8000-000000000002'
const operationsDept = '2e49ef43-75b9-4c89-b42d-9fd50ad9087b'
const value = async (sql, args = []) => Object.values((await db.query(sql, args)).rows[0])[0]
const as = async id => { await db.exec('reset role'); await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id]); await db.exec('set role authenticated') }
const call = async (action, payload = {}) => value('select public.holiday_work($1,$2)', [action, payload])
const list = async (scope = 'mine', month = '2026-10-01') => call('list', { scope, month })
const notices = () => value('select public.list_my_home_work_notifications()')
const oldSnapshot = async () => value(`select jsonb_build_object('profiles',(select jsonb_agg(p order by id) from public.profiles p),'clocks',(select jsonb_agg(c order by id) from public.attendance_clock_ins c),'requests',(select jsonb_agg(r order by id) from public.company_leave_requests r),'roster',(select jsonb_agg(r order by employee_id) from app.employee_roster r),'oldReads',(select jsonb_agg(r order by reader_id,event_key) from public.my_home_notification_reads r where event_key='old-event'),'policies',(select jsonb_agg(p order by tablename,policyname) from pg_policies p where tablename in ('profiles','attendance_clock_ins','company_leave_requests','employee_roster','my_home_notification_reads')),'tableGrants',(select jsonb_agg(t order by table_name,grantee,privilege_type) from information_schema.role_table_grants t where table_name in ('profiles','attendance_clock_ins','company_leave_requests','employee_roster','my_home_notification_reads')))`)
try {
  await db.exec(`create role anon;create role authenticated;create schema app;create schema auth;
    grant usage on schema app,auth,public to anon,authenticated;
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    create table public.companies(id uuid primary key);
    create table public.departments(id uuid primary key,name text);
    create table public.profiles(id uuid primary key,company_id uuid,department_id uuid,status text,display_name text);
    create table app.employee_roster(employee_id uuid primary key,remaining_leave numeric);
    create table app.leave_balance_calendar_years(year integer primary key);
    create table app.leave_balance_holidays(day date primary key,label text);
    create table public.attendance_clock_ins(id uuid primary key default gen_random_uuid(),company_id uuid,employee_id uuid,work_date date,clock_in time,clock_out_at timestamptz,unique(employee_id,work_date));
    create table public.company_leave_requests(id uuid primary key default gen_random_uuid(),company_id uuid,employee_id uuid,kind text,status text,from_date date,to_date date,start_time time,end_time time,end_next_day boolean default false,offsite_continuous boolean default false);
    create table public.offsite_settlements(id uuid primary key default gen_random_uuid(),request_id uuid,mode text,minutes_by_date jsonb);
    create table public.overtime_actual_reports(id uuid primary key default gen_random_uuid(),request_id uuid,start_at timestamptz,end_at timestamptz,break_minutes integer default 0);
    create table app.employee_extra_leave(id uuid primary key,employee_id uuid,days numeric,expires_on date,note text,deleted_at timestamptz);
    create table public.my_home_notification_reads(reader_id uuid,event_key text,read_at timestamptz default now(),primary key(reader_id,event_key));
    create table app.test_approvers(employee_id uuid,department_id uuid);
    create function app.meeting_company_id() returns uuid language sql stable security definer set search_path='' as $$select company_id from public.profiles where id=auth.uid() and status='active'$$;
    create function app.can_edit_org_assignment() returns boolean language sql stable as $$select false$$;
    create function app.basic_work_allowed(text) returns boolean language sql stable as $$select auth.uid()='${ops}'::uuid$$;
    create function app.work_department(text) returns uuid language sql immutable as $$select case when $1='operations' then '${operationsDept}'::uuid end$$;
    create function app.is_department_request_approver(uuid,uuid,text) returns boolean language sql stable security definer set search_path='' as $$select exists(select 1 from app.test_approvers a join public.profiles p on p.id=a.employee_id where a.employee_id=auth.uid() and a.department_id=$2 and p.company_id=$1 and $3='overtime')$$;
    create function app.save_employee_extra_leave(p_id uuid,p_employee uuid,p_days numeric,p_expires date,p_note text,p_version integer,p_delete boolean) returns uuid language plpgsql security definer set search_path='' as $$begin if not app.basic_work_allowed('operations') then raise exception 'not operations';end if;insert into app.employee_extra_leave values(p_id,p_employee,p_days,p_expires,p_note,null);return p_id;end$$;
    create function app.save_offsite_settlement(p_request uuid,p_mode text,p_minutes jsonb,p_days numeric,p_expires date,p_note text) returns void language plpgsql security definer set search_path='' as $$begin if not app.basic_work_allowed('operations') then raise exception 'not operations';end if;if not exists(select 1 from public.offsite_settlements where request_id=p_request) then insert into public.offsite_settlements(request_id,mode,minutes_by_date) values(p_request,p_mode,p_minutes);end if;end$$;
    create function public.list_my_home_work_notifications() returns jsonb language sql stable security invoker set search_path='' as $$select '[{"event_key":"old-event","entity_id":"old","read_at":"2026-09-01","event_type":"result"}]'::jsonb$$;
    create function public.read_my_home_work_notification(p_key text) returns void language plpgsql security definer set search_path='' as $$begin if not exists(select 1 from jsonb_array_elements(public.list_my_home_work_notifications()) e where e->>'event_key'=p_key) then raise exception '읽음 권한 없음' using errcode='42501';end if;insert into public.my_home_notification_reads values(auth.uid(),p_key,clock_timestamp()) on conflict do nothing;end$$;
    insert into public.companies values('${company}'),('${otherCompany}');
    insert into public.departments values('${dept}','디자인'),('${otherDept}','기타'),('${operationsDept}','운영지원');
    insert into public.profiles values('${staff}','${company}','${dept}','active','직원'),('${approver}','${company}','${dept}','active','승인자'),('${ops}','${company}','${operationsDept}','active','운영지원'),('${peer}','${company}','${otherDept}','active','무관한 직원'),('${foreign}','${otherCompany}','${dept}','active','다른 회사');
    insert into app.employee_roster values('${staff}',7);
    insert into app.test_approvers values('${approver}','${dept}');
    insert into app.leave_balance_calendar_years values(2026),(2027);
    insert into app.leave_balance_holidays values('2026-10-03','개천절'),('2026-10-09','한글날');
    insert into public.my_home_notification_reads values('${staff}','old-event','2026-09-01');
    insert into public.attendance_clock_ins(company_id,employee_id,work_date,clock_in,clock_out_at) values('${company}','${staff}','2026-10-10','09:00','2026-10-10T18:00+09');
    insert into public.company_leave_requests(company_id,employee_id,kind,status,from_date,to_date,start_time,end_time,offsite_continuous) values('${company}','${staff}','offsite','approved','2026-10-09','2026-10-12','09:00','03:00',true);
    alter table public.profiles enable row level security;create policy own_profile on public.profiles for select to authenticated using(id=auth.uid());
    alter table public.attendance_clock_ins enable row level security;create policy own_clock on public.attendance_clock_ins for select to authenticated using(employee_id=auth.uid());
    alter table public.company_leave_requests enable row level security;create policy own_request on public.company_leave_requests for select to authenticated using(employee_id=auth.uid());
    alter table public.my_home_notification_reads enable row level security;create policy own_read on public.my_home_notification_reads for select to authenticated using(reader_id=auth.uid());
    grant select on public.profiles,public.attendance_clock_ins,public.company_leave_requests,public.my_home_notification_reads to authenticated;
    revoke all on function app.save_employee_extra_leave(uuid,uuid,numeric,date,text,integer,boolean) from public,anon,authenticated;
  `)
  const before = await oldSnapshot()
  await db.exec(await readFile('supabase/migrations/20261104081247_holiday_work_settlement.sql', 'utf8'))
  assert.deepEqual(await oldSnapshot(), before, 'migration preserves original rows, reads, policies and table grants')
  assert.equal(Number(await value('select count(*) from app.holiday_work_events')), 0, 'no retrospective notifications')
  assert.equal(Number(await value('select count(*) from app.holiday_work_policy')), 0, 'no invented agreement')
  assert.deepEqual(await value("select app.holiday_work_amount('[{\"start\":540,\"end\":1020}]','rest')"), { minutes:480,night:0,units:1440 })
  assert.deepEqual(await value("select app.holiday_work_amount('[{\"start\":540,\"end\":1140}]','holiday')"), { minutes:600,night:0,units:1920 })
  assert.equal((await value("select app.holiday_work_amount('[{\"start\":0,\"end\":60},{\"start\":1320,\"end\":1440}]','holiday')")).units, 720)
  assert.equal((await value("select app.holiday_work_amount('[{\"start\":540,\"end\":541}]','rest')")).units, 3)
  await assert.rejects(() => value("select app.holiday_work_amount('[{\"start\":540,\"end\":600},{\"start\":599,\"end\":660}]','holiday')"), /중복/)
  await as(staff)
  assert.equal((await list()).rows.length, 3, 'continuous offsite and office clock merge by employee/date')
  assert.equal((await list()).rows.find(r => r.date==='2026-10-10').source.offsites.length, 1)
  await assert.rejects(() => list('operations'), /운영지원/)
  await assert.rejects(() => list('mine','2028-01-01'), /공휴일/)
  await assert.rejects(() => call('submit',{date:'2026-10-12',location:'office',note:'normal',version:0,intervals:[{start:540,end:600}]}), /주말/)
  const submit = async (date,version=0,intervals=[{start:540,end:660}],extra={}) => (await call('submit',{date,location:'office',note:'업무 완료',version,intervals,...extra})).id
  const id = await submit('2026-10-10')
  await assert.rejects(() => submit('2026-10-10'), /이미/)
  await as(ops)
  await assert.rejects(() => call('review',{id,version:1,decision:'approve'}), /승인자/)
  await assert.rejects(() => call('settle',{id:crypto.randomUUID(),ids:[id],versions:{[id]:1},mode:'cash',rate:10000,month:'2026-10-01',note:'확정'}), /확인 상태/)
  await as(peer);assert.equal((await list('review')).rows.length,0);assert.equal((await list()).rows.length,0)
  await assert.rejects(() => call('review',{id,version:1,decision:'approve'}), /승인자/)
  await as(foreign);assert.equal((await list('review')).rows.length,0)
  await assert.rejects(() => call('review',{id,version:1,decision:'approve'}), /승인자/)
  await as(approver)
  assert.equal((await list('review')).rows.find(r=>r.id===id).canReview,true)
  const invitation=(await notices()).find(n=>n.entity_id===id && n.event_type==='holiday-submitted')
  await db.query('select public.read_my_home_work_notification($1)',[invitation.event_key])
  assert.equal((await notices()).find(n=>n.event_key===invitation.event_key).action_needed,true,'read is not approval')
  await assert.rejects(()=>db.query("select public.read_my_home_work_notification('holiday:fake')"),/권한/)
  await call('review',{id,version:1,decision:'return',note:'휴게시간 확인'})
  await as(staff)
  assert.equal((await notices()).find(n=>n.event_type==='holiday-returned').action_needed,true)
  await submit('2026-10-10',2)
  await as(approver)
  assert.equal((await notices()).find(n=>n.event_key===invitation.event_key).current,false,'old report stays historical')
  assert.equal((await notices()).filter(n=>n.event_type==='holiday-submitted' && !n.read_at && n.action_needed).length,1,'new version unread')
  await assert.rejects(()=>call('review',{id,version:1,decision:'approve'}),/상태/)
  await call('review',{id,version:3,decision:'approve',note:'실근무 확인'})
  await as(ops)
  let row=(await list('operations')).rows.find(r=>r.id===id)
  assert.equal(row.actualMinutes,120);assert.equal(row.creditUnits,360)
  const leave={id:crypto.randomUUID(),ids:[id],versions:{[id]:row.version},mode:'leave',days:0.25,expires:'2027-01-31',note:'보상휴가'}
  await assert.rejects(()=>call('settle',leave),/서면합의/)
  await assert.rejects(()=>call('policy',{ref:'아직 미체결',date:'2026-10-01'}),/실제 체결/)
  await call('policy',{ref:'격리 검증용 체결 문서',date:'2026-10-01',confirmed:true})
  await call('settle',leave);await call('settle',leave)
  row=(await list('operations')).rows.find(r=>r.id===id)
  assert.equal(row.remainingUnits,120,'fractional/partial compensation stays in time ledger')
  await db.exec('reset role');assert.equal(Number(await value('select count(*) from app.employee_extra_leave')),1,'idempotent credit');assert.equal(Number(await value('select remaining_leave from app.employee_roster')),7,'annual baseline unchanged')
  await assert.rejects(()=>db.exec('update app.employee_extra_leave set days=1'),/보존/)
  await as(ops)
  const cash={id:crypto.randomUUID(),ids:[id],versions:{[id]:row.version},mode:'cash',rate:10000,month:'2026-10-01',note:'잔여 수당 확정'}
  await call('settle',cash);await call('settle',cash)
  row=(await list('operations')).rows.find(r=>r.id===id)
  assert.equal(row.remainingUnits,0);assert.equal(row.settlements.find(s=>s.mode==='cash').amountWon,10000)
  assert.equal(row.settlements.find(s=>s.mode==='cash').paidOn,null,'cash booking is not payment')
  await assert.rejects(()=>call('paid',{id:cash.id,version:1,date:'2026-10-31'}),/실제 지급/)
  await call('paid',{id:cash.id,version:1,date:'2026-10-31',confirmed:true});await call('paid',{id:cash.id,version:1,date:'2026-10-31',confirmed:true})
  assert.equal((await list('operations')).rows.find(r=>r.id===id).settlements.find(s=>s.mode==='cash').paidOn,'2026-10-31')
  await as(approver)
  assert.equal((await list('review')).rows.find(r=>r.id===id).settlements.find(s=>s.mode==='cash').amountWon,null,'approver has no payroll amount disclosure')
  assert.equal((await list('review')).rows.find(r=>r.id===id).settlements.find(s=>s.mode==='cash').note,'','payroll notes are also private')
  await db.exec('reset role')
  const req=await value('select id from public.company_leave_requests limit 1')
  await assert.rejects(()=>db.query("insert into public.offsite_settlements(request_id,mode,minutes_by_date) values($1,'overtime',$2)",[req,{'2026-10-10':120}]),/주말/)
  await assert.rejects(()=>db.query("insert into public.offsite_settlements(request_id,mode,minutes_by_date) values($1,'overtime',$2)",[req,{'2026-10-12':120}]),/건 전체/)
  await as(ops);await call('offsite-settle',{requestId:req,mode:'overtime',minutes:{'2026-10-12':120},days:null,expires:null,note:'건 전체 화면의 평일 기록'})
  await db.exec('reset role')
  await assert.rejects(()=>db.query("insert into public.overtime_actual_reports(request_id,start_at,end_at) values($1,'2026-10-10T22:00+09','2026-10-11T02:00+09')",[req]),/주말/)
  await assert.rejects(()=>db.query("update public.company_leave_requests set status='cancelled' where id=$1",[req]),/원본/)
  // A changed reference cannot silently be approved, and returning/resubmitting
  // creates a new version. Different months may fund one compensation grant.
  await as(staff);const second=await submit('2026-10-11',0,[{start:540,end:621}])
  await db.exec('reset role');await db.query("update public.company_leave_requests set start_time='10:00' where id=$1",[req]).then(()=>assert.fail('approved source must stay protected'),error=>assert.match(error.message,/원본/))
  await db.query("insert into public.attendance_clock_ins(company_id,employee_id,work_date,clock_in) values($1,$2,'2026-10-11','10:00')",[company,staff])
  await as(approver);await assert.rejects(()=>call('review',{id:second,version:1,decision:'approve'}),/근거 기록/)
  await call('review',{id:second,version:1,decision:'return',note:'출퇴근 참고 기록이 변경됨'})
  await as(staff);await submit('2026-10-11',2,[{start:540,end:621}])
  await as(approver);await call('review',{id:second,version:3,decision:'approve',note:'확인'})
  await as(staff);const november=await submit('2026-11-01',0,[{start:540,end:620}])
  await as(approver);await call('review',{id:november,version:1,decision:'approve',note:'확인'})
  await as(ops);await call('settle',{id:crypto.randomUUID(),ids:[second,november],versions:{[second]:4,[november]:2},mode:'leave',days:0.5,expires:'2027-01-31',note:'월을 합쳐 반차, 잔여 90초 보관'})
  const octoberLeft=(await list('operations')).rows.find(r=>r.id===second).remainingUnits, novemberLeft=(await list('operations','2026-11-01')).rows.find(r=>r.id===november).remainingUnits
  assert.equal(octoberLeft+novemberLeft,3,'90-second credit stays exact after cross-month pooling')
  await assert.rejects(()=>call('settle',{...cash,note:'동일 정산 번호 다른 입력'}),/정산 번호/)
  await as(approver);const own=await submit('2026-10-17');await assert.rejects(()=>call('review',{id:own,version:1,decision:'approve'}),/승인자/)
  await as(staff);const queue=await submit('2026-10-18')
  await db.exec('reset role');await db.exec('delete from app.test_approvers')
  await as(approver);assert.equal((await list('review')).rows.length,0,'revoked approver cannot retain queue')
  assert.equal((await notices()).some(n=>n.entity_id===queue),false,'revoked approver cannot read notifications')
  await assert.rejects(()=>call('review',{id:queue,version:1,decision:'approve'}),/승인자/)
  await as(staff);assert.equal((await notices()).some(n=>n.event_type==='holiday-paid'),true)
  await assert.rejects(()=>db.exec('select * from app.holiday_work_days'),/permission denied/)
  await assert.rejects(()=>db.exec('delete from public.holiday_work_signals'),/permission denied/)
  await as(peer);assert.equal(Number(await value('select count(*) from public.holiday_work_signals')),0,'signals respect existing department boundaries')
  await db.exec('reset role;set role anon')
  await assert.rejects(()=>call('list',{month:'2026-10-01',scope:'mine'}),/permission denied/)
  await assert.rejects(()=>db.exec('select app.holiday_work_notifications()'),/permission denied/)
  await db.exec('reset role')
  assert.equal(Number(await value('select remaining_leave from app.employee_roster')),7)
  assert.equal(Number(await value("select count(*) from public.my_home_notification_reads where event_key='old-event'")),1)
  const beforeConfirmation = await oldSnapshot()
  const staffSession = crypto.randomUUID()
  await db.exec(`alter table public.profiles add column job_grade text;
    update public.profiles set job_grade='사원' where id='${staff}';
    create table auth.sessions(id uuid,user_id uuid);
    create table auth.mfa_amr_claims(session_id uuid,authentication_method text);
    create function auth.jwt() returns jsonb language sql stable as $$select jsonb_build_object('session_id',nullif(current_setting('request.jwt.claim.session_id',true),''))$$;
    insert into auth.sessions values('${staffSession}','${staff}');
    insert into auth.mfa_amr_claims values('${staffSession}','oauth');
    create schema storage;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit integer,allowed_mime_types text[]);
    create table storage.objects(bucket_id text,name text,metadata jsonb,primary key(bucket_id,name));
    alter table storage.objects enable row level security;
    grant usage on schema storage to authenticated;
    grant insert,select on storage.objects to authenticated;
    insert into app.test_approvers values('${approver}','${dept}');`)
  const originalRows = await oldSnapshot()
  const ledger = () => value(`select jsonb_build_object(
    'days',(select jsonb_agg(d order by id) from app.holiday_work_days d),
    'settlements',(select jsonb_agg(to_jsonb(s)-'confirmation_id'-'overtime_minutes' order by id) from app.holiday_work_settlements s),
    'events',(select jsonb_agg(e order by event_key) from app.holiday_work_events e))`)
  const originalLedger = await ledger()
  await db.exec(await readFile('supabase/migrations/20261125033732_holiday_work_compensation_confirmation.sql', 'utf8'))
  assert.deepEqual(await oldSnapshot(), originalRows)
  assert.deepEqual(await ledger(), originalLedger, 'migration does not reopen or rewrite prior records')
  assert.equal(await value("select public from storage.buckets where id='holiday-work-confirmations'"),false)
  assert.equal((await value("select count(*)::int from app.holiday_work_confirmations")),0)
  assert.equal(beforeConfirmation.clocks.length,originalRows.clocks.length)

  await as(staff)
  const confirmationWork = await submit('2026-10-25',0,[{start:540,end:660}])
  await as(approver)
  await call('review',{id:confirmationWork,version:1,decision:'approve',note:'확인'})
  await assert.rejects(() => call('confirmation-request',{workId:confirmationWork,version:2}), /권한/)
  await as(ops)
  const request = {workId:confirmationWork,version:2,allowLeave:false}
  const confirmationId = (await call('confirmation-request',request)).id
  assert.equal((await call('confirmation-request',request)).id,confirmationId,'repeat sends one notification')
  const current = (await list('operations')).rows.find(r=>r.id===confirmationWork).confirmation
  assert.equal(current.work.name,'직원')
  assert.equal(current.work.department,'디자인')
  assert.equal(current.work.grade,'사원')
  assert.equal(current.work.actualMinutes,120)
  assert.equal(current.work.creditUnits,360)
  const response = {workId:confirmationWork,confirmationId}
  const confirmedCash={id:crypto.randomUUID(),ids:[confirmationWork],versions:{[confirmationWork]:2},mode:'cash',rate:10000,month:'2026-10-01',note:'확인서 기준'}
  await assert.rejects(() => call('settle',confirmedCash), /서명본/)
  await as(peer)
  await assert.rejects(() => call('confirmation-respond',{...response,choice:'cash'}), /권한/)
  await as(foreign)
  assert.equal((await notices()).some(n=>n.entity_id===confirmationWork),false)
  await assert.rejects(() => call('confirmation-file',{...response,path:'other',verified:true}), /권한/)
  await as(staff)
  const requested = (await notices()).find(n=>n.entity_id===confirmationWork && n.event_type==='holiday-confirmation-request')
  await db.query('select public.read_my_home_work_notification($1)',[requested.event_key])
  assert.equal((await notices()).find(n=>n.event_key===requested.event_key).action_needed,true)
  await assert.rejects(() => call('confirmation-respond',{...response,choice:'cash'}), /직접 로그인/)
  await db.query("select set_config('request.jwt.claim.session_id',$1,false)",[staffSession])
  await assert.rejects(() => call('confirmation-respond',{...response,choice:'leave'}), /서면합의/)
  await call('confirmation-respond',{...response,choice:'cash'})
  await call('confirmation-respond',{...response,choice:'cash'})
  assert.equal((await notices()).find(n=>n.event_key===requested.event_key).action_needed,false)
  const bucket='holiday-work-confirmations'
  const signedPath=`${company}/${confirmationId}/${crypto.randomUUID()}.pdf`
  const putFile = (path,metadata) => db.query('insert into storage.objects values($1,$2,$3)',[bucket,path,metadata])
  await assert.rejects(() => putFile(signedPath,{size:512,mimetype:'application/pdf'}), /row-level security/)
  await as(ops)
  const submitted=(await notices()).filter(n=>n.entity_id===confirmationWork && n.event_type==='holiday-confirmation-submitted')
  assert.equal(submitted.length,1)
  assert.equal(submitted[0].action_needed,true)
  await assert.rejects(() => call('settle',confirmedCash), /서명본/)
  await assert.rejects(() => call('confirmation-file',{...response,path:signedPath,verified:true}), /업로드/)
  await assert.rejects(() => putFile(`${otherCompany}/${confirmationId}/${crypto.randomUUID()}.pdf`,{size:512,mimetype:'application/pdf'}), /row-level security/)
  const badMime=`${company}/${confirmationId}/${crypto.randomUUID()}.pdf`
  await putFile(badMime,{size:512,mimetype:'image/jpeg'})
  await assert.rejects(() => call('confirmation-file',{...response,path:badMime,verified:true}), /업로드/)
  await putFile(signedPath,{size:512,mimetype:'application/pdf'})
  await call('confirmation-file',{...response,path:signedPath,verified:true})
  await call('confirmation-file',{...response,path:signedPath,verified:true})
  await assert.rejects(() => call('settle',{...confirmedCash,mode:'leave',days:0.25,expires:'2027-12-31'}), /서명본/)
  await call('settle',confirmedCash)
  await call('settle',confirmedCash)
  const settledWork=(await list('operations')).rows.find(r=>r.id===confirmationWork)
  assert.equal(settledWork.remainingUnits,0)
  assert.equal(settledWork.settlements.length,1)
  assert.equal(settledWork.confirmation.signedPath,signedPath)
  assert.equal((await notices()).find(n=>n.event_key===submitted[0].event_key).action_needed,false)
  assert.equal(await value("select count(*)::int from storage.objects"),1,'only linked files are visible')
  await as(staff)
  assert.equal(await value("select count(*)::int from storage.objects"),0,'employee does not have signed-file storage access')
  assert.equal((await list()).rows.find(r=>r.id===confirmationWork).confirmation.signedPath,null)
  await assert.rejects(() => db.exec('select * from app.holiday_work_confirmations'), /permission denied/)

  const revisedWork=await submit('2026-10-24')
  await as(approver);await call('review',{id:revisedWork,version:1,decision:'approve'})
  await as(ops)
  const firstId=(await call('confirmation-request',{workId:revisedWork,version:2,allowLeave:true})).id
  await as(staff)
  await call('confirmation-respond',{workId:revisedWork,confirmationId:firstId,choice:'correction',reason:'실제 시간 정정'})
  assert.equal((await list()).rows.find(r=>r.id===revisedWork).state,'returned')
  await submit('2026-10-24',3,[{start:540,end:720}])
  await as(approver);await call('review',{id:revisedWork,version:4,decision:'approve'})
  await as(ops)
  const secondId=(await call('confirmation-request',{workId:revisedWork,version:5,allowLeave:true})).id
  assert.notEqual(secondId,firstId)
  await as(staff)
  await assert.rejects(() => call('confirmation-respond',{workId:revisedWork,confirmationId:firstId,choice:'leave'}), /변경/)
  await call('confirmation-respond',{workId:revisedWork,confirmationId:secondId,choice:'leave'})
  await as(ops)
  const leavePath=`${company}/${secondId}/${crypto.randomUUID()}.pdf`
  await putFile(leavePath,{size:512,mimetype:'application/pdf'})
  await call('confirmation-file',{workId:revisedWork,confirmationId:secondId,path:leavePath,verified:true})
  await call('settle',{id:crypto.randomUUID(),ids:[revisedWork],versions:{[revisedWork]:5},mode:'leave',days:0.5,expires:'2027-12-31',note:'직원 선택 확인'})
  assert.equal((await list('operations')).rows.find(r=>r.id===revisedWork).remainingUnits,60)

  await as(staff)
  const offlineWork = await submit('2026-10-31',0,[{start:540,end:620}])
  const newWork = await submit('2026-10-03',0,[{start:540,end:620}])
  await as(approver)
  await call('review',{id:offlineWork,version:1,decision:'approve'})
  await call('review',{id:newWork,version:1,decision:'approve'})
  await as(ops)
  const offlineRequest = {workId:offlineWork,version:2}
  const offlineId = (await call('confirmation-request',offlineRequest)).id
  await db.exec('reset role')
  await db.exec('delete from app.holiday_work_policy')
  const confirmations = () => value("select jsonb_agg(to_jsonb(c)-'offline_leave_authorized_by'-'offline_leave_authorized_at' order by c.id) from app.holiday_work_confirmations c")
  const beforeOffline = {ledger:await ledger(), confirmations:await confirmations(), original:await oldSnapshot()}
  await db.exec(await readFile('supabase/migrations/20261125063357_holiday_work_offline_compensation.sql','utf8'))
  assert.deepEqual({ledger:await ledger(),confirmations:await confirmations(),original:await oldSnapshot()},beforeOffline)
  await as(staff)
  const offlineResponse = {workId:offlineWork,confirmationId:offlineId}
  const changeRange = {...offlineRequest,confirmationId:offlineId,leaveAuthorized:true}
  const leavePayment = {id:crypto.randomUUID(),ids:[offlineWork],versions:{[offlineWork]:2},mode:'leave',days:0.25,expires:'2027-12-31',note:'오프라인 적용 확인'}
  await assert.rejects(()=>call('confirmation-request',changeRange),/권한/)
  await assert.rejects(()=>call('confirmation-respond',{...offlineResponse,choice:'leave',leaveAuthorized:true}),/선택할 수 없습니다/)
  await as(ops)
  assert.equal((await list('operations')).offlineCompensation,true)
  await assert.rejects(()=>call('settle',leavePayment),/허용된 확인서/)
  await assert.rejects(()=>call('confirmation-request',{...offlineRequest,leaveAuthorized:true}),/이미 보낸/)
  await assert.rejects(()=>call('confirmation-request',{...changeRange,confirmationId:crypto.randomUUID()}),/변경/)
  assert.equal((await call('confirmation-request',changeRange)).id,offlineId)
  assert.equal((await call('confirmation-request',changeRange)).id,offlineId)
  assert.equal((await call('confirmation-request',{workId:newWork,version:2,leaveAuthorized:true})).id.length,36)
  await assert.rejects(()=>call('settle',leavePayment),/서명본/)
  await as(staff)
  const offlineList = await list()
  assert.equal(offlineList.rows.find(r=>r.id===offlineWork).confirmation.allowLeave,true)
  assert.equal(offlineList.rows.find(r=>r.id===newWork).confirmation.allowLeave,true)
  assert.equal((await notices()).filter(n=>n.entity_id===offlineWork && n.event_type==='holiday-confirmation-request').length,1)
  await call('confirmation-respond',{...offlineResponse,choice:'leave'})
  await as(ops)
  await assert.rejects(()=>call('settle',leavePayment),/서명본/)
  const offlinePath = `${company}/${offlineId}/${crypto.randomUUID()}.pdf`
  await putFile(offlinePath,{size:512,mimetype:'application/pdf'})
  await call('confirmation-file',{...offlineResponse,path:offlinePath,verified:true})
  await call('settle',leavePayment)
  await call('settle',leavePayment)
  const offlineSettled = (await list('operations')).rows.find(r=>r.id===offlineWork)
  assert.equal(offlineSettled.remainingUnits,0)
  assert.equal(offlineSettled.settlements.length,1)
  await db.exec('reset role')
  assert.equal(await value('select count(*)::int from app.holiday_work_policy'),0)
  assert.equal(await value('select offline_leave_authorized_by from app.holiday_work_confirmations where id=$1',[offlineId]),ops)
  await as(staff)
  const hoursWork = await submit('2026-10-04')
  const daysWork = await submit('2026-10-17')
  await as(approver)
  for (const id of [hoursWork, daysWork]) await call('review', { id, version: 1, decision: 'approve' })
  await as(ops)
  const hoursConfirmation = (await call('confirmation-request', { workId: hoursWork, version: 2 })).id
  const daysConfirmation = (await call('confirmation-request', { workId: daysWork, version: 2 })).id
  await db.exec('reset role')
  const beforeConfirmed = { ledger: await ledger(), confirmations: await confirmations(), original: await oldSnapshot() }
  await db.exec(await readFile('supabase/migrations/20261125075906_holiday_work_confirmed_compensation.sql','utf8'))
  assert.deepEqual({ ledger: await ledger(), confirmations: await confirmations(), original: await oldSnapshot() }, beforeConfirmed)

  const hoursDecision = { id: crypto.randomUUID(), workId: hoursWork, version: 2, confirmationId: hoursConfirmation, verified: true, minutes: 135 }
  const daysDecision = { id: crypto.randomUUID(), workId: daysWork, version: 2, confirmationId: daysConfirmation, verified: true, days: 1, expires: '2027-12-31' }
  const credits = (scope = 'mine', month = '2026-10-01') => call('overtime-credits', { scope, month })
  await as(ops)
  assert.equal((await list('operations')).confirmedSettlement, true)
  await assert.rejects(() => call('settle-confirmed', hoursDecision), /이미 처리|변경/)
  await as(staff)
  assert.equal((await list()).rows.find(r => r.id === daysWork).confirmation.allowLeave, true, 'previous cash-only requests immediately show both choices')
  await call('confirmation-respond', { workId: hoursWork, confirmationId: hoursConfirmation, choice: 'cash' })
  await call('confirmation-respond', { workId: daysWork, confirmationId: daysConfirmation, choice: 'leave' })
  await assert.rejects(() => call('settle-confirmed', hoursDecision), /권한/)
  await assert.rejects(() => credits('operations'), /권한/)
  await as(ops)
  await assert.rejects(() => call('settle-confirmed', { ...hoursDecision, verified: false }), /확인해/)
  await assert.rejects(() => call('settle-confirmed', { ...hoursDecision, version: 1 }), /변경/)
  assert.equal((await call('settle-confirmed', hoursDecision)).id, hoursDecision.id)
  assert.equal((await call('settle-confirmed', hoursDecision)).id, hoursDecision.id)
  await assert.rejects(() => call('settle-confirmed', { ...hoursDecision, id: crypto.randomUUID(), version: 3 }), /이미 처리|변경/)
  assert.equal((await call('settle-confirmed', daysDecision)).id, daysDecision.id)
  assert.equal((await call('settle-confirmed', daysDecision)).id, daysDecision.id)
  const processed = (await list('operations')).rows.filter(r => [hoursWork,daysWork].includes(r.id))
  assert.ok(processed.every(r => r.remainingUnits === 0 && r.settlements.length === 1 && r.confirmation.signedPath === null))
  assert.equal(processed.find(r => r.id === hoursWork).actualMinutes, 120, 'original reported time preserved')
  assert.equal(processed.find(r => r.id === hoursWork).settlements[0].overtimeMinutes, 135)
  assert.equal(processed.find(r => r.id === daysWork).settlements[0].days, 1)
  assert.equal((await credits('operations')).length, 1)
  assert.ok((await notices()).filter(n => [hoursWork,daysWork].includes(n.entity_id) && n.event_type === 'holiday-confirmation-submitted').every(n => !n.action_needed))
  await as(staff)
  assert.deepEqual((await credits()).map(({ employeeId, date, minutes }) => [employeeId, date, minutes]), [[staff, '2026-10-04', 135]])
  assert.deepEqual(await credits('mine', '2026-11-01'), [])
  await as(peer)
  assert.deepEqual(await credits(), [])
  await as(foreign)
  assert.deepEqual(await credits(), [])
  await as(ops)
  await assert.rejects(() => value('select app.holiday_work_settle_confirmed($1)', [daysDecision]), /permission denied/)
  await db.exec('reset role')
  assert.equal(await value('select count(*)::int from app.employee_extra_leave where note=$1', ['휴일근무 보상휴가 · 2026-10-17']), 1)
  assert.equal(await value('select count(*)::int from app.holiday_work_policy'),0)
  assert.deepEqual(await oldSnapshot(), beforeConfirmed.original)
  await verifyNotificationReadCost()
  console.log('holiday-work isolated DB: legacy records, both choices, unsigned settlement, leave ledger, overtime credits, retries, and access passed')
} catch (error) { console.error('holiday-work DB verification failed:', error.message, error.code, error.where ?? '', error.position ?? ''); process.exitCode=1 } finally { await db.close() }

// Exercise the public reader against the same accumulated work, versions, and
// reads on each side of the migration. All counters are local to this transaction.
async function verifyNotificationReadCost() {
  await db.exec("reset role; begin; set local track_functions='all'")
  async function calls() {
    return Number(await value(`select coalesce(sum(calls),0) from pg_stat_xact_user_functions
      where schemaname='app' and funcname in ('holiday_work_can_view','holiday_work_ops','holiday_work_review')`))
  }
  async function measure(actor) {
    await as(actor)
    const before = await calls()
    const rows = await notices()
    const checks = (await calls()) - before
    const times = []
    for (let i = 0; i < 11; i++) {
      const plan = await value('explain (analyze,format json,timing off) select public.list_my_home_work_notifications()')
      if (i > 0) times.push(plan[0]['Execution Time'])
    }
    const medianMs = times.toSorted((a,b) => a-b)[Math.floor(times.length/2)]
    return { rows, checks, medianMs }
  }
  async function sample() {
    const metrics = {}
    for (const [role, id] of Object.entries({ staff, peer, approver, ops, foreign })) {
      metrics[role] = await measure(id)
    }
    return metrics
  }
  const before = await sample()
  await db.exec('reset role')
  await db.exec(await readFile('supabase/migrations/20261126063000_reuse_holiday_notice_audiences.sql','utf8'))
  const after = await sample()
  for (const role of Object.keys(before)) {
    assert.deepEqual(after[role].rows, before[role].rows, role + ' ordered events, pending actions and read versions')
  }
  assert.ok(after.staff.rows.filter(n => n.event_type?.startsWith('holiday-')).length > 5)
  assert.ok(after.staff.checks < before.staff.checks, 'ordinary employee with work history performs fewer actual permission checks')
  assert.ok(after.peer.checks < before.peer.checks, 'unrelated ordinary employee performs fewer actual permission checks')
  await verifyOperationsNoticeRecipients()
  await db.exec('reset role;delete from app.test_approvers')
  await as(approver)
  assert.ok(!(await notices()).some(n => n.tab === 'approvals'), 'access revocation applies at the next read')
  await db.exec('reset role;rollback')
  console.log('Holiday notification permission calls per fetch', Object.fromEntries(
    Object.keys(before).map(role=>[role,{
      before:before[role].checks, after:after[role].checks,
      beforeMedianMs:before[role].medianMs, afterMedianMs:after[role].medianMs,
    }])
  ))
}

async function verifyOperationsNoticeRecipients() {
  const developer = '10000000-0000-4000-8000-000000000006', admin = '10000000-0000-4000-8000-000000000007'
  const inactiveOps = '10000000-0000-4000-8000-000000000008', foreignOps = '10000000-0000-4000-8000-000000000009'
  await db.exec(`reset role;
    create or replace function app.can_edit_org_assignment() returns boolean language sql stable as $$
      select auth.uid() in ('${developer}','${admin}','${inactiveOps}','${foreignOps}')
    $$;
    insert into public.profiles values
      ('${developer}','${company}','${otherDept}','active','타부서 개발자'),
      ('${admin}','${company}','${otherDept}','active','타부서 관리자'),
      ('${inactiveOps}','${company}','${operationsDept}','inactive','비활성 운영지원'),
      ('${foreignOps}','${otherCompany}','${operationsDept}','active','타사 운영지원');
    with inserted as (
      insert into app.holiday_work_days(company_id,employee_id,work_date,location,reason)
      values ('${otherCompany}','${foreign}','2026-10-10','office','타사 근무'),
             ('${otherCompany}','${staff}','2026-10-10','office','이전 회사의 근무')
      returning id,employee_id
    )
    insert into app.holiday_work_events(event_key,work_id,kind,audience,report_version,body)
    select case when employee_id='${foreign}' then 'foreign-settle' else 'previous-company-settle' end,
      id,'settle','operations',0,'보상 정산 대기' from inserted;
  `)
  async function snapshot() {
    return value(`select jsonb_build_object(
      'events',(select jsonb_agg(e order by event_key) from app.holiday_work_events e),
      'reads',(select jsonb_agg(r order by reader_id,event_key) from public.my_home_notification_reads r),
      'days',(select jsonb_agg(d order by id) from app.holiday_work_days d),
      'confirmations',(select jsonb_agg(c order by id) from app.holiday_work_confirmations c),
      'settlements',(select jsonb_agg(s order by id) from app.holiday_work_settlements s),
      'allocations',(select jsonb_agg(a order by settlement_id,work_id) from app.holiday_work_allocations a))`)
  }
  async function functionContracts() {
    return value(`select jsonb_agg(case when p.proname='holiday_work_notifications' then to_jsonb(p)-'prosrc'
        else to_jsonb(p) end order by p.oid)
      from pg_proc p where p.oid in ('app.holiday_work_notifications()'::regprocedure,'app.holiday_work_ops()'::regprocedure,
        'app.holiday_work_review(uuid)'::regprocedure,'app.holiday_work_can_view(uuid)'::regprocedure,
        'public.list_my_home_work_notifications()'::regprocedure,'public.read_my_home_work_notification(text)'::regprocedure)`)
  }
  async function readActors() {
    const rows = {}
    for (const [role, actor] of Object.entries({ staff, approver, ops, developer, admin, inactiveOps, foreignOps })) {
      await as(actor)
      rows[role] = await notices()
    }
    await db.exec('reset role')
    return rows
  }
  async function assertDenied(read, message) {
    await db.exec('savepoint forbidden_read')
    try { await assert.rejects(read, message) }
    finally { await db.exec('rollback to savepoint forbidden_read; release savepoint forbidden_read') }
  }
  const before = await readActors()
  for (const role of ['ops','developer','admin']) {
    assert.ok(before[role].some(n => n.event_type==='holiday-confirmation-submitted' && n.tab==='holiday-work'))
    assert.ok(before[role].some(n => n.event_type==='holiday-settle' && n.tab==='holiday-work'))
  }
  assert.ok(before.ops.some(n => n.event_key==='previous-company-settle'), 'old work company exposed through the current employee company')
  assert.ok(before.staff.some(n => n.event_type==='holiday-confirmation-request' && n.tab==='my-attendance'))
  assert.ok(before.approver.some(n => n.event_type==='holiday-submitted' && n.tab==='approvals'))
  const data = await snapshot(), contracts = await functionContracts()
  const migration = await readFile('supabase/migrations/20261201131712_holiday_work_operations_notice_recipients.sql','utf8')
  await db.exec(migration)
  await db.exec(migration)
  assert.deepEqual(await snapshot(), data)
  assert.deepEqual(await functionContracts(), contracts, 'preserve function identity, ACL, owner, execution context and all other definitions')
  const after = await readActors()
  const nonOperations = rows => rows.filter(n => n.tab!=='holiday-work')
  for (const role of Object.keys(before)) assert.deepEqual(nonOperations(after[role]), nonOperations(before[role]), role+' retains non-operations events and reads')
  assert.deepEqual(after.ops, before.ops.filter(n => n.event_key!=='previous-company-settle'), 'same-company operations events remain unchanged')
  for (const role of ['developer','admin','inactiveOps']) assert.equal(after[role].some(n => n.tab==='holiday-work'), false, role+' has no operations notices')
  assert.deepEqual(after.foreignOps.filter(n => n.tab==='holiday-work').map(n => n.event_key), ['foreign-settle'])
  const event = after.ops.find(n => n.event_type==='holiday-confirmation-submitted')
  for (const id of [developer,admin]) {
    await as(id)
    const rows = (await list('operations')).rows
    assert.ok(rows.length > 0, 'existing operations work access still applies')
    await assertDenied(() => db.query('select public.read_my_home_work_notification($1)',[event.event_key]), /권한/)
  }
  await db.exec('reset role;set role anon')
  await assertDenied(() => db.exec('select app.holiday_work_notifications()'), /permission denied/)
  await db.exec('reset role')
  console.log('Holiday operations notice recipients: active department, company, legacy access and read records verified')
}
