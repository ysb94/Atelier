-- Keep the incident permission local to adjustment and confirmation RPCs.
create function app.can_manage_attendance_incidents(p_company uuid)
returns boolean
language sql stable security invoker set search_path='' as $$
  select p_company is not null and auth.uid() is not null and (
    coalesce(app.permission_allowed('org.manage','company',p_company),false)
    or (
      app.is_operations_department_member()
      and exists (
        select 1 from public.profiles p
        join public.departments d on d.id=p.department_id and d.company_id=p.company_id
        where p.id=auth.uid() and p.company_id=p_company and d.is_active
      )
    )
  );
$$;
revoke all on function app.can_manage_attendance_incidents(uuid) from public,anon,authenticated;

create function app.attendance_incident_target_in_scope(p_company uuid,p_employee uuid)
returns boolean
language sql stable security invoker set search_path='' as $$
  select exists (
    select 1 from public.profiles p where p.id=p_employee and p.company_id=p_company and p.status='active'
      and app.workforce_mode(p.id)='head-office'
  );
$$;
revoke all on function app.attendance_incident_target_in_scope(uuid,uuid) from public,anon,authenticated;

-- Apply only to the expected guards so existing definitions, settings and ACLs are retained.
do $migration$
declare
  target regprocedure;
  definition text;
  lookup_anchor text;
  old_guard constant text := 'coalesce(app.permission_allowed(''org.manage'',''company'',company),false)';
  new_guard constant text := 'app.can_manage_attendance_incidents(company)';
  adjustment_query constant text := $query$      case when can_edit then a.reason else null end,
      case when can_edit then a.changed_at::text else null end
    from app.attendance_incident_adjustments a
    where a.company_id=company and (p_employee is null or a.employee_id=p_employee)
      and a.work_date between p_from and p_to and (a.minutes is not null or can_edit);$query$;
  scoped_adjustment_query constant text := $query$      case when access.can_edit then a.reason else null end,
      case when access.can_edit then a.changed_at::text else null end
    from app.attendance_incident_adjustments a
    cross join lateral (
      select can_edit_company or (can_edit and app.attendance_incident_target_in_scope(company,a.employee_id)) as can_edit
    ) access
    where a.company_id=company and (p_employee is null or a.employee_id=p_employee)
      and a.work_date between p_from and p_to
      and (access.can_edit or (a.minutes is not null and (can_review or coalesce(p_employee=actor,false)
        or (p_employee is not null and coalesce(app.can_manage_late_statement(p_employee),false)))));$query$;
  confirmation_query constant text := 'where c.company_id=company and c.work_date between p_from and p_to;';
begin
  foreach target in array array[
    'app.list_attendance_incident_adjustments(date,date,uuid)'::regprocedure,
    'app.save_attendance_incident_adjustment(uuid,date,text,integer,text,text)'::regprocedure,
    'app.list_attendance_incident_confirmations(date,date)'::regprocedure,
    'app.confirm_attendance_incident(uuid,date,text)'::regprocedure
  ] loop
    definition := pg_get_functiondef(target);
    if array_length(string_to_array(definition,old_guard),1) is distinct from 2 then
      raise exception 'Unexpected attendance incident permission guard in %', target;
    end if;
    definition := replace(definition,old_guard,new_guard);
    if target = 'app.list_attendance_incident_adjustments(date,date,uuid)'::regprocedure then
      lookup_anchor := replace(adjustment_query,E'\r\n',E'\n');
      if strpos(definition,lookup_anchor)=0 then
        lookup_anchor := replace(lookup_anchor,E'\n',E'\r\n');
      end if;
      if array_length(string_to_array(definition,lookup_anchor),1) is distinct from 2
         or array_length(string_to_array(definition,'  can_edit boolean :='),1) is distinct from 2 then
        raise exception 'Unexpected attendance adjustment lookup in %', target;
      end if;
      definition := replace(definition,'  can_edit boolean :=',
        '  can_edit_company boolean := '||old_guard||E';\n  can_edit boolean :=');
      definition := replace(definition,lookup_anchor,scoped_adjustment_query);
    elsif target = 'app.list_attendance_incident_confirmations(date,date)'::regprocedure then
      if array_length(string_to_array(definition,confirmation_query),1) is distinct from 2 then
        raise exception 'Unexpected attendance confirmation lookup in %', target;
      end if;
      definition := replace(definition,confirmation_query,
        rtrim(confirmation_query,';')||E'\n      and (('||old_guard||' or coalesce(app.company_review_company_id()=company,false))'
        ||E'\n        or app.attendance_incident_target_in_scope(company,c.employee_id));');
    end if;
    execute replace(replace(definition,
      '운영지원만 근태 판정을 수정할 수 있습니다.','운영지원팀 재직 직원 또는 회사 조직 관리 권한이 있어야 근태 판정을 수정할 수 있습니다.'),
      '운영지원만 근태를 확인 처리할 수 있습니다.','운영지원팀 재직 직원 또는 회사 조직 관리 권한이 있어야 근태를 확인 처리할 수 있습니다.');
  end loop;
end;
$migration$;
