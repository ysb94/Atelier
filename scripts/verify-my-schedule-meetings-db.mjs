import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { registerHooks } from 'node:module'
import path from 'node:path'
import { createServer } from 'vite'

const test = Symbol('my-schedule-meeting-db')

async function verify(db, {company, foreign, host, member, outsider, admin, alien, actor}) {
  const month = '2042-02'
  const owner = () => db.exec('reset role')
  const value = async (sql, args = []) => Object.values((await db.query(sql, args)).rows[0])[0]
  const list = (date = month + '-01') => value('select public.list_my_schedule_meetings($1)', [date])
  const full = () => value('select public.list_company_meetings()')
  let index = 1
  const uuid = () => '94e1f28a-0a19-4000-8000-' + String(index++).padStart(12, '0')

  async function series({ leader = host, creator = leader, org = company, kind = 'project', phase = 'published', status = 'in_progress', people = [member], deleted = false } = {}) {
    const id = uuid()
    await db.query(`insert into public.meeting_series(id, company_id, host_id, created_by, title, status, kind, phase, duration_minutes, deleted_at)
      values ($1,$2,$3,$4,'합성 회의 ' || $1::uuid::text,$5,$6,$7,60,case when $8 then now() end)`,
    [id, org, leader, creator, status, kind, phase, deleted])
    for (const attendee of people) await db.query('insert into public.meeting_members(company_id,series_id,profile_id) values($1,$2,$3)', [org, id, attendee])
    return id
  }

  async function round(seriesId, roundNo, start, { org = company, confirmed = true, response, version = 2, responseVersion = version, roster, deleted = false } = {}) {
    const id = uuid()
    await db.query(`insert into public.meeting_rounds(id,company_id,series_id,round_no,room_id,starts_at,duration_minutes,confirmed_at,schedule_version,content,result,deleted_at)
      values($1,$2,$3,$4,case when $5::timestamptz is not null then 'room-1' end,$5,30,case when $6 then now() end,$7,
        repeat('private fixture content ',400),repeat('private fixture result ',300),case when $8 then now() end)`,
    [id, org, seriesId, roundNo, start, confirmed, version, deleted])
    if (roster) {
      await db.query('insert into app.meeting_round_rosters(round_id,company_id) values($1,$2)', [id, org])
      for (const [person, role] of roster) await db.query('insert into app.meeting_round_people(round_id,profile_id,role) values($1,$2,$3)', [id, person, role])
    }
    if (response) await db.query(`insert into public.meeting_invitations(company_id,round_id,profile_id,schedule_version,status)
      values($1,$2,$3,$4,$5)`, [org, id, member, responseVersion, response])
    return id
  }

  await owner()
  await db.exec(await readFile('supabase/migrations/20261202103936_my_schedule_meetings.sql', 'utf8'))
  // Exercise historical time handling through this read even though new bookings forbid midnight work.
  // Only the disposable fixture relaxes the booking check, after the standard booking regression runs.
  await db.exec('alter table public.meeting_rounds drop constraint meeting_rounds_booking_hours')
  const legacy = await series({status:'done'})
  const previous = await round(legacy, 1, '2042-01-31 14:59:59+00', {response:'available'})
  const midnight = await round(legacy, 2, '2042-01-31 15:00:00+00', {response:'available'})
  const overMidnight = await round(legacy, 3, '2042-02-28 14:50:22+00', {response:'available'})
  const next = await round(legacy, 4, '2042-02-28 15:00:00+00', {response:'available'})
  const stale = await round(legacy, 5, '2042-02-06 10:00+09', {response:'available',responseVersion:1})
  const pending = await round(legacy, 6, '2042-02-07 10:00+09', {response:'pending'})
  const declined = await round(legacy, 7, '2042-02-08 10:00+09', {response:'unavailable'})
  const emptyRoster = await round(legacy, 8, '2042-02-09 10:00+09', {response:'available',roster:[]})
  const resultOnly = await round(legacy, 9, '2042-02-10 10:00+09', {response:'available',roster:[[member,'result']]})
  const removed = await round(legacy, 10, '2042-02-11 10:00+09', {response:'available',roster:[[member,'excluded']]})
  const invited = await round(legacy, 11, '2042-02-12 10:00+09', {response:'available',roster:[[member,'attendee']]})
  const excluded = await round(legacy, 12, '2042-02-13 10:00+09', {response:'available',roster:[[member,'attendee']]})
  await db.query('insert into app.meeting_round_decisions(round_id,company_id,schedule_version,actor_id,member_ids,excluded_ids) values($1,$2,2,$3,$4,$4)', [excluded, company, host, [member]])
  const deletedRound = await round(legacy, 13, '2042-02-14 10:00+09', {response:'available',deleted:true})
  const unscheduled = await round(legacy, 14, null, {confirmed:false})
  const unconfirmed = await round(legacy, 15, '2042-02-15 10:00+09', {confirmed:false,response:'available'})
  const meeting = await series({kind:'meeting',people:[member,admin]})
  const immediate = await round(meeting, 1, '2042-02-16 10:00+09')
  const preparation = await series({phase:'preparing',creator:outsider})
  const hostDraft = await round(preparation, 1, '2042-02-17 10:00+09', {confirmed:false,response:'available'})
  const interview = await series({kind:'interview'})
  const interviewRound = await round(interview, 1, '2042-02-18 10:00+09', {response:'pending'})
  const deletedSeries = await round(await series({deleted:true}), 1, '2042-02-19 10:00+09', {response:'available'})
  const otherCompany = await round(await series({leader:alien,org:foreign,people:[]}), 1, '2042-02-20 10:00+09', {org:foreign})
  const adminOwned = await round(await series({leader:admin,people:[]}), 1, '2042-02-21 10:00+09', {confirmed:false})
  await db.query(`insert into public.meeting_rounds(id,company_id,series_id,round_no,room_id,starts_at,duration_minutes,confirmed_at,content,result)
    select gen_random_uuid(),$1,$2,100+n,'room-1','2040-01-01T00:00:00+09'::timestamptz + n*interval '1 day',30,now(),
      repeat('private fixture ',500),repeat('private fixture ',500) from generate_series(1,48) n`, [company,legacy])
  const server = await createServer({configFile:false,envFile:false,logLevel:'error',server:{middlewareMode:true,ws:false,watch:null},
    resolve:{alias:{'@':path.resolve('src')}}})
  try {
    const { myScheduleMeetings } = await server.ssrLoadModule('/src/features/settings/my-schedule-meetings.ts')
    const summarize = rows => rows.map(({seriesId, ...row})=>({...row,title:row.title.trim()||'제목 없는 회의',
      href:'/settings/profile?'+new URLSearchParams({part:'meetings',meeting:seriesId,round:row.id})}))
      .sort((a,b)=>a.date.localeCompare(b.date)||a.start.localeCompare(b.start)||a.title.localeCompare(b.title,'ko')||a.id.localeCompare(b.id))
    const measurements = {}
    for (const [label, person, includes, excludes] of [
      ['host',host,[midnight,overMidnight,hostDraft,unconfirmed],[previous,next,deletedSeries,deletedRound,unscheduled,otherCompany]],
      ['member',member,[midnight,overMidnight,invited,immediate],[hostDraft,unconfirmed,previous,next,stale,pending,declined,excluded,removed,resultOnly,emptyRoster,interviewRound,otherCompany]],
      ['admin',admin,[immediate,adminOwned],[invited,midnight,hostDraft,otherCompany]],
      ['outsider',outsider,[],[hostDraft,midnight,immediate,otherCompany]],
      ['foreign',alien,[otherCompany],[midnight,immediate,adminOwned]],
    ]) {
      await actor(person)
      const old = await full(), next = await list()
      assert.deepEqual(summarize(next), myScheduleMeetings(old,person,month),label)
      for (const id of includes) assert.ok(next.some(row=>row.id===id),label+' expected '+id)
      for (const id of excludes) assert.ok(!next.some(row=>row.id===id),label+' excluded '+id)
      assert.ok(!JSON.stringify(next).includes('private fixture'),label+' calendar projection excludes meeting detail')
      measurements[label]={old:Buffer.byteLength(JSON.stringify(old)),next:Buffer.byteLength(JSON.stringify(next)),events:next.length}
    }
    await actor(member)
    const current = await list()
    assert.equal(current.find(row=>row.id===midnight).start,'00:00')
    assert.equal(current.find(row=>row.id===overMidnight).end,'다음 날 00:20')
    assert.deepEqual(await list('2042-01-01'), (await list('2042-01-01')).filter(row=>row.id===previous))
    assert.ok((await list('2042-03-01')).some(row=>row.id===next))
    assert.deepEqual(await list('2042-02-02'),[])
    assert.deepEqual(await list(null),[])
    await owner()
    await db.query('update public.meeting_invitations set status=$1 where round_id=$2 and profile_id=$3',['available',interviewRound,member])
    await db.query('update public.meeting_rounds set schedule_version=3 where id=$1',[midnight])
    await actor(member)
    assert.ok((await list()).some(row=>row.id===interviewRound),'response change immediately appears')
    assert.ok(!(await list()).some(row=>row.id===midnight),'new schedule version immediately hides stale reply')
    await actor('')
    assert.deepEqual(await list(),[])
    await owner()
    await db.exec('set role anon')
    await assert.rejects(list(), error=>error.code==='42501')
    await owner()
    await db.exec(`insert into public.profiles(id,company_id,display_name,status,is_admin) values('${uuid()}','${company}','비활성','pending',true)`)
    const inactive = await value("select id from public.profiles where display_name='비활성'")
    await actor(inactive)
    assert.deepEqual(await list(),[])
    assert.ok(measurements.host.next * 10 < measurements.host.old)
    console.log('My Schedule snapshots match legacy for host, participant, admin, outsider and other company', JSON.stringify(measurements))
  } finally {await owner(); await server.close()}
}

// Add the comparison to the existing production-migration fixture without duplicating its setup.
const upstream = new URL('./verify-meetings-db.mjs', import.meta.url)
globalThis[test.description] = verify
const hook = registerHooks({
  load(url, context, nextLoad) {
    const loaded = nextLoad(url, context)
    if (url !== upstream.href) return loaded
    const original = String(loaded.source)
    const marker = " console.log('meetings-db:"
    assert.ok(original.includes(marker))
    return {...loaded,source:original.replace(marker, ` await globalThis[${JSON.stringify(test.description)}](db,{company,foreign,host,member,outsider,admin,alien,actor})\n`+marker)}
  },
})
try { await import(upstream.href) } finally { hook.deregister(); delete globalThis[test.description] }
