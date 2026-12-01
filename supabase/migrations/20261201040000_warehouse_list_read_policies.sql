-- The existing SELECT predicates already cover every caller allowed by the
-- editor predicates. Keep editor checks on writes only.
drop policy warehouse_inventory_sets_write_editor on public.warehouse_inventory_sets;

create policy warehouse_inventory_sets_insert_editor
on public.warehouse_inventory_sets for insert to authenticated
with check (app.can_edit_brand(brand_id));

create policy warehouse_inventory_sets_update_editor
on public.warehouse_inventory_sets for update to authenticated
using (app.can_edit_brand(brand_id))
with check (app.can_edit_brand(brand_id));

create policy warehouse_inventory_sets_delete_editor
on public.warehouse_inventory_sets for delete to authenticated
using (app.can_edit_brand(brand_id));

drop policy warehouse_stock_positions_write_editor on public.warehouse_stock_positions;

create policy warehouse_stock_positions_insert_editor
on public.warehouse_stock_positions for insert to authenticated
with check (app.can_edit_brand(brand_id));

create policy warehouse_stock_positions_update_editor
on public.warehouse_stock_positions for update to authenticated
using (app.can_edit_brand(brand_id))
with check (app.can_edit_brand(brand_id));

create policy warehouse_stock_positions_delete_editor
on public.warehouse_stock_positions for delete to authenticated
using (app.can_edit_brand(brand_id));

drop policy warehouse_locations_write_editor on public.warehouse_locations;

create policy warehouse_locations_insert_editor
on public.warehouse_locations for insert to authenticated
with check (
  exists (
    select 1
    from public.brands as brand
    where brand.company_id = warehouse_locations.company_id
      and app.can_edit_brand(brand.id)
  )
);

create policy warehouse_locations_update_editor
on public.warehouse_locations for update to authenticated
using (
  exists (
    select 1
    from public.brands as brand
    where brand.company_id = warehouse_locations.company_id
      and app.can_edit_brand(brand.id)
  )
)
with check (
  exists (
    select 1
    from public.brands as brand
    where brand.company_id = warehouse_locations.company_id
      and app.can_edit_brand(brand.id)
  )
);

create policy warehouse_locations_delete_editor
on public.warehouse_locations for delete to authenticated
using (
  exists (
    select 1
    from public.brands as brand
    where brand.company_id = warehouse_locations.company_id
      and app.can_edit_brand(brand.id)
  )
);
