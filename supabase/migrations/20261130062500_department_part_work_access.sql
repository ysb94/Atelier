-- Keep work ownership and explicit permission scopes on the original departments.
create table app.department_work_parents (
  department_id uuid primary key references public.departments(id) on delete cascade,
  permission_department_id uuid not null references public.departments(id),
  check (department_id <> permission_department_id)
);
create index department_work_parents_permission_department_idx
  on app.department_work_parents(permission_department_id);
alter table app.department_work_parents enable row level security;
revoke all on app.department_work_parents from public, anon, authenticated;

-- Resolve the reviewed E&J parts once, then use the stored IDs for authorization.
-- Clean databases may not have the organization parts created by operators.
do $migration$
declare
  company constant uuid := 'e0000000-0000-4000-8000-000000000001';
  seed record;
  part public.departments%rowtype;
  parent_id uuid;
begin
  for seed in select * from (values
    ('planning', '기획팀', 'APPAREL', '기획팀_[APPAREL]'),
    ('md', 'MD Team', 'MD', null),
    ('md', 'MD Team', 'AMD', null),
    ('china', '중국팀', '광저우', null),
    ('china', '중국팀', '이우', null)
  ) keys(domain, team, part_name, legacy_name)
  loop
    begin
      select d.* into strict part
      from public.departments d
      where d.company_id = company
        and lower(btrim(d.organization_group)) = lower(seed.team)
        and lower(btrim(d.organization_part)) = lower(seed.part_name)
      for share;
    exception
      when no_data_found then continue;
      when too_many_rows then
        raise exception 'Multiple work department candidates for % / %', seed.team, seed.part_name;
    end;

    select d.id into parent_id
    from public.departments d
    where d.id = app.work_department(seed.domain) and d.company_id = company
      and d.organization_group = seed.team
    for share;

    if parent_id is null or part.id = parent_id
      or part.organization_group is distinct from seed.team
      or part.organization_part is distinct from seed.part_name
      or part.name is distinct from coalesce(seed.legacy_name, '업무 파트 ' || part.id) then
      raise exception 'Review work department candidate for % / % before applying', seed.team, seed.part_name;
    end if;
    insert into app.department_work_parents values (part.id, parent_id);
  end loop;
end
$migration$;

-- Inactive linked parts still belong to the same team for exclusions and policy defaults.
create function app.work_department_identity(p_company uuid, p_department uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select coalesce((
    select parent.id
    from app.department_work_parents link
    join public.departments part on part.id = link.department_id and part.company_id = p_company
    join public.departments parent on parent.id = link.permission_department_id and parent.company_id = p_company
    where part.id = p_department
  ), p_department)
$$;

create function app.work_department_matches(
  p_company uuid, p_department uuid, p_domain text, p_active_direct boolean default true
) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select from public.departments parent
    where parent.id = app.work_department(p_domain) and parent.company_id = p_company
      and (
        (p_department = parent.id and (parent.is_active or not p_active_direct))
        or (parent.is_active and exists (
          select from app.department_work_parents link
          join public.departments part on part.id = link.department_id
            and part.company_id = parent.company_id and part.is_active
          where link.department_id = p_department and link.permission_department_id = parent.id
        ))
      )
  )
$$;

create function app.list_department_work_parents()
returns table(department_id uuid, permission_department_id uuid)
language sql stable security definer set search_path = '' as $$
  select part.id, parent.id
  from public.profiles actor
  join public.departments part on part.company_id = actor.company_id and part.is_active
  join app.department_work_parents link on link.department_id = part.id
  join public.departments parent on parent.id = link.permission_department_id
    and parent.company_id = part.company_id and parent.is_active
  where actor.id = (select auth.uid()) and actor.status = 'active'
    and actor.company_id = (select app.permission_company_id())
  order by part.id
$$;

create function public.list_department_work_parents()
returns table(department_id uuid, permission_department_id uuid)
language sql stable security invoker set search_path = '' as $$
  select department_id, permission_department_id
  from app.list_department_work_parents()
  order by department_id
$$;

revoke all on function app.work_department_identity(uuid,uuid),
  app.work_department_matches(uuid,uuid,text,boolean),
  app.list_department_work_parents(), public.list_department_work_parents()
  from public, anon, authenticated;
grant execute on function app.list_department_work_parents(), public.list_department_work_parents(),
  app.work_department_matches(uuid,uuid,text,boolean) to authenticated;

create function app.workforce_policy_department(p_company uuid, p_department uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select coalesce((
    select w.department_id
    from public.department_workforce_policies w
    join public.departments d on d.id = w.department_id and d.company_id = w.company_id and d.is_active
    where w.company_id = p_company and w.department_id = p_department
  ), app.work_department_identity(p_company, p_department))
$$;

create function app.is_china_work_contact(p_company uuid, p_department uuid, p_profile uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select app.work_department_matches(p_company, p_department, 'china') and exists (
    select from public.department_workforce_policies w
    where w.company_id = p_company and w.department_id = app.workforce_policy_department(p_company, p_department)
      and w.mode = 'external' and p_profile = any(w.contact_ids)
  )
$$;

revoke all on function app.workforce_policy_department(uuid,uuid),
  app.is_china_work_contact(uuid,uuid,uuid) from public, anon, authenticated;

-- Replace only the affected conditions in the installed function definitions.
-- Keep operator/explicit grants, company/brand checks, row locking and legacy behavior.
do $migration$
declare
  patch record;
  definition text;
begin
  for patch in select * from (values
    ('app.basic_work_allowed(text,uuid)',
      '(p.department_id=app.work_department(p_domain) and exists(select 1 from public.departments d where d.id=p.department_id and d.company_id=p.company_id and d.is_active))',
      'app.work_department_matches(p.company_id,p.department_id,p_domain)'),
    ('app.department_work_allowed(text)', 'p.department_id=app.work_department(p_owner)',
      'app.work_department_matches(p.company_id,p.department_id,p_owner,false)'),
    ('app.is_active_planning_department_member()', 'd.id = app.work_department(''planning'')',
      'app.work_department_matches(p.company_id,d.id,''planning'')'),
    ('app.china_work_screen_role()', 'p.department_id <> app.work_department(''china'') or p.department_id is null',
      'not app.work_department_matches(p.company_id,p.department_id,''china'')'),
    ('app.china_work_screen_role()', $before$exists (
     select 1 from public.department_workforce_policies w
     where w.company_id=p.company_id and w.department_id=p.department_id
       and w.mode='external' and p.id=any(w.contact_ids)
   )$before$, 'app.is_china_work_contact(p.company_id,p.department_id,p.id)'),
    ('app.china_work_order(uuid,text,text,text,uuid,timestamptz)', 'and department_id=app.work_department(''china'')',
      'and app.work_department_matches(company_id,department_id,''china'')'),
    ('app.read_material_requests(text,uuid,integer)', 'p.department_id=app.work_department(''china'')',
      'app.work_department_identity(p.company_id,p.department_id)=app.work_department(''china'')'),
    ('app.write_material_request(text,uuid,integer,integer,text,uuid,jsonb,text,uuid,integer)',
      'p.department_id=app.work_department(''china'')', 'app.work_department_matches(p.company_id,p.department_id,''china'')'),
    ('app.material_nudge_workspace(text,uuid,integer)', 'recipient.department_id is distinct from app.work_department(''china'')',
      'app.work_department_identity(recipient.company_id,recipient.department_id) is distinct from app.work_department(''china'')'),
    ('app.save_work_request(uuid,bigint,jsonb,uuid)', 'p.department_id=app.work_department(r.owner)',
      'app.work_department_matches(p.company_id,p.department_id,r.owner,false)'),
    ('app.save_work_request_settings(text,bigint,jsonb)', 'p.department_id = app.work_department(p_owner)',
      'app.work_department_matches(p.company_id,p.department_id,p_owner,false)'),
    ('app.apply_work_request_categories()', 'p.department_id=app.work_department(new.owner)',
      'app.work_department_matches(p.company_id,p.department_id,new.owner,false)'),
    ('app.assign_work_request_category(uuid,text,uuid,bigint)', 'p.department_id=app.work_department(row.owner)',
      'app.work_department_matches(p.company_id,p.department_id,row.owner,false)'),
    ('app.transfer_employee_departure_work(uuid,uuid,uuid,uuid,jsonb,text,uuid,timestamptz)',
      'p.department_id = app.work_department(group_choice.owner)',
      'app.work_department_matches(p.company_id,p.department_id,group_choice.owner)'),
    ('app.transfer_selected_departure_item(uuid,uuid,uuid,uuid,jsonb,text,uuid,timestamptz,text)',
      'p.department_id = app.work_department(group_choice.owner)',
      'app.work_department_matches(p.company_id,p.department_id,group_choice.owner)'),
    ('app.save_department_work_part(uuid,text,boolean,text,boolean)', '  return v_id;',
      $after$  insert into app.department_work_parents (department_id, permission_department_id)
  select v_id, parent.id
  from public.departments parent
  where parent.id = app.work_department_identity(v_company,v_reference.id)
    and parent.company_id = v_company
    and parent.id in (app.work_department('planning'),app.work_department('md'),app.work_department('china'));
  return v_id;$after$),
    ('app.department_workforce_mode(uuid,uuid)', 'w.department_id=p_department',
      'w.department_id=app.workforce_policy_department(p_company,p_department)'),
    ('app.department_workforce_mode(uuid,uuid)', 'p_department=''bf926822-910c-422f-9c17-5fd3d8ddb3ba''',
      'app.work_department_identity(p_company,p_department)=app.work_department(''china'')')
  ) as changes(signature, old_value, new_value)
  loop
    definition := replace(pg_get_functiondef(patch.signature::regprocedure), chr(13), '');
    if strpos(definition, patch.old_value) = 0
      or strpos(substr(definition, strpos(definition, patch.old_value) + length(patch.old_value)), patch.old_value) <> 0 then
      raise exception 'Review work department permission change for % before applying', patch.signature;
    end if;
    execute replace(definition, patch.old_value, patch.new_value);
  end loop;
end
$migration$;

alter policy china_work_assignees_insert on public.china_work_assignees
with check (
  company_id = (select app.permission_company_id())
  and (select app.china_work_screen_role()) = 'manager'
  and exists (
    select from public.profiles p
    join public.departments d on d.id = p.department_id and d.company_id = p.company_id and d.is_active
    where p.id = china_work_assignees.profile_id and p.status = 'active'
      and p.company_id = china_work_assignees.company_id
      and app.work_department_matches(p.company_id,p.department_id,'china')
  )
);

notify pgrst, 'reload schema';
