-- Keep base notices as individual API rows so PostgREST still applies its existing row cap.
-- The existing extra notice RPC returns a JSON array, which belongs on the first API row.
create function public.list_my_leave_notice_inbox(p_employee_id uuid)
returns table(ordinal bigint, base_notice jsonb, extra_notices jsonb)
language plpgsql stable security invoker set search_path='' as $$
declare
  extras jsonb;
begin
  if auth.uid() is null or p_employee_id is distinct from auth.uid() then
    raise exception '본인의 연차 안내만 조회할 수 있습니다.' using errcode='42501';
  end if;
  extras := public.list_my_extra_leave_notices();

  return query
    select coalesce(n.row_no,1), n.notice,
      case when n.row_no is null or n.row_no=1 then extras end
    from (select 1) seed
    left join (
      select row_number() over (order by b.issued_at desc) row_no, to_jsonb(b) notice
      from (
        select id,company_id,employee_id,recipient_name,hire_date,reset_date,expires_on,phase,
          scheduled_on,remaining_days,title,body,issued_at,read_at,viewed_at,confirmed_at
        from public.leave_usage_notices
        where employee_id=p_employee_id
        order by issued_at desc
      ) b
    ) n on true
    order by n.row_no;
end;
$$;

revoke all on function public.list_my_leave_notice_inbox(uuid) from public,anon,authenticated;
grant execute on function public.list_my_leave_notice_inbox(uuid) to authenticated;
