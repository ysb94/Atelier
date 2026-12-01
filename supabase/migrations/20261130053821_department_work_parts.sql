alter table public.departments
  add column organization_group text,
  add column organization_part text,
  add constraint departments_organization_part_check check (
    organization_part is null or (
      organization_group is not null and btrim(organization_group) <> ''
      and organization_part = btrim(organization_part) and char_length(organization_part) between 1 and 40
    )
  );

-- Keep the department UUID and the name consumed by older permission and work code.
update public.departments d
set organization_group = btrim(parsed.names[1]), organization_part = btrim(parsed.names[2])
from (
  select id, regexp_match(btrim(name), '^(.+)_\[([^\[\]]+)\]$') as names
  from public.departments
) parsed
where d.id = parsed.id and char_length(btrim(parsed.names[2])) between 1 and 40;

create unique index departments_organization_part_unique
  on public.departments (company_id, organization_group, lower(organization_part))
  where organization_part is not null;

create function app.save_department_work_part(
  p_reference_id uuid, p_part_name text, p_is_active boolean,
  p_previous_name text, p_previous_active boolean
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_company uuid := app.permission_company_id();
  v_reference public.departments%rowtype;
  v_name text := btrim(p_part_name);
  v_group text;
  v_id uuid;
begin
  if auth.uid() is null or v_company is null or not (app.can_edit_org_assignment() or app.permission_allowed('org.manage') or app.is_admin()) then
    raise exception using errcode = '42501', message = '업무 파트를 관리할 권한이 필요합니다.';
  end if;
  if v_name is null or char_length(v_name) not between 1 and 40 or p_is_active is null then
    raise exception using errcode = '22023', message = '업무 파트 이름은 1~40자로 입력해 주세요.';
  end if;

  select * into v_reference from public.departments d
  where d.id = p_reference_id and d.company_id = v_company for update;
  if not found then
    raise exception using errcode = 'P0002', message = '회사의 부서를 찾을 수 없습니다.';
  end if;

  if p_previous_name is not null then
    if v_reference.organization_part is null then
      raise exception using errcode = '22023', message = '업무 파트에 대해서만 이 기능을 사용할 수 있습니다.';
    end if;
    if v_reference.organization_part = v_name and v_reference.is_active = p_is_active then
      return v_reference.id;
    end if;
    if v_reference.organization_part is distinct from p_previous_name or v_reference.is_active is distinct from p_previous_active then
      raise exception using errcode = '40001', message = '다른 사람이 업무 파트를 변경했습니다. 최신 내용을 확인해 주세요.';
    end if;
    if v_reference.is_active is distinct from p_is_active and not app.is_admin() then
      raise exception using errcode = '42501', message = '사용 상태는 회사 부서 관리자만 변경할 수 있습니다.';
    end if;
    update public.departments set organization_part = v_name, is_active = p_is_active where id = v_reference.id;
    return v_reference.id;
  end if;

  v_group := coalesce(v_reference.organization_group, v_reference.name);
  if v_reference.organization_group is null then
    update public.departments set organization_group = v_group where id = v_reference.id;
  end if;
  v_id := gen_random_uuid();
  insert into public.departments (id, company_id, name, sort_order, is_active, organization_group, organization_part)
  values (v_id, v_company, '업무 파트 ' || v_id, v_reference.sort_order, p_is_active, v_group, v_name);
  return v_id;
end;
$$;

create function public.save_department_work_part(
  p_reference_id uuid, p_part_name text, p_is_active boolean,
  p_previous_name text default null, p_previous_active boolean default null
) returns uuid language sql security invoker set search_path = '' as $$
  select app.save_department_work_part(p_reference_id, p_part_name, p_is_active, p_previous_name, p_previous_active);
$$;

revoke all on function app.save_department_work_part(uuid, text, boolean, text, boolean) from public, anon;
revoke all on function public.save_department_work_part(uuid, text, boolean, text, boolean) from public, anon;
grant execute on function app.save_department_work_part(uuid, text, boolean, text, boolean) to authenticated;
grant execute on function public.save_department_work_part(uuid, text, boolean, text, boolean) to authenticated;
