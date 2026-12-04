-- The initial directory belongs to Atelier's E&J workspace.
insert into app.china_outbound_factories (company_id, id, name)
select company.id, gen_random_uuid(), factory.name
from public.companies company
cross join (values ('광저우 가방'), ('광저우 지갑'), ('이우'), ('선배'), ('로우')) factory(name)
where company.name = 'E&J'
  and not exists (
    select 1 from public.companies other
    where other.name = company.name and other.id <> company.id
  )
on conflict (company_id, (lower(name))) do nothing;
