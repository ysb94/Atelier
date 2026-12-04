alter table public.brands add column display_order integer
  check (display_order is null or display_order >= 0);

create function app.guard_brand_display_order() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user not in ('authenticated', 'anon') then return new; end if;
  if tg_op = 'INSERT' and new.display_order is null then return new; end if;
  if tg_op = 'UPDATE' and new.display_order is not distinct from old.display_order then return new; end if;
  if new.company_id is distinct from app.permission_company_id() or not app.permission_allowed('brand.manage') then
    raise exception '브랜드 순서를 바꿀 권한이 없습니다.' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger guard_brand_display_order
before insert or update of display_order on public.brands
for each row execute function app.guard_brand_display_order();

create function app.save_brand_display_order(p_expected uuid[], p_order uuid[]) returns void
language plpgsql security definer set search_path = '' as $$
declare
  company uuid := app.permission_company_id();
  current_order uuid[];
begin
  if company is null or not app.permission_allowed('brand.manage') then
    raise exception '브랜드 순서를 바꿀 권한이 없습니다.' using errcode = '42501';
  end if;

  perform 1 from public.companies c where c.id = company for update;
  perform 1 from public.brands b where b.company_id = company order by b.id for update;
  select coalesce(array_agg(b.id order by b.display_order nulls last, b.name, b.id), '{}'::uuid[])
  into current_order from public.brands b where b.company_id = company;

  if p_expected is distinct from current_order then
    raise exception '다른 곳에서 브랜드 목록이나 순서가 변경되었습니다.' using errcode = 'PT409';
  end if;
  if p_order is null or cardinality(p_order) <> cardinality(current_order)
    or not (p_order @> current_order and current_order @> p_order) then
    raise exception '현재 회사의 브랜드를 한 번씩 선택해 주세요.' using errcode = '22023';
  end if;

  update public.brands b set display_order = (requested.position - 1)::integer
  from unnest(p_order) with ordinality as requested(id, position)
  where b.company_id = company and b.id = requested.id
    and b.display_order is distinct from (requested.position - 1)::integer;
end;
$$;

create function public.save_brand_display_order(p_expected uuid[], p_order uuid[]) returns void
language sql security invoker set search_path = '' as $$
  select app.save_brand_display_order(p_expected, p_order);
$$;

revoke all on function app.guard_brand_display_order() from public, anon, authenticated;
revoke all on function app.save_brand_display_order(uuid[], uuid[]), public.save_brand_display_order(uuid[], uuid[]) from public, anon;
grant execute on function app.save_brand_display_order(uuid[], uuid[]), public.save_brand_display_order(uuid[], uuid[]) to authenticated;
notify pgrst, 'reload schema';
