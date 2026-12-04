-- Retain the existing list of company-wide operators, then require an explicit
-- scope for every future operator grant.
do $migration$
begin
  alter table public.impersonation_operators
    add column target_scope text not null default 'company'
    check (target_scope in ('company', 'china'));

  alter table public.impersonation_operators alter column target_scope drop default;
end
$migration$;

comment on column public.impersonation_operators.target_scope is
  'company: 같은 회사 재직 직원. china: 동일 회사 preview.use 지정이 있는 운영자에게 활성 중국팀·연결 파트의 일반 계정만 허용.';

create or replace function app.impersonation_subject(p_operator_id uuid, p_target_id uuid)
returns table (
  id uuid,
  email text,
  display_name text,
  job_position text,
  department_name text,
  company_id uuid
)
language sql stable security definer set search_path = ''
as $$
  select p.id, p.email, p.display_name, p.position, d.name, p.company_id
  from public.profiles operator
  join public.impersonation_operators allowed on allowed.profile_id = operator.id
  join public.profiles p
    on p.company_id = operator.company_id
   and p.status = 'active'
  left join public.departments d on d.id = p.department_id
  where operator.id = p_operator_id
    and operator.status = 'active'
    and operator.company_id is not null
    and (p_target_id is null or p.id = p_target_id)
    and (
      allowed.target_scope = 'company'
      or (
        allowed.target_scope = 'china'
        and exists (
          select 1 from public.permission_grants grant_scope
          where grant_scope.profile_id = operator.id
            and grant_scope.company_id = operator.company_id
            and grant_scope.permission = 'preview.use'
            and grant_scope.scope_kind = 'company'
            and grant_scope.scope_id = operator.company_id
        )
        and app.work_department_matches(p.company_id, p.department_id, 'china')
        and not exists (
          select 1 from public.impersonation_operators target
          where target.profile_id = p.id
        )
      )
    )
  order by d.name nulls last, p.display_name
$$;

notify pgrst, 'reload schema';
