-- A private journal records approved pre-Atelier transfers. The normal round array
-- remains the source read by the draft UI, and is projected from this journal on save.
create table app.legacy_sample_transfers (
  draft_id uuid not null references public.product_drafts(id) on delete cascade,
  order_id text not null check (length(order_id) between 1 and 160),
  kind text not null check (kind in ('sample','color')),
  round integer not null,
  state text not null check (state in ('received','working','complete')),
  source_date date,
  assignee_id uuid,
  assignee_name text not null,
  recorded_assignee text not null,
  completed_color_ids jsonb,
  checked_at timestamptz,
  returned_at timestamptz,
  received_at timestamptz,
  primary key (draft_id,kind,order_id),
  unique (draft_id,kind,round),
  check ((kind='sample' and round>0 and state<>'complete') or (kind='color' and round=0)),
  check ((state='complete')=(completed_color_ids is not null)),
  check (state='working' or (checked_at is null and returned_at is null and received_at is null)),
  check (returned_at is null or checked_at is not null),
  check (received_at is null or returned_at is not null)
);
create index legacy_sample_transfers_assignee_idx on app.legacy_sample_transfers(assignee_id,draft_id)
  where state='working';

create table app.legacy_sample_import_commands (
  draft_id uuid primary key,
  transaction_id bigint not null,
  assignment jsonb,
  confirm_china_destination boolean not null default false
);
alter table app.legacy_sample_transfers enable row level security;
alter table app.legacy_sample_import_commands enable row level security;
revoke all on app.legacy_sample_transfers,app.legacy_sample_import_commands from public,anon,authenticated,service_role;

create function app.legacy_sample_import_in_progress(p_draft uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select from app.legacy_sample_import_commands c
    where c.draft_id=p_draft and c.transaction_id=txid_current_if_assigned())
$$;
revoke all on function app.legacy_sample_import_in_progress(uuid) from public,anon,authenticated,service_role;
grant execute on function app.legacy_sample_import_in_progress(uuid) to authenticated;

do $migration$
declare
  definition text:=replace(pg_get_functiondef('app.guard_draft_owner()'::regprocedure),chr(13),'');
  anchor text:=$anchor$    and coalesce(current_setting('app.china_workorder', true), '') = 'on'
    and app.basic_work_allowed('china')$anchor$;
  workload text:=pg_get_functiondef('app.china_assignee_workloads(uuid,uuid)'::regprocedure);
  workload_anchor text:=$anchor$      and nullif(btrim(r.item->>'url'),'') is not null$anchor$;
begin
  if strpos(definition,anchor)=0 or length(definition)-length(replace(definition,anchor,''))<>length(anchor) then
    raise exception 'Review the existing draft update guard before applying legacy sample transfers';
  end if;
  execute replace(definition,anchor,$replacement$    and (
      (coalesce(current_setting('app.china_workorder', true), '') = 'on' and app.basic_work_allowed('china'))
      or app.legacy_sample_import_in_progress(old.id)
    )$replacement$);
  if strpos(workload,workload_anchor)=0 or length(workload)-length(replace(workload,workload_anchor,''))<>length(workload_anchor) then
    raise exception 'Review the China assignee workload query before applying legacy sample transfers';
  end if;
  execute replace(workload,workload_anchor,$replacement$      and (nullif(btrim(r.item->>'url'),'') is not null
        or r.item->'legacyTransfer'->>'state'='working')
      and (not (r.item ? 'legacyTransfer') or (r.item->'legacyTransfer'->>'state'='working'
        and nullif(r.item->>'assigneeId','') is not null and nullif(r.item->>'receivedAt','') is null))$replacement$);
end
$migration$;

create function app.legacy_sample_transfer_label(t app.legacy_sample_transfers) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'state',case when t.state='working' then 'working' else 'received' end,
    'assigneeName',coalesce(nullif(t.recorded_assignee,''),t.assignee_name),
    'sourceDate',to_char(t.source_date,'YYYY-MM-DD')
  ))
$$;

create function app.legacy_sample_transfer_item(t app.legacy_sample_transfers) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'id',t.order_id,'round',t.round,'sampleStage',case when t.kind='sample' then 'numbered' end,'originCountry','중국',
    'assigneeId',t.assignee_id,'assigneeName',t.assignee_name,
    'legacyTransfer',app.legacy_sample_transfer_label(t),
    'assigneeCheckedAt',t.checked_at,'returnedAt',t.returned_at,'receivedAt',t.received_at,
    'shipped',case when t.kind='sample' and t.returned_at is not null then true end,
    'passed',case when t.state='complete' then true end
  ))
$$;

create function app.project_legacy_sample_transfers() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  kind_key text;
  incoming jsonb;
  result jsonb;
  item jsonb;
  transfer app.legacy_sample_transfers;
  command app.legacy_sample_import_commands;
  done jsonb;
begin
  if new.specs ? 'legacyTransfer' then
    raise exception '이관 상태는 샘플 회차 안에서만 사용할 수 있습니다.' using errcode='42501';
  end if;
  select * into command from app.legacy_sample_import_commands c
  where c.draft_id=new.id and c.transaction_id=txid_current_if_assigned();
  if command.confirm_china_destination then new.origin_country:='중국'; end if;
  if command.assignment is not null then
    new.specs:=jsonb_set(coalesce(new.specs,'{}'),'{chinaWorkAssignment}',command.assignment);
  elsif tg_op='UPDATE' and old.specs ? 'chinaWorkAssignment' and exists(
    select from app.legacy_sample_transfers t where t.draft_id=new.id and t.state='working'
      and t.assignee_id is not null and t.returned_at is null
  ) then
    new.specs:=jsonb_set(coalesce(new.specs,'{}'),'{chinaWorkAssignment}',old.specs->'chinaWorkAssignment');
  end if;
  foreach kind_key in array array['sample','color'] loop
    incoming:=coalesce(case when kind_key='sample' then new.sample_work_orders else new.specs->'colorSampleRounds' end,'[]');
    if incoming='null'::jsonb then incoming:='[]'; end if;
    if jsonb_typeof(incoming)<>'array' then
      raise exception '작업지시서 목록 형식을 확인해 주세요.' using errcode='22023';
    end if;
    if not exists(select from app.legacy_sample_transfers t where t.draft_id=new.id and t.kind=kind_key) then
      if exists(select from jsonb_array_elements(incoming) j where j ? 'legacyTransfer') then
        raise exception '이관된 샘플 상태는 직접 설정할 수 없습니다.' using errcode='42501';
      end if;
      continue;
    end if;
    result:='[]';
    for item in select value from jsonb_array_elements(incoming) loop
      select * into transfer from app.legacy_sample_transfers t
      where t.draft_id=new.id and t.kind=kind_key and t.order_id=item->>'id';
      if found then
        -- Only an authorized planner can confirm a real dispatch. Record the server time.
        if tg_op='UPDATE' and transfer.returned_at is not null and transfer.received_at is null
          and nullif(item->>'receivedAt','') is not null and app.draft_write_allowed(new.id) then
          update app.legacy_sample_transfers t set received_at=clock_timestamp()
          where t.draft_id=new.id and t.kind=kind_key and t.order_id=transfer.order_id and t.received_at is null;
        end if;
        continue;
      end if;
      if item ? 'legacyTransfer' then
        raise exception '이관된 샘플 상태는 직접 설정할 수 없습니다.' using errcode='42501';
      end if;
      -- Legacy editors can synthesize an empty row at an already occupied number.
      if exists(select from app.legacy_sample_transfers t where t.draft_id=new.id and t.kind=kind_key
        and t.round::text=item->>'round' and coalesce(item->>'sampleStage','numbered')='numbered') then
        if nullif(btrim(item->>'url'),'') is not null then
          raise exception '기존 이관 회차의 번호는 다른 지시서에 사용할 수 없습니다.' using errcode='42501';
        end if;
        continue;
      end if;
      result:=result||jsonb_build_array(item);
    end loop;
    select jsonb_agg(round_item order by stage,round_number nulls last,position) into result from (
      select j as round_item,case when j->>'sampleStage'='final' then 1 else 0 end as stage,
        case when pg_input_is_valid(j->>'round','int4') then (j->>'round')::int end as round_number,position
      from jsonb_array_elements(result) with ordinality as ordinary(j,position)
      union all
      select app.legacy_sample_transfer_item(t),0,t.round,0
      from app.legacy_sample_transfers t where t.draft_id=new.id and t.kind=kind_key
    ) as projected;
    if kind_key='sample' then
      new.sample_work_orders:=result;
    else
      new.specs:=jsonb_set(coalesce(new.specs,'{}'),'{colorSampleRounds}',result);
      for transfer in select * from app.legacy_sample_transfers t
        where t.draft_id=new.id and t.kind='color' and t.state='complete'
      loop
        done:=case when jsonb_typeof(new.specs->'colorSampleDone')='object' then new.specs->'colorSampleDone' else '{}' end;
        if jsonb_typeof(done->transfer.order_id) is distinct from 'array'
          or (tg_op='UPDATE' and command.draft_id is not null and not exists(
            select from jsonb_array_elements(case when jsonb_typeof(old.specs->'colorSampleRounds')='array'
              then old.specs->'colorSampleRounds' else '[]' end) j
            where j->>'id'=transfer.order_id and j ? 'legacyTransfer'
          )) then
          done:=done||jsonb_build_object(transfer.order_id,transfer.completed_color_ids);
          new.specs:=jsonb_set(new.specs,'{colorSampleDone}',done);
        end if;
      end loop;
    end if;
  end loop;
  return new;
end
$$;

-- Sanitize before pack publication, then project again after any newer sample normalizer.
create trigger zy_project_legacy_sample_transfers before insert or update of sample_work_orders,specs on public.product_drafts
for each row execute function app.project_legacy_sample_transfers();
create trigger zzzz_project_legacy_sample_transfers before insert or update of sample_work_orders,specs on public.product_drafts
for each row execute function app.project_legacy_sample_transfers();

create function app.legacy_sample_assignee(p_company uuid,p_profile uuid) returns text
language sql stable security definer set search_path='' as $$
  select coalesce(p.display_name,'')
  from public.profiles p join public.china_work_assignees a on a.profile_id=p.id and a.company_id=p.company_id
  where p.id=p_profile and p.company_id=p_company and p.status='active'
    and app.work_department_matches(p.company_id,p.department_id,'china')
$$;

-- Owner-only execution. One validated row per call and an exact retry is a no-op.
create function app.import_legacy_sample_transfer(
  p_draft uuid,p_order text,p_round integer,p_state text,p_assignee uuid,p_recorded_assignee text,p_expected_updated_at timestamptz,
  p_kind text default 'sample',p_source_date date default null,p_confirm_china_destination boolean default false
)
returns void language plpgsql set search_path='' as $$
declare
  d public.product_drafts;
  previous app.legacy_sample_transfers;
  assignee_name text:='';
  recorded text:=coalesce(btrim(p_recorded_assignee),'');
  rounds jsonb;
  color_ids jsonb;
  assignment jsonb;
  confirm_destination boolean:=coalesce(p_confirm_china_destination,false);
begin
  if p_draft is null or coalesce(p_kind,'') not in ('sample','color')
    or coalesce(p_state,'') not in ('received','working','complete','destination')
    or p_expected_updated_at is null or length(recorded)>160 or recorded ~ '[[:cntrl:]]'
    or (p_source_date is not null and not isfinite(p_source_date))
    or (p_state='destination' and (p_kind<>'sample' or p_order is not null or p_round is not null or p_source_date is not null))
    or (p_state<>'destination' and (p_order is null or length(btrim(p_order)) not between 1 and 160 or p_round is null
      or (p_kind='sample' and (p_round<1 or p_state='complete')) or (p_kind='color' and p_round<>0))) then
    raise exception '기획안과 이관 회차를 확인해 주세요.' using errcode='22023';
  end if;
  select * into d from public.product_drafts where id=p_draft
    and company_id='e0000000-0000-4000-8000-000000000001' for update;
  if not found then raise exception '이관할 기획안을 확인해 주세요.' using errcode='42501'; end if;
  if d.updated_at is distinct from p_expected_updated_at then
    raise exception '이관 계획 이후 기획안이 변경되었습니다.' using errcode='40001';
  end if;
  select * into previous from app.legacy_sample_transfers t
  where t.draft_id=p_draft and t.kind=p_kind and t.order_id=p_order;
  if found then
    if (previous.round,previous.state,previous.assignee_id,previous.recorded_assignee,previous.source_date)
      is not distinct from (p_round,p_state,p_assignee,recorded,p_source_date) then return; end if;
    raise exception '이미 이관된 샘플의 차수나 상태는 변경할 수 없습니다.' using errcode='42501';
  end if;
  if p_assignee is not null then
    perform 1 from public.profiles p where p.id=p_assignee and p.company_id=d.company_id and p.status='active' for share;
    assignee_name:=app.legacy_sample_assignee(d.company_id,p_assignee);
    if assignee_name is null then raise exception '중국팀 재직 담당자를 확인해 주세요.' using errcode='42501'; end if;
    perform app.lock_china_assignee_for_assignment(d.company_id,p_assignee);
  end if;
  if confirm_destination and (p_assignee is null or not (
    nullif(btrim(d.origin_country),'') is null or app.is_promotion_sample_destination(d.origin_country)
    or app.sample_pack_china_destination(null,d.origin_country)
  )) then
    raise exception '확인된 중국팀 담당자와 변경할 샘플 진행처를 확인해 주세요.' using errcode='42501';
  end if;
  if p_state='working' and d.status='confirmed' then
    raise exception '진행 중 회차는 열린 기획안으로만 이관할 수 있습니다.' using errcode='42501';
  end if;

  rounds:=coalesce(case when p_kind='sample' then d.sample_work_orders else d.specs->'colorSampleRounds' end,'[]');
  if rounds='null'::jsonb then rounds:='[]'; end if;
  if (not confirm_destination and not app.sample_pack_china_destination(null,d.origin_country))
    or (p_kind='sample' and nullif(btrim(d.sample_work_order_url),'') is not null)
    or (p_kind='color' and (nullif(d.specs->>'colorSampleRequestedAt','') is not null or exists(
      select from public.draft_colors c where c.draft_id=d.id and c.company_id=d.company_id and c.brand_id is not distinct from d.brand_id
        and (nullif(btrim(c.sample_work_order_url),'') is not null or c.sample_work_order_shipped_at is not null or c.sample_work_order_shipped)
    )))
    or exists(select from app.sample_work_order_packs p where p.draft_id=p_draft and (
      (p.published_at is null and not (p.slot='first' and p.order_id is null and p.kind is null))
      or (p.published_at is not null and p.kind=p_kind)
    ))
    or exists(select from jsonb_array_elements(rounds) j where not (j ? 'legacyTransfer') and (
      nullif(btrim(j->>'url'),'') is not null or nullif(j->>'shippedAt','') is not null
        or nullif(j->>'returnedAt','') is not null or nullif(j->>'receivedAt','') is not null
        or nullif(j->>'fileCheckedAt','') is not null or nullif(j->>'assigneeCheckedAt','') is not null
        or j->>'passed'='true' or j->>'shipped'='true'
        or (j->>'id'=p_order and p_kind='sample'
          and (j->>'round' is distinct from p_round::text or coalesce(j->>'sampleStage','numbered')<>'numbered'))
        or (j->>'round'=p_round::text and not app.sample_pack_china_destination(j->>'originCountry',d.origin_country)
          and not (confirm_destination and (nullif(btrim(j->>'originCountry'),'') is null or app.is_promotion_sample_destination(j->>'originCountry'))))
    )) then
    raise exception '실제 파일이나 처리 이력이 있는 회차에는 이관할 수 없습니다.' using errcode='42501';
  end if;
  if p_state='complete' then
    select coalesce(jsonb_agg(c.id::text order by c.id),'[]') into color_ids
    from public.draft_colors c where c.draft_id=d.id and c.company_id=d.company_id and c.brand_id is not distinct from d.brand_id;
  end if;
  if p_state<>'destination' then
    insert into app.legacy_sample_transfers(draft_id,order_id,kind,round,state,source_date,assignee_id,assignee_name,recorded_assignee,completed_color_ids)
      values(p_draft,p_order,p_kind,p_round,p_state,p_source_date,p_assignee,assignee_name,recorded,color_ids);
  end if;
  if p_assignee is not null then
    assignment:=jsonb_build_object('assigneeId',p_assignee,'assigneeName',coalesce(nullif(recorded,''),assignee_name),
      'assignedAt',case when d.specs->'chinaWorkAssignment'->>'assigneeId'=p_assignee::text
        then coalesce(nullif(d.specs->'chinaWorkAssignment'->>'assignedAt',''),clock_timestamp()::text) else clock_timestamp()::text end);
  elsif p_state='destination' and recorded<>'' then
    assignment:=jsonb_build_object('assigneeId',null,'assigneeName',recorded,'assignedAt',null);
  end if;
  if p_state='destination' and (assignment is null or assignment=d.specs->'chinaWorkAssignment')
    and (not confirm_destination or d.origin_country='중국') then return; end if;
  insert into app.legacy_sample_import_commands values(p_draft,txid_current(),assignment,confirm_destination);
  update public.product_drafts set sample_work_orders=sample_work_orders,updated_at=clock_timestamp() where id=p_draft;
  delete from app.legacy_sample_import_commands where draft_id=p_draft;
end
$$;

create function app.apply_legacy_sample_work_order(p_draft uuid,p_order text,p_kind text,p_action text,p_assignee uuid,p_revision timestamptz)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  d public.product_drafts;
  transfer app.legacy_sample_transfers;
  me uuid:=auth.uid();
  chosen_name text;
  changing_assignment boolean;
begin
  if not exists(select from app.legacy_sample_transfers t where t.draft_id=p_draft and t.kind=p_kind and t.order_id=p_order) then return false; end if;
  select * into d from public.product_drafts where id=p_draft and company_id=app.permission_company_id() for update;
  if not found or coalesce(app.china_work_screen_role(),'denied') not in ('manager','worker') then
    raise exception '본인에게 배정된 진행 중 이관 회차만 처리할 수 있습니다.' using errcode='42501';
  end if;
  select * into transfer from app.legacy_sample_transfers t
  where t.draft_id=p_draft and t.kind=p_kind and t.order_id=p_order for update;
  if not found or transfer.state<>'working' or d.status='confirmed' or transfer.returned_at is not null then
    raise exception '본인에게 배정된 진행 중 이관 회차만 처리할 수 있습니다.' using errcode='42501';
  end if;
  changing_assignment:=coalesce(p_action='assign' and app.china_work_screen_role()='manager',false);
  if not changing_assignment and (p_action is null or p_action not in ('check','ship') or transfer.assignee_id is distinct from me) then
    raise exception '본인에게 배정된 진행 중 이관 회차만 처리할 수 있습니다.' using errcode='42501';
  end if;
  if d.updated_at is distinct from p_revision then raise exception '다른 직원이 수정했습니다. 다시 조회해 주세요.' using errcode='40001'; end if;
  if changing_assignment then
    perform 1 from public.profiles p where p.id=p_assignee and p.company_id=d.company_id and p.status='active' for share;
    chosen_name:=app.legacy_sample_assignee(d.company_id,p_assignee);
    if chosen_name is null then raise exception '중국팀 재직 담당자를 확인해 주세요.' using errcode='42501'; end if;
    perform app.lock_china_assignee_for_assignment(d.company_id,p_assignee);
    if transfer.assignee_id is not distinct from p_assignee then return true; end if;
    update app.legacy_sample_transfers t set assignee_id=p_assignee,assignee_name=chosen_name,checked_at=null
      where t.draft_id=p_draft and t.state='working' and t.returned_at is null
        and ((t.kind=p_kind and t.order_id=p_order) or t.assignee_id is not null) and t.assignee_id is distinct from p_assignee;
    insert into app.legacy_sample_import_commands(draft_id,transaction_id,assignment) values(p_draft,txid_current(),
      jsonb_build_object('assigneeId',p_assignee,'assigneeName',chosen_name,'assignedAt',clock_timestamp()));
  else
    perform 1 from public.profiles p where p.id=me and p.company_id=d.company_id and p.status='active' for share;
    if not found or app.legacy_sample_assignee(d.company_id,me) is null then
      raise exception '본인에게 배정된 진행 중 이관 회차만 처리할 수 있습니다.' using errcode='42501';
    end if;
    perform app.lock_china_assignee_for_assignment(d.company_id,me);
    if p_action='check' and transfer.checked_at is not null then return true; end if;
    if p_action='ship' and transfer.checked_at is null then
      raise exception '이관된 작업지시서를 먼저 확인해 주세요.' using errcode='55000';
    end if;
    update app.legacy_sample_transfers t
      set checked_at=coalesce(t.checked_at,clock_timestamp()),
        returned_at=case when p_action='ship' then clock_timestamp() end
      where t.draft_id=p_draft and t.kind=p_kind and t.order_id=p_order;
  end if;
  perform set_config('app.china_workorder','on',true);
  update public.product_drafts set sample_work_orders=sample_work_orders,updated_at=clock_timestamp() where id=p_draft;
  perform set_config('app.china_workorder','off',true);
  if changing_assignment then delete from app.legacy_sample_import_commands where draft_id=p_draft; end if;
  return true;
end
$$;

create function app.get_my_legacy_sample_orders() returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'draftId',d.id,'revision',d.updated_at,'draftNo',d.draft_no,'brandId',d.brand_id,'nameKo',d.name_ko,
    'nameEn',d.name_en,'imageUrl',d.image_url,'owner',d.owner,'orderId',t.order_id,'kind',t.kind,
    'round',t.round,'sampleStage',case when t.kind='sample' then 'numbered' end,'fileName',null,'packId',null,'managerChecked',true,
    'closed',t.returned_at is not null or d.status='confirmed','assigneeCheckedAt',t.checked_at,
    'shippedAt',null,'returnedAt',t.returned_at,'receivedAt',t.received_at,
    'legacyTransfer',app.legacy_sample_transfer_label(t)
  ) order by d.updated_at desc,d.id,t.kind,t.round),'[]'::jsonb)
  from app.legacy_sample_transfers t join public.product_drafts d on d.id=t.draft_id
  where t.state='working' and t.assignee_id=(select auth.uid()) and d.company_id=(select app.permission_company_id())
    and app.china_work_screen_role() in ('manager','worker') and app.legacy_sample_assignee(d.company_id,t.assignee_id) is not null
$$;

create function public.get_my_china_work_orders(p_include_legacy boolean) returns jsonb
language sql stable security invoker set search_path='' as $$
  select case when p_include_legacy is true then
    jsonb_set(current.value,'{orders}',coalesce(current.value->'orders','[]')||app.get_my_legacy_sample_orders())
    else current.value end
  from (select app.get_my_china_work_orders() as value) current
$$;

create or replace function public.apply_china_work_order(p_draft uuid,p_order text,p_kind text,p_action text,p_assignee uuid,p_revision timestamptz)
returns void language plpgsql security invoker set search_path='' as $$
begin
  if not app.apply_legacy_sample_work_order(p_draft,p_order,p_kind,p_action,p_assignee,p_revision) then
    perform app.china_work_order(p_draft,p_order,p_kind,p_action,p_assignee,p_revision);
  end if;
end
$$;

revoke all on function app.legacy_sample_transfer_item(app.legacy_sample_transfers),app.legacy_sample_transfer_label(app.legacy_sample_transfers),app.project_legacy_sample_transfers(),
  app.legacy_sample_assignee(uuid,uuid),app.import_legacy_sample_transfer(uuid,text,integer,text,uuid,text,timestamptz,text,date,boolean),
  app.apply_legacy_sample_work_order(uuid,text,text,text,uuid,timestamptz),app.get_my_legacy_sample_orders(),
  public.get_my_china_work_orders(boolean)
from public,anon,authenticated,service_role;
grant execute on function app.apply_legacy_sample_work_order(uuid,text,text,text,uuid,timestamptz),app.get_my_legacy_sample_orders(),
  public.get_my_china_work_orders(boolean) to authenticated;

notify pgrst,'reload schema';
