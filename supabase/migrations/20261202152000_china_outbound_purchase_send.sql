create function app.record_draft_china_purchase_order(p_draft_id uuid, p_revision uuid, p_confirmation_key text)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_actor uuid := auth.uid();
  v_company uuid := app.permission_company_id();
  v_draft public.product_drafts%rowtype;
  v_order public.draft_team_work%rowtype;
  v_quote app.draft_price_requests%rowtype;
  v_receipt app.china_purchase_dispatches%rowtype;
  v_manual jsonb;
  v_colors integer;
  v_issued jsonb;
  v_count integer;
begin
  if v_actor is null or v_company is null or not app.draft_write_allowed(p_draft_id) then
    raise exception '이 기획안을 전송할 권한이 없습니다.' using errcode = '42501';
  end if;
  -- Match the lock order used by quantity, color and price-request writers.
  select d.* into v_draft from public.product_drafts d
  where d.company_id = v_company and d.id = p_draft_id for no key update;
  if not found or not app.draft_write_allowed(p_draft_id) then
    raise exception '이 기획안을 전송할 권한이 없습니다.' using errcode = '42501';
  end if;
  select * into v_receipt from app.china_purchase_dispatches
  where company_id = v_company and draft_id = p_draft_id and quantity_revision = p_revision;
  if found then
    return jsonb_build_object('sentAt', v_receipt.sent_at, 'skuCount', v_receipt.sku_count);
  end if;

  select * into v_order from public.draft_team_work
  where draft_id = p_draft_id and section = 'md-quantity';
  if not found or not v_order.confirmed then
    raise exception '발주 수량을 먼저 확정해 주세요.' using errcode = '22023';
  end if;
  if p_revision is null or v_order.revision is distinct from p_revision then
    raise exception '발주 수량이 변경됐습니다. 다시 확인해 주세요.' using errcode = 'PT409';
  end if;
  if v_draft.brand_id is null or not app.can_read_brand(v_draft.brand_id) or exists (
    select 1 from public.brands b where b.id = v_draft.brand_id and b.company_id is distinct from v_company
  ) then
    raise exception '전송할 브랜드를 확인해 주세요.' using errcode = '42501';
  end if;

  select * into v_quote from app.draft_price_requests
  where company_id = v_company and draft_id = p_draft_id order by round desc limit 1;
  if v_quote.answered_at is null or v_draft.specs->>'confirmedPriceRequestId' is distinct from v_quote.id::text then
    raise exception '최신 중국팀 회신 단가를 먼저 확정해 주세요.' using errcode = '22023';
  end if;
  v_manual := v_draft.specs->'manualPrice';
  if jsonb_typeof(v_manual->'amounts') = 'object' and nullif(v_manual->>'savedAt', '') is not null then
    if not pg_input_is_valid(v_manual->>'savedAt', 'timestamptz') then
      raise exception '수기 단가 저장 시점을 확인해 주세요.' using errcode = '22023';
    end if;
    if (v_manual->>'savedAt')::timestamptz >= v_quote.requested_at then
      raise exception '수기 단가가 적용된 기획안은 중국팀에 전송할 수 없습니다.' using errcode = '22023';
    end if;
  end if;

  -- Only current confirmed colors are included. Deleted colors can remain in issuance history.
  select count(*)::integer, jsonb_agg(jsonb_build_object(
    'color_id', c.id,
    'sku', upper(regexp_replace(issued.item->>'number', '\s+', '', 'g')),
    'style_id', case when (issued.item->>'style_id') ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      then (issued.item->>'style_id')::uuid end
  ) order by c.sort_order, c.id)
  into v_colors, v_issued
  from public.draft_colors c
  cross join lateral (select v_order.issued_style_numbers->c.id::text as item) issued
  where c.company_id = v_company and c.draft_id = p_draft_id
    and jsonb_typeof(v_quote.amounts->c.id::text) = 'number'
    and (v_order.payload->'quantities' ? c.id::text);

  if v_colors = 0 or v_colors <> (select count(*) from public.draft_colors c where c.company_id = v_company and c.draft_id = p_draft_id)
    or exists (
      select 1 from jsonb_to_recordset(v_issued) as item(sku text)
      where sku is null or sku collate "C" !~ '^[A-Z]{1,12}[0-9]{4}$'
    ) then
    raise exception '현재 컬러의 확정 단가와 발급 품번을 확인해 주세요.' using errcode = '22023';
  end if;
  select count(distinct sku)::integer into v_count from jsonb_to_recordset(v_issued) as item(sku text);

  insert into app.china_purchase_dispatches
    (company_id, draft_id, quantity_revision, brand_id, sent_by, sku_count, confirmation_key)
  values (v_company, p_draft_id, p_revision, v_draft.brand_id, v_actor, v_count, p_confirmation_key)
  returning * into v_receipt;

  insert into app.china_outbound_purchase_skus as existing
    (company_id, brand_id, sku, draft_id, quantity_revision, color_id, style_id)
  select distinct on (item.sku)
    v_company, v_draft.brand_id, item.sku, p_draft_id, p_revision, item.color_id, item.style_id
  from jsonb_to_recordset(v_issued) as item(sku text, color_id uuid, style_id uuid)
  order by item.sku, item.color_id
  on conflict (company_id, brand_id, sku) do update
  set draft_id = excluded.draft_id,
      quantity_revision = excluded.quantity_revision,
      color_id = excluded.color_id,
      style_id = coalesce(existing.style_id, excluded.style_id)
  where existing.draft_id is null;

  return jsonb_build_object('sentAt', v_receipt.sent_at, 'skuCount', v_receipt.sku_count);
end
$$;

create function app.confirm_and_send_draft_china_purchase_order(
  p_draft_id uuid, p_payload jsonb, p_revision uuid, p_style_numbers jsonb
) returns setof public.draft_team_work language plpgsql security definer set search_path = '' as $$
declare
  v_company uuid := app.permission_company_id();
  v_confirmation_key text := encode(sha256(convert_to(jsonb_build_array(p_revision, p_payload, p_style_numbers)::text, 'UTF8')), 'hex');
  v_prior_revision uuid;
  v_order public.draft_team_work%rowtype;
begin
  if auth.uid() is null or v_company is null or not app.draft_write_allowed(p_draft_id) then
    raise exception '이 기획안을 전송할 권한이 없습니다.' using errcode = '42501';
  end if;
  perform 1 from public.product_drafts d where d.company_id = v_company and d.id = p_draft_id for no key update;
  if not found or not app.draft_write_allowed(p_draft_id) then
    raise exception '이 기획안을 전송할 권한이 없습니다.' using errcode = '42501';
  end if;

  select quantity_revision into v_prior_revision from app.china_purchase_dispatches
  where company_id = v_company and draft_id = p_draft_id and confirmation_key = v_confirmation_key;
  select * into v_order from public.draft_team_work where draft_id = p_draft_id and section = 'md-quantity';
  if v_prior_revision is not null and v_order.revision = v_prior_revision then
    return next v_order;
    return;
  end if;
  if v_prior_revision is not null or v_order.revision is distinct from p_revision then
    raise exception '발주 수량이 변경됐습니다. 다시 확인해 주세요.' using errcode = 'PT409';
  end if;

  select * into strict v_order
  from app.confirm_draft_order_with_style_numbers(p_draft_id, p_payload, p_revision, p_style_numbers);
  perform app.record_draft_china_purchase_order(p_draft_id, v_order.revision, v_confirmation_key);
  return next v_order;
end
$$;

create function public.confirm_and_send_draft_china_purchase_order(
  p_draft_id uuid, p_payload jsonb, p_revision uuid, p_style_numbers jsonb
) returns setof public.draft_team_work language sql security invoker set search_path = '' as $$
  select * from app.confirm_and_send_draft_china_purchase_order(p_draft_id, p_payload, p_revision, p_style_numbers);
$$;

revoke all on function app.record_draft_china_purchase_order(uuid,uuid,text),
  app.confirm_and_send_draft_china_purchase_order(uuid,jsonb,uuid,jsonb),
  public.confirm_and_send_draft_china_purchase_order(uuid,jsonb,uuid,jsonb)
  from public, anon, authenticated;
grant execute on function app.confirm_and_send_draft_china_purchase_order(uuid,jsonb,uuid,jsonb),
  public.confirm_and_send_draft_china_purchase_order(uuid,jsonb,uuid,jsonb) to authenticated;

notify pgrst, 'reload schema';
