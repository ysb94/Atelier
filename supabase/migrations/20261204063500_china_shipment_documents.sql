create table app.china_shipment_documents (
  company_id uuid not null,
  owner_id uuid not null,
  file_id uuid not null,
  revision integer not null check (revision > 0),
  document jsonb not null,
  summary jsonb not null,
  saved_at timestamptz not null default clock_timestamp(),
  primary key (company_id, owner_id, file_id)
);

create index china_shipment_documents_owner_order
  on app.china_shipment_documents (company_id, owner_id, saved_at desc, file_id);

alter table app.china_shipment_documents enable row level security;
revoke all on table app.china_shipment_documents from public, anon, authenticated;

create function app.china_shipment_owner(p_company_id uuid)
returns uuid language plpgsql stable set search_path = '' as $$
declare
  v_owner uuid := auth.uid();
begin
  if v_owner is null or p_company_id is null or p_company_id is distinct from app.permission_company_id()
    or not coalesce(app.china_work_screen_role() in ('manager', 'worker'), false)
    or not exists (select 1 from public.profiles p where p.id = v_owner and p.company_id = p_company_id and p.status = 'active') then
    raise exception '중국팀 납품서에 접근할 권한이 없습니다.' using errcode = '42501';
  end if;
  return v_owner;
end
$$;

create function app.china_shipment_text(p_value jsonb, p_limit integer, p_required boolean default true)
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(jsonb_typeof(p_value) = 'string' and char_length(p_value #>> '{}') <= p_limit
    and (not p_required or (p_value #>> '{}') ~ '[^[:space:]]'), false);
$$;

create function app.china_shipment_integer(
  p_value jsonb, p_min bigint, p_max bigint, p_allow_string boolean default false
) returns boolean language sql immutable set search_path = '' as $$
  select case
    when (jsonb_typeof(p_value) = 'number' or (p_allow_string and jsonb_typeof(p_value) = 'string'))
      and (p_value #>> '{}') ~ '^[0-9]{1,19}$'
    then (p_value #>> '{}')::numeric between p_min and p_max
    else false
  end;
$$;

create function app.china_shipment_timestamp(p_value jsonb)
returns boolean language sql stable set search_path = '' as $$
  select coalesce(jsonb_typeof(p_value) = 'string'
    and (p_value #>> '{}') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{3})?Z$'
    and pg_input_is_valid(p_value #>> '{}', 'timestamptz'), false);
$$;

create function app.china_shipment_factory(p_factory jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(jsonb_typeof(p_factory) = 'object' and app.china_shipment_text(p_factory->'id', 240)
    and app.china_shipment_text(p_factory->'name', 800), false);
$$;

create function app.china_shipment_pack(p_pack jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(jsonb_typeof(p_pack) = 'object' and app.china_shipment_text(p_pack->'perBox', 80, false)
    and app.china_shipment_text(p_pack->'boxCount', 80, false), false);
$$;

create function app.validate_china_shipment_draft(p_draft jsonb)
returns void language plpgsql set search_path = '' as $$
declare
  v_line jsonb;
  v_group jsonb;
  v_ref jsonb;
  v_line_ids text[];
begin
  if jsonb_typeof(p_draft) is distinct from 'object' or jsonb_typeof(p_draft->'lines') is distinct from 'array'
    or jsonb_typeof(p_draft->'merges') is distinct from 'array' then
    raise exception '납품서 초안 형식을 확인해 주세요.' using errcode = '22023';
  end if;
  for v_line in select value from jsonb_array_elements(p_draft->'lines') loop
    if not app.china_shipment_pack(v_line) or not app.china_shipment_text(v_line->'productId', 240)
      or not app.china_shipment_text(v_line->'quantity', 80, false)
      or (v_line ? 'catalogProductId' and not app.china_shipment_text(v_line->'catalogProductId', 240))
      or (v_line ? 'manualName' and not app.china_shipment_text(v_line->'manualName', 1000))
      or (v_line ? 'factory' and not app.china_shipment_factory(v_line->'factory'))
      or (v_line ? 'secondPack' and not app.china_shipment_pack(v_line->'secondPack'))
      or (v_line ? 'additionalPacks' and jsonb_typeof(v_line->'additionalPacks') is distinct from 'array') then
      raise exception '납품서 초안의 품목과 포장 정보를 확인해 주세요.' using errcode = '22023';
    end if;
    if v_line ? 'additionalPacks' and exists (select 1 from jsonb_array_elements(v_line->'additionalPacks') as p
      where not app.china_shipment_pack(p)) then
      raise exception '납품서 초안의 추가 포장을 확인해 주세요.' using errcode = '22023';
    end if;
  end loop;
  select array_agg(distinct l->>'productId') into v_line_ids from jsonb_array_elements(p_draft->'lines') l;
  if coalesce(cardinality(v_line_ids), 0) <> jsonb_array_length(p_draft->'lines') then
    raise exception '납품서 초안의 품목이 중복되었습니다.' using errcode = '22023';
  end if;
  for v_group in select value from jsonb_array_elements(p_draft->'merges') loop
    if jsonb_typeof(v_group) is distinct from 'array' then
      raise exception '합포장 형식을 확인해 주세요.' using errcode = '22023';
    end if;
    if jsonb_array_length(v_group) < 2 then
      raise exception '합포장 상자는 두 개 이상이어야 합니다.' using errcode = '22023';
    end if;
    for v_ref in select value from jsonb_array_elements(v_group) loop
      if jsonb_typeof(v_ref) is distinct from 'object' or not app.china_shipment_text(v_ref->'productId', 240)
        or not coalesce((v_ref->>'productId') = any(v_line_ids), false)
        or not app.china_shipment_integer(v_ref->'packIndex', 0, 9007199254740991)
        or not app.china_shipment_integer(v_ref->'offset', 0, 9007199254740991, true) then
        raise exception '합포장할 품목과 상자 위치를 확인해 주세요.' using errcode = '22023';
      end if;
    end loop;
  end loop;
  if exists (
    select 1 from jsonb_array_elements(p_draft->'merges') m
    cross join lateral jsonb_array_elements(m) r
    group by r->>'productId', r->'packIndex', (r->>'offset')::numeric having count(*) > 1
  ) then
    raise exception '합포장에 같은 상자가 중복되었습니다.' using errcode = '22023';
  end if;
end
$$;

create function app.validate_china_shipment_boxes(p_boxes jsonb)
returns void language plpgsql set search_path = '' as $$
declare
  v_box jsonb;
  v_item jsonb;
  v_position integer := 0;
  v_image text;
begin
  if jsonb_typeof(p_boxes) is distinct from 'array' then
    raise exception '발행 상자 형식을 확인해 주세요.' using errcode = '22023';
  end if;
  for v_box in select value from jsonb_array_elements(p_boxes) loop
    v_position := v_position + 1;
    if jsonb_typeof(v_box) is distinct from 'object' or not app.china_shipment_text(v_box->'id', 240)
      or not app.china_shipment_integer(v_box->'sd', 1, 2147483647)
      or not app.china_shipment_timestamp(v_box->'issuedAt')
      or (v_box ? 'factory' and not app.china_shipment_factory(v_box->'factory'))
      or jsonb_typeof(v_box->'items') is distinct from 'array' then
      raise exception '상자 ID, SD 번호와 발행 정보를 확인해 주세요.' using errcode = '22023';
    end if;
    if jsonb_array_length(v_box->'items') = 0 then
      raise exception '라벨에 한 개 이상의 품목이 필요합니다.' using errcode = '22023';
    end if;
    for v_item in select value from jsonb_array_elements(v_box->'items') loop
      if jsonb_typeof(v_item) is distinct from 'object' or not app.china_shipment_text(v_item->'name', 1000)
        or not app.china_shipment_integer(v_item->'quantity', 1, 9007199254740991)
        or (v_item ? 'sku' and not app.china_shipment_text(v_item->'sku', 240))
        or (v_item ? 'factory' and not app.china_shipment_factory(v_item->'factory'))
        or (v_item ? 'shipmentQuantity' and (jsonb_typeof(v_item->'shipmentQuantity') is distinct from 'string'
          or not app.china_shipment_integer(v_item->'shipmentQuantity', 1, 9007199254740991, true))) then
        raise exception '라벨 품목의 이름, 수량과 공장을 확인해 주세요.' using errcode = '22023';
      end if;
      if v_item ? 'imageUrl' then
        v_image := v_item->>'imageUrl';
        if jsonb_typeof(v_item->'imageUrl') is distinct from 'string' or not
          (v_image ~* '^data:image/(jpeg|png|webp|gif|avif);base64,[A-Za-z0-9+/]+={0,2}$'
            or (v_image !~ '[[:space:]\\]' and (v_image ~ '^/([^/]|$)' or v_image ~* '^https?://[^/?#]+'))) then
          raise exception '라벨의 상품 사진 형식을 확인해 주세요.' using errcode = '22023';
        end if;
      end if;
    end loop;
  end loop;
  if (select count(distinct b->>'id') from jsonb_array_elements(p_boxes) b) <> v_position then
    raise exception '발행 상자의 ID가 중복되었습니다.' using errcode = '22023';
  end if;
end
$$;

create function app.replay_china_shipment_event(p_state jsonb, p_event jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_boxes jsonb := p_state->'boxes';
  v_pending jsonb := p_state->'pendingLabelChange';
  v_final jsonb := p_state->'finalizedAt';
  v_kind text := p_event->>'kind';
  v_sds jsonb := p_event->'sds';
  v_before jsonb := p_event->'before';
  v_after jsonb := p_event->'after';
  v_count integer := jsonb_array_length(v_boxes);
  v_sd integer;
  v_old jsonb;
  v_new jsonb;
  v_tail jsonb;
  v_selected jsonb;
  v_appended jsonb;
begin
  if jsonb_typeof(p_event) is distinct from 'object' or not app.china_shipment_text(p_event->'id', 240)
    or not app.china_shipment_timestamp(p_event->'at') or jsonb_typeof(v_sds) is distinct from 'array'
    or (p_event ? 'factory' and not app.china_shipment_factory(p_event->'factory'))
    or not coalesce(v_kind in ('issue','reprint','correction','exclude','replace','confirm','finalize'), false) then
    raise exception '납품서 발행 이력 형식을 확인해 주세요.' using errcode = '22023';
  end if;
  if jsonb_array_length(v_sds) = 0 or exists (
    select 1 from jsonb_array_elements(v_sds) s where not app.china_shipment_integer(s, 1, 2147483647)
  ) or (select count(distinct s) from jsonb_array_elements(v_sds) s) <> jsonb_array_length(v_sds) then
    raise exception '발행 이력의 SD 번호를 확인해 주세요.' using errcode = '22023';
  end if;
  if (v_final <> 'null'::jsonb and v_kind <> 'reprint')
    or (v_pending <> 'null'::jsonb and v_kind not in ('reprint','confirm')) then
    raise exception '라벨 교체 대기 또는 확정 상태에서는 이 작업을 할 수 없습니다.' using errcode = '22023';
  end if;

  v_sd := (v_sds->>0)::integer;
  v_old := v_boxes->(v_sd - 1);
  v_tail := v_boxes->(v_count - 1);
  case v_kind
    when 'issue' then
      perform app.validate_china_shipment_boxes(v_after);
      if v_before is not null or jsonb_array_length(v_after) not between 1 and 1000 or exists (
        select 1 from jsonb_array_elements(v_after) with ordinality b(box, position)
        where b.box->'sd' <> to_jsonb(v_count + b.position)
          or b.box->'issuedAt' <> p_event->'at'
          or exists (select 1 from jsonb_array_elements(v_boxes) previous where previous->'id' = b.box->'id')
      ) then
        raise exception '새 상자는 기존 SD 번호 다음부터 발행해 주세요.' using errcode = '22023';
      end if;
      select jsonb_agg(b.box->'sd' order by b.position) into v_appended
      from jsonb_array_elements(v_after) with ordinality b(box, position);
      if v_sds is distinct from v_appended then
        raise exception '발행 이력의 SD 번호와 상자가 일치하지 않습니다.' using errcode = '22023';
      end if;
      v_boxes := v_boxes || v_after;
    when 'reprint' then
      select jsonb_agg(v_boxes->((s.sd #>> '{}')::integer - 1) order by s.position) into v_selected
      from jsonb_array_elements(v_sds) with ordinality s(sd, position);
      if v_before is not null or jsonb_array_length(v_sds) > 1000
        or exists (select 1 from jsonb_array_elements(v_sds) s where (s #>> '{}')::integer > v_count)
        or v_after is distinct from v_selected then
        raise exception '재출력할 최신 라벨을 확인해 주세요.' using errcode = '22023';
      end if;
    when 'correction' then
      v_new := v_after->0;
      perform app.validate_china_shipment_boxes(v_after);
      if v_old is null or jsonb_array_length(v_sds) <> 1 or jsonb_array_length(v_after) <> 1
        or v_before is distinct from jsonb_build_array(v_old)
        or (v_new - array['items','factory']) is distinct from (v_old - array['items','factory'])
        or (v_new ? 'factory' and v_new->'factory' is distinct from v_old->'factory') then
        raise exception '정정할 SD와 기존 상자 정보를 확인해 주세요.' using errcode = '22023';
      end if;
      if exists (
        select 1 from jsonb_array_elements(v_new->'items') item
        where item ?| array['factory','imageUrl','shipmentQuantity'] and not exists (
          select 1 from jsonb_array_elements(v_old->'items') previous
          where (case when item ? 'sku' or previous ? 'sku'
            then upper(btrim(item->>'sku')) = upper(btrim(previous->>'sku'))
            else btrim(item->>'name') = btrim(previous->>'name') end)
            and (not (item ? 'factory') or item->'factory' = coalesce(previous->'factory', v_old->'factory'))
            and (not (item ? 'imageUrl') or item->'imageUrl' = previous->'imageUrl')
            and (not (item ? 'shipmentQuantity') or item->'shipmentQuantity' = previous->'shipmentQuantity')
        )
      ) then
        raise exception '정정된 품목에 다른 상품의 라벨 정보를 넣을 수 없습니다.' using errcode = '22023';
      end if;
      v_boxes := jsonb_set(v_boxes, array[(v_sd - 1)::text], v_new);
      v_pending := jsonb_build_object('kind','correction','sd',v_sd);
    when 'exclude' then
      if v_old is null or v_sd <> v_count or v_after is not null
        or jsonb_array_length(v_sds) <> 1 or v_before is distinct from jsonb_build_array(v_old) then
        raise exception '마지막 SD 상자만 바로 제외할 수 있습니다.' using errcode = '22023';
      end if;
      v_boxes := v_boxes - (v_count - 1);
    when 'replace' then
      if v_old is null or v_sd >= v_count or v_sds <> jsonb_build_array(v_sd, v_count)
        or v_before is distinct from jsonb_build_array(v_old, v_tail)
        or v_after is distinct from jsonb_build_array(jsonb_set(v_tail, '{sd}', to_jsonb(v_sd))) then
        raise exception '중간 SD 제외는 마지막 상자를 해당 번호로 옮겨 주세요.' using errcode = '22023';
      end if;
      v_boxes := jsonb_set(v_boxes - (v_count - 1), array[(v_sd - 1)::text], v_after->0);
      v_pending := jsonb_build_object('kind','replace','sd',v_sd,'previousSd',v_count);
    when 'confirm' then
      if v_old is null or v_pending = 'null'::jsonb or v_sds is distinct from jsonb_build_array(v_pending->'sd')
        or v_before is not null or v_after is distinct from jsonb_build_array(v_old) then
        raise exception '확인할 라벨 교체를 찾을 수 없습니다.' using errcode = '22023';
      end if;
      v_pending := 'null'::jsonb;
    when 'finalize' then
      select jsonb_agg(n order by n) into v_selected from generate_series(1,v_count) n;
      if v_count = 0 or v_before is not null or v_after is not null or v_sds is distinct from v_selected then
        raise exception '확정할 발행 상자를 확인해 주세요.' using errcode = '22023';
      end if;
      v_final := p_event->'at';
  end case;
  return jsonb_build_object('boxes',v_boxes,'pendingLabelChange',v_pending,'finalizedAt',v_final);
end
$$;

create function app.validate_china_shipment_document(p_document jsonb, p_previous jsonb)
returns void language plpgsql set search_path = '' as $$
declare
  v_history jsonb := p_document->'history';
  v_event jsonb;
  v_index integer;
  v_previous_count integer := coalesce(jsonb_array_length(p_previous->'history'), 0);
  v_count integer;
  v_state jsonb := coalesce(p_previous, '{"boxes":[],"pendingLabelChange":null,"finalizedAt":null}'::jsonb);
begin
  if not app.china_shipment_text(p_document->'shipmentRegion', 240)
    or not app.china_shipment_text(p_document->'shippedOn', 10)
    or (p_document->>'shippedOn') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    or not pg_input_is_valid(p_document->>'shippedOn', 'date')
    or not app.china_shipment_text(p_document->'createdOn', 10)
    or (p_document->>'createdOn') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    or not pg_input_is_valid(p_document->>'createdOn', 'date')
    or not app.china_shipment_timestamp(p_document->'updatedAt')
    or jsonb_typeof(v_history) is distinct from 'array' then
    raise exception '납품서의 출고 지역, 날짜 또는 이력 형식을 확인해 주세요.' using errcode = '22023';
  end if;
  perform app.validate_china_shipment_draft(p_document->'draft');
  v_count := jsonb_array_length(v_history);
  if v_count > (p_document->>'revision')::integer then
    raise exception '납품서 버전과 발행 이력을 확인해 주세요.' using errcode = '22023';
  end if;
  if p_previous is not null then
    if (p_document->'fileId', p_document->'shipmentRegion', p_document->'shippedOn', p_document->'createdOn')
      is distinct from (p_previous->'fileId', p_previous->'shipmentRegion', p_previous->'shippedOn', p_previous->'createdOn')
      or v_count not between v_previous_count and v_previous_count + 1
      or (case when v_count = v_previous_count then v_history else v_history - (v_count - 1) end)
        is distinct from p_previous->'history'
      or (v_count = v_previous_count and p_previous->'finalizedAt' <> 'null'::jsonb) then
      raise exception '납품서 기본 정보 또는 이전 발행 이력은 변경할 수 없습니다.' using errcode = '22023';
    end if;
  end if;
  if v_count > v_previous_count then
    if (select count(distinct h->>'id') from jsonb_array_elements(v_history) h) <> v_count then
      raise exception '납품서 발행 이력 ID가 중복되었습니다.' using errcode = '22023';
    end if;
    for v_index in v_previous_count..v_count - 1 loop
      v_event := v_history->v_index;
      v_state := app.replay_china_shipment_event(v_state, v_event);
    end loop;
  end if;
  if p_document->'boxes' is distinct from v_state->'boxes'
    or p_document->'pendingLabelChange' is distinct from v_state->'pendingLabelChange'
    or p_document->'finalizedAt' is distinct from v_state->'finalizedAt'
    or (v_state->'finalizedAt' <> 'null'::jsonb and p_document->'draft' <> '{"lines":[],"merges":[]}'::jsonb) then
    raise exception '발행된 상자, 라벨 교체 상태와 확정 내용을 확인해 주세요.' using errcode = '22023';
  end if;
end
$$;

create function app.list_china_shipment_documents(p_company_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_owner uuid := app.china_shipment_owner(p_company_id);
begin
  return coalesce((
    select jsonb_agg(d.summary order by d.saved_at desc, d.file_id)
    from app.china_shipment_documents d where d.company_id = p_company_id and d.owner_id = v_owner
  ), '[]'::jsonb);
end
$$;

-- Store the small list projection with every snapshot so listing never reads large label photos or history.
create function app.china_shipment_summary(p_document jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object(
    'fileId', p_document->'fileId', 'shipmentRegion', p_document->'shipmentRegion',
    'shippedOn', p_document->'shippedOn', 'createdOn', p_document->'createdOn',
    'updatedAt', p_document->'updatedAt', 'finalizedAt', p_document->'finalizedAt',
    'pendingLabelChange', p_document->'pendingLabelChange', 'boxCount', jsonb_array_length(p_document->'boxes')
  );
$$;

create function app.get_china_shipment_document(p_company_id uuid, p_file_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_owner uuid := app.china_shipment_owner(p_company_id);
begin
  return (select d.document from app.china_shipment_documents d
    where d.company_id = p_company_id and d.owner_id = v_owner and d.file_id = p_file_id);
end
$$;

create function app.save_china_shipment_document(
  p_company_id uuid, p_file_id uuid, p_expected_revision integer, p_document jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_owner uuid := app.china_shipment_owner(p_company_id);
  v_previous app.china_shipment_documents%rowtype;
  v_revision integer;
  v_result jsonb;
begin
  if p_file_id is null or p_expected_revision is null or p_expected_revision < 0
    or jsonb_typeof(p_document) is distinct from 'object'
    or not app.china_shipment_integer(p_document->'revision', 1, 2147483647)
    or not app.china_shipment_text(p_document->'fileId', 36)
    or (p_document->>'fileId') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    or lower(p_document->>'fileId') <> p_file_id::text
    or (p_document - array['fileId','shipmentRegion','shippedOn','createdOn','revision','updatedAt','draft','boxes','history',
      'pendingLabelChange','finalizedAt']) <> '{}'::jsonb then
    raise exception '납품서 번호와 저장 버전을 확인해 주세요.' using errcode = '22023';
  end if;
  if octet_length(p_document::text) > 33554432 then
    raise exception '납품서 저장 크기가 32 MiB를 넘었습니다.' using errcode = '22023';
  end if;
  v_revision := (p_document->>'revision')::integer;

  select d.* into v_previous from app.china_shipment_documents d
  where d.company_id = p_company_id and d.owner_id = v_owner and d.file_id = p_file_id for update;
  if found then
    if v_previous.document = p_document and (p_expected_revision = 0 or p_expected_revision = v_previous.revision - 1) then
      return v_previous.document;
    end if;
    if p_expected_revision <> v_previous.revision then
      raise exception '다른 기기에서 납품서가 변경되었습니다. 새로 불러와 주세요.' using errcode = 'PT409';
    end if;
    if v_revision::bigint <> p_expected_revision::bigint + 1 then
      raise exception '납품서의 다음 버전을 확인해 주세요.' using errcode = '22023';
    end if;
    perform app.validate_china_shipment_document(p_document, v_previous.document);
    update app.china_shipment_documents d set revision = v_revision, document = p_document,
      summary = app.china_shipment_summary(p_document), saved_at = clock_timestamp()
    where d.company_id = p_company_id and d.owner_id = v_owner and d.file_id = p_file_id and d.revision = p_expected_revision
    returning d.document into v_result;
  elsif p_expected_revision = 0 then
    -- An untouched file can receive either the first save or an existing local document.
    perform app.validate_china_shipment_document(p_document, null);
    insert into app.china_shipment_documents (company_id, owner_id, file_id, revision, document, summary)
    values (p_company_id, v_owner, p_file_id, v_revision, p_document, app.china_shipment_summary(p_document))
    on conflict (company_id, owner_id, file_id) do nothing returning document into v_result;
    if not found then
      select d.document into v_result from app.china_shipment_documents d
      where d.company_id = p_company_id and d.owner_id = v_owner and d.file_id = p_file_id and d.document = p_document;
    end if;
  end if;
  if v_result is null then
    raise exception '다른 기기에서 납품서가 변경되었습니다. 새로 불러와 주세요.' using errcode = 'PT409';
  end if;
  return v_result;
end
$$;

create function public.list_china_shipment_documents(p_company_id uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select app.list_china_shipment_documents(p_company_id);
$$;

create function public.get_china_shipment_document(p_company_id uuid, p_file_id uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select app.get_china_shipment_document(p_company_id, p_file_id);
$$;

create function public.save_china_shipment_document(
  p_company_id uuid, p_file_id uuid, p_expected_revision integer, p_document jsonb
) returns jsonb language sql security invoker set search_path = '' as $$
  select app.save_china_shipment_document(p_company_id, p_file_id, p_expected_revision, p_document);
$$;

revoke all on function app.china_shipment_owner(uuid), app.china_shipment_text(jsonb,integer,boolean),
  app.china_shipment_integer(jsonb,bigint,bigint,boolean), app.china_shipment_timestamp(jsonb), app.china_shipment_factory(jsonb),
  app.china_shipment_pack(jsonb), app.validate_china_shipment_draft(jsonb), app.validate_china_shipment_boxes(jsonb),
  app.china_shipment_summary(jsonb),
  app.replay_china_shipment_event(jsonb,jsonb), app.validate_china_shipment_document(jsonb,jsonb),
  app.list_china_shipment_documents(uuid), app.get_china_shipment_document(uuid,uuid),
  app.save_china_shipment_document(uuid,uuid,integer,jsonb), public.list_china_shipment_documents(uuid),
  public.get_china_shipment_document(uuid,uuid), public.save_china_shipment_document(uuid,uuid,integer,jsonb)
  from public, anon, authenticated;

grant execute on function app.list_china_shipment_documents(uuid), app.get_china_shipment_document(uuid,uuid),
  app.save_china_shipment_document(uuid,uuid,integer,jsonb), public.list_china_shipment_documents(uuid),
  public.get_china_shipment_document(uuid,uuid), public.save_china_shipment_document(uuid,uuid,integer,jsonb) to authenticated;

notify pgrst, 'reload schema';
