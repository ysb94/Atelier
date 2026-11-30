create function public.save_member_department_assignments(p_changes jsonb)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_company uuid := app.permission_company_id();
  v_changes integer;
  v_saved integer;
begin
  if v_actor is null or v_company is null or not app.can_manage_personnel() or not app.can_edit_org_assignment() then
    raise exception using errcode = '42501', message = '직원 배치를 저장할 권한이 필요합니다.';
  end if;

  if p_changes is null or jsonb_typeof(p_changes) <> 'array' then
    raise exception using errcode = '22023', message = '저장할 직원 이동 목록을 확인해 주세요.';
  end if;
  v_changes := jsonb_array_length(p_changes);
  if v_changes = 0 or exists (
    select 1 from jsonb_array_elements(p_changes) as item(value)
    where jsonb_typeof(item.value) <> 'object'
      or not (item.value ?& array['profile_id', 'previous_department_id', 'department_id'])
  ) then
    raise exception using errcode = '22023', message = '저장할 직원 이동 목록을 확인해 주세요.';
  end if;
  if v_changes <> (
    select count(distinct change.profile_id)
    from jsonb_to_recordset(p_changes) as change(profile_id uuid)
  ) then
    raise exception using errcode = '22023', message = '같은 직원의 이동은 한 건만 저장할 수 있습니다.';
  end if;

  -- Lock the affected profiles in the same order for concurrent batch submissions.
  perform p.id
  from public.profiles p
  join jsonb_to_recordset(p_changes) as change(profile_id uuid) on change.profile_id = p.id
  where p.company_id = v_company and p.id <> v_actor
  order by p.id for update of p;

  with changes as (
    select * from jsonb_to_recordset(p_changes)
      as change(profile_id uuid, previous_department_id uuid, department_id uuid)
  ), departed as (
    select (entry.value->>'employeeId')::uuid as id
    from jsonb_array_elements(public.list_employee_departures()) as entry(value)
  )
  update public.profiles p
  set department_id = change.department_id
  from changes change
  where p.id = change.profile_id and p.company_id = v_company and p.id <> v_actor
    and p.status in ('active', 'disabled')
    and p.department_id is not distinct from change.previous_department_id
    and p.department_id is distinct from change.department_id
    and not exists (select 1 from departed where departed.id = p.id)
    and (change.department_id is null or exists (
      select 1 from public.departments d
      where d.id = change.department_id and d.company_id = v_company and d.is_active
    ));

  get diagnostics v_saved = row_count;
  if v_saved <> v_changes then
    raise exception using errcode = '40001', message = '일부 직원 또는 부서의 상태가 바뀌어 배치를 저장하지 못했습니다. 최신 소속을 확인해 주세요.';
  end if;
  return v_saved;
end;
$$;

revoke all on function public.save_member_department_assignments(jsonb) from public, anon;
grant execute on function public.save_member_department_assignments(jsonb) to authenticated;
