-- Read only the signed-in employee's events in one Seoul calendar month.
create index meeting_rounds_company_start_idx
  on public.meeting_rounds(company_id, starts_at)
  where deleted_at is null and starts_at is not null;

create function app.my_schedule_meetings(p_month date) returns jsonb
language sql stable security definer set search_path = '' as $$
  with viewer as materialized (
    select auth.uid() as id, app.meeting_company_id() as company_id
    where p_month between date '0001-01-01' and date '9999-12-01'
      and extract(day from p_month) = 1
  ), visible_events as (
    select s.id as series_id, r.id, r.round_no, s.title, s.kind,
      coalesce(nullif(host.display_name, ''), '이름 없음') as host_name,
      s.host_id = v.id as is_host,
      date_trunc('minute', r.starts_at at time zone 'Asia/Seoul') as starts_local,
      coalesce(r.duration_minutes, s.duration_minutes) as duration_minutes
    from viewer v
    join public.meeting_rounds r on r.company_id = v.company_id
    join public.meeting_series s on s.id = r.series_id and s.company_id = v.company_id
    join public.profiles host on host.id = s.host_id and host.company_id = v.company_id
    where r.deleted_at is null and s.deleted_at is null
      and r.starts_at >= (p_month::timestamp at time zone 'Asia/Seoul')
      and r.starts_at < ((p_month + interval '1 month') at time zone 'Asia/Seoul')
      and (
        s.host_id = v.id
        or (
          s.phase = 'published' and r.confirmed_at is not null
          and exists (
            select 1 from app.meeting_round_people_rows(r.id) person
            where person.profile_id = v.id and person.role = 'attendee'
          )
          and not coalesce((app.meeting_round_decision(r.id)->'excludedIds') ? v.id::text, false)
          and (
            s.kind = 'meeting'
            or (
              app.meeting_round_can_read(r.id)
              and exists (
                select 1 from public.meeting_invitations i
                where i.round_id = r.id and i.profile_id = v.id
                  and i.schedule_version = r.schedule_version and i.status = 'available'
              )
            )
          )
        )
      )
  ), timed_events as (
    select *, starts_local + make_interval(mins => duration_minutes) as ends_local
    from visible_events
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', id, 'seriesId', series_id, 'round', round_no, 'title', title,
    'kind', kind, 'hostName', host_name, 'isHost', is_host,
    'date', to_char(starts_local, 'YYYY-MM-DD'), 'start', to_char(starts_local, 'HH24:MI'),
    'end', case when ends_local::date > starts_local::date then '다음 날 ' else '' end
      || to_char(ends_local, 'HH24:MI')
  ) order by starts_local, id), '[]'::jsonb)
  from timed_events;
$$;

create function public.list_my_schedule_meetings(p_month date) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select app.my_schedule_meetings(p_month);
$$;

revoke all on function app.my_schedule_meetings(date), public.list_my_schedule_meetings(date) from public, anon;
grant execute on function app.my_schedule_meetings(date), public.list_my_schedule_meetings(date) to authenticated;
notify pgrst, 'reload schema';
