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
    ) || case when representative.path is null then '{}'::jsonb
      else jsonb_build_object('representativeImagePath', representative.path) end
      order by coalesce(dispatch.sent_at, item.created_at) desc, item.brand_id, item.sku)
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
      select candidate.path
      from (values
        (1, issued.id, issued.values->>'productImagePath'),
        (2, catalog.id, catalog.values->>'productImagePath')
      ) candidate(priority, style_id, path)
      cross join lateral (select app.product_image_path_parts(candidate.path) as parts) parsed
      where candidate.style_id is not null
        and parts[1] = item.company_id::text
        and (parts[2] = 'draft' or (parts[3] = item.brand_id::text and parts[4] = candidate.style_id::text))
        and app.product_image_storage_access(candidate.path, false)
      order by candidate.priority limit 1
    ) representative on true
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
