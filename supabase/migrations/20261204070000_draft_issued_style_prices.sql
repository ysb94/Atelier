-- Call only from SKU issuance under its existing brand row lock.
create function app.draft_issued_style_price_field(p_brand_id uuid, p_label text, p_type text)
returns uuid language plpgsql set search_path = '' as $$
declare
  v_field public.brand_fields%rowtype;
begin
  -- Preserve the first-read initialization in brand-fields.ts, which only seeds an empty brand.
  -- These are the system defaults from src/lib/import/fields.ts when this migration was written.
  if not exists (select 1 from public.brand_fields where brand_id = p_brand_id) then
    insert into public.brand_fields (brand_id, system_key, label, type, owner, required, sort_order, level)
    select p_brand_id, f.system_key, f.label, f.type, f.owner, f.required, f.sort_order, 'style'
    from (values
      ('styleNo', '품번', 'text', 'common', true, 0),
      ('imageUrl', '대표이미지', 'image', 'common', false, 1),
      ('name', '상품명', 'text', 'planning', true, 2),
      ('seasonCode', '시즌', 'season', 'planning', true, 3),
      ('category', '카테고리', 'text', 'planning', false, 4),
      ('gender', '성별', 'gender', 'planning', false, 5),
      ('plannedQty', '기획수량', 'number', 'planning', false, 6),
      ('targetCost', '목표원가', 'number', 'planning', false, 7),
      ('planner', '기획 담당', 'text', 'planning', false, 8),
      ('colors', '컬러', 'list', 'design', false, 9),
      ('fabric', '원단', 'text', 'design', false, 10),
      ('designer', '디자인 담당', 'text', 'design', false, 11),
      ('retailPrice', '소비자가', 'number', 'md', false, 12),
      ('orderQty', '발주수량', 'number', 'md', false, 13),
      ('channel', '판매채널', 'text', 'md', false, 14),
      ('warehouse', '창고', 'text', 'logistics', false, 15),
      ('onHand', '재고수량', 'number', 'logistics', false, 16),
      ('weightG', '단품무게(g)', 'number', 'logistics', false, 17),
      ('logisticsImageUrl', '물류이미지', 'image', 'logistics', false, 18),
      ('description', '비고', 'text', 'common', false, 19)
    ) as f(system_key, label, type, owner, required, sort_order)
    on conflict do nothing;
  end if;

  select * into v_field from public.brand_fields
    where brand_id = p_brand_id and label = p_label for share;
  if not found then
    insert into public.brand_fields (brand_id, label, type, owner, required, sort_order, level)
    select p_brand_id, p_label, p_type, 'common', false, coalesce(max(f.sort_order), -1) + 1, 'style'
    from public.brand_fields f where f.brand_id = p_brand_id
    on conflict (brand_id, label) do nothing
    returning * into v_field;
    if not found then
      select * into strict v_field from public.brand_fields
        where brand_id = p_brand_id and label = p_label for share;
    end if;
  end if;
  if v_field.system_key is not null or v_field.type is distinct from p_type
    or v_field.level is distinct from 'style' then
    raise exception '브랜드 상품 항목 "%"의 유형을 확인해 주세요.', p_label using errcode = '22023';
  end if;
  return v_field.id;
end
$$;

revoke all on function app.draft_issued_style_price_field(uuid,text,text) from public, anon, authenticated;

create or replace function app.confirm_draft_order_with_style_numbers(p_draft_id uuid, p_payload jsonb, p_revision uuid, p_style_numbers jsonb)
returns setof public.draft_team_work language plpgsql security definer set search_path = '' as $$
declare
  v_draft public.product_drafts%rowtype;
  v_order public.draft_team_work%rowtype;
  v_preview jsonb;
  v_issued jsonb;
  v_color record;
  v_style_id uuid;
  v_number text;
  v_quote app.draft_price_requests%rowtype;
  v_manual jsonb;
  v_amounts jsonb;
  v_currency text;
  v_amount_field uuid;
  v_currency_field uuid;
  v_values jsonb;
begin
  -- Reuse the existing permission, prerequisite and revision checks and draft row lock.
  select * into strict v_order from app.confirm_draft_order_quantity(p_draft_id, p_payload, p_revision);
  select * into strict v_draft from public.product_drafts where id = p_draft_id;
  -- Serialize issuance and prefix changes for this brand. The SKU unique index protects against other imports.
  perform 1 from public.brands where id = v_draft.brand_id and company_id = v_draft.company_id for no key update;
  v_preview := app.draft_order_style_number_preview(p_draft_id);
  if (select count(*) from jsonb_object_keys(v_preview->'numbers')) <> (select count(*) from public.draft_colors where draft_id = p_draft_id) then
    if v_preview->>'prefix' is null then
      raise exception '브랜드 관리에서 품번 접두어를 설정해 주세요.';
    end if;
    raise exception '이 브랜드에 발급할 수 있는 네 자리 품번이 부족합니다.';
  end if;
  if p_style_numbers is distinct from v_preview->'numbers' then
    raise exception '품번 후보가 변경됐습니다. 수량 확정 창을 다시 열어 확인해 주세요.';
  end if;

  v_issued := v_order.issued_style_numbers;
  for v_color in
    select c.id,
      coalesce(nullif(btrim(v_draft.specs->'colorNames'->c.id::text->>'nameKo'), ''), nullif(btrim(c.name), ''),
        v_draft.specs->'colorNames'->c.id::text->>'nameEn') as name
    from public.draft_colors c where c.draft_id = p_draft_id and not (v_issued ? c.id::text)
  loop
    v_number := p_style_numbers->>v_color.id::text;
    if coalesce(nullif(p_payload->'quantities'->>v_color.id::text, '')::bigint, 0) > 2147483647 then
      raise exception '전체 상품에 등록할 수 있는 발주 수량 범위를 초과했습니다.';
    end if;

    if v_amount_field is null then
      -- Match the PRICE source validated by confirm_draft_order_quantity under the same draft lock.
      select * into v_quote from app.draft_price_requests
        where company_id = v_draft.company_id and draft_id = p_draft_id order by round desc limit 1;
      v_manual := v_draft.specs->'manualPrice';
      if jsonb_typeof(v_manual->'amounts') = 'object' and v_manual->>'savedAt' is not null
        and (v_quote.id is null or (v_manual->>'savedAt')::timestamptz >= v_quote.requested_at) then
        v_amounts := v_manual->'amounts';
        v_currency := v_manual->>'currency';
      elsif v_quote.answered_at is not null and v_draft.specs->>'confirmedPriceRequestId' = v_quote.id::text then
        v_amounts := v_quote.amounts;
        v_currency := 'CNY';
      end if;

      case v_currency
        when 'CNY' then
          v_amount_field := app.draft_issued_style_price_field(v_draft.brand_id, '중국 단가', 'number');
        when 'KRW', 'USD' then
          v_amount_field := app.draft_issued_style_price_field(v_draft.brand_id, '생산 단가', 'number');
          v_currency_field := app.draft_issued_style_price_field(v_draft.brand_id, '단가 통화', 'text');
        else
          raise exception 'PRICE에서 확정 단가의 통화를 확인해 주세요.' using errcode = '22023';
      end case;
    end if;
    v_values := jsonb_build_object(v_amount_field::text, v_amounts->>v_color.id::text);
    if v_currency_field is not null then
      v_values := v_values || jsonb_build_object(v_currency_field::text, v_currency);
    end if;

    insert into public.styles (brand_id, season_id, style_no, name, colors, planned_qty, retail_price, status, planner, values)
    values (v_draft.brand_id, v_draft.season_id, v_number,
      concat_ws(' ', coalesce(nullif(btrim(v_draft.name_ko), ''), nullif(btrim(v_draft.name_en), ''), v_draft.draft_no), v_color.name),
      jsonb_build_array(v_color.name), nullif(p_payload->'quantities'->>v_color.id::text, '')::integer,
      v_draft.retail_price, 'confirmed', nullif(btrim(v_draft.owner), ''), v_values)
    on conflict (brand_id, style_no) do nothing returning id into v_style_id;
    if v_style_id is null then
      raise exception '품번 후보가 변경됐습니다. 수량 확정 창을 다시 열어 확인해 주세요.';
    end if;
    v_issued := v_issued || jsonb_build_object(v_color.id, jsonb_build_object('number', v_number, 'style_id', v_style_id));
  end loop;

  return query update public.draft_team_work w set issued_style_numbers = v_issued
  where w.draft_id = p_draft_id and w.section = 'md-quantity' returning w.*;
end
$$;
