-- A shipment batches many lines for the same warehouse. Keep the existing
-- insert authorization, but evaluate it once per brand and SQL statement.
create function app.cargo_inbound_insert_brand_ids()
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $function$
  select array(
    select brand.id
    from public.brands brand
    where (select auth.uid()) is not null
      and (app.can_edit_brand(brand.id) or app.basic_work_allowed('logistics', brand.id))
  );
$function$;

revoke all on function app.cargo_inbound_insert_brand_ids()
from public, anon, authenticated, service_role;
grant execute on function app.cargo_inbound_insert_brand_ids() to authenticated;

drop policy cargo_inbound_lines_insert on public.cargo_inbound_lines;
drop policy basic_work_insert on public.cargo_inbound_lines;
create policy cargo_inbound_lines_insert
on public.cargo_inbound_lines
for insert
to authenticated
with check (
  brand_id = any (coalesce((select app.cargo_inbound_insert_brand_ids()), '{}'::uuid[]))
);

create or replace function public.save_cargo_inbound(
  p_brand_id uuid,
  p_shipped_on date,
  p_lines jsonb
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $function$
declare
  v_shipment_id uuid := gen_random_uuid();
  v_shipment_no text;
begin
  if p_brand_id is null or p_shipped_on is null then
    raise exception '창고 정보와 선적일은 필수입니다.' using errcode = '22023';
  end if;

  if p_lines is null
    or jsonb_typeof(p_lines) <> 'array'
    or jsonb_array_length(p_lines) = 0
    or jsonb_array_length(p_lines) > 5000 then
    raise exception '화물 품목은 1행 이상 5000행 이하로 저장해야 합니다.'
      using errcode = '22023';
  end if;

  v_shipment_no := 'CI-' || to_char(p_shipped_on, 'YYYYMMDD') || '-'
    || upper(substr(replace(v_shipment_id::text, '-', ''), 1, 8));

  insert into public.cargo_inbound_shipments (id, brand_id, shipment_no, shipped_on)
  values (v_shipment_id, p_brand_id, v_shipment_no, p_shipped_on);

  with input_lines as materialized (
    select
      line.source_row_no,
      btrim(coalesce(line.item_no, '')) as item_no,
      btrim(coalesce(line.product_name, '')) as product_name,
      btrim(coalesce(line.source_style_no, '')) as source_style_no,
      line.quantity,
      line.units_per_box,
      line.box_count,
      btrim(coalesce(line.photo_ref, '')) as photo_ref,
      btrim(coalesce(line.note, '')) as note
    from jsonb_to_recordset(p_lines) as line(
      source_row_no integer,
      item_no text,
      product_name text,
      source_style_no text,
      quantity integer,
      units_per_box integer,
      box_count integer,
      photo_ref text,
      note text
    )
  ), style_matches as materialized (
    select code.source_style_no, (
      select style.id
      from public.styles style
      where style.brand_id = p_brand_id
        and style.style_no = code.source_style_no
      limit 1
    ) as style_id
    from (
      select distinct source_style_no from input_lines
    ) code
  )
  insert into public.cargo_inbound_lines (
    brand_id, shipment_id, source_row_no, item_no, product_name,
    style_id, source_style_no, quantity, units_per_box, box_count, photo_ref, note
  )
  select
    p_brand_id, v_shipment_id, line.source_row_no, line.item_no, line.product_name,
    matched.style_id, line.source_style_no, line.quantity, line.units_per_box,
    line.box_count, line.photo_ref, line.note
  from input_lines line
  left join style_matches matched on matched.source_style_no = line.source_style_no;

  return v_shipment_id;
end;
$function$;
