insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('product-representative-images', 'product-representative-images', false, 2097152, array['image/webp']);

create function app.product_image_path_parts(p_path text)
returns text[] language sql immutable strict set search_path = '' as $$
  select regexp_match(p_path collate "C",
    '^([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})/(draft|style)/([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})/([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})/([a-f0-9]{64})\.webp$');
$$;

create function app.product_image_marker_path(p_marker text)
returns text language sql immutable strict set search_path = '' as $$
  select case when starts_with(p_marker, 'storage://product-representative-images/')
    then substring(p_marker from length('storage://product-representative-images/') + 1) end;
$$;

create function app.product_image_is_uploaded(p_path text)
returns boolean language sql stable set search_path = '' as $$
  select exists (
    select 1 from storage.objects o
    where o.bucket_id = 'product-representative-images' and o.name = p_path
      and o.metadata->>'mimetype' = 'image/webp'
      and case when o.metadata->>'size' ~ '^[0-9]{1,8}$'
        then (o.metadata->>'size')::integer between 1 and 2097152 else false end
  );
$$;

create function app.product_image_matches_draft(p_path text, p_company uuid, p_draft uuid, p_color uuid)
returns boolean language sql stable set search_path = '' as $$
  select coalesce(parts[1] = p_company::text and parts[2] = 'draft' and parts[3] = p_draft::text
    and parts[4] = p_color::text and app.product_image_is_uploaded(p_path), false)
  from (select app.product_image_path_parts(p_path) as parts) parsed;
$$;

create index styles_product_image_path on public.styles ((values->>'productImagePath'))
where values ? 'productImagePath';

create function app.product_image_migration_allowed(p_company uuid, p_brand uuid)
returns boolean language sql stable set search_path = '' as $$
  select coalesce(current_setting('role', true) = 'service_role' or session_user = 'service_role'
    or (auth.uid() is not null and p_company = app.permission_company_id()
      and app.work_operator() and app.can_read_brand(p_brand)), false);
$$;

create function app.product_image_storage_access(p_path text, p_write boolean)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare
  v_parts text[] := app.product_image_path_parts(p_path);
  v_company uuid := app.permission_company_id();
  v_first uuid;
  v_second uuid;
begin
  if auth.uid() is null or v_company is null or v_parts is null or v_parts[1] <> v_company::text then
    return false;
  end if;
  v_first := v_parts[3]::uuid;
  v_second := v_parts[4]::uuid;
  if v_parts[2] = 'draft' and exists (
    select 1 from public.product_drafts d
    join public.draft_colors c on c.draft_id = d.id and c.company_id = d.company_id
    where d.id = v_first and d.company_id = v_company and c.id = v_second
      and c.brand_id is not distinct from d.brand_id
      and (d.brand_id is null or exists (
        select 1 from public.brands b where b.id = d.brand_id and b.company_id = v_company and app.can_read_brand(b.id)
      ))
      and case when p_write then app.draft_write_allowed(d.id)
        else app.can_read_company(d.company_id) and exists (
          select 1 from public.draft_visual_content photo
          where photo.draft_id = d.id and photo.kind = 'color-photo' and photo.entry_key = c.id::text
            and photo.photo_current and app.product_image_marker_path(photo.payload #>> '{}') = p_path
        ) end
  ) then
    return true;
  end if;
  -- Operators can verify an immutable upload after a failed link, but only for its actual style.
  if v_parts[2] = 'style' and app.product_image_migration_allowed(v_company, v_first) and exists (
    select 1 from public.styles s join public.brands b on b.id = s.brand_id
    where b.company_id = v_company and b.id = v_first and s.id = v_second
  ) then
    return true;
  end if;
  if p_write then return false; end if;
  -- Keep photos attached to an existing China price request readable after its source photo changes.
  if v_parts[2] = 'draft' and app.china_work_screen_role() = 'manager' and exists (
    select 1 from app.draft_price_requests r
    join public.product_drafts d on d.id = r.draft_id and d.company_id = r.company_id
    where r.company_id = v_company and r.draft_id = v_first
      and app.product_image_marker_path(r.photos->>v_second::text) = p_path
      and (d.brand_id is null or exists (
        select 1 from public.brands b where b.id = d.brand_id and b.company_id = v_company and app.can_read_brand(b.id)
      ))
  ) then
    return true;
  end if;
  return exists (
    select 1 from public.styles s join public.brands b on b.id = s.brand_id
    where b.company_id = v_company and app.can_read_brand(b.id)
      and s.values ? 'productImagePath' and s.values->>'productImagePath' = p_path
      and (v_parts[2] = 'draft' or (b.id = v_first and s.id = v_second))
  );
end
$$;

create policy representative_images_read on storage.objects
for select to authenticated
using (bucket_id = 'product-representative-images' and app.product_image_storage_access(name, false));

create policy representative_images_upload on storage.objects
for insert to authenticated
with check (bucket_id = 'product-representative-images' and app.product_image_storage_access(name, true));

create policy representative_images_immutable_update on storage.objects as restrictive
for update to anon, authenticated
using (bucket_id <> 'product-representative-images')
with check (bucket_id <> 'product-representative-images');

create policy representative_images_immutable_delete on storage.objects as restrictive
for delete to anon, authenticated using (bucket_id <> 'product-representative-images');

create function app.product_image_style_update_allowed(p_brand uuid, p_style uuid, p_number text, p_path text)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare
  v_parts text[] := app.product_image_path_parts(p_path);
  v_company uuid;
begin
  if v_parts is null then return false; end if;
  select b.company_id into v_company from public.brands b where b.id = p_brand;
  if v_company is null or v_parts[1] <> v_company::text or not app.product_image_is_uploaded(p_path) then
    return false;
  end if;
  if v_parts[2] = 'style' then
    return app.product_image_migration_allowed(v_company, p_brand)
      and v_parts[3] = p_brand::text and v_parts[4] = p_style::text;
  end if;
  return auth.uid() is not null and v_company = app.permission_company_id() and exists (
    select 1 from public.product_drafts d
    join public.draft_colors c on c.draft_id = d.id and c.company_id = d.company_id and c.brand_id = d.brand_id
    join public.draft_team_work w on w.draft_id = d.id and w.section = 'md-quantity'
    join public.draft_visual_content photo on photo.draft_id = d.id and photo.kind = 'color-photo'
      and photo.entry_key = c.id::text and photo.photo_current
    where d.id = v_parts[3]::uuid and c.id = v_parts[4]::uuid and d.company_id = v_company and d.brand_id = p_brand
      and app.draft_write_allowed(d.id)
      and w.issued_style_numbers->c.id::text->>'style_id' = p_style::text
      and w.issued_style_numbers->c.id::text->>'number' = p_number
      and app.product_image_marker_path(photo.payload #>> '{}') = p_path
      and d.specs->'colorImageChoices'->>c.id::text = 'Image'
      and d.specs->'colorPhotoUrls'->c.id::text = photo.payload
  );
end
$$;

create function app.guard_product_image_style_insert()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.values ? 'productImagePath' then
    raise exception '상품 대표 이미지 경로는 확정된 사진에서 연결해 주세요.' using errcode = '42501';
  end if;
  return new;
end
$$;

create trigger guard_product_image_style_insert before insert on public.styles
for each row execute function app.guard_product_image_style_insert();

create function app.link_draft_product_image(p_draft uuid, p_color uuid, p_path text)
returns void language sql set search_path = '' as $$
  update public.styles s
  set values = coalesce(s.values, '{}'::jsonb) || jsonb_build_object('productImagePath', p_path)
  from public.product_drafts d
  join public.brands b on b.id = d.brand_id and b.company_id = d.company_id
  join public.draft_colors c on c.draft_id = d.id and c.company_id = d.company_id and c.brand_id = d.brand_id
  join public.draft_team_work w on w.draft_id = d.id and w.section = 'md-quantity'
  where d.id = p_draft and c.id = p_color and s.brand_id = d.brand_id
    and s.id = case when pg_input_is_valid(w.issued_style_numbers->p_color::text->>'style_id', 'uuid')
      then (w.issued_style_numbers->p_color::text->>'style_id')::uuid end
    and s.style_no = w.issued_style_numbers->p_color::text->>'number'
    and d.specs->'colorImageChoices'->>p_color::text = 'Image'
    and app.product_image_marker_path(d.specs->'colorPhotoUrls'->>p_color::text) = p_path
    and s.values->>'productImagePath' is distinct from p_path;
$$;

create function app.link_issued_product_image()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_photo record;
begin
  if new.section <> 'md-quantity' or new.issued_style_numbers = '{}'::jsonb then return new; end if;
  if tg_op = 'UPDATE' and new.issued_style_numbers = old.issued_style_numbers then return new; end if;
  for v_photo in
    select photo.entry_key, app.product_image_marker_path(photo.payload #>> '{}') as path
    from public.draft_visual_content photo
    where photo.draft_id = new.draft_id and photo.kind = 'color-photo' and photo.photo_current
      and new.issued_style_numbers ? photo.entry_key
      and app.product_image_marker_path(photo.payload #>> '{}') is not null
  loop
    if tg_op = 'INSERT' or new.issued_style_numbers->v_photo.entry_key is distinct from old.issued_style_numbers->v_photo.entry_key then
      perform app.link_draft_product_image(new.draft_id, v_photo.entry_key::uuid, v_photo.path);
    end if;
  end loop;
  return new;
end
$$;

create trigger link_issued_product_image after insert or update of issued_style_numbers on public.draft_team_work
for each row execute function app.link_issued_product_image();

create function app.set_migrated_product_representative_image(
  p_brand_id uuid, p_style_id uuid, p_expected_style_no text, p_path text
) returns text language plpgsql security definer set search_path = '' as $$
declare
  v_parts text[] := app.product_image_path_parts(p_path);
  v_style public.styles%rowtype;
  v_company uuid;
  v_existing text;
begin
  select b.company_id into v_company from public.brands b where b.id = p_brand_id;
  if not app.product_image_migration_allowed(v_company, p_brand_id) then
    raise exception '대표 이미지 이관 권한이 없습니다.' using errcode = '42501';
  end if;
  if v_parts is null or v_parts[2] <> 'style' or v_company is null or v_parts[1] <> v_company::text
    or v_parts[3] is distinct from p_brand_id::text or v_parts[4] is distinct from p_style_id::text
    or nullif(btrim(p_expected_style_no), '') is null then
    raise exception '상품과 대표 이미지의 회사, 브랜드 및 경로를 확인해 주세요.' using errcode = '22023';
  end if;
  select s.* into v_style from public.styles s where s.id = p_style_id and s.brand_id = p_brand_id for no key update;
  if not found or v_style.style_no is distinct from p_expected_style_no then
    raise exception '이관할 상품의 품번이 변경되었습니다.' using errcode = 'PT409';
  end if;
  if not app.product_image_is_uploaded(p_path) then
    raise exception '업로드된 WebP 대표 이미지를 확인해 주세요.' using errcode = '22023';
  end if;
  v_existing := nullif(btrim(v_style.values->>'productImagePath'), '');
  if v_existing = p_path then return 'already-linked'; end if;
  if v_existing is not null then return 'has-representative-image'; end if;
  update public.styles s set values = coalesce(s.values, '{}'::jsonb) || jsonb_build_object('productImagePath', p_path)
  where s.id = v_style.id and s.brand_id = v_style.brand_id;
  return 'linked';
end
$$;

create function public.set_migrated_product_representative_image(
  p_brand_id uuid, p_style_id uuid, p_expected_style_no text, p_path text
) returns text language sql security invoker set search_path = '' as $$
  select app.set_migrated_product_representative_image(p_brand_id, p_style_id, p_expected_style_no, p_path);
$$;

-- Older clients can drop unknown image values while saving an unrelated draft field.
-- Restore only an omitted current Visual photo; the COLOR flow retires it before an explicit change.
create function app.preserve_draft_product_image()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_urls jsonb;
  v_saved jsonb;
begin
  if jsonb_typeof(old.specs->'colorPhotoUrls') is distinct from 'object' then return new; end if;
  v_urls := case when jsonb_typeof(new.specs->'colorPhotoUrls') = 'object'
    then new.specs->'colorPhotoUrls' else '{}'::jsonb end;
  select jsonb_object_agg(p.entry_key, p.payload) into v_saved
  from public.draft_visual_content p
  where p.draft_id = old.id and p.kind = 'color-photo' and p.photo_current
    and old.specs->'colorPhotoUrls'->p.entry_key = p.payload
    and new.specs->'colorImageChoices'->>p.entry_key = 'Image' and not (v_urls ? p.entry_key)
    and app.product_image_marker_path(p.payload #>> '{}') is not null;
  if v_saved is not null then
    new.specs := jsonb_set(new.specs, '{colorPhotoUrls}', v_urls || v_saved, true);
  end if;
  return new;
end
$$;

create trigger preserve_draft_product_image before update of specs on public.product_drafts
for each row execute function app.preserve_draft_product_image();

alter table public.draft_visual_content drop constraint draft_visual_content_check,
  add constraint draft_visual_content_check check (case kind
    when 'color-html' then jsonb_typeof(payload) = 'string' and octet_length(payload #>> '{}') <= 262144
    when 'color-photo' then jsonb_typeof(payload) = 'string' and (
      (length(payload #>> '{}') <= 98304 and (payload #>> '{}') ~ '^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$')
      or (app.product_image_path_parts(app.product_image_marker_path(payload #>> '{}')))[2] = 'draft'
    ) is true
    when 'vendor-html' then jsonb_typeof(payload) = 'object' and payload ?& array['top', 'bottom']
      and jsonb_typeof(payload->'top') = 'string' and octet_length(payload->>'top') <= 131072
      and jsonb_typeof(payload->'bottom') = 'string' and octet_length(payload->>'bottom') <= 131072
      and (
        (entry_key in ('카카오선물하기', '자사몰', '무신사', '29CM', '지그재그', '오프라인')
          and (payload - array['top', 'bottom']) = '{}'::jsonb)
        or (entry_key ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
          and payload ? 'vendorName' and jsonb_typeof(payload->'vendorName') = 'string'
          and length(payload->>'vendorName') > 0
          and (payload - array['top', 'bottom', 'vendorName']) = '{}'::jsonb)
      )
    when 'assignees' then entry_key = 'team' and jsonb_typeof(payload) = 'array'
    else false
  end);

create or replace function app.guard_basic_style_fields() returns trigger language plpgsql set search_path='' as $$
declare k text; field_key text; field_owner text; nested_key text;
begin
 if new.brand_id is distinct from old.brand_id or new.id<>old.id then raise exception '상품 소속은 변경할 수 없습니다.' using errcode='42501'; end if;
 if new.season_id is not null and not exists(select 1 from public.seasons s where s.id=new.season_id and s.brand_id=new.brand_id) then raise exception '상품과 출시 기획의 브랜드가 다릅니다.' using errcode='42501'; end if;
 -- Keep a server-managed path when older editors replace the values object without it.
 if old.values ? 'productImagePath' and not coalesce(new.values ? 'productImagePath', false) then
  new.values := coalesce(new.values, '{}'::jsonb) || jsonb_build_object('productImagePath', old.values->'productImagePath');
 end if;
 if new.values->'productImagePath' is distinct from old.values->'productImagePath' then
  if current_user in ('anon','authenticated','service_role') then
   raise exception '상품 대표 이미지 경로는 직접 수정할 수 없습니다.' using errcode='42501';
  end if;
  if (to_jsonb(new) - array['updated_at','values']) is distinct from (to_jsonb(old) - array['updated_at','values'])
    or (coalesce(new.values,'{}'::jsonb) - 'productImagePath') is distinct from (coalesce(old.values,'{}'::jsonb) - 'productImagePath')
    or not app.product_image_style_update_allowed(old.brand_id,old.id,old.style_no,new.values->>'productImagePath') then
   raise exception '상품 대표 이미지는 해당 기획안 컬러 사진에서만 연결할 수 있습니다.' using errcode='42501';
  end if;
  return new;
 end if;
 if app.can_edit_brand(old.brand_id) or app.work_operator() then return new; end if;
 for k in select key from jsonb_each(to_jsonb(new)-array['updated_at','values','custom_fields']) n where n.value is distinct from to_jsonb(old)->n.key loop
  field_key:=case k when 'weight_g' then 'weightG' when 'retail_price' then 'retailPrice' when 'planned_qty' then 'plannedQty' when 'target_cost' then 'targetCost' when 'style_no' then 'styleNo' when 'season_id' then 'seasonCode' else k end;
  select f.owner into field_owner from public.brand_fields f where f.brand_id=old.brand_id and f.system_key=field_key limit 1;
  if field_owner is null or not app.basic_work_allowed(field_owner,old.brand_id) then raise exception '다른 부서 상품 항목은 수정할 수 없습니다: %',field_key using errcode='42501'; end if;
 end loop;
 for k in select unnest(array['values','custom_fields']) loop
  for nested_key in select key from jsonb_each(coalesce(to_jsonb(old)->k,'{}')||coalesce(to_jsonb(new)->k,'{}')) loop
   if to_jsonb(old)->k->nested_key is not distinct from to_jsonb(new)->k->nested_key then continue; end if;
   select f.owner into field_owner from public.brand_fields f where f.brand_id=old.brand_id and (f.system_key=nested_key or f.id::text=nested_key) limit 1;
   if field_owner is null or not app.basic_work_allowed(field_owner,old.brand_id) then raise exception '다른 부서 상품 항목은 수정할 수 없습니다: %',nested_key using errcode='42501'; end if;
  end loop;
 end loop;
 return new;
end $$;

create or replace function app.save_draft_visual_content(
  p_draft_id uuid, p_changes jsonb, p_temporary_revision uuid
) returns setof public.draft_visual_content
language plpgsql security definer set search_path = '' as $$
declare
  change jsonb;
  current_revision uuid;
  change_kind text;
  change_key text;
  draft_company uuid;
  draft_updated_at timestamptz;
  assignees uuid[];
  photo_path text;
begin
  if auth.uid() is null or not app.draft_write_allowed(p_draft_id) then
    raise exception '기획안을 편집할 권한이 없습니다.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_changes) is distinct from 'array' then
    raise exception '저장할 항목을 확인해 주세요.' using errcode = '22023';
  end if;
  if jsonb_array_length(p_changes) not between 1 and 9 then
    raise exception '저장할 항목 수를 확인해 주세요.' using errcode = '22023';
  end if;

  -- Serialize with the existing draft/color save paths and recheck after waiting.
  select company_id, updated_at into draft_company, draft_updated_at
  from public.product_drafts where id = p_draft_id for no key update;
  if not found or not app.draft_write_allowed(p_draft_id) then
    raise exception '기획안을 편집할 권한이 없습니다.' using errcode = '42501';
  end if;

  for change in select value from jsonb_array_elements(p_changes) loop
    change_kind := change->>'kind';
    change_key := change->>'entry_key';
    if change_kind in ('color-html', 'color-photo') then
      if change_key is null or not exists (
        select 1 from public.draft_colors where draft_id = p_draft_id and id = change_key::uuid
      ) then
        raise exception '이 기획안에 등록된 컬러가 아닙니다.' using errcode = '22023';
      end if;
      change_key := (change_key::uuid)::text;
    elsif change_kind = 'assignees' then
      if change_key is distinct from 'team' or jsonb_typeof(change->'payload') is distinct from 'array' then
        raise exception '비주얼 담당자를 확인해 주세요.' using errcode = '22023';
      end if;
      if jsonb_array_length(change->'payload') > 100 then
        raise exception '담당자 수를 확인해 주세요.' using errcode = '22023';
      end if;
      select coalesce(array_agg(value::uuid), '{}'::uuid[]) into assignees from jsonb_array_elements_text(change->'payload');
      if cardinality(assignees) <> (select count(distinct c.assignee_id) from unnest(assignees) as c(assignee_id))
        or exists (select 1 from unnest(assignees) as c(assignee_id)
          where not exists (select 1 from public.profiles p where p.id = c.assignee_id and p.company_id = draft_company
            and p.status = 'active' and p.department_id = app.work_department('design')))
      then
        raise exception '같은 회사의 재직 중인 Visual 팀 직원을 선택해 주세요.' using errcode = '22023';
      end if;
      change := jsonb_set(change, '{payload}', to_jsonb(assignees));
    end if;
    select revision into current_revision from public.draft_visual_content
    where draft_id = p_draft_id and kind = change_kind and entry_key = change_key
      and (kind <> 'color-photo' or photo_current);
    if current_revision is distinct from (change->>'revision')::uuid
      or (change_kind = 'color-photo' and change ? 'draft_revision'
        and draft_updated_at is distinct from (change->>'draft_revision')::timestamptz)
    then
      raise exception '다른 화면에서 먼저 저장했습니다.' using errcode = '40001';
    end if;
    photo_path := null;
    if change_kind = 'color-photo' then
      photo_path := app.product_image_marker_path(change->>'payload');
      if photo_path is not null then
        if not app.product_image_matches_draft(photo_path, draft_company, p_draft_id, change_key::uuid)
          or not app.product_image_storage_access(photo_path, true) then
          raise exception '이 기획안 컬러에 업로드된 WebP 사진을 확인해 주세요.' using errcode = '22023';
        end if;
      end if;
    end if;
    return query
      insert into public.draft_visual_content(draft_id, kind, entry_key, payload)
      values (p_draft_id, change_kind, change_key, change->'payload')
      on conflict (draft_id, kind, entry_key) do update
        set payload = excluded.payload, revision = gen_random_uuid(), photo_current = true
      returning draft_visual_content.*;
    if change_kind = 'color-photo' then
      update public.product_drafts
      set specs = coalesce(specs, '{}'::jsonb) || jsonb_build_object(
        'colorImageChoices', (case when jsonb_typeof(specs->'colorImageChoices') = 'object'
          then specs->'colorImageChoices' else '{}'::jsonb end) || jsonb_build_object(change_key, 'Image'::text),
        'colorPhotoUrls', (case when jsonb_typeof(specs->'colorPhotoUrls') = 'object'
          then specs->'colorPhotoUrls' else '{}'::jsonb end) || jsonb_build_object(change_key, change->'payload')
      ), updated_at = statement_timestamp()
      where id = p_draft_id;
      if photo_path is not null then
        perform app.link_draft_product_image(p_draft_id, change_key::uuid, photo_path);
      end if;
    end if;
    if change_kind in ('color-html', 'color-photo') and p_temporary_revision is not null then
      delete from public.draft_information_temporary
      where draft_id = p_draft_id and color_id = change_key::uuid
        and field = case when change_kind = 'color-photo' then 'image' else 'html' end
        and editor_id = auth.uid() and revision = p_temporary_revision;
    end if;
  end loop;
end
$$;

create or replace function app.request_draft_price(p_draft uuid, p_revision timestamptz, p_previous uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := auth.uid();
  v_company uuid := app.permission_company_id();
  v_draft public.product_drafts;
  v_previous app.draft_price_requests;
  v_saved app.draft_price_requests;
  v_color record;
  v_choice text;
  v_photo text;
  v_path text;
  v_colors jsonb := '[]';
  v_photos jsonb := '{}';
begin
  if v_actor is null or v_company is null or not app.draft_write_allowed(p_draft) then
    raise exception '이 기획안의 단가를 요청할 권한이 없습니다.' using errcode = '42501';
  end if;
  -- Serialize requests for one draft with its existing save transaction.
  select * into v_draft from public.product_drafts where company_id = v_company and id = p_draft for update;
  if not found then
    raise exception '이 기획안을 찾을 수 없습니다.' using errcode = '42501';
  end if;
  select * into v_previous from app.draft_price_requests
    where company_id = v_company and draft_id = p_draft order by round desc limit 1;
  if v_previous.id is not null and v_previous.answered_at is null then
    return app.draft_price_summary(v_previous, v_draft.draft_no);
  end if;
  if v_previous.id is distinct from p_previous or v_draft.updated_at is distinct from p_revision then
    raise exception '기획안 또는 단가요청이 변경되었습니다.' using errcode = '40001';
  end if;

  for v_color in
    select id, name from public.draft_colors where company_id = v_company and draft_id = p_draft order by sort_order, id
  loop
    v_choice := v_draft.specs -> 'colorImageChoices' ->> v_color.id::text;
    v_photo := null;
    if v_choice is distinct from 'None' then
      v_photo := v_draft.specs -> 'colorPhotoUrls' ->> v_color.id::text;
      v_path := app.product_image_marker_path(v_photo);
      if v_choice is distinct from 'Image' or v_photo is null or (
        case when v_path is null then length(v_photo) > 98304
          or v_photo !~ '^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$'
        else not app.product_image_matches_draft(v_path, v_company, p_draft, v_color.id) or not exists (
          select 1 from public.draft_visual_content photo
          where photo.draft_id = p_draft and photo.kind = 'color-photo' and photo.entry_key = v_color.id::text
            and photo.photo_current and photo.payload #>> '{}' = v_photo
        ) end
      ) then
        raise exception '컬러마다 사진을 첨부하거나 None을 선택해 저장해 주세요.' using errcode = '22023';
      end if;
      v_photos := v_photos || jsonb_build_object(v_color.id::text, v_photo);
    end if;
    v_colors := v_colors || jsonb_build_array(jsonb_build_object(
      'id', v_color.id, 'name', coalesce(nullif(btrim(v_color.name), ''), (jsonb_array_length(v_colors) + 1)::text || '번 컬러'),
      'hasPhoto', v_photo is not null
    ));
  end loop;
  if jsonb_array_length(v_colors) = 0 then
    raise exception '컬러를 먼저 추가해 주세요.' using errcode = '22023';
  end if;

  insert into app.draft_price_requests (company_id, draft_id, round, requested_by, colors, photos)
    values (v_company, p_draft, coalesce(v_previous.round, 0) + 1, v_actor, v_colors, v_photos)
    returning * into v_saved;
  return app.draft_price_summary(v_saved, v_draft.draft_no);
end $$;

revoke all on function app.product_image_path_parts(text), app.product_image_marker_path(text),
  app.product_image_matches_draft(text,uuid,uuid,uuid),
  app.product_image_is_uploaded(text), app.product_image_migration_allowed(uuid,uuid), app.product_image_storage_access(text,boolean),
  app.product_image_style_update_allowed(uuid,uuid,text,text), app.guard_product_image_style_insert(),
  app.link_draft_product_image(uuid,uuid,text), app.link_issued_product_image(),
  app.preserve_draft_product_image(), app.set_migrated_product_representative_image(uuid,uuid,text,text),
  public.set_migrated_product_representative_image(uuid,uuid,text,text)
  from public, anon, authenticated;

grant execute on function app.product_image_storage_access(text,boolean) to authenticated;
grant execute on function app.set_migrated_product_representative_image(uuid,uuid,text,text),
  public.set_migrated_product_representative_image(uuid,uuid,text,text) to authenticated, service_role;
notify pgrst, 'reload schema';
