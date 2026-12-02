create function app.managed_work_notice_permitted_entities(p_entities uuid[])
returns setof uuid
language plpgsql stable strict security definer set search_path='' as $$
declare
  company uuid := app.permission_company_id();
begin
  if company is null then
    raise exception '활성 직원 계정이 필요합니다.' using errcode='42501';
  end if;

  return query
    with entity_ids as materialized (
      select distinct entity_id from unnest(p_entities) as ids(entity_id)
      where entity_id is not null
    ), request_targets as materialized (
      select r.id as entity_id, r.employee_id
      from entity_ids i
      join public.company_leave_requests r on r.id=i.entity_id
      join public.profiles p on p.id=r.employee_id and p.company_id=company
    ), targets as materialized (
      select i.entity_id, coalesce(r.employee_id,h.employee_id) as employee_id
      from entity_ids i
      left join request_targets r using (entity_id)
      left join (
        select d.id as entity_id, d.employee_id
        from app.holiday_work_days d
        join public.profiles p on p.id=d.employee_id and p.company_id=company
      ) h on h.entity_id=i.entity_id and r.entity_id is null
    ), employees as materialized (
      -- Prevent the mode filter from running before employee deduplication.
      select distinct employee_id from targets where employee_id is not null
    ), permitted_employees as materialized (
      select employee_id
      from employees
      where app.workforce_mode(employee_id)='head-office'
    )
    select t.entity_id
    from targets t left join permitted_employees p using (employee_id)
    where t.employee_id is null or p.employee_id is not null;
end $$;

-- This helper answers only the same work-scope check already available to
-- authenticated callers. Source readers still enforce their own RLS.
revoke all on function app.managed_work_notice_permitted_entities(uuid[]) from public, anon, authenticated;
grant execute on function app.managed_work_notice_permitted_entities(uuid[]) to authenticated;

create or replace function app.list_my_managed_work_notifications() returns jsonb
language plpgsql stable security invoker set search_path='' as $$
begin
  if app.permission_company_id() is null then
    raise exception '활성 직원 계정이 필요합니다.' using errcode='42501';
  end if;

  return (
    with notices as materialized (
      select n.item, n.ordinality,
        case when n.item->>'entity_id' ~* '^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$'
          then (n.item->>'entity_id')::uuid end as entity_id
      from jsonb_array_elements(public.list_my_home_work_notifications()) with ordinality n(item,ordinality)
      where coalesce(n.item->>'event_type','') <> 'checkout'
         or (select app.hr_notice_target_in_scope(null,'self'))
    ), permitted as materialized (
      select entity_id
      from app.managed_work_notice_permitted_entities((
        select array_agg(entity_id) from notices where entity_id is not null
      )) p(entity_id)
    )
    select coalesce(jsonb_agg(n.item order by n.ordinality),'[]'::jsonb)
    from notices n
    where (n.entity_id is null and (select app.hr_notice_target_in_scope(null,'work')))
       or n.entity_id in (select entity_id from permitted)
  );
end $$;
