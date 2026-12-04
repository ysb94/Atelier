create table app.china_purchase_dispatches (
  company_id uuid not null,
  draft_id uuid not null,
  quantity_revision uuid not null,
  brand_id uuid not null,
  sent_by uuid not null,
  sent_at timestamptz not null default now(),
  sku_count integer not null check (sku_count > 0),
  confirmation_key text,
  primary key (company_id, draft_id, quantity_revision),
  unique (company_id, draft_id, confirmation_key)
);

-- Imported SKUs can exist before any dispatch. Keep them if catalog data becomes unavailable.
create table app.china_outbound_purchase_skus (
  company_id uuid not null,
  brand_id uuid not null,
  sku text not null check (sku collate "C" ~ '^[A-Z]{1,12}[0-9]{4}$'),
  id uuid not null default gen_random_uuid() unique,
  draft_id uuid,
  quantity_revision uuid,
  color_id uuid,
  style_id uuid,
  chinese_name text not null default '',
  created_at timestamptz not null default now(),
  primary key (company_id, brand_id, sku),
  check (num_nonnulls(draft_id, quantity_revision, color_id) in (0, 3)),
  foreign key (company_id, draft_id, quantity_revision)
    references app.china_purchase_dispatches (company_id, draft_id, quantity_revision)
);

create index china_outbound_purchase_skus_dispatch
  on app.china_outbound_purchase_skus (company_id, draft_id, quantity_revision);
alter table app.china_purchase_dispatches enable row level security;
alter table app.china_outbound_purchase_skus enable row level security;
revoke all on table app.china_purchase_dispatches, app.china_outbound_purchase_skus
  from public, anon, authenticated;

create function app.china_purchase_photo(p_draft uuid, p_specs jsonb, p_color_id uuid,
  p_issued_url text, p_catalog_url text, p_representative_url text)
returns text language sql stable set search_path = '' as $$
  select candidate.url
  from (values
    (1, p_issued_url),
    (2, p_catalog_url),
    (3, (select v.payload #>> '{}' from public.draft_visual_content v
      join public.draft_colors c on c.draft_id = v.draft_id and c.id = p_color_id
      where v.draft_id = p_draft and v.kind = 'color-photo'
        and v.entry_key = p_color_id::text and v.photo_current)),
    (4, case when p_specs->'colorImageChoices'->>p_color_id::text = 'Image'
      then p_specs->'colorPhotoUrls'->>p_color_id::text end),
    (5, p_representative_url)
  ) candidate(priority, url)
  where case
    when left(candidate.url, 5) = 'data:' then
      candidate.url collate "C" ~ '^data:image/(jpeg|png|webp|gif|avif);base64,[A-Za-z0-9+/]+={0,2}$'
    else length(candidate.url) <= 4096 and candidate.url ~* '^https?://[^[:space:]]+$'
  end
  order by candidate.priority limit 1;
$$;

create function app.list_china_outbound_purchase_products()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_company uuid := app.permission_company_id();
begin
  if auth.uid() is null or v_company is null
    or not coalesce(app.china_work_screen_role() in ('manager', 'worker'), false) then
    raise exception '중국팀 발주 상품을 조회할 권한이 없습니다.' using errcode = '42501';
  end if;

  -- Return one JSON array, independent of the Data API's row cap.
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', item.id, 'brandId', item.brand_id, 'sku', item.sku,
      'brandName', coalesce(nullif(btrim(b.name_ko), ''), nullif(btrim(b.name), '')),
      'brandCode', upper(nullif(btrim(b.slug), '')),
      'name', product.name,
      'chineseName', item.chinese_name,
      'imageUrl', case when left(photo.url, 5) <> 'data:' then photo.url end,
      'photoAvailable', photo.url is not null,
      'lookupPending', coalesce(nullif(btrim(b.name_ko), ''), nullif(btrim(b.name), '')) is null
        or nullif(btrim(b.slug), '') is null or product.name is null or photo.url is null,
      'createdAt', item.created_at, 'sentAt', dispatch.sent_at
    ) order by coalesce(dispatch.sent_at, item.created_at) desc, item.brand_id, item.sku)
    from app.china_outbound_purchase_skus item
    left join app.china_purchase_dispatches dispatch using (company_id, draft_id, quantity_revision)
    join public.brands b on b.id = item.brand_id and b.company_id = item.company_id
    left join public.styles issued on issued.id = item.style_id and issued.brand_id = b.id
      and upper(regexp_replace(issued.style_no, '\s+', '', 'g')) = item.sku
    left join public.styles catalog on catalog.brand_id = b.id and catalog.style_no = item.sku
    left join lateral (
      select coalesce(nullif(btrim(issued.name), ''), nullif(btrim(catalog.name), '')) as name
    ) product on true
    left join public.product_drafts d on d.company_id = item.company_id and d.brand_id = item.brand_id and d.id = item.draft_id
    cross join lateral app.china_purchase_photo(d.id, d.specs, item.color_id,
      issued.values->>'imageUrl', catalog.values->>'imageUrl', d.image_url) photo(url)
    where item.company_id = v_company and app.can_read_brand(item.brand_id)
  ), '[]'::jsonb);
end
$$;

create function app.get_china_outbound_purchase_photo(p_item_id uuid)
returns text language plpgsql stable security definer set search_path = '' as $$
declare
  v_company uuid := app.permission_company_id();
begin
  if auth.uid() is null or v_company is null
    or not coalesce(app.china_work_screen_role() in ('manager', 'worker'), false) then
    raise exception '중국팀 발주 상품을 조회할 권한이 없습니다.' using errcode = '42501';
  end if;
  return (
    select app.china_purchase_photo(d.id, d.specs, item.color_id,
      issued.values->>'imageUrl', catalog.values->>'imageUrl', d.image_url)
    from app.china_outbound_purchase_skus item
    join public.brands b on b.id = item.brand_id and b.company_id = item.company_id
    left join public.styles issued on issued.id = item.style_id and issued.brand_id = b.id
      and upper(regexp_replace(issued.style_no, '\s+', '', 'g')) = item.sku
    left join public.styles catalog on catalog.brand_id = b.id and catalog.style_no = item.sku
    left join public.product_drafts d on d.company_id = item.company_id and d.brand_id = item.brand_id and d.id = item.draft_id
    where item.id = p_item_id and item.company_id = v_company and app.can_read_brand(item.brand_id)
  );
end
$$;

create function public.list_china_outbound_purchase_products()
returns jsonb language sql stable security invoker set search_path = '' as $$
  select app.list_china_outbound_purchase_products();
$$;

create function public.get_china_outbound_purchase_photo(p_item_id uuid)
returns text language sql stable security invoker set search_path = '' as $$
  select app.get_china_outbound_purchase_photo(p_item_id);
$$;

revoke all on function app.china_purchase_photo(uuid,jsonb,uuid,text,text,text),
  app.list_china_outbound_purchase_products(), public.list_china_outbound_purchase_products(),
  app.get_china_outbound_purchase_photo(uuid), public.get_china_outbound_purchase_photo(uuid)
  from public, anon, authenticated;
grant execute on function app.list_china_outbound_purchase_products(), public.list_china_outbound_purchase_products(),
  app.get_china_outbound_purchase_photo(uuid), public.get_china_outbound_purchase_photo(uuid) to authenticated;

notify pgrst, 'reload schema';
