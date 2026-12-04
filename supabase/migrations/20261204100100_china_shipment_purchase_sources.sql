-- Preserve the actual order quantities even when MD later confirms another revision.
alter table app.china_purchase_dispatches add column shipment_lines jsonb;

create function app.china_purchase_dispatch_shipment_lines(
  p_company uuid, p_brand uuid, p_draft uuid, p_revision uuid, p_sku_count integer
) returns jsonb language sql stable set search_path = '' as $$
  select case when count(*) = p_sku_count and count(distinct sku) = p_sku_count
    then jsonb_agg(jsonb_build_object('sku', sku, 'quantity', quantity) order by sku) end
  from (
    select c.id, upper(regexp_replace(issued.value->>'number', '\s+', '', 'g')) as sku,
      case when w.payload->'quantities'->>c.id::text ~ '^[0-9]{0,15}$'
        then coalesce(nullif(w.payload->'quantities'->>c.id::text, '')::bigint, 0) end as quantity
    from public.product_drafts d
    join public.draft_team_work w on w.draft_id = d.id and w.section = 'md-quantity'
      and w.confirmed and w.revision = p_revision
    join public.draft_colors c on c.draft_id = d.id and c.company_id = d.company_id
    join lateral jsonb_each(w.issued_style_numbers) issued on issued.key = c.id::text
    where d.company_id = p_company and d.brand_id = p_brand and d.id = p_draft
  ) source
  where sku collate "C" ~ '^[A-Z]{1,12}[0-9]{4}$' and quantity is not null;
$$;

-- Old dispatches without the exact confirmation revision cannot be reconstructed safely.
update app.china_purchase_dispatches d
set shipment_lines = app.china_purchase_dispatch_shipment_lines(
  d.company_id, d.brand_id, d.draft_id, d.quantity_revision, d.sku_count);

create function app.capture_china_purchase_shipment_lines()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.shipment_lines := app.china_purchase_dispatch_shipment_lines(
    new.company_id, new.brand_id, new.draft_id, new.quantity_revision, new.sku_count);
  if new.shipment_lines is null then
    raise exception '출고용 발주 수량을 확인해 주세요.' using errcode = '22023';
  end if;
  return new;
end
$$;

create trigger capture_china_purchase_shipment_lines
before insert on app.china_purchase_dispatches
for each row execute function app.capture_china_purchase_shipment_lines();

create function app.list_china_shipment_purchase_sources(p_company_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.china_shipment_owner(p_company_id);
  return (
    with readable as materialized (
      select d.brand_id, d.draft_id, d.quantity_revision, d.sent_at, d.shipment_lines
      from app.china_purchase_dispatches d
      join public.brands b on b.id = d.brand_id and b.company_id = d.company_id
      where d.company_id = p_company_id and app.can_read_brand(d.brand_id)
    ), rounds as (
      select d.*, line.sku, line.quantity,
        row_number() over (partition by d.brand_id, line.sku
          order by d.sent_at, d.draft_id, d.quantity_revision) as round_number
      from readable d
      cross join lateral jsonb_to_recordset(d.shipment_lines) as line(sku text, quantity bigint)
      where line.quantity > 0
    ), products as (
      select r.brand_id, r.sku,
        jsonb_agg(jsonb_build_object(
          'id', r.quantity_revision, 'number', r.round_number,
          'orderedOn', to_char(r.sent_at at time zone 'Asia/Seoul', 'YYYY-MM-DD'),
          'orderedQuantity', r.quantity
        ) order by r.round_number) as rounds
      from rounds r group by r.brand_id, r.sku
    )
    select jsonb_build_object(
      'unavailableDispatchCount', (select count(*) from readable d where d.shipment_lines is null),
      'products', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', coalesce(item.id::text, p.brand_id::text || ':' || p.sku),
          'brandId', p.brand_id, 'sku', p.sku,
          'brandCode', upper(nullif(btrim(b.slug), '')),
          'brandName', coalesce(nullif(btrim(b.name_ko), ''), nullif(btrim(b.name), '')),
          'name', coalesce(nullif(btrim(s.name), ''), p.sku), 'rounds', p.rounds,
          'imageUrl', case when length(s.values->>'imageUrl') <= 4096
            and s.values->>'imageUrl' ~* '^https?://[^[:space:]]+$' then s.values->>'imageUrl' end,
          'boxQuantities', settings.box_quantities,
          'factoryIds', array(select f.factory_id from app.china_outbound_product_factories f
            where f.company_id = p_company_id and f.brand_id = p.brand_id and f.item_id = item.id
            order by f.position)
        ) order by p.brand_id, p.sku)
        from products p
        join public.brands b on b.id = p.brand_id and b.company_id = p_company_id
        left join app.china_outbound_purchase_skus item
          on item.company_id = p_company_id and item.brand_id = p.brand_id and item.sku = p.sku
        left join public.styles s on s.brand_id = p.brand_id and s.style_no = p.sku
        left join app.china_outbound_product_settings settings
          on settings.company_id = p_company_id and settings.brand_id = p.brand_id and settings.item_id = item.id
      ), '[]'::jsonb)
    )
  );
end
$$;

create function public.list_china_shipment_purchase_sources(p_company_id uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select app.list_china_shipment_purchase_sources(p_company_id);
$$;

revoke all on function app.china_purchase_dispatch_shipment_lines(uuid,uuid,uuid,uuid,integer),
  app.capture_china_purchase_shipment_lines(), app.list_china_shipment_purchase_sources(uuid),
  public.list_china_shipment_purchase_sources(uuid) from public, anon, authenticated;
grant execute on function app.list_china_shipment_purchase_sources(uuid),
  public.list_china_shipment_purchase_sources(uuid) to authenticated;

notify pgrst, 'reload schema';
