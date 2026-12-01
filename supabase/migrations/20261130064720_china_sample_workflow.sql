begin;

create table public.china_sample_work_notices (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null,
  recipient_id uuid not null,
  draft_id uuid not null references public.product_drafts(id) on delete cascade,
  order_id text not null,
  kind text not null check (kind in ('sample','color')),
  audience text not null check (audience in ('manager','worker')),
  event text not null check (event in ('assignment_required','submitted','assigned','revised','reassignment_required','handoff','reassigned_away')),
  version uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  read_at timestamptz,
  resolved_at timestamptz,
  unique (recipient_id,draft_id,kind,order_id,event,version)
);
create index china_sample_notices_recipient on public.china_sample_work_notices(company_id,recipient_id,created_at desc,id);
create index china_sample_notices_open_round on public.china_sample_work_notices(draft_id,kind,order_id) where resolved_at is null;
alter table public.china_sample_work_notices enable row level security;
revoke all on public.china_sample_work_notices from public,anon,authenticated;
grant select on public.china_sample_work_notices to authenticated;
create policy china_sample_notices_self on public.china_sample_work_notices for select to authenticated
  using ((select auth.uid())=recipient_id and (select app.permission_company_id())=company_id);

create table app.china_sample_command_guard (
  draft_id uuid primary key,
  token uuid not null,
  transaction_id bigint not null,
  receipt_pack_id uuid
);
create table app.china_sample_pack_history (
  pack_id uuid primary key references app.sample_work_order_packs(id) on delete cascade
);
create table app.china_sample_legacy_file_history (
  id uuid primary key default gen_random_uuid(),
  draft_id uuid not null references public.product_drafts(id) on delete cascade,
  kind text not null check (kind in ('sample','color')),
  order_id text not null,
  file_version uuid not null,
  file_ref text not null,
  file_name text not null,
  published_at timestamptz not null,
  unique (draft_id,kind,order_id,file_version)
);
create table app.china_sample_manager_checks (
  draft_id uuid not null references public.product_drafts(id) on delete cascade,
  kind text not null,
  order_id text not null,
  file_version uuid not null,
  confirmed_at timestamptz not null,
  confirmed_by uuid not null,
  primary key(draft_id,kind,order_id,file_version)
);
alter table app.china_sample_command_guard enable row level security;
alter table app.china_sample_pack_history enable row level security;
alter table app.china_sample_legacy_file_history enable row level security;
alter table app.china_sample_manager_checks enable row level security;
revoke all on app.china_sample_command_guard,app.china_sample_pack_history,
  app.china_sample_legacy_file_history,app.china_sample_manager_checks from public,anon,authenticated;

create function app.china_sample_file_version(j jsonb) returns uuid
language sql immutable set search_path='' as $$
  select coalesce((j->>'chinaFileVersion')::uuid,md5(j->>'url')::uuid)
$$;

create function app.china_sample_manager_checked(p_draft uuid,k text,j jsonb) returns boolean
language sql stable set search_path='' as $$
  select exists(select from app.china_sample_manager_checks c where c.draft_id=p_draft
    and c.kind=k and c.order_id=j->>'id' and c.file_version=app.china_sample_file_version(j))
$$;

create function app.china_sample_guarded(p_draft uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select from app.china_sample_command_guard g where g.draft_id=p_draft
    and g.token::text=current_setting('app.china_sample_command',true) and g.transaction_id=txid_current())
$$;

create function app.china_sample_worker(p_company uuid,p_worker text) returns text
language sql stable security definer set search_path='' as $$
  select coalesce(p.display_name,'') from public.profiles p
  where p.id=(case when p_worker ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then p_worker::uuid end)
    and p.company_id=p_company and p.status='active' and app.work_department_matches(p.company_id,p.department_id,'china')
    and exists(select from public.china_work_assignees a where a.company_id=p_company and a.profile_id=p.id)
    and p.id not in ('d0000000-0000-4000-8000-000000000001','a5afdd00-4a61-44dc-a1a3-082fa8a1345d','56074867-fdc2-4ce5-8e97-cea431decc36')
$$;

create function app.china_sample_valid_worker(p_draft uuid,p_worker text) returns boolean
language plpgsql security definer set search_path='' set lock_timeout='3s' as $$
declare c uuid;
begin
  select d.company_id into c from public.product_drafts d where d.id=p_draft and app.draft_write_allowed(d.id)
    and d.specs->'chinaWorkAssignment'->>'assigneeId'=p_worker;
  if not found or app.china_sample_worker(c,p_worker) is null then return false; end if;
  perform 1 from public.profiles p where p.id=p_worker::uuid and p.company_id=c and p.status='active'
    and app.work_department_matches(p.company_id,p.department_id,'china') for share;
  if not found then return false; end if;
  perform app.lock_china_assignee_for_assignment(c,p_worker::uuid);
  return app.china_sample_worker(c,p_worker) is not null;
exception when serialization_failure then
  return false;
end
$$;

create function app.china_sample_array(d public.product_drafts,k text) returns jsonb
language sql immutable set search_path='' as $$
  select case when jsonb_typeof(a)='array' then a else '[]'::jsonb end
  from (select case when k='color' then d.specs->'colorSampleRounds' else d.sample_work_orders end a) s
$$;

create function app.china_sample_finished(j jsonb) returns boolean
language sql immutable set search_path='' as $$
  select coalesce(j->>'shipped'='true',false) or coalesce(j->>'passed'='true',false)
    or nullif(j->>'returnedAt','') is not null or nullif(j->>'receivedAt','') is not null
$$;

create function app.china_sample_sent(d public.product_drafts,k text,j jsonb) returns boolean
language sql immutable security definer set search_path='' as $$
  select nullif(j->>'id','') is not null and nullif(btrim(j->>'url'),'') is not null
    and app.sample_pack_china_destination(j->>'originCountry',d.origin_country)
    and (nullif(j->>'shippedAt','') is not null or (k='color' and nullif(d.specs->>'colorSampleRequestedAt','') is not null))
$$;

create function app.china_sample_assignment_matches(d public.product_drafts,k text,j jsonb) returns boolean
language sql stable set search_path='' as $$
  select coalesce(d.specs->'chinaWorkAssignment'->>'assigneeId'=j->>'assigneeId',false)
    and case when j ? 'chinaWorkflowVersion' then true
      when not pg_input_is_valid(times.assigned_at,'timestamptz') then false
      when times.sent_at is null then times.assigned_at is not null
      when not pg_input_is_valid(times.sent_at,'timestamptz') then false
      else coalesce(times.sent_at::timestamptz<=times.assigned_at::timestamptz,false) end
  from (select nullif(d.specs->'chinaWorkAssignment'->>'assignedAt','') assigned_at,
    coalesce(nullif(j->>'shippedAt',''),case when k='color' then nullif(d.specs->>'colorSampleRequestedAt','') end) sent_at) times
$$;

create function app.china_sample_is_initial_assignment(d public.product_drafts) returns boolean
language sql immutable set search_path='' as $$
  select d.specs->'chinaWorkAssignment'->>'assigneeId' is null
    and not coalesce(d.specs->'chinaWorkAssignment'->>'reassignmentRequired'='true',false)
$$;

create function app.china_sample_requires_initial_receipt(d public.product_drafts,j jsonb) returns boolean
language sql immutable set search_path='' as $$
  select app.china_sample_is_initial_assignment(d)
    and nullif(j->>'fileCheckedAt','') is null
$$;

-- Apply after the existing bundle publisher. The snapshot keys are controlled
-- by this trigger and the authenticated China work command only.
create function app.normalize_china_sample_work() returns trigger
language plpgsql set search_path='' as $$
declare k text; j jsonb; prev jsonb; result jsonb; old_list jsonb; current_list jsonb;
  assignee text; assignee_name text; next_version uuid; new_send boolean; revision_changed boolean;
  needs_reassignment boolean; is_publication boolean;
  trusted_keys text[] := array['assigneeId','assigneeName','fileCheckedAt','assigneeCheckedAt','chinaFileVersion','chinaFilePublishedAt','chinaWorkflowVersion','chinaWorkflowEvent'];
begin
  if new.company_id is distinct from 'e0000000-0000-4000-8000-000000000001'::uuid then return new; end if;
  if tg_op='UPDATE' and app.china_sample_guarded(new.id) then return new; end if;
  new.specs:=coalesce(new.specs,'{}'::jsonb)-'chinaWorkAssignment';
  if tg_op='UPDATE' and jsonb_typeof(old.specs->'chinaWorkAssignment')='object' then
    new.specs:=jsonb_set(new.specs,'{chinaWorkAssignment}',old.specs->'chinaWorkAssignment');
    assignee:=old.specs->'chinaWorkAssignment'->>'assigneeId';
    assignee_name:=old.specs->'chinaWorkAssignment'->>'assigneeName';
  end if;

  -- Detect a publication and clear invalid assignment only for submitted,
  -- still-open China rounds. Do not backfill historical notices.
  if assignee is not null then
    foreach k in array array['sample','color'] loop
      if exists(select from jsonb_array_elements(app.china_sample_array(new,k)) n(value)
        left join lateral (select value from jsonb_array_elements(app.china_sample_array(old,k))
          where value->>'id'=n.value->>'id' limit 1) p on true
        where app.china_sample_sent(new,k,n.value) and not app.china_sample_finished(p.value)
          and (not app.china_sample_sent(old,k,p.value) or p.value->>'url' is distinct from n.value->>'url')) then
        is_publication:=true;
        exit;
      end if;
    end loop;
  end if;
  needs_reassignment:=coalesce(is_publication,false) and not app.china_sample_valid_worker(new.id,assignee);
  if needs_reassignment then
    new.specs:=new.specs || jsonb_build_object('chinaWorkAssignment',
      jsonb_build_object('assigneeId',null,'assigneeName','','assignedAt',null,'reassignmentRequired',true));
    assignee:=null;
    assignee_name:=null;
  end if;

  foreach k in array array['sample','color'] loop
    old_list:=app.china_sample_array(old,k);
    current_list:=app.china_sample_array(new,k);
    if current_list is not distinct from old_list and not coalesce(needs_reassignment,false) then continue; end if;
    result:='[]';
    for j in select value from jsonb_array_elements(current_list) loop
      select value into prev from jsonb_array_elements(old_list) where value->>'id'=j->>'id' limit 1;
      new_send:=app.china_sample_sent(new,k,j) and not app.china_sample_sent(old,k,prev);
      revision_changed:=app.china_sample_sent(new,k,j) and app.china_sample_sent(old,k,prev)
        and j->>'url' is distinct from prev->>'url';
      j:=(j-trusted_keys-'managerConfirmedAt')||coalesce((select jsonb_object_agg(e.key,e.value)
        from jsonb_each(prev) e where e.key=any(trusted_keys)),'{}'::jsonb);
      if app.china_sample_finished(prev) then
        j:=j||coalesce((select jsonb_object_agg(e.key,e.value) from jsonb_each(prev) e
          where e.key in ('url','name')
            or (e.key in ('shipped','passed') and e.value='true'::jsonb)
            or (e.key in ('returnedAt','receivedAt','passedAt') and nullif(e.value #>> '{}','') is not null)),'{}'::jsonb);
        if app.china_sample_sent(old,k,prev) then
          j:=j||jsonb_build_object('originCountry',coalesce(nullif(prev->>'originCountry',''),old.origin_country,'중국'));
        end if;
      elsif (new_send or revision_changed or coalesce(needs_reassignment,false))
        and app.china_sample_sent(new,k,j) then
        next_version:=gen_random_uuid();
        j:=j||jsonb_build_object(
          'assigneeId',assignee,'assigneeName',coalesce(assignee_name,''),
          'fileCheckedAt',case when new_send or revision_changed then null else prev->>'fileCheckedAt' end,
          'assigneeCheckedAt',null,
          'chinaFileVersion',case when new_send or revision_changed then next_version else app.china_sample_file_version(prev) end,
          'chinaFilePublishedAt',case when new_send or revision_changed then clock_timestamp()::text else prev->>'chinaFilePublishedAt' end,
          'chinaWorkflowVersion',next_version,
          'chinaWorkflowEvent',case when needs_reassignment
              or new.specs->'chinaWorkAssignment'->>'reassignmentRequired'='true' then 'reassignment_required'
            when assignee is null then 'assignment_required' when revision_changed then 'revised' else 'submitted' end);
      end if;
      result:=result||jsonb_build_array(j);
    end loop;
    -- A planner save from an older view must not remove dispatched history.
    for prev in select value from jsonb_array_elements(old_list) where app.china_sample_finished(value) loop
      if app.china_sample_sent(old,k,prev) and not exists(select from jsonb_array_elements(result) x where x->>'id'=prev->>'id') then
        result:=result||jsonb_build_array(prev);
      end if;
    end loop;
    if k='sample' then new.sample_work_orders:=result;
    else new.specs:=jsonb_set(new.specs,'{colorSampleRounds}',result); end if;
  end loop;
  return new;
end
$$;
create trigger zzz_normalize_china_sample_work before insert or update of sample_work_orders,specs,origin_country
on public.product_drafts for each row execute function app.normalize_china_sample_work();

create function app.china_sample_notice_changes() returns trigger
language plpgsql security definer set search_path='' as $$
declare k text; j jsonb; prev jsonb; version uuid; evt text; worker uuid; former uuid;
  previous_notified uuid[]:='{}'; recipient uuid; previous_pack uuid; next_pack uuid;
  manager_evt text; worker_evt text; legacy_ref text; legacy_date text; worker_has_manager_revision boolean;
begin
  if new.company_id is distinct from 'e0000000-0000-4000-8000-000000000001'::uuid then return new; end if;
  if tg_op='UPDATE' and (new.sample_work_orders,new.specs->'colorSampleRounds',new.origin_country)
    is not distinct from (old.sample_work_orders,old.specs->'colorSampleRounds',old.origin_country) then return new; end if;
  foreach k in array array['sample','color'] loop
    update public.china_sample_work_notices n set resolved_at=clock_timestamp()
    where n.draft_id=new.id and n.kind=k and n.resolved_at is null and n.event<>'reassigned_away'
      and not exists(select from jsonb_array_elements(app.china_sample_array(new,k)) x
        where x->>'id'=n.order_id and app.china_sample_sent(new,k,x));
    for j in select value from jsonb_array_elements(app.china_sample_array(new,k)) loop
      if nullif(j->>'chinaWorkflowVersion','') is null then continue; end if;
      select value into prev from jsonb_array_elements(app.china_sample_array(old,k)) where value->>'id'=j->>'id' limit 1;
      if j->>'chinaWorkflowVersion' is distinct from prev->>'chinaWorkflowVersion' then
        version:=(j->>'chinaWorkflowVersion')::uuid;
        evt:=j->>'chinaWorkflowEvent';
        worker:=nullif(j->>'assigneeId','')::uuid;
        former:=nullif(prev->>'assigneeId','')::uuid;
        previous_pack:=app.sample_pack_id(prev->>'url');
        next_pack:=app.sample_pack_id(j->>'url');
        if previous_pack is not null and previous_pack is distinct from next_pack and app.china_sample_sent(old,k,prev) then
          insert into app.china_sample_pack_history(pack_id) values(previous_pack) on conflict do nothing;
        elsif previous_pack is null and prev->>'url' is distinct from j->>'url' and app.china_sample_sent(old,k,prev) then
          legacy_ref:=btrim(prev->>'url');
          legacy_date:=coalesce(nullif(prev->>'chinaFilePublishedAt',''),nullif(prev->>'shippedAt',''),
            case when k='color' then nullif(old.specs->>'colorSampleRequestedAt','') end);
          if legacy_ref !~ '[[:cntrl:]]' and (
            legacy_ref ~* '^https?://[^/?#@[:space:]]+([/?#]|$)'
            or legacy_ref ~* '^data:(application/[-+.a-z0-9]+|image/(png|jpeg|webp|gif)|text/(plain|csv));base64,[a-z0-9+/]+=*$'
          ) then
            insert into app.china_sample_legacy_file_history(draft_id,kind,order_id,file_version,file_ref,file_name,published_at)
            values(new.id,k,j->>'id',app.china_sample_file_version(prev),legacy_ref,
              coalesce(nullif(left(btrim(translate(regexp_replace(coalesce(prev->>'name',''),'[[:cntrl:]]','','g'),'/'||chr(92),'__')),205),''),'작업지시서'),
              case when pg_input_is_valid(legacy_date,'timestamptz') then legacy_date::timestamptz else old.updated_at end)
            on conflict (draft_id,kind,order_id,file_version) do nothing;
          end if;
        end if;
        update public.china_sample_work_notices n set resolved_at=clock_timestamp()
          where n.draft_id=new.id and n.kind=k and n.order_id=j->>'id' and n.resolved_at is null and n.event<>'reassigned_away'
            and not (n.audience='manager' and evt='handoff');
        manager_evt:=case when evt in ('assignment_required','reassignment_required','revised','submitted') then evt end;
        worker_has_manager_revision:=false;
        if manager_evt is not null then
          for recipient in select p.id from public.profiles p
            where p.company_id=new.company_id and p.status='active'
              and (
                app.is_china_work_contact(p.company_id,p.department_id,p.id)
                or (p.id in ('d0000000-0000-4000-8000-000000000001','a5afdd00-4a61-44dc-a1a3-082fa8a1345d','56074867-fdc2-4ce5-8e97-cea431decc36')
                  and not exists(select from public.profiles active
                    where active.company_id=new.company_id and active.status='active'
                      and app.is_china_work_contact(active.company_id,active.department_id,active.id)))
              )
          loop
            insert into public.china_sample_work_notices(company_id,recipient_id,draft_id,order_id,kind,audience,event,version)
              values(new.company_id,recipient,new.id,j->>'id',k,'manager',manager_evt,version) on conflict do nothing;
            if manager_evt='revised' and recipient=worker then
              worker_has_manager_revision:=true;
            end if;
          end loop;
        end if;
        worker_evt:=case when evt in ('handoff','assigned','revised') then evt when evt='submitted' then 'assigned' end;
        if worker is not null and worker_evt is not null and not worker_has_manager_revision then
          insert into public.china_sample_work_notices(company_id,recipient_id,draft_id,order_id,kind,audience,event,version)
            values(new.company_id,worker,new.id,j->>'id',k,'worker',worker_evt,version) on conflict do nothing;
        end if;
        if evt='handoff' and former is not null and former is distinct from worker
          and not former=any(previous_notified) and app.china_sample_worker(new.company_id,former::text) is not null then
          insert into public.china_sample_work_notices(company_id,recipient_id,draft_id,order_id,kind,audience,event,version)
            values(new.company_id,former,new.id,j->>'id',k,'worker','reassigned_away',version) on conflict do nothing;
          previous_notified:=array_append(previous_notified,former);
        end if;
      end if;
      if nullif(j->>'assigneeCheckedAt','') is not null then
        update public.china_sample_work_notices n set resolved_at=clock_timestamp() where
          n.draft_id=new.id and n.kind=k and n.order_id=j->>'id' and n.resolved_at is null
          and n.audience='worker' and n.event<>'reassigned_away' and n.recipient_id::text=j->>'assigneeId';
      end if;
    end loop;
  end loop;
  return new;
end
$$;
create trigger china_sample_notice_changes after insert or update of sample_work_orders,specs,origin_country
on public.product_drafts for each row execute function app.china_sample_notice_changes();

create or replace function app.china_assigned_rounds(d public.product_drafts)
returns table(kind text,item jsonb,closed boolean)
language sql stable set search_path='' as $$
  select r.kind,r.item,app.china_sample_finished(r.item) or d.status='confirmed'
  from (
    select k as kind,j as item from unnest(array['sample','color']) k
    cross join lateral jsonb_array_elements(app.china_sample_array(d,k)) j
  ) r
  where r.item->>'assigneeId'=auth.uid()::text and nullif(r.item->>'url','') is not null
    and (
      (r.item ? 'chinaWorkflowVersion' and app.china_sample_sent(d,r.kind,r.item)
        and (app.china_sample_finished(r.item) or (
          d.specs->'chinaWorkAssignment'->>'assigneeId'=auth.uid()::text
          and app.china_sample_worker(d.company_id,auth.uid()::text) is not null)))
      or (not (r.item ? 'chinaWorkflowVersion') and (
        (d.specs->'chinaWorkAssignment'->>'assigneeId'=auth.uid()::text
          and (app.sample_pack_china_destination(r.item->>'originCountry',d.origin_country)
            or app.china_sample_finished(r.item))
          and (app.china_sample_finished(r.item) or app.china_sample_worker(d.company_id,auth.uid()::text) is not null)
          and app.china_sample_assignment_matches(d,r.kind,r.item))
        or (d.specs->'chinaWorkAssignment'->>'assigneeId' is distinct from auth.uid()::text
          and app.china_sample_finished(r.item) and app.china_sample_sent(d,r.kind,r.item))
      ))
    )
$$;

create or replace function app.china_work_order(p_draft uuid,p_order text,p_kind text,p_action text,p_assignee uuid,p_revision timestamptz)
returns void language plpgsql security definer set search_path='' as $$
declare d public.product_drafts; screen_role text:=app.china_work_screen_role();
  k text; j jsonb; target_round jsonb; result jsonb; samples jsonb; specs_next jsonb;
  assignee_name text; pack uuid; event text; stamp timestamptz; trusted uuid; pending_count int:=0;
  prior_assignee text; needs_initial_receipt boolean; changing_assignment boolean; worker_action boolean;
begin
  if auth.uid() is null or coalesce(screen_role,'denied') not in ('manager','worker') then
    raise exception '중국팀 작업 권한이 없습니다.' using errcode='42501';
  end if;
  if p_action is null or p_action not in ('assign','handoff','check','ship','confirm')
    or (p_action<>'handoff' and coalesce(p_kind,'') not in ('sample','color')) then
    raise exception '지원하지 않는 지시서 작업입니다.' using errcode='22023';
  end if;
  select * into d from public.product_drafts where id=p_draft and company_id=app.permission_company_id() for update;
  if not found then raise exception '지시서를 볼 권한이 없습니다.' using errcode='42501'; end if;
  if p_action in ('assign','handoff','confirm') and screen_role<>'manager' then
    raise exception '현재 역할에서는 처리할 수 없습니다.' using errcode='42501';
  end if;
  if p_action<>'handoff' then
    select value into target_round from jsonb_array_elements(app.china_sample_array(d,p_kind)) where value->>'id'=p_order;
    worker_action:=screen_role='worker' or (p_action in ('check','ship')
      and app.china_sample_worker(d.company_id,auth.uid()::text) is not null
      and exists(select from app.china_assigned_rounds(d) r
        where r.kind=p_kind and r.item->>'id'=p_order and not r.closed));
    if target_round is null or nullif(target_round->>'url','') is null
      or (screen_role='manager' and not app.china_sample_sent(d,p_kind,target_round))
      or (p_action='ship' and not worker_action)
      or (worker_action and not exists(select from app.china_assigned_rounds(d) r
        where r.kind=p_kind and r.item->>'id'=p_order and (p_action='check' or not r.closed))) then
      raise exception '처리할 수 있는 작업지시서가 없습니다.' using errcode='42501';
    end if;
  end if;
  prior_assignee:=d.specs->'chinaWorkAssignment'->>'assigneeId';
  if p_action in ('assign','handoff') then
    if p_assignee is null then raise exception '중국팀 재직 작업자를 선택하세요.' using errcode='22023'; end if;
    perform 1 from public.profiles p where p.id=p_assignee and p.company_id=d.company_id and p.status='active'
      and app.work_department_matches(p.company_id,p.department_id,'china') for share;
    if not found then raise exception '중국팀 재직 작업자를 선택하세요.' using errcode='22023'; end if;
    perform app.lock_china_assignee_for_assignment(d.company_id,p_assignee);
    assignee_name:=app.china_sample_worker(d.company_id,p_assignee::text);
    if assignee_name is null then raise exception '중국팀 재직 작업자를 선택하세요.' using errcode='22023'; end if;
    if prior_assignee=p_assignee::text and not exists(
      select from unnest(array['sample','color']) kind cross join lateral jsonb_array_elements(app.china_sample_array(d,kind)) r
      where app.china_sample_sent(d,kind,r) and not app.china_sample_finished(r)
        and r->>'assigneeId' is distinct from p_assignee::text
    ) then return; end if;
    if (p_action='assign' and app.china_sample_finished(target_round)) or d.status='confirmed' then
      raise exception '이미 완료된 지시서는 배정할 수 없습니다.' using errcode='42501';
    end if;
  elsif p_action='confirm' then
    if nullif(target_round->>'assigneeId','') is null then
      raise exception '담당자 배정 후 확인할 수 있습니다.' using errcode='55000';
    end if;
    if app.china_sample_manager_checked(p_draft,p_kind,target_round) then return; end if;
  end if;
  if d.updated_at is distinct from p_revision then
    raise exception '다른 직원이 수정했습니다. 다시 조회해 주세요.' using errcode='40001';
  end if;
  if screen_role='manager' and worker_action then
    perform app.lock_china_assignee_for_assignment(d.company_id,auth.uid());
  end if;
  pack:=app.sample_pack_id(target_round->>'url');
  if p_action='check' and pack is not null and not exists(
    select from app.china_sample_command_guard g where g.draft_id=p_draft and g.receipt_pack_id=pack
      and g.token::text=current_setting('app.china_sample_command',true) and g.transaction_id=txid_current()
  ) then
    raise exception '최신 작업지시서 묶음에서 전체 받기를 먼저 해 주세요.' using errcode='55000';
  end if;
  if p_action='ship' and nullif(target_round->>'assigneeCheckedAt','') is null then
    raise exception '배정된 담당자가 최신 작업지시서를 받은 뒤 발송할 수 있습니다.' using errcode='55000';
  end if;
  stamp:=clock_timestamp();
  if p_action='confirm' then
    insert into app.china_sample_manager_checks values(p_draft,p_kind,p_order,
      app.china_sample_file_version(target_round),stamp,auth.uid()) on conflict do nothing;
    update public.china_sample_work_notices n set resolved_at=stamp
      where n.draft_id=p_draft and n.kind=p_kind and n.order_id=p_order and n.audience='manager'
        and n.resolved_at is null and n.event not in ('assignment_required','reassignment_required');
    perform set_config('app.china_workorder','on',true);
    update public.product_drafts set updated_at=stamp where id=p_draft;
    perform set_config('app.china_workorder','off',true);
    return;
  end if;
  samples:=app.china_sample_array(d,'sample');
  specs_next:=coalesce(d.specs,'{}');
  changing_assignment:=p_action in ('assign','handoff');
  if changing_assignment then
    needs_initial_receipt:=app.china_sample_is_initial_assignment(d);
    specs_next:=jsonb_set(specs_next,'{chinaWorkAssignment}',jsonb_build_object('assigneeId',p_assignee,'assigneeName',assignee_name,'assignedAt',stamp));
  end if;
  foreach k in array array['sample','color'] loop
    result:='[]';
    for j in select value from jsonb_array_elements(app.china_sample_array(d,k)) loop
      if changing_assignment and app.china_sample_sent(d,k,j) and not app.china_sample_finished(j)
        and (j->>'assigneeId' is distinct from p_assignee::text or not (j ? 'chinaWorkflowVersion')) then
        if app.china_sample_requires_initial_receipt(d,j) then
          raise exception '최초 배정 전 총괄이 작업지시서를 받아야 합니다.' using errcode='55000';
        end if;
        event:=case when app.china_sample_worker(d.company_id,j->>'assigneeId') is not null
            and j->>'assigneeId' is distinct from p_assignee::text then 'handoff'
          else 'assigned' end;
        j:=j||jsonb_build_object('assigneeId',p_assignee,'assigneeName',assignee_name,
          'assigneeCheckedAt',null,'chinaFileVersion',app.china_sample_file_version(j),
          'chinaWorkflowVersion',gen_random_uuid(),'chinaWorkflowEvent',event);
        if needs_initial_receipt and nullif(j->>'fileCheckedAt','') is not null then
          insert into app.china_sample_manager_checks values(p_draft,k,j->>'id',
            (j->>'chinaFileVersion')::uuid,stamp,auth.uid()) on conflict do nothing;
        end if;
        pending_count:=pending_count+1;
      elsif not changing_assignment and k=p_kind and j->>'id'=p_order then
        if p_action='check' then
          if worker_action then j:=j||jsonb_build_object('assigneeCheckedAt',coalesce(nullif(j->>'assigneeCheckedAt',''),stamp::text));
          else j:=j||jsonb_build_object('fileCheckedAt',coalesce(nullif(j->>'fileCheckedAt',''),stamp::text)); end if;
        elsif p_action='ship' then
          j:=j||jsonb_build_object('returnedAt',stamp);
        end if;
      end if;
      result:=result||jsonb_build_array(j);
    end loop;
    if k='sample' then samples:=result;
    elsif specs_next ? 'colorSampleRounds' or result<>'[]'::jsonb then
      specs_next:=jsonb_set(specs_next,'{colorSampleRounds}',result);
    end if;
  end loop;
  if changing_assignment and pending_count=0 and prior_assignee is null then
    raise exception '배정할 중국팀 작업지시서가 없습니다.' using errcode='22023';
  end if;
  if (samples,specs_next) is not distinct from (d.sample_work_orders,d.specs) then return; end if;
  trusted:=gen_random_uuid();
  insert into app.china_sample_command_guard(draft_id,token,transaction_id) values(p_draft,trusted,txid_current())
    on conflict(draft_id) do update set token=excluded.token,transaction_id=excluded.transaction_id,receipt_pack_id=null;
  perform set_config('app.china_sample_command',trusted::text,true);
  perform set_config('app.china_workorder','on',true);
  update public.product_drafts set sample_work_orders=samples,specs=specs_next,updated_at=stamp where id=p_draft;
  delete from app.china_sample_command_guard where draft_id=p_draft;
  perform set_config('app.china_sample_command','',true);
  perform set_config('app.china_workorder','off',true);
end
$$;

create or replace function app.receive_sample_work_order_pack(p_id uuid,p_revision timestamptz) returns void
language plpgsql security definer set search_path='' as $$
declare p app.sample_work_order_packs; d public.product_drafts; j jsonb; token uuid:=gen_random_uuid();
begin
  select * into p from app.sample_work_order_packs where id=p_id and published_at is not null;
  if not found then raise exception '등록된 작업지시서가 없습니다.' using errcode='42501'; end if;
  select * into d from public.product_drafts where id=p.draft_id and company_id=app.permission_company_id() for update;
  select value into j from jsonb_array_elements(app.china_sample_array(d,p.kind)) where value->>'id'=p.order_id;
  if not found or not app.sample_pack_can_read(p_id) or app.sample_pack_id(j->>'url') is distinct from p_id
    or coalesce(app.china_work_screen_role(),'denied') not in ('manager','worker')
    or not app.sample_pack_china_destination(j->>'originCountry',d.origin_country)
    or app.china_sample_finished(j) or not app.sample_pack_validate(p,p.files) then
    raise exception '최신 작업지시서와 배정을 다시 확인해 주세요.' using errcode='42501';
  end if;
  insert into app.china_sample_command_guard(draft_id,token,transaction_id,receipt_pack_id)
    values(p.draft_id,token,txid_current(),p.id);
  perform set_config('app.china_sample_command',token::text,true);
  -- The locked round and its current pack identify the downloaded version.
  -- A concurrent edit elsewhere in the proposal does not invalidate those bytes.
  perform app.china_work_order(p.draft_id,p.order_id,p.kind,'check',null,d.updated_at);
  delete from app.china_sample_command_guard where draft_id=p.draft_id;
  perform set_config('app.china_sample_command','',true);
end
$$;

create or replace function app.get_my_china_work_orders() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare screen_role text:=coalesce(app.china_work_screen_role(),'denied'); actor text:=auth.uid()::text;
  company uuid:=app.permission_company_id(); pending_rounds jsonb; pending_drafts jsonb; initial_receipts jsonb;
begin
  if screen_role='manager' then
    with submitted as materialized (
      select d.id,d.status,k,j,app.china_sample_finished(j) as completed,app.china_sample_requires_initial_receipt(d,j) as initial_receipt_required,
        app.china_sample_assignment_matches(d,k,j) and app.china_sample_worker(d.company_id,j->>'assigneeId') is not null as assigned
      from public.product_drafts d cross join unnest(array['sample','color']) k
      cross join lateral jsonb_array_elements(app.china_sample_array(d,k)) j
      where d.company_id=company and app.china_sample_sent(d,k,j)
    )
    select
      coalesce((select jsonb_agg(jsonb_build_object('draftId',s.id,'orderId',s.j->>'id','kind',s.k) order by s.id,s.k,s.j->>'id')
        from submitted s where (
          (s.j ? 'chinaWorkflowVersion' and (s.completed or s.assigned))
          or (s.assigned and not s.completed and s.status<>'confirmed' and nullif(s.j->>'fileCheckedAt','') is null)
        ) and not app.china_sample_manager_checked(s.id,s.k,s.j)),'[]'::jsonb),
      coalesce((select jsonb_agg(x.id order by x.id) from (
        select distinct s.id from submitted s where s.status<>'confirmed' and not s.completed and not s.assigned
      ) x),'[]'::jsonb),
      coalesce((select jsonb_agg(jsonb_build_object('draftId',s.id,'orderId',s.j->>'id','kind',s.k) order by s.id,s.k,s.j->>'id')
        from submitted s where s.status<>'confirmed' and not s.completed and s.initial_receipt_required),'[]'::jsonb)
      into pending_rounds,pending_drafts,initial_receipts;
    return jsonb_build_object('role','manager','orders','[]'::jsonb,'sampleWorkflowAvailable',true,
      'revision',(select max(d.updated_at) from public.product_drafts d where d.company_id=company),
      'workloads',(select coalesce(jsonb_agg(jsonb_build_object('profileId',w.profile_id,
        'sampleOpen',w.sample_open,'sampleResting',w.sample_resting,
        'materialOpen',w.material_open,'materialResting',w.material_resting) order by w.profile_id),'[]'::jsonb)
        from app.china_assignee_workloads(company,null) w),
      'managerPendingRounds',pending_rounds,'pendingAssignmentDraftIds',pending_drafts,'managerInitialReceiptRounds',initial_receipts);
  end if;
  if screen_role<>'worker' then return jsonb_build_object('role','denied','orders','[]'::jsonb,'sampleWorkflowAvailable',true); end if;
  return jsonb_build_object('role','worker','sampleWorkflowAvailable',true,'orders',coalesce((
    with related as materialized (
      select d as draft from public.product_drafts d where d.company_id=company and (
        d.specs->'chinaWorkAssignment'->>'assigneeId'=actor
        or d.sample_work_orders @> jsonb_build_array(jsonb_build_object('assigneeId',actor))
        or d.specs->'colorSampleRounds' @> jsonb_build_array(jsonb_build_object('assigneeId',actor)))
    )
    select jsonb_agg(jsonb_build_object('draftId',d.id,'revision',d.updated_at,'draftNo',d.draft_no,
      'brandId',d.brand_id,'nameKo',d.name_ko,'nameEn',d.name_en,'imageUrl',d.image_url,'owner',d.owner,
      'orderId',r.item->>'id','kind',r.kind,'round',r.item->'round','sampleStage',r.item->>'sampleStage',
      'fileName',r.item->>'name','packId',app.sample_pack_id(r.item->>'url'),
      'managerChecked',true,
      'closed',r.closed,'returnedAt',r.item->>'returnedAt','receivedAt',r.item->>'receivedAt',
      'shippedAt',coalesce(nullif(r.item->>'shippedAt',''),case when r.kind='color' then nullif(d.specs->>'colorSampleRequestedAt','') end),
      'assigneeCheckedAt',nullif(r.item->>'assigneeCheckedAt','')
    ) order by d.updated_at desc,d.id,r.kind desc,r.item->'round',r.item->>'id')
    from related selected cross join lateral (select (selected.draft).*) d
    cross join lateral app.china_assigned_rounds(selected.draft) r
  ),'[]'::jsonb));
end
$$;

create function app.china_sample_notice_visible(p_audience text) returns boolean
language sql stable security definer set search_path='' as $$
  select auth.uid() is not null and (app.china_work_screen_role()=p_audience
    or (p_audience='worker' and app.china_work_screen_role()='manager'
      and app.china_sample_worker(app.permission_company_id(),auth.uid()::text) is not null))
$$;
alter policy china_sample_notices_self on public.china_sample_work_notices
  using ((select auth.uid())=recipient_id and (select app.permission_company_id())=company_id
    and app.china_sample_notice_visible(audience));

create function app.list_my_china_sample_notices() returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',n.id,'draftId',n.draft_id,'draftNo',case when n.event<>'reassigned_away' and state.is_current then d.draft_no end,
    'orderId',n.order_id,'kind',n.kind,'audience',n.audience,'event',n.event,
    'title',case n.event when 'assignment_required' then '중국팀 샘플 배정 대기'
      when 'reassignment_required' then '중국팀 샘플 재배정 대기' when 'revised' then '샘플 작업지시서 수정'
      when 'reassigned_away' then '샘플 업무 인계 완료' when 'handoff' then '샘플 업무를 인계받았습니다'
      when 'submitted' then '새 샘플 작업지시서' else '샘플 작업지시서 배정' end,
    'body',case when n.event='reassigned_away' then '새 담당자에게 업무가 넘어갔습니다.'
      when n.audience='worker' then '최신 작업지시서를 확인해 주세요.'
      else '중국 업무에서 지시서 상태를 확인해 주세요.' end,
    'createdAt',n.created_at,'readAt',n.read_at,'resolvedAt',n.resolved_at,'current',state.is_current
  ) order by n.created_at desc,n.id),'[]'::jsonb)
  from public.china_sample_work_notices n join public.product_drafts d on d.id=n.draft_id and d.company_id=n.company_id
  left join lateral (select value j from jsonb_array_elements(app.china_sample_array(d,n.kind)) where value->>'id'=n.order_id limit 1) r on true
  cross join lateral (select case
    when n.event='reassigned_away' then n.read_at is null
    when n.event in ('assignment_required','reassignment_required') then coalesce(app.china_sample_sent(d,n.kind,r.j)
      and not app.china_sample_finished(r.j) and app.china_sample_worker(d.company_id,r.j->>'assigneeId') is null,false)
    when n.audience='manager' then coalesce(app.china_sample_sent(d,n.kind,r.j) and
      (r.j->>'chinaWorkflowVersion'=n.version::text or (n.resolved_at is null and r.j->>'chinaWorkflowEvent'='handoff')),false)
    else coalesce(app.china_sample_sent(d,n.kind,r.j) and r.j->>'assigneeId'=auth.uid()::text
      and r.j->>'chinaWorkflowVersion'=n.version::text,false)
  end as is_current) state
  where n.recipient_id=auth.uid() and n.company_id=app.permission_company_id()
    and app.china_sample_notice_visible(n.audience)
    and (n.event='reassigned_away' or n.audience='manager' or r.j->>'assigneeId'=auth.uid()::text)
$$;

create function app.read_china_sample_notice(p_id uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
  update public.china_sample_work_notices n set read_at=coalesce(n.read_at,clock_timestamp())
  where n.id=p_id and n.recipient_id=auth.uid() and n.company_id=app.permission_company_id()
    and app.china_sample_notice_visible(n.audience);
  if not found then raise exception '읽을 수 있는 알림이 없습니다.' using errcode='42501'; end if;
end
$$;
create function public.list_my_china_sample_notices() returns jsonb
language sql stable security invoker set search_path='' as $$ select app.list_my_china_sample_notices() $$;
create function public.read_china_sample_notice(p_id uuid) returns void
language sql security invoker set search_path='' as $$ select app.read_china_sample_notice(p_id) $$;

create function app.china_sample_history_visible(d public.product_drafts,p_order text,p_kind text) returns boolean
language sql stable security definer set search_path='' as $$
  select auth.uid() is not null and d.company_id=app.permission_company_id() and app.china_work_screen_role()='manager'
    and exists(select from jsonb_array_elements(app.china_sample_array(d,p_kind)) j
      where j->>'id'=p_order and app.china_sample_sent(d,p_kind,j))
$$;

alter function app.sample_pack_can_read(uuid) rename to sample_pack_can_read_current;
create function app.sample_pack_can_read(p_id uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select app.sample_pack_can_read_current(p_id) or exists(
    select from app.china_sample_pack_history h join app.sample_work_order_packs p on p.id=h.pack_id
    join public.product_drafts d on d.id=p.draft_id
    where h.pack_id=p_id and app.china_sample_history_visible(d,p.order_id,p.kind)
  )
$$;

create function app.list_china_sample_work_order_versions(p_draft uuid,p_order text,p_kind text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare d public.product_drafts; current_pack uuid;
begin
  if coalesce(p_kind,'') not in ('sample','color') then raise exception '회차를 확인해 주세요.' using errcode='22023'; end if;
  select * into d from public.product_drafts where id=p_draft and company_id=app.permission_company_id();
  if not found or not coalesce(app.china_sample_history_visible(d,p_order,p_kind),false) then
    raise exception '작업지시서 이력을 볼 권한이 없습니다.' using errcode='42501';
  end if;
  select app.sample_pack_id(j->>'url') into current_pack from jsonb_array_elements(app.china_sample_array(d,p_kind)) j where j->>'id'=p_order;
  return coalesce((select jsonb_agg(v.item order by v.published_at desc,v.id) from (
    select p.id,p.published_at,jsonb_build_object('packId',p.id,'revision',p.revision,
      'publishedAt',p.published_at,'current',p.id is not distinct from current_pack) as item
    from app.sample_work_order_packs p
    where p.draft_id=p_draft and p.kind=p_kind and p.order_id=p_order and p.published_at is not null
      and (p.id=current_pack or exists(select from app.china_sample_pack_history h where h.pack_id=p.id))
    union all
    select h.id,h.published_at,jsonb_build_object('id',h.id,'packId',null,'url',h.file_ref,
      'fileName',h.file_name,'publishedAt',h.published_at,'current',false)
    from app.china_sample_legacy_file_history h
    where h.draft_id=p_draft and h.kind=p_kind and h.order_id=p_order
  ) v),'[]'::jsonb);
end
$$;
create function public.list_china_sample_work_order_versions(p_draft uuid,p_order text,p_kind text) returns jsonb
language sql stable security invoker set search_path='' as $$ select app.list_china_sample_work_order_versions(p_draft,p_order,p_kind) $$;

revoke all on function app.china_sample_array(public.product_drafts,text),app.china_sample_finished(jsonb),
  app.china_sample_sent(public.product_drafts,text,jsonb),app.china_sample_guarded(uuid),app.china_sample_valid_worker(uuid,text),
  app.china_sample_worker(uuid,text),app.normalize_china_sample_work(),app.china_sample_notice_changes(),app.sample_pack_can_read(uuid),
  app.china_sample_manager_checked(uuid,text,jsonb),app.china_sample_file_version(jsonb),app.china_sample_assignment_matches(public.product_drafts,text,jsonb),
  app.china_sample_is_initial_assignment(public.product_drafts),app.china_sample_requires_initial_receipt(public.product_drafts,jsonb),
  app.china_sample_history_visible(public.product_drafts,text,text),app.china_sample_notice_visible(text),
  app.list_my_china_sample_notices(),public.list_my_china_sample_notices(),
  app.read_china_sample_notice(uuid),public.read_china_sample_notice(uuid),
  app.list_china_sample_work_order_versions(uuid,text,text),public.list_china_sample_work_order_versions(uuid,text,text)
from public,anon,authenticated;
grant execute on function app.china_sample_array(public.product_drafts,text),app.china_sample_finished(jsonb),
  app.china_sample_sent(public.product_drafts,text,jsonb),app.china_sample_guarded(uuid),app.china_sample_valid_worker(uuid,text),app.china_sample_file_version(jsonb),
  app.china_sample_notice_visible(text),
  app.list_my_china_sample_notices(),public.list_my_china_sample_notices(),
  app.read_china_sample_notice(uuid),public.read_china_sample_notice(uuid),
  app.list_china_sample_work_order_versions(uuid,text,text),public.list_china_sample_work_order_versions(uuid,text,text)
to authenticated;

do $publication$
begin
  if exists(select from pg_publication where pubname='supabase_realtime' and not puballtables)
    and not exists(select from pg_publication_tables where pubname='supabase_realtime'
      and schemaname='public' and tablename='china_sample_work_notices') then
    alter publication supabase_realtime add table public.china_sample_work_notices;
  end if;
end
$publication$;

notify pgrst,'reload schema';
commit;
