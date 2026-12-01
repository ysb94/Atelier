-- A designated China manager may act as worker for their own registered assignment.
-- Company work operators retain administrative access without an implicit worker role.
create function app.china_manager_is_registered(p_company uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select app.permission_company_id() = p_company
    and app.china_work_screen_role() = 'manager' and not app.work_operator()
    and exists (
      select from public.china_work_assignees a
      where a.company_id = p_company and a.profile_id = (select auth.uid())
    )
$$;
revoke all on function app.china_manager_is_registered(uuid) from public, anon, authenticated;

do $migration$
declare
  patch record;
  definition text;
  legacy_sample boolean := to_regprocedure('app.china_sample_worker(uuid,text)') is null;
begin
  for patch in select * from (values
    (true, 'app.china_work_order(uuid,text,text,text,uuid,timestamptz)',
      'target jsonb; assignee_name text;', 'target jsonb; assignee_name text; self_assignment boolean := false;'),
    (true, 'app.china_work_order(uuid,text,text,text,uuid,timestamptz)',
      ' if app.china_work_screen_role() is distinct from ''manager'' then',
      $body$ if p_action in ('check','ship') and app.china_manager_is_registered(d.company_id) then
  select exists(select from app.china_assigned_rounds(d) r
    where r.kind=p_kind and r.item->>'id'=p_order and not r.closed
      and (p_action='ship' or app.sample_pack_id(r.item->>'url') is null
        or nullif(r.item->>'fileCheckedAt','') is not null)) into self_assignment;
 end if;
 if p_action='ship' and app.china_work_screen_role()='manager' and not self_assignment then
  raise exception '본인에게 배정된 진행 중 지시서만 발송할 수 있습니다.' using errcode='42501';
 end if;
 if self_assignment then
  perform app.lock_china_assignee_for_assignment(d.company_id,auth.uid());
 end if;
 if app.china_work_screen_role() is distinct from 'manager' then$body$),
    (true, 'app.china_work_order(uuid,text,text,text,uuid,timestamptz)',
      ' if app.china_work_screen_role()=''worker'' and p_action=''check'' then',
      ' if (app.china_work_screen_role()=''worker'' or self_assignment) and p_action=''check'' then'),
    (false, 'app.get_my_china_work_order_file(uuid,text,text)',
      'where app.china_work_screen_role()=''worker'' and d.id=p_draft',
      'where (app.china_work_screen_role()=''worker'' or app.china_manager_is_registered(d.company_id)) and d.id=p_draft'),
    (false, 'app.write_material_request(text,uuid,integer,integer,text,uuid,jsonb,text,uuid,integer)',
      '    v_role:=app.china_work_screen_role();',
      $body$    v_role:=app.china_work_screen_role();
    if v_role='manager' and p_action in ('confirm','ship') and app.china_manager_is_registered(v_company) then
      perform app.lock_china_assignee_for_assignment(v_company,v_uid);
      v_role:='worker';
    end if;$body$)
  ) changes(sample_legacy_only, signature, before_value, after_value)
  loop
    if patch.sample_legacy_only and not legacy_sample then continue; end if;
    definition := replace(pg_get_functiondef(patch.signature::regprocedure),chr(13),'');
    if strpos(definition,patch.before_value)=0
      or strpos(substr(definition,strpos(definition,patch.before_value)+length(patch.before_value)),patch.before_value)<>0 then
      raise exception 'Review the China self-assignment conditions in % before applying', patch.signature;
    end if;
    execute replace(definition,patch.before_value,patch.after_value);
  end loop;
end
$migration$;
