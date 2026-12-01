import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

const id = number => `e0000000-0000-4000-8000-${String(number).padStart(12, '0')}`
const [company, actor, otherUser, bag, apparel, inactive, first, second, departed, otherCompany] = Array.from({ length: 10 }, (_, index) => id(index + 1))
const db = new PGlite()
try {
  await db.exec(`
    create role anon;
    create role authenticated;
    create schema auth;
    create schema app;
    grant usage on schema auth, app to authenticated;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.actor',true),'')::uuid $$;
    create function app.permission_company_id() returns uuid language sql stable as $$ select '${company}'::uuid $$;
    create function app.can_manage_personnel() returns boolean language sql stable as $$ select auth.uid()='${actor}'::uuid $$;
    create function app.can_edit_org_assignment() returns boolean language sql stable as $$ select true $$;
    create function public.list_employee_departures() returns jsonb language sql stable as $$ select '[{"employeeId":"${departed}"}]'::jsonb $$;
    create table public.departments (id uuid primary key, company_id uuid, is_active boolean);
    create table public.profiles (id uuid primary key, company_id uuid, department_id uuid, status text, position text);
    insert into public.departments values ('${bag}','${company}',true),('${apparel}','${company}',true),('${inactive}','${company}',false);
    insert into public.profiles values
      ('${first}','${company}','${bag}','active','부장'),
      ('${second}','${company}','${apparel}','disabled','과장'),
      ('${departed}','${company}','${bag}','disabled','대리'),
      ('${actor}','${company}','${bag}','active','팀장'),
      ('${otherUser}','${otherCompany}','${bag}','active','사원');
    alter table public.profiles enable row level security;
    create policy same_company on public.profiles to authenticated using(company_id=app.permission_company_id());
    grant select,update on public.profiles to authenticated;
    grant select on public.departments to authenticated;
  `)
  await db.exec(await readFile(new URL('../supabase/migrations/20261130061045_member_department_assignment_batch.sql', import.meta.url), 'utf8'))

  const change = (profile_id, previous_department_id, department_id) => ({ profile_id, previous_department_id, department_id })
  const save = async (...changes) => (await db.query('select public.save_member_department_assignments($1::jsonb) as count', [JSON.stringify(changes)])).rows[0].count
  const startAs = async member => {
    await db.exec('reset role')
    await db.query("select set_config('test.actor',$1,false)", [member])
    await db.exec('set role authenticated')
  }
  await db.exec('set role anon')
  await assert.rejects(save(change(first, bag, apparel)), { code: '42501' })
  await startAs(otherUser)
  await assert.rejects(save(change(first, bag, apparel)), { code: '42501' })
  await startAs(actor)
  await assert.rejects(save(change(first, bag, apparel), change(second, bag, null)), { code: '40001' })
  assert.equal((await db.query('select department_id from public.profiles where id=$1', [first])).rows[0].department_id, bag, 'a stale change rolls back the whole batch')
  await assert.rejects(save(change(first, bag, apparel), change(first, bag, null)), { code: '22023' })
  await assert.rejects(save(change(first, bag, inactive)), { code: '40001' })
  await assert.rejects(save(change(departed, bag, apparel)), { code: '40001' })
  await assert.rejects(save(change(actor, bag, apparel)), { code: '40001' })
  await assert.rejects(save(change(otherUser, bag, apparel)), { code: '40001' })
  assert.equal(await save(change(first, bag, apparel), change(second, apparel, null)), 2)
  assert.deepEqual((await db.query('select department_id,position from public.profiles where id in ($1,$2) order by id', [first, second])).rows, [
    { department_id: apparel, position: '부장' }, { department_id: null, position: '과장' },
  ])
  console.log('member department assignments verify: atomic save, stale rollback, permission and destination guards, untouched profile fields')
} finally {
  await db.close()
}
