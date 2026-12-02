alter table app.china_outbound_purchase_skus
  add unique (company_id, brand_id, id);

create table app.china_outbound_factories (
  company_id uuid not null,
  id uuid not null,
  name text not null check (name <> '' and name = regexp_replace(name, '^[[:space:]]+|[[:space:]]+$', '', 'g')),
  revision uuid not null default gen_random_uuid(),
  primary key (company_id, id)
);

create unique index china_outbound_factories_company_name
  on app.china_outbound_factories (company_id, lower(name));

create table app.china_outbound_product_settings (
  company_id uuid not null,
  brand_id uuid not null,
  item_id uuid not null,
  box_quantities integer[] not null,
  revision uuid not null default gen_random_uuid(),
  primary key (company_id, brand_id, item_id),
  foreign key (company_id, brand_id, item_id)
    references app.china_outbound_purchase_skus (company_id, brand_id, id) on delete cascade,
  check (coalesce(array_dims(box_quantities) = '[1:2]', false)
    and (box_quantities[1] is null or box_quantities[1] > 0)
    and (box_quantities[2] is null or box_quantities[2] > 0))
);

create table app.china_outbound_product_factories (
  company_id uuid not null,
  brand_id uuid not null,
  item_id uuid not null,
  factory_id uuid not null,
  position integer not null check (position > 0),
  primary key (company_id, brand_id, item_id, factory_id),
  unique (company_id, brand_id, item_id, position),
  foreign key (company_id, brand_id, item_id)
    references app.china_outbound_product_settings (company_id, brand_id, item_id) on delete cascade,
  foreign key (company_id, factory_id)
    references app.china_outbound_factories (company_id, id)
);

create index china_outbound_product_factories_factory
  on app.china_outbound_product_factories (company_id, factory_id);

alter table app.china_outbound_factories enable row level security;
alter table app.china_outbound_product_settings enable row level security;
alter table app.china_outbound_product_factories enable row level security;
revoke all on table app.china_outbound_factories, app.china_outbound_product_settings,
  app.china_outbound_product_factories from public, anon, authenticated;

create function app.china_outbound_settings_company()
returns uuid language plpgsql stable set search_path = '' as $$
declare
  v_company uuid := app.permission_company_id();
begin
  if auth.uid() is null or v_company is null
    or not coalesce(app.china_work_screen_role() in ('manager', 'worker'), false) then
    raise exception '중국팀 출고 설정에 접근할 권한이 없습니다.' using errcode = '42501';
  end if;
  return v_company;
end
$$;

create function app.china_outbound_factory_json(p_factory app.china_outbound_factories)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('id', p_factory.id, 'name', p_factory.name, 'revision', p_factory.revision,
    'inUse', exists (select 1 from app.china_outbound_product_factories f
      where f.company_id = p_factory.company_id and f.factory_id = p_factory.id));
$$;

create function app.list_china_outbound_factories()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_company uuid := app.china_outbound_settings_company();
begin
  return coalesce((select jsonb_agg(app.china_outbound_factory_json(f) order by lower(f.name), f.id)
    from app.china_outbound_factories f where f.company_id = v_company), '[]'::jsonb);
end
$$;

create function app.save_china_outbound_factory(p_factory_id uuid, p_name text, p_expected_revision uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_company uuid := app.china_outbound_settings_company();
  v_name text := regexp_replace(p_name, '^[[:space:]]+|[[:space:]]+$', '', 'g');
  v_factory app.china_outbound_factories%rowtype;
begin
  if p_factory_id is null or nullif(v_name, '') is null or octet_length(lower(v_name)) > 1800 then
    raise exception '공장 이름을 확인해 주세요.' using errcode = '22023';
  end if;

  if p_expected_revision is null then
    insert into app.china_outbound_factories (company_id, id, name)
    values (v_company, p_factory_id, v_name)
    on conflict (company_id, id) do nothing
    returning * into v_factory;
  else
    update app.china_outbound_factories
    set name = v_name, revision = gen_random_uuid()
    where company_id = v_company and id = p_factory_id and revision = p_expected_revision
    returning * into v_factory;
  end if;
  if not found then
    raise exception '공장이 변경됐습니다. 다시 불러와 주세요.' using errcode = 'PT409';
  end if;
  return app.china_outbound_factory_json(v_factory);
end
$$;

create function app.delete_china_outbound_factory(p_factory_id uuid, p_expected_revision uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_company uuid := app.china_outbound_settings_company();
  v_id uuid;
begin
  if p_factory_id is null or p_expected_revision is null then
    raise exception '삭제할 공장과 버전을 확인해 주세요.' using errcode = '22023';
  end if;

  delete from app.china_outbound_factories
  where company_id = v_company and id = p_factory_id and revision = p_expected_revision
  returning id into v_id;
  if not found then
    raise exception '공장이 변경됐습니다. 다시 불러와 주세요.' using errcode = 'PT409';
  end if;
  return v_id;
end
$$;

create function app.save_china_outbound_product_settings(
  p_item_id uuid, p_expected_revision uuid, p_chinese_name text, p_box_quantities integer[], p_factory_ids uuid[]
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_company uuid := app.china_outbound_settings_company();
  v_brand uuid;
  v_revision uuid;
  v_factory_count integer;
begin
  if p_item_id is null or p_chinese_name is null
    or array_dims(p_box_quantities) is distinct from '[1:2]'
    or p_box_quantities[1] <= 0 or p_box_quantities[2] <= 0
    or coalesce(array_ndims(p_factory_ids), 0) <> 1
    or array_lower(p_factory_ids, 1) <> 1
    or cardinality(p_factory_ids) <> (select count(distinct id) from unnest(p_factory_ids) id) then
    raise exception '상품, 중국어 이름, Box 수량 두 칸 및 한 곳 이상의 공장을 확인해 주세요.' using errcode = '22023';
  end if;

  -- Lock the SKU even before its first settings row exists.
  select item.brand_id into v_brand
  from app.china_outbound_purchase_skus item
  join public.brands b on b.id = item.brand_id and b.company_id = item.company_id
  where item.company_id = v_company and item.id = p_item_id and app.can_read_brand(item.brand_id)
  for no key update of item;
  if not found then
    raise exception '이 출고 품목을 수정할 권한이 없습니다.' using errcode = '42501';
  end if;

  select revision into v_revision from app.china_outbound_product_settings
  where company_id = v_company and brand_id = v_brand and item_id = p_item_id;
  if v_revision is distinct from p_expected_revision then
    raise exception '상품 설정이 변경됐습니다. 다시 불러와 주세요.' using errcode = 'PT409';
  end if;

  -- Hold the selected factories against deletion until their assignments are written.
  perform 1 from app.china_outbound_factories
  where company_id = v_company and id = any(p_factory_ids)
  order by id for key share;
  get diagnostics v_factory_count = row_count;
  if v_factory_count <> cardinality(p_factory_ids) then
    raise exception '선택한 생산공장을 확인해 주세요.' using errcode = '22023';
  end if;

  insert into app.china_outbound_product_settings as current_settings
    (company_id, brand_id, item_id, box_quantities)
  values (v_company, v_brand, p_item_id, p_box_quantities)
  on conflict (company_id, brand_id, item_id) do update
  set box_quantities = excluded.box_quantities, revision = excluded.revision
  returning current_settings.revision into v_revision;

  delete from app.china_outbound_product_factories
  where company_id = v_company and brand_id = v_brand and item_id = p_item_id;
  insert into app.china_outbound_product_factories (company_id, brand_id, item_id, factory_id, position)
  select v_company, v_brand, p_item_id, id, position
  from unnest(p_factory_ids) with ordinality as selected(id, position);

  update app.china_outbound_purchase_skus
  set chinese_name = p_chinese_name
  where company_id = v_company and brand_id = v_brand and id = p_item_id;

  return jsonb_build_object('id', p_item_id, 'chineseName', p_chinese_name,
    'boxQuantities', p_box_quantities, 'factoryIds', p_factory_ids, 'settingsRevision', v_revision);
end
$$;

create function public.list_china_outbound_factories()
returns jsonb language sql stable security invoker set search_path = '' as $$
  select app.list_china_outbound_factories();
$$;

create function public.save_china_outbound_factory(p_factory_id uuid, p_name text, p_expected_revision uuid)
returns jsonb language sql security invoker set search_path = '' as $$
  select app.save_china_outbound_factory(p_factory_id, p_name, p_expected_revision);
$$;

create function public.delete_china_outbound_factory(p_factory_id uuid, p_expected_revision uuid)
returns uuid language sql security invoker set search_path = '' as $$
  select app.delete_china_outbound_factory(p_factory_id, p_expected_revision);
$$;

create function public.save_china_outbound_product_settings(
  p_item_id uuid, p_expected_revision uuid, p_chinese_name text, p_box_quantities integer[], p_factory_ids uuid[]
) returns jsonb language sql security invoker set search_path = '' as $$
  select app.save_china_outbound_product_settings(p_item_id, p_expected_revision, p_chinese_name, p_box_quantities, p_factory_ids);
$$;

revoke all on function app.china_outbound_settings_company(), app.china_outbound_factory_json(app.china_outbound_factories),
  app.list_china_outbound_factories(), public.list_china_outbound_factories(),
  app.save_china_outbound_factory(uuid,text,uuid), public.save_china_outbound_factory(uuid,text,uuid),
  app.delete_china_outbound_factory(uuid,uuid), public.delete_china_outbound_factory(uuid,uuid),
  app.save_china_outbound_product_settings(uuid,uuid,text,integer[],uuid[]),
  public.save_china_outbound_product_settings(uuid,uuid,text,integer[],uuid[]) from public, anon, authenticated;

grant execute on function app.list_china_outbound_factories(), public.list_china_outbound_factories(),
  app.save_china_outbound_factory(uuid,text,uuid), public.save_china_outbound_factory(uuid,text,uuid),
  app.delete_china_outbound_factory(uuid,uuid), public.delete_china_outbound_factory(uuid,uuid),
  app.save_china_outbound_product_settings(uuid,uuid,text,integer[],uuid[]),
  public.save_china_outbound_product_settings(uuid,uuid,text,integer[],uuid[]) to authenticated;

create or replace function app.list_china_outbound_purchase_products()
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
      'boxQuantities', coalesce(settings.box_quantities, array[null::integer, null::integer]),
      'factoryIds', coalesce(assignments.factory_ids, '{}'::uuid[]),
      'settingsRevision', settings.revision,
      'imageUrl', case when left(photo.url, 5) <> 'data:' then photo.url end,
      'photoAvailable', photo.url is not null,
      'lookupPending', coalesce(nullif(btrim(b.name_ko), ''), nullif(btrim(b.name), '')) is null
        or nullif(btrim(b.slug), '') is null or product.name is null or photo.url is null,
      'createdAt', item.created_at, 'sentAt', dispatch.sent_at
    ) order by coalesce(dispatch.sent_at, item.created_at) desc, item.brand_id, item.sku)
    from app.china_outbound_purchase_skus item
    left join app.china_purchase_dispatches dispatch using (company_id, draft_id, quantity_revision)
    left join app.china_outbound_product_settings settings
      on settings.company_id = item.company_id and settings.brand_id = item.brand_id and settings.item_id = item.id
    left join lateral (
      select array_agg(link.factory_id order by link.position) as factory_ids
      from app.china_outbound_product_factories link
      where link.company_id = settings.company_id and link.brand_id = settings.brand_id and link.item_id = settings.item_id
    ) assignments on true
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

notify pgrst, 'reload schema';
