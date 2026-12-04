import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

const db = await PGlite.create()
const uuid = n => '55000000-0000-4000-8000-' + String(n).padStart(12, '0')
const [company, foreign, manager, lead, stranger, first, second, third, foreignBrand] = Array.from({length:9}, (_, i) => uuid(i+1))
const actor = async (id, role = 'authenticated') => {
  await db.exec('reset role')
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id])
  await db.exec('set role ' + role)
}
const save = (before, after) => db.query('select public.save_brand_display_order($1,$2)', [before,after])
try {
  await db.exec(`
    create role authenticated; create role anon; create schema auth; create schema app;
    grant usage on schema app, auth to authenticated, anon;
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create table public.companies(id uuid primary key);
    create table public.profiles(id uuid primary key, company_id uuid, status text, manages_brands boolean);
    create table app.permission_catalog(code text primary key, scope_kinds text[] not null);
    create table public.permission_grants(profile_id uuid, company_id uuid, permission text references app.permission_catalog(code), scope_id uuid, scope_kind text);
    create table public.brands(id uuid primary key, company_id uuid not null references public.companies, name text not null);
    grant select, insert, update, delete on public.brands to authenticated;
    create function app.permission_company_id() returns uuid language sql stable security definer set search_path='' as
      $$ select company_id from public.profiles where id=auth.uid() and status='active' $$;
    create function app.permission_allowed(permission text) returns boolean language sql stable security definer set search_path='' as
      $$ select exists(select 1 from public.profiles p where p.id=auth.uid() and p.status='active' and (
        (p.manages_brands and permission='brand.manage') or exists(
          select 1 from public.permission_grants g where g.profile_id=p.id and g.company_id=p.company_id
            and g.scope_kind='company' and g.scope_id=p.company_id and g.permission=$1
        )
      )) $$;
  `)
  await db.query('insert into public.companies values ($1),($2)', [company, foreign])
  await db.query("insert into public.profiles values ($1,$4,'active',true),($2,$4,'active',false),($3,$5,'active',true)", [manager,lead,stranger,company,foreign])
  await db.query("insert into public.brands values($1,$4,'B'),($2,$4,'A'),($3,$5,'외부')", [first,second,foreignBrand,company,foreign])
  await db.exec(await readFile('supabase/migrations/20261204065131_brand_display_order.sql', 'utf8'))
  await actor(lead)
  await assert.rejects(save([second,first],[first,second]), error=>error.code==='42501')
  await assert.rejects(db.query('update public.brands set display_order=0 where id=$1', [first]), error=>error.code==='42501')
  await db.query("update public.brands set name='B' where id=$1", [first])
  await actor(manager)
  await assert.rejects(save([second,first],[foreignBrand,first]), error=>error.code==='22023')
  await assert.rejects(save([second,first],[first,first]), error=>error.code==='22023')
  await assert.rejects(db.query('update public.brands set display_order=0 where id=$1', [foreignBrand]), error=>error.code==='42501')
  await save([second,first],[first,second])
  await assert.rejects(save([second,first],[second,first]), error=>error.code==='PT409')
  await db.exec('reset role')
  await db.query("insert into public.brands(id,company_id,name) values ($1,$2,'A-new')", [third,company])
  await actor(manager)
  await assert.rejects(save([first,second],[second,first]), error=>error.code==='PT409')
  const saved = await db.query('select id from public.brands where company_id=$1 order by display_order nulls last, name,id', [company])
  assert.deepEqual(saved.rows.map(row=>row.id),[first,second,third])
  await actor(stranger)
  await assert.rejects(save([first,second,third],[third,second,first]), error=>error.code==='PT409')
  await actor('', 'anon')
  await assert.rejects(save([first,second,third],[second,first,third]), error=>error.code==='42501')
  await db.exec(`
    reset role;
    alter table public.brands enable row level security;
    create policy read_brands on public.brands for select to authenticated using (true);
    create policy legacy_insert on public.brands for insert to authenticated with check (app.permission_allowed('brand.manage'));
    create policy legacy_delete on public.brands for delete to authenticated using (app.permission_allowed('brand.manage'));
  `)
  await db.exec(await readFile('supabase/migrations/20261204073957_brand_creation_order_permission.sql', 'utf8'))
  await db.query("insert into public.permission_grants values ($1,$2,'brand.create_order',$2,'company')", [lead,company])
  const added = uuid(10)
  await actor(lead)
  await db.query("insert into public.brands(id,company_id,name) values ($1,$2,'New brand')", [added,company])
  await assert.rejects(db.query("insert into public.brands(id,company_id,name) values ($1,$2,'Foreign')", [uuid(11),foreign]), error=>error.code==='42501')
  await save([first,second,third,added],[added,first,second,third])
  const deleted = await db.query('delete from public.brands where id=$1 returning id', [added])
  assert.equal(deleted.rows.length, 0)
  await db.exec("reset role")
  await db.query('delete from public.permission_grants where profile_id=$1', [lead])
  await actor(lead)
  await assert.rejects(save([added,first,second,third],[first,second,third,added]), error=>error.code==='42501')
  await assert.rejects(db.query("insert into public.brands(id,company_id,name) values ($1,$2,'Revoked')", [uuid(11),company]), error=>error.code==='42501')
  console.log('PASS brand display order: delegated create and reorder, no delegated deletion, company isolation, revocation, stale and invalid rejection')
} finally { await db.close() }
