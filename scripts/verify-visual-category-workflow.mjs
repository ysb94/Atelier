import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createWorkTestDb, departments, ids } from './work-request-test-db.mjs'

// Migrations that inspect function bodies match newline-sensitive SQL fragments.
const readSql = async path => (await readFile(path, 'utf8')).replace(/\r\n/g, '\n')

const migrations = [
  '20261102034546_work_request_category_settings',
  '20261102043240_work_request_explicit_managers',
  '20261102093634_department_work_board',
  '20261102114206_work_request_cancellation',
  '20261109052445_visual_work_category_comments',
  '20261109062457_visual_work_final_approval',
  '20261109074836_visual_department_work_role_columns',
  '20261109074511_visual_category_workflow',
]
const db = await createWorkTestDb()
const company = 'e0000000-0000-4000-8000-000000000001'
const supervisor = crypto.randomUUID(), otherSupervisor = crypto.randomUUID()
const middle = ids.design, otherMiddle = crypto.randomUUID()
const worker = crypto.randomUUID(), otherWorker = crypto.randomUUID()
const request = crypto.randomUUID()
const values = {
  title: '분류 독립 검수', dueDate: '2030-01-01',
  blocks: [{ id: 'main-text', type: 'text', text: '배너와 영상' }], referenceFiles: [],
  visualRequest: { categories: [{ id: 'banner', fields: {} }, { id: 'video', fields: {} }] },
}
let revision

async function actor(id) {
  await db.exec('reset role')
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id])
  await db.exec('set role authenticated')
}
async function rpc(id, name, args = []) {
  await actor(id)
  const params = args.map((_, index) => '$' + (index + 1)).join(',')
  return (await db.query('select public.' + name + '(' + params + ') as data', args)).rows[0].data
}
async function act(id, category, action, options = {}) {
  revision = await rpc(id, 'change_visual_category_work', [
    request, category, options.revision ?? revision, action, options.person ?? null,
    options.note ?? '', options.url ?? '', options.command ?? crypto.randomUUID(),
  ])
  return revision
}
const detail = async (id = ids.planner) => (await rpc(id, 'get_department_work', [request])).requests[0]
const entries = (id, category) => rpc(id, 'list_visual_workflow_entries', [request, category])
const review = (id, category, target = request) => rpc(id, 'get_visual_workflow_review', [target, category])
const notices = async id => (await rpc(id, 'list_my_visual_workflow_notices')).filter(row => row.requestId === request)
const current = async (id, kind, category = '') => (await notices(id)).find(row => row.current && row.kind === kind && row.categoryId === category)
const rejected = action => assert.rejects(action, { code: '42501' })
const bucket = 'company-work-requests'
const fileSpec = [{ name: '배너 시안.txt', type: 'text/plain', size: 12 }]
const reserve = (id, category, command) => rpc(id, 'reserve_visual_work_result_files', [request, category, command, fileSpec])
async function upload(id, path) {
  await actor(id)
  await db.query('insert into storage.objects(bucket_id,name,metadata) values($1,$2,$3)', [bucket, path, { size: fileSpec[0].size }])
}
async function canReadFile(id, path) {
  await actor(id)
  return (await db.query('select name from storage.objects where bucket_id=$1 and name=$2', [bucket, path])).rows.length === 1
}

try {
  for (const migration of migrations) await db.exec(await readSql('supabase/migrations/' + migration + '.sql'))
  for (const [id, name] of [[supervisor, '총괄'], [otherSupervisor, '다른 총괄'], [otherMiddle, '영상 중간'], [worker, '배너 작업자'], [otherWorker, '영상 작업자']]) {
    await db.query("insert into public.profiles(id,company_id,department_id,display_name,status,is_admin,position) values($1,$2,$3,$4,'active',false,'')", [id, company, departments.design, name])
  }
  const settings = await rpc(ids.manager, 'get_work_request_settings', ['design'])
  assert.equal(settings.categoryWorkflowAvailable, true)
  const categories = settings.categories.map(category => ({ ...category, assigneeId: category.id === 'banner' ? middle : category.id === 'video' ? otherMiddle : '' }))
  await rpc(ids.manager, 'save_visual_work_request_settings', [settings.revision, categories, [supervisor, otherSupervisor]])

  const legacy = crypto.randomUUID()
  const legacyDraft = await rpc(ids.planner, 'begin_work_request', [legacy, 'design'])
  const publishedLegacy = await rpc(ids.planner, 'save_work_request', [legacy, legacyDraft, { values, status: 'requested' }, crypto.randomUUID()])
  const legacyRevision = await rpc(ids.manager, 'change_visual_work_final_approval', [legacy, publishedLegacy, 'assign', supervisor, crypto.randomUUID()])
  assert.equal((await rpc(ids.planner, 'get_department_work', [legacy])).requests[0].visualCategoryWorkflow, undefined)

  const accepted = crypto.randomUUID()
  const acceptedDraft = await rpc(ids.planner, 'begin_work_request', [accepted, 'design'])
  const requestedRevision = await rpc(ids.planner, 'save_work_request', [accepted, acceptedDraft, { values, status: 'requested' }, crypto.randomUUID()])
  const acceptedRevision = await rpc(ids.manager, 'save_work_request', [accepted, requestedRevision, {
    status: 'accepted', assignee: middle, confirmedDueDate: values.dueDate, managerPriority: 'normal',
  }, crypto.randomUUID()])
  await db.exec('reset role')
  const rawRequest = async id => (await db.query('select to_jsonb(w) as data from public.work_requests w where w.id=$1', [id])).rows[0].data
  const legacyBefore = await rawRequest(legacy)
  const acceptedBefore = await rawRequest(accepted)
  const functionAccess = async () => (await db.query(`select oid,proowner,proacl,prosecdef,proconfig
    from pg_proc where oid in (
      'app.list_department_work(text)'::regprocedure, 'app.get_department_work(uuid)'::regprocedure,
      'app.change_visual_category_work(uuid,text,bigint,text,uuid,text,text,uuid)'::regprocedure
    ) order by oid`)).rows
  const accessBefore = await functionAccess()
  await db.exec(await readSql('supabase/pending/visual_supervisor_receipt_queue.sql'))
  assert.deepEqual(await rawRequest(legacy), legacyBefore)
  assert.deepEqual(await rawRequest(accepted), acceptedBefore)
  assert.deepEqual(await functionAccess(), accessBefore)
  const pendingLegacy = (await rpc(supervisor, 'list_department_work', ['design'])).find(row => row.id === legacy)
  assert.equal(pendingLegacy.visualReceiptPending, true)
  assert.ok(!pendingLegacy.assigneeIds.includes(supervisor))
  assert.deepEqual(pendingLegacy.visualMiddleManagerIds, [middle, otherMiddle])
  const legacyDetail = (await rpc(supervisor, 'get_department_work', [legacy])).requests[0]
  assert.deepEqual(Object.keys(legacyDetail.visualCategoryWorkflow.categories).sort(), ['banner', 'video'])
  assert.equal(legacyDetail.visualCategoryWorkflow.legacyReceiptPending, true)
  assert.equal(legacyDetail.visualCategoryWorkflow.approverId, supervisor)
  assert.equal(legacyDetail.visualCategoryWorkflow.receivedAt, undefined)
  await rejected(() => rpc(supervisor, 'list_visual_work_category_comments', [legacy, 'banner']))
  assert.equal((await rpc(supervisor, 'get_department_work', [accepted])).requests[0].visualCategoryWorkflow, undefined)
  const legacyAction = (id, action, { target = legacy, category = '', revision = legacyRevision, person = null } = {}) =>
    rpc(id, 'change_visual_category_work', [target, category, revision, action, person, '', '', crypto.randomUUID()])
  await rejected(() => legacyAction(supervisor, 'receipt', { target: accepted, revision: acceptedRevision }))
  await rejected(() => legacyAction(otherSupervisor, 'receipt'))
  await rejected(() => legacyAction(ids.outsider, 'receipt'))
  await rejected(() => legacyAction(middle, 'receipt'))
  await rejected(() => legacyAction(middle, 'assign_worker', { category: 'banner', person: worker }))
  await legacyAction(supervisor, 'receipt')
  const receivedLegacy = (await rpc(middle, 'get_department_work', [legacy])).requests[0]
  assert.equal(receivedLegacy.status, 'inProgress')
  assert.equal(receivedLegacy.visualCategoryWorkflow.approverId, supervisor)
  assert.ok(receivedLegacy.visualCategoryWorkflow.receivedAt)
  assert.equal(receivedLegacy.visualCategoryWorkflow.legacyReceiptPending, undefined)
  assert.deepEqual((await rpc(supervisor, 'list_visual_work_category_comments', [legacy, 'banner'])).items, [])
  assert.deepEqual(receivedLegacy.categoryAssignments, legacyBefore.data.categoryAssignments)
  assert.deepEqual(receivedLegacy.values, legacyBefore.data.values)
  assert.deepEqual(receivedLegacy.visualFinalApproval, legacyBefore.data.visualFinalApproval)
  assert.equal((await rpc(supervisor, 'list_department_work', ['design'])).find(row => row.id === legacy).visualReceiptPending, null)
  assert.equal((await rpc(middle, 'list_my_visual_workflow_notices')).filter(row =>
    row.requestId === legacy && row.categoryId === 'banner' && row.kind === 'assignment' && row.current).length, 1)

  const legacyAssigned = await legacyAction(middle, 'assign_worker', { category: 'banner', revision: receivedLegacy.revision, person: worker })
  const legacySubmitted = await rpc(worker, 'change_visual_category_work', [
    legacy, 'banner', legacyAssigned, 'submit', null, '이전 시안', '', crypto.randomUUID(),
  ])
  await rpc(middle, 'change_visual_category_work', [
    legacy, 'banner', legacySubmitted, 'middle_return', null, '이전 중간 수정', '', crypto.randomUUID(),
  ])
  await db.exec('reset role')
  await db.query("update public.work_requests set data=jsonb_set(data,'{visualCategoryWorkflow,categories,banner,feedbackCycles}', '[{\"middle\":1}]') where id=$1", [legacy])
  const historical = await rawRequest(legacy)
  const oldNotices = (await db.query('select * from public.visual_workflow_notices where request_id=$1 order by id', [legacy])).rows
  await db.exec('begin')
  await db.exec(await readSql('supabase/migrations/20261109192913_visual_assignment_history_visibility.sql'))
  await db.exec(await readSql('supabase/migrations/20261109202708_visual_worker_feedback_counts.sql'))
  await db.exec('commit')
  const oldComment = crypto.randomUUID()
  const oldCommentArgs = [legacy, 'banner', oldComment, '기존 관리자 댓글', null, fileSpec]
  const oldCommentPath = (await rpc(middle, 'save_visual_work_category_comment', [...oldCommentArgs, false])).files[0].path
  await upload(middle, oldCommentPath)
  await rpc(middle, 'save_visual_work_category_comment', [...oldCommentArgs, true])
  await db.exec('reset role; begin')
  await db.exec(await readSql('supabase/migrations/20261109210739_visual_workflow_review_rounds.sql'))
  const commentFunctionAccess = async () => (await db.query(`select oid,proowner,proacl,prosecdef,proconfig
    from pg_proc where oid in (
      'app.visual_work_category_discussion_allowed(uuid,text)'::regprocedure,
      'app.list_visual_work_category_comments(uuid,text)'::regprocedure,
      'app.save_visual_work_category_content(uuid,text,uuid,text,uuid,jsonb,boolean,boolean)'::regprocedure
    ) order by oid`)).rows
  const commentAccessBefore = await commentFunctionAccess()
  await db.exec(await readSql('supabase/migrations/20261118102144_visual_category_comment_participants.sql'))
  assert.deepEqual(await commentFunctionAccess(), commentAccessBefore)
  const workflowAccessBefore = await functionAccess()
  await db.exec(await readSql('supabase/migrations/20261118104037_visual_self_assigned_supervisor_review.sql'))
  assert.deepEqual(await functionAccess(), workflowAccessBefore)
  await db.exec(await readSql('supabase/migrations/20261118103641_sent_visual_request_content_edits.sql'))
  const lifecycleMigration = await readSql('supabase/migrations/20261201134928_visual_category_work_lifecycle.sql')
  await db.exec(lifecycleMigration.replace(/\n/g, '\r\n'))
  await db.exec('commit')
  delete historical.data.visualCategoryWorkflow.categories.banner.feedback
  delete historical.data.visualCategoryWorkflow.categories.banner.feedbackCycles
  assert.deepEqual(await rawRequest(legacy), historical)
  assert.deepEqual((await db.query('select * from public.visual_workflow_notices where request_id=$1 order by id', [legacy])).rows, oldNotices)
  const oldReview = await review(middle, 'banner', legacy)
  assert.deepEqual(oldReview.assignments.map(row => row.middle), [1])
  assert.equal(oldReview.entries.length, 2)
  const oldWorkerReview = await review(worker, 'banner', legacy)
  assert.deepEqual(oldWorkerReview.entries.map(row => row.note), ['이전 중간 수정', '이전 시안'])
  assert.deepEqual(oldWorkerReview.previousMiddleCounts, [])
  assert.equal((await review(ids.planner, 'banner', legacy)).result, null)
  assert.equal((await rpc(middle, 'list_visual_work_category_comments', [legacy, 'banner'])).items[0].internal, true)
  assert.deepEqual((await rpc(worker, 'list_visual_work_category_comments', [legacy, 'banner'])).items, [])
  assert.deepEqual((await rpc(ids.planner, 'list_visual_work_category_comments', [legacy, 'banner'])).items, [])
  assert.equal(await canReadFile(worker, oldCommentPath), false)
  assert.equal(await canReadFile(ids.planner, oldCommentPath), false)
  await assert.rejects(() => rpc(ids.planner, 'save_visual_work_category_comment', [
    legacy, 'banner', crypto.randomUUID(), '숨은 댓글에 답글 시도', oldComment, [], true,
  ]), { code: '22023' })

  const pending = crypto.randomUUID()
  const pendingDraft = await rpc(ids.planner, 'begin_work_request', [pending, 'design'])
  const publishedPending = await rpc(ids.planner, 'save_work_request', [pending, pendingDraft, { values, status: 'requested' }, crypto.randomUUID()])
  const assignedPending = await rpc(ids.manager, 'change_visual_work_final_approval', [pending, publishedPending, 'assign', supervisor, crypto.randomUUID()])
  assert.equal((await rpc(supervisor, 'list_visual_work_category_comments', [pending, 'banner'])).canWrite, true)
  await rejected(() => rpc(otherSupervisor, 'list_visual_work_category_comments', [pending, 'banner']))
  const earlyLegacyComment = crypto.randomUUID()
  await rpc(supervisor, 'save_visual_work_category_comment', [pending, 'banner', earlyLegacyComment, '접수 전 참고 사항', null, [], true])
  const receivedPending = await legacyAction(supervisor, 'receipt', { target: pending, revision: assignedPending })
  await legacyAction(middle, 'assign_worker', { target: pending, category: 'banner', revision: receivedPending, person: worker })
  assert.equal((await rpc(worker, 'list_visual_work_category_comments', [pending, 'banner'])).items[0].id, earlyLegacyComment)

  const draft = await rpc(ids.planner, 'begin_work_request', [request, 'design'])
  const publishCommand = crypto.randomUUID()
  const publishArgs = [request, draft, { values, status: 'requested' }, publishCommand]
  revision = await rpc(ids.planner, 'publish_visual_category_work', publishArgs)
  assert.equal(await rpc(ids.planner, 'publish_visual_category_work', publishArgs), revision)
  assert.equal((await detail()).status, 'requested')
  assert.equal((await rpc(supervisor, 'list_department_work', ['design'])).find(row => row.id === request).visualReceiptPending, true)
  assert.ok(await current(middle, 'registered', 'banner'))
  assert.ok(await current(otherMiddle, 'registered', 'video'))
  assert.ok(await current(otherSupervisor, 'receipt'))
  const receipt = await current(supervisor, 'receipt')
  assert.ok(receipt)
  const earlyComments = []
  for (const author of [supervisor, middle, ids.planner]) {
    assert.equal((await rpc(author, 'list_visual_work_category_comments', [request, 'banner'])).canWrite, true)
    const id = crypto.randomUUID()
    await rpc(author, 'save_visual_work_category_comment', [request, 'banner', id, '배정 전 작업 참고 의견', null, [], true])
    earlyComments.push(id)
  }
  await rejected(() => rpc(worker, 'save_visual_work_category_comment', [request, 'banner', crypto.randomUUID(), '미배정 직원 댓글', null, [], true]))

  await rpc(otherWorker, 'read_my_visual_workflow_notices', [request, 'banner', revision, [receipt.id]])
  await rpc(supervisor, 'read_my_visual_workflow_notices', [request, 'banner', revision - 1, [receipt.id]])
  assert.equal((await current(supervisor, 'receipt')).readAt, null)
  await rpc(supervisor, 'read_my_visual_workflow_notices', [request, 'banner', revision, [receipt.id]])
  assert.ok((await current(supervisor, 'receipt')).readAt)
  const onlyBanner = { ...values, visualRequest: { categories: values.visualRequest.categories.slice(0, 1) } }
  revision = await rpc(ids.planner, 'save_work_request', [request, revision, { values: onlyBanner }, crypto.randomUUID()])
  assert.deepEqual(Object.keys((await detail()).visualCategoryWorkflow.categories), ['banner'])
  assert.equal(await current(otherMiddle, 'registered', 'video'), undefined)
  revision = await rpc(ids.planner, 'save_work_request', [request, revision, { values }, crypto.randomUUID()])
  assert.ok(await current(otherMiddle, 'registered', 'video'))
  await rejected(() => rpc(ids.manager, 'save_work_request', [request, revision, { status: 'reviewing' }, crypto.randomUUID()]))
  await rejected(() => act(ids.outsider, '', 'receipt'))
  await rejected(() => act(otherMiddle, 'banner', 'assign_worker', { person: worker }))
  await assert.rejects(() => act(middle, 'banner', 'assign_worker', { person: ids.md }), { code: '22023' })
  const preAssignment = revision
  const assignmentCommand = crypto.randomUUID()
  await act(middle, 'banner', 'assign_worker', { person: worker, command: assignmentCommand })
  const assignedRevision = revision
  assert.equal((await detail()).visualCategoryWorkflow.receivedAt, undefined)
  assert.equal(await current(middle, 'registered', 'banner'), undefined)
  assert.ok(await current(worker, 'working', 'banner'))
  assert.equal(await act(middle, 'banner', 'assign_worker', { person: worker, command: assignmentCommand, revision: preAssignment }), assignedRevision)
  await assert.rejects(() => act(otherMiddle, 'video', 'assign_worker', { person: otherWorker, revision: preAssignment }), { code: '40001' })
  await act(otherMiddle, 'video', 'assign_worker', { person: otherWorker })
  assert.equal((await detail(worker)).visualCategoryWorkflow.categories.banner.workerId, worker)
  const board = (await rpc(worker, 'list_department_work', ['design'])).find(row => row.id === request)
  assert.ok(board.assigneeIds.includes(worker) && board.assigneeIds.includes(otherWorker))
  assert.ok(await current(worker, 'working', 'banner'))
  await rejected(() => rpc(worker, 'list_visual_work_category_comments', [request, 'video']))
  await rejected(() => rpc(ids.outsider, 'list_visual_work_category_comments', [request, 'banner']))
  const workerComments = await rpc(worker, 'list_visual_work_category_comments', [request, 'banner'])
  assert.deepEqual(workerComments.items.map(row => row.id).sort(), earlyComments.toSorted())
  assert.equal(workerComments.canWrite, true)
  const workerComment = crypto.randomUUID()
  const workerCommentArgs = [request, 'banner', workerComment, '작업자 댓글', earlyComments[0], fileSpec]
  const workerCommentPath = (await rpc(worker, 'save_visual_work_category_comment', [...workerCommentArgs, false])).files[0].path
  await upload(worker, workerCommentPath)
  await rpc(worker, 'save_visual_work_category_comment', [...workerCommentArgs, true])
  const sharedWorkerComment = (await rpc(ids.planner, 'list_visual_work_category_comments', [request, 'banner'])).items.find(row => row.id === workerComment)
  assert.equal(sharedWorkerComment.replyTo, earlyComments[0])
  assert.equal(sharedWorkerComment.files[0].path, workerCommentPath)
  assert.equal(await canReadFile(supervisor, workerCommentPath), true)
  assert.equal(await canReadFile(otherWorker, workerCommentPath), false)
  await rejected(() => rpc(worker, 'save_visual_work_category_comment', [
    request, 'video', crypto.randomUUID(), '다른 분류 댓글', null, [], true,
  ]))
  assert.deepEqual((await review(worker, 'banner')).assignments, [{ middle: 0 }])
  assert.deepEqual((await review(middle, 'banner')).assignments.map(row => [row.workerName, row.middle]), [['배너 작업자', 0]])

  await rejected(() => act(otherWorker, 'banner', 'submit', { note: '권한 없음' }))
  const draftResult = crypto.randomUUID()
  await rejected(() => reserve(otherWorker, 'banner', draftResult))
  const draftFile = (await reserve(worker, 'banner', draftResult)).files[0].path
  await assert.rejects(() => act(worker, 'banner', 'submit', { command: draftResult }), { code: '22023' })
  await upload(worker, draftFile)
  await act(worker, 'banner', 'submit', { command: draftResult })
  assert.equal((await reserve(worker, 'banner', draftResult)).published, true)
  assert.deepEqual(await entries(ids.planner, 'banner'), [])
  assert.equal(await canReadFile(ids.planner, draftFile), false)
  assert.equal(await canReadFile(middle, draftFile), true)
  assert.equal(await canReadFile(otherWorker, draftFile), false)
  assert.equal((await review(middle, 'banner')).entries.find(row => row.id === draftResult).files[0].path, draftFile)
  await rejected(() => entries(otherWorker, 'banner'))
  await act(middle, 'banner', 'middle_return', { note: '색상 수정' })
  assert.equal((await entries(worker, 'banner'))[0].action, 'middle_return')
  await act(worker, 'banner', 'submit', { note: '두 번째 시안' })
  await act(middle, 'banner', 'middle_approve')
  assert.ok(await current(supervisor, 'supervisor_review', 'banner'))
  assert.ok(await current(otherSupervisor, 'supervisor_review', 'banner'))
  assert.equal((await detail()).visualCategoryWorkflow.receivedAt, undefined)
  assert.equal((await rpc(supervisor, 'list_department_work', ['design'])).find(row => row.id === request).visualCategoryReview.pending, true)
  await act(supervisor, 'banner', 'supervisor_return', { note: '총괄 검수 수정' })
  await rejected(() => act(otherSupervisor, '', 'receipt'))
  assert.equal(await current(otherSupervisor, 'receipt'), undefined)
  assert.equal((await entries(worker, 'banner')).some(row => row.action === 'supervisor_return'), false)
  const beforeForward = revision
  const forwardCommand = crypto.randomUUID()
  await act(middle, 'banner', 'middle_forward', { note: '총괄 의견 전달', command: forwardCommand })
  const forwarded = revision
  assert.equal(await act(middle, 'banner', 'middle_forward', { note: '총괄 의견 전달', command: forwardCommand, revision: beforeForward }), forwarded)
  const middleHistory = await entries(middle, 'banner')
  assert.equal(middleHistory.find(row => row.action === 'supervisor_return').roundId, middleHistory.find(row => row.action === 'middle_forward').roundId)
  assert.deepEqual((await review(middle, 'banner')).assignments.map(row => [row.workerName, row.middle, row.supervisor]), [
    ['배너 작업자', 1, 1], ['배너 작업자', 0, 1],
  ])
  const continuingWorkerReview = await review(worker, 'banner')
  assert.deepEqual(continuingWorkerReview.previousMiddleCounts, [1])
  assert.ok(continuingWorkerReview.pastAssignments[0].entries.some(row => row.note === '색상 수정'))
  assert.ok(continuingWorkerReview.pastAssignments[0].entries.some(row => row.files?.[0]?.path === draftFile))
  assert.ok(continuingWorkerReview.pastAssignments.every(assignment =>
    assignment.entries.every(row => !['supervisor_return', 'requester_return', 'supervisor_forward'].includes(row.action))))
  assert.deepEqual(continuingWorkerReview.assignments, [{ middle: 0 }])
  assert.deepEqual(continuingWorkerReview.entries.map(row => row.note), ['총괄 의견 전달'])
  assert.equal(continuingWorkerReview.handoff.note, '두 번째 시안')
  assert.equal((await detail()).visualCategoryWorkflow.categories.banner.feedback, undefined)
  await actor(ids.planner)
  const rawWorkerRequest = (await db.query('select data from public.work_requests where id=$1', [request])).rows[0].data
  assert.equal(rawWorkerRequest.visualCategoryWorkflow.categories.banner.feedback, undefined)
  assert.equal(rawWorkerRequest.visualCategoryWorkflow.categories.banner.feedbackCycles, undefined)
  await assert.rejects(() => db.query('select * from app.visual_workflow_feedback'), { code: '42501' })

  await act(worker, 'banner', 'submit', { note: '배너 재작업 시안' })
  await act(middle, 'banner', 'middle_return', { note: '재작업 시안도 한 번 더 다듬어 주세요.' })
  const approvedResult = crypto.randomUUID()
  const approvedFile = (await reserve(worker, 'banner', approvedResult)).files[0].path
  await upload(worker, approvedFile)
  await act(worker, 'banner', 'submit', { note: '배너 완성본', command: approvedResult })
  await act(middle, 'banner', 'middle_approve')
  await rejected(() => act(otherSupervisor, 'banner', 'supervisor_approve'))
  await act(supervisor, 'banner', 'supervisor_approve')
  const firstResult = await current(ids.planner, 'requester_review', 'banner')
  assert.ok(firstResult?.personal)
  assert.equal((await entries(ids.planner, 'banner'))[0].note, '배너 완성본')
  assert.equal((await review(ids.planner, 'banner')).result.files[0].path, approvedFile)
  assert.equal(await canReadFile(ids.planner, approvedFile), true)
  assert.equal(await canReadFile(ids.planner, draftFile), false)
  assert.equal((await detail()).visualCategoryWorkflow.categories.video.state, 'working')
  await rpc(ids.planner, 'read_my_visual_workflow_notices', [request, 'video', revision, [firstResult.id]])
  assert.equal((await current(ids.planner, 'requester_review', 'banner')).readAt, null)
  await rpc(ids.planner, 'read_my_visual_workflow_notices', [request, 'banner', revision, [firstResult.id]])
  assert.ok((await current(ids.planner, 'requester_review', 'banner')).readAt)
  await act(ids.planner, 'banner', 'requester_return', { note: '요청자 변경 요청' })
  assert.ok(await current(supervisor, 'supervisor_revision', 'banner'))
  assert.deepEqual((await review(supervisor, 'banner')).currentCounts, { middle: 1, supervisor: 1, requester: 1 })
  const groupId = crypto.randomUUID()
  await act(supervisor, 'banner', 'supervisor_forward', { note: '중간 관리자에게 전달', command: groupId })
  assert.deepEqual((await review(middle, 'banner')).currentCounts, { middle: 1, supervisor: 0, requester: 1 })
  assert.ok(await current(middle, 'middle_revision', 'banner'))
  await act(middle, 'banner', 'middle_forward', { person: otherWorker, note: '새 요청을 반영해 주세요' })
  assert.deepEqual((await review(supervisor, 'banner')).currentCounts, { middle: 0, supervisor: 0, requester: 1 })
  assert.ok(await current(otherWorker, 'rework', 'banner'))
  await rejected(() => review(worker, 'banner'))
  const newWorkerReview = await review(otherWorker, 'banner')
  assert.equal(newWorkerReview.handoff.note, '배너 완성본')
  assert.equal(newWorkerReview.handoff.files[0].path, approvedFile)
  assert.equal(await canReadFile(otherWorker, approvedFile), true)
  assert.equal(await canReadFile(otherWorker, draftFile), false)
  assert.deepEqual(newWorkerReview.assignments, [{ middle: 0 }])
  assert.deepEqual(newWorkerReview.previousMiddleCounts, [])
  assert.deepEqual(newWorkerReview.entries.map(row => row.note), ['새 요청을 반영해 주세요'])
  await act(otherWorker, 'banner', 'submit', { note: '새 작업자 초안' })
  await act(middle, 'banner', 'middle_return', { note: '초안 수정' })
  await act(middle, 'banner', 'assign_worker', { person: worker, note: '초안에서 제목만 정리해 주세요' })
  await rejected(() => review(otherWorker, 'banner'))
  const returningWorkerReview = await review(worker, 'banner')
  assert.deepEqual(returningWorkerReview.previousMiddleCounts, [1, 1])
  assert.equal(returningWorkerReview.pastAssignments.flatMap(assignment => assignment.entries).some(row => row.note === '초안 수정'), false)
  assert.equal(returningWorkerReview.handoff.note, '새 작업자 초안')
  assert.deepEqual(returningWorkerReview.entries.map(row => row.note), ['초안에서 제목만 정리해 주세요'])
  const fullReview = await review(supervisor, 'banner')
  assert.deepEqual(fullReview.assignments.map(row => [row.workerName, row.middle, row.supervisor, row.requester]), [
    ['배너 작업자', 1, 1, undefined], ['배너 작업자', 1, 1, 1],
    ['영상 작업자', 1, 0, undefined], ['배너 작업자', 0, undefined, undefined],
  ])
  assert.deepEqual(fullReview.assignments.map(row => row.supervisorRoundId), [undefined, undefined, groupId, groupId])
  assert.deepEqual(fullReview.assignments.map(row => row.supervisorAtStart), [0, 1, 0, 0])
  assert.ok(fullReview.entries.some(row => row.note === '요청자 변경 요청'))
  await act(worker, 'banner', 'submit', { note: '배너 두 번째 검수 시안' })
  assert.equal((await review(ids.planner, 'banner')).result.note, '배너 완성본')
  await act(middle, 'banner', 'middle_approve')
  await act(supervisor, 'banner', 'supervisor_return', { note: '새 묶음 첫 총괄 수정' })
  assert.deepEqual((await review(supervisor, 'banner')).currentCounts, { middle: 0, supervisor: 1, requester: 1 })
  await act(middle, 'banner', 'middle_forward', { person: worker, note: '새 묶음 첫 작업자 수정' })
  await act(worker, 'banner', 'submit', { note: '배너 확정본' })
  await act(middle, 'banner', 'middle_approve')
  await act(supervisor, 'banner', 'supervisor_approve')
  const requesterReview = await review(ids.planner, 'banner')
  assert.equal(requesterReview.result.note, '배너 확정본')
  assert.deepEqual(requesterReview.entries, [])
  assert.deepEqual(requesterReview.assignments, [])
  assert.deepEqual((await entries(ids.planner, 'banner')).map(row => row.note), ['배너 확정본'])
  const nextResult = await current(ids.planner, 'requester_review', 'banner')
  assert.ok(nextResult && nextResult.id !== firstResult.id)
  await rpc(ids.planner, 'read_my_visual_workflow_notices', [request, 'banner', firstResult.version, [nextResult.id]])
  assert.equal((await current(ids.planner, 'requester_review', 'banner')).readAt, null)
  await act(ids.planner, 'banner', 'requester_return', { note: '요청자 두 번째 변경 요청' })
  assert.deepEqual((await review(supervisor, 'banner')).currentCounts, { middle: 0, supervisor: 1, requester: 2 })
  await act(supervisor, 'banner', 'supervisor_forward', { note: '두 번째 변경 전달' })
  await act(middle, 'banner', 'middle_forward', { person: worker, note: '두 번째 변경 작업' })
  assert.deepEqual((await review(supervisor, 'banner')).currentCounts, { middle: 0, supervisor: 0, requester: 2 })
  await act(worker, 'banner', 'submit', { note: '두 번째 변경 최종본' })
  await act(middle, 'banner', 'middle_approve')
  await act(supervisor, 'banner', 'supervisor_approve')
  await act(ids.planner, 'banner', 'requester_confirm')
  assert.equal(await current(ids.planner, 'requester_review', 'banner'), undefined)
  assert.equal((await detail()).status, 'inProgress')
  assert.equal((await detail()).visualCategoryWorkflow.categories.banner.feedback, undefined)

  await act(otherMiddle, 'video', 'assign_worker', { person: otherMiddle })
  const selfSubmission = crypto.randomUUID()
  const selfSubmissionFile = (await reserve(otherMiddle, 'video', selfSubmission)).files[0].path
  await upload(otherMiddle, selfSubmissionFile)
  const beforeSelfSubmit = revision
  await act(otherMiddle, 'video', 'submit', { command: selfSubmission })
  assert.equal(await act(otherMiddle, 'video', 'submit', { command: selfSubmission, revision: beforeSelfSubmit }), beforeSelfSubmit + 1)
  assert.equal((await detail()).visualCategoryWorkflow.categories.video.state, 'supervisor_review')
  assert.ok(await current(supervisor, 'supervisor_review', 'video'))
  assert.equal(await current(otherSupervisor, 'supervisor_review', 'video'), undefined)
  assert.equal(await current(otherMiddle, 'middle_review', 'video'), undefined)
  assert.equal(await canReadFile(supervisor, selfSubmissionFile), true)
  assert.equal(await canReadFile(ids.planner, selfSubmissionFile), false)
  await rejected(() => act(otherMiddle, 'video', 'middle_approve'))
  await act(supervisor, 'video', 'supervisor_return', { note: '영상 자막을 수정해 주세요.' })
  await act(otherMiddle, 'video', 'middle_forward', { person: otherMiddle, note: '자막 수정 반영' })
  await act(otherMiddle, 'video', 'submit', { note: '영상 수정본' })
  assert.equal((await detail()).visualCategoryWorkflow.categories.video.state, 'supervisor_review')
  assert.ok(await current(supervisor, 'supervisor_review', 'video'))
  assert.deepEqual((await review(supervisor, 'video')).currentCounts, { middle: 0, supervisor: 1 })
  assert.equal((await entries(supervisor, 'video')).some(row => row.action === 'middle_approve'), false)
  await act(supervisor, 'video', 'supervisor_approve')
  assert.equal((await detail()).status, 'completionConfirm')
  await rejected(() => rpc(ids.planner, 'save_work_request', [request, revision, { status: 'completed' }, crypto.randomUUID()]))
  await act(ids.planner, 'video', 'requester_confirm')
  const complete = await detail()
  assert.equal(complete.status, 'completed')
  assert.ok(complete.completedAt)
  assert.ok(Object.values(complete.visualCategoryWorkflow.categories).every(category => category.state === 'confirmed'))
  assert.equal((await notices(ids.planner)).some(row => row.current), false)

  const internal = crypto.randomUUID()
  const newInternal = await rpc(worker, 'begin_department_work', [internal, 'design'])
  const internalValues = { ...values, visualRequest: { categories: [{ id: 'banner', fields: {} }] } }
  const internalPatch = { values: internalValues, status: 'requested' }

  const oldClientWork = crypto.randomUUID()
  const oldClientDraft = await rpc(worker, 'begin_department_work', [oldClientWork, 'design'])
  const oldClientRevision = await rpc(worker, 'save_department_work', [oldClientWork, oldClientDraft, internalPatch, crypto.randomUUID()])
  const oldClientDetail = (await rpc(worker, 'get_department_work', [oldClientWork])).requests[0]
  assert.equal(oldClientDetail.status, 'inProgress')
  assert.equal(oldClientDetail.assignee, worker)
  assert.equal(oldClientDetail.visualCategoryWorkflow, undefined)
  assert.deepEqual(oldClientDetail.categoryAssignments, [])
  const oldClientApproval = await rpc(worker, 'change_visual_work_final_approval',
    [oldClientWork, oldClientRevision, 'submit', '구 화면에서 완료 요청', crypto.randomUUID()])
  assert.equal((await rpc(supervisor, 'get_department_work', [oldClientWork])).requests[0].status, 'completionConfirm')
  await rpc(worker, 'cancel_work_request', [oldClientWork, oldClientApproval, crypto.randomUUID(), 'request'])

  const internalPublish = [internal, newInternal, internalPatch, crypto.randomUUID()]
  let internalRevision = await rpc(worker, 'publish_visual_category_work', internalPublish)
  assert.equal(await rpc(worker, 'publish_visual_category_work', internalPublish), internalRevision)
  const internalDetail = async () => (await rpc(worker, 'get_department_work', [internal])).requests[0]
  const internalStep = async () => (await internalDetail()).visualCategoryWorkflow.categories.banner
  const internalNotices = async id => (await rpc(id, 'list_my_visual_workflow_notices')).filter(row => row.requestId === internal)
  const internalAct = async (id, action, person = null, note = '') => {
    internalRevision = await rpc(id, 'change_visual_category_work', [internal, 'banner', internalRevision,
      action, person, note, '', crypto.randomUUID()])
  }
  const activeInternal = await internalDetail()
  assert.equal(activeInternal.kind, 'internal')
  assert.equal(activeInternal.status, 'requested')
  assert.equal(activeInternal.assignee, '')
  assert.equal(activeInternal.categoryAssignments[0].assigneeId, middle)
  assert.deepEqual(await internalStep(), { state: 'assignment', version: internalRevision })
  assert.ok((await internalNotices(supervisor)).some(row => row.current && row.kind === 'receipt'))
  assert.ok((await internalNotices(middle)).some(row => row.current && row.kind === 'registered'))
  await rejected(() => rpc(worker, 'publish_department_work', [internal, internalRevision, crypto.randomUUID()]))
  await rejected(() => rpc(worker, 'delete_work_request', [internal, internalRevision]))
  await rejected(() => rpc(ids.manager, 'change_visual_work_final_approval', [internal, internalRevision, 'assign', supervisor, crypto.randomUUID()]))
  await internalAct(supervisor, 'receipt')
  const bodyEdit = { ...internalValues, dueDate: '2030-01-02',
    blocks: [{ id: 'main-text', type: 'text', text: '자체 업무의 변경된 본문' }] }
  await rejected(() => rpc(otherWorker, 'save_work_request', [internal, internalRevision, { values: bodyEdit }, crypto.randomUUID()]))
  internalRevision = await rpc(worker, 'save_work_request', [internal, internalRevision, { values: bodyEdit, brandId: '' }, crypto.randomUUID()])
  assert.equal((await internalDetail()).values.dueDate, bodyEdit.dueDate)
  assert.ok((await rpc(supervisor, 'list_my_visual_workflow_notices_with_content'))
    .some(row => row.requestId === internal && row.current && row.kind === 'content_updated'))
  await assert.rejects(() => rpc(worker, 'save_work_request', [internal, internalRevision, { values }, crypto.randomUUID()]), { code: '22023' })
  await rejected(() => rpc(worker, 'save_work_request', [internal, internalRevision, { status: 'cancelled' }, crypto.randomUUID()]))
  await internalAct(middle, 'assign_worker', otherWorker)
  const queued = await internalStep()
  assert.equal(queued.workState, 'queued')
  assert.equal(queued.workerId, otherWorker)
  const workerNotice = (await internalNotices(otherWorker)).find(row => row.current && row.kind === 'working')
  assert.ok(workerNotice)
  await rpc(otherWorker, 'read_my_visual_workflow_notices', [internal, 'banner', internalRevision, [workerNotice.id]])
  const activity = (id, state, version, command = crypto.randomUUID()) =>
    rpc(id, 'set_visual_category_work_state', [internal, 'banner', state, version, command])
  await rejected(() => activity(worker, 'working', queued.version))
  await rejected(() => activity(otherMiddle, 'working', queued.version))
  await assert.rejects(() => activity(otherWorker, 'paused', queued.version), { code: '40001' })
  const start = crypto.randomUUID()
  internalRevision = await activity(otherWorker, 'working', queued.version, start)
  assert.equal(await activity(otherWorker, 'working', queued.version, start), internalRevision)
  await assert.rejects(() => activity(middle, 'paused', queued.version), { code: '40001' })
  internalRevision = await activity(middle, 'paused', (await internalStep()).version)
  assert.equal((await internalStep()).workState, 'paused')
  internalRevision = await activity(supervisor, 'working', (await internalStep()).version)
  assert.equal((await internalStep()).workState, 'working')
  const keptNotice = (await internalNotices(otherWorker)).find(row => row.current && row.kind === 'working')
  assert.equal(keptNotice.id, workerNotice.id)
  assert.equal(keptNotice.version, workerNotice.version)
  assert.ok(keptNotice.readAt)
  await internalAct(otherWorker, 'submit', null, '자체 시안')
  await internalAct(middle, 'middle_return', null, '색상 수정')
  assert.equal((await internalStep()).revisionRequested, true)
  await internalAct(middle, 'assign_worker', otherWorker)
  assert.equal((await internalStep()).revisionRequested, undefined)
  await internalAct(otherWorker, 'submit', null, '수정 시안')
  await internalAct(middle, 'middle_approve')
  await internalAct(supervisor, 'supervisor_return', null, '추가 수정')
  await internalAct(middle, 'middle_forward', otherWorker, '추가 수정 전달')
  assert.equal((await internalStep()).revisionRequested, true)
  await internalAct(otherWorker, 'submit', null, '최종 시안')
  assert.equal((await internalStep()).revisionRequested, undefined)
  await internalAct(middle, 'middle_approve')
  await internalAct(supervisor, 'supervisor_approve')
  await internalAct(worker, 'requester_confirm')
  assert.equal((await internalDetail()).status, 'completed')

  const toCancel = crypto.randomUUID()
  const cancelDraft = await rpc(worker, 'begin_department_work', [toCancel, 'design'])
  const cancelRevision = await rpc(worker, 'publish_visual_category_work', [toCancel, cancelDraft, internalPatch, crypto.randomUUID()])
  await rpc(worker, 'cancel_work_request', [toCancel, cancelRevision, crypto.randomUUID(), 'request'])
  const cancelledInternal = (await rpc(worker, 'get_department_work', [toCancel])).requests[0]
  assert.equal(cancelledInternal.status, 'cancelled')
  assert.equal(cancelledInternal.visualCategoryWorkflow.categories.banner.state, 'assignment')
  assert.equal(cancelledInternal.cancellationHistory.length, 1)

  const unsetManager = crypto.randomUUID()
  const unsetDraft = await rpc(worker, 'begin_department_work', [unsetManager, 'design'])
  await rpc(worker, 'publish_visual_category_work', [unsetManager, unsetDraft, {
    status: 'requested',
    values: { ...internalValues, visualRequest: { categories: [{ id: 'image', fields: {} }] } },
  }, crypto.randomUUID()])
  const unsetInternal = (await rpc(worker, 'get_department_work', [unsetManager])).requests[0]
  assert.equal(unsetInternal.categoryAssignments[0].assigneeId, '')
  assert.equal(unsetInternal.visualCategoryWorkflow.categories.image.workerId, undefined)

  const editableExternal = crypto.randomUUID()
  const externalDraft = await rpc(ids.planner, 'begin_work_request', [editableExternal, 'design'])
  const externalPublished = await rpc(ids.planner, 'publish_visual_category_work',
    [editableExternal, externalDraft, internalPatch, crypto.randomUUID()])
  const externalEdited = await rpc(ids.planner, 'save_work_request',
    [editableExternal, externalPublished, { values: bodyEdit }, crypto.randomUUID()])
  assert.ok((await rpc(supervisor, 'list_my_visual_workflow_notices_with_content'))
    .some(row => row.requestId === editableExternal && row.current && row.kind === 'content_updated'))
  assert.deepEqual(await rpc(ids.planner, 'delete_work_request', [editableExternal, externalEdited]), [])

  await db.exec('reset role')
  const legacyInternalIds = Array.from({ length: 4 }, () => crypto.randomUUID())
  const existingAssignment = { categoryId: 'video', assigneeId: otherWorker, assignedAt: 'historic', assignedBy: supervisor }
  const legacyInternalData = { values, assignee: worker, collaborators: [], categoryAssignments: [existingAssignment] }
  const statuses = ['requested', 'completed', 'cancelled', 'rejected']
  for (const [index, id] of legacyInternalIds.entries()) {
    await db.query(`insert into public.work_requests(id,company_id,requester_id,owner,kind,status,data)
      values($1,$2,$3,'design','internal',$4,$5)`, [id, company, worker, statuses[index],
      { ...legacyInternalData, ...(index === 0 ? { visualCategoryWorkflow: { receiptVersion: 1,
        categories: { banner: { state: 'assignment', version: 1 }, video: { state: 'assignment', version: 1 } } } } : {}) }])
  }
  const legacyInternalBefore = await Promise.all(legacyInternalIds.map(rawRequest))
  const previewCandidates = async includeTerminal => (await db.query(
    'select * from app.visual_internal_middle_manager_backfill_candidates($1)', [includeTerminal])).rows
  assert.equal((await previewCandidates(false)).length, 1)
  assert.equal((await previewCandidates(true)).length, 5)
  assert.equal((await db.query('select * from app.backfill_visual_internal_middle_managers(true)')).rows.length, 5)
  assert.equal((await db.query('select * from app.backfill_visual_internal_middle_managers(true)')).rows.length, 0)
  const legacyInternalAfter = await Promise.all(legacyInternalIds.map(rawRequest))
  for (const [index, before] of legacyInternalBefore.entries()) {
    const { data, revision: afterRevision, ...after } = legacyInternalAfter[index]
    const { data: originalData, revision: beforeRevision, ...original } = before
    assert.deepEqual(after, original)
    assert.equal(afterRevision, beforeRevision + (index === 0 ? 1 : 0))
    assert.deepEqual(data.categoryAssignments[0], existingAssignment)
    assert.equal(data.categoryAssignments[1].assigneeId, middle)
    assert.deepEqual({ ...data, categoryAssignments: originalData.categoryAssignments }, originalData)
  }
  assert.equal((await db.query('select id from public.visual_workflow_notices where request_id=any($1::uuid[])', [legacyInternalIds])).rows.length, 0)
  await rpc(supervisor, 'change_visual_category_work', [legacyInternalIds[0], '', legacyInternalAfter[0].revision,
    'receipt', null, '', '', crypto.randomUUID()])
  assert.equal((await rpc(middle, 'list_my_visual_workflow_notices')).some(row => row.requestId === legacyInternalIds[0]), false)
  await rejected(() => db.query('select * from app.backfill_visual_internal_middle_managers(true)'))

  await db.exec('reset role')
  const assignmentAccess = async () => (await db.query(`select oid,proowner,proacl,prosecdef,proconfig
    from pg_proc where oid in (
      'app.get_visual_workflow_review(uuid,text)'::regprocedure,
      'app.change_visual_category_work(uuid,text,bigint,text,uuid,text,text,uuid)'::regprocedure
    ) order by oid`)).rows
  const beforeAssignmentAccess = await assignmentAccess()
  const supervisorAssignmentMigration = await readSql('supabase/migrations/20261202123000_visual_supervisor_assign_workers.sql')
  const statusCompletionMigration = await readSql('supabase/migrations/20261202130000_visual_work_status_and_final_completion.sql')
  const skipReceiptMigration = await readSql('supabase/migrations/20261202133000_visual_skip_initial_receipt.sql')
  const categorySummariesMigration = await readSql('supabase/migrations/20261202140000_visual_department_work_category_summaries.sql')
  const statusCompletionSignatures = [
    'app.change_visual_category_work(uuid,text,bigint,text,uuid,text,text,uuid)',
    'app.list_department_work(text)',
  ]
  const statusCompletionFunctions = async () => (await db.query(`select oid,proowner,proacl,prosecdef,proconfig,pg_get_functiondef(oid) definition
    from pg_proc where oid in (select signature::regprocedure from unnest($1::text[]) signatures(signature)) order by oid`,
  [statusCompletionSignatures])).rows
  const statusCompletionGrants = rows => rows.map(({ definition: _definition, ...acl }) => acl)
  const beforeStatusCompletion = await statusCompletionFunctions()
  await db.exec('begin')
  await db.exec(categorySummariesMigration)
  const deployedShape = (await rpc(supervisor, 'list_department_work', ['design'])).find(row => row.id === request)
  assert.equal(deployedShape.visualCategoryStates, undefined)
  assert.deepEqual(deployedShape.visualCategorySummaries.map(step => step.state), ['confirmed', 'confirmed'])
  await db.exec('reset role')
  await db.exec('savepoint before_review_patch')
  await db.exec(statusCompletionMigration)
  const withoutSupervisorAssignment = await statusCompletionFunctions()
  assert.deepEqual(statusCompletionGrants(withoutSupervisorAssignment), statusCompletionGrants(beforeStatusCompletion))
  const updatedApproval = withoutSupervisorAssignment.find(row => row.definition.includes('FUNCTION app.change_visual_category_work')).definition
  assert.ok(updatedApproval.includes("next_state := case when r.requester_id=actor then 'confirmed' else 'requester_review' end;"))
  assert.equal(updatedApproval.includes("next_state := 'requester_review';"), false)
  assert.ok(withoutSupervisorAssignment.some(row => row.definition.includes("'visualCategoryStates'")))
  assert.deepEqual((await rpc(supervisor, 'list_department_work', ['design'])).find(row => row.id === request).visualCategorySummaries,
    deployedShape.visualCategorySummaries)
  await db.exec('reset role')
  await db.exec('rollback to savepoint before_review_patch; release savepoint before_review_patch')
  await db.exec(supervisorAssignmentMigration)
  await db.exec(statusCompletionMigration)
  await db.exec(skipReceiptMigration)
  assert.deepEqual(await assignmentAccess(), beforeAssignmentAccess)
  const productionOrderRow = (await rpc(supervisor, 'list_department_work', ['design'])).find(row => row.id === request)
  assert.deepEqual(productionOrderRow.visualCategorySummaries, deployedShape.visualCategorySummaries)
  assert.deepEqual(productionOrderRow.visualCategoryStates.map(step => step.state), ['confirmed', 'confirmed'])
  await db.exec('reset role')
  await db.exec('rollback')
  await db.exec(supervisorAssignmentMigration)
  assert.deepEqual(await assignmentAccess(), beforeAssignmentAccess)

  const assignmentRequest = crypto.randomUUID()
  const assignmentDraft = await rpc(ids.planner, 'begin_work_request', [assignmentRequest, 'design'])
  let assignmentRevision = await rpc(ids.planner, 'publish_visual_category_work',
    [assignmentRequest, assignmentDraft, { values, status: 'requested' }, crypto.randomUUID()])
  const assignmentAction = (id, action, person = null, expected = assignmentRevision, note = '', category = 'banner') =>
    rpc(id, 'change_visual_category_work', [assignmentRequest, category, expected, action, person, note, '', crypto.randomUUID()])
  const assignmentDetail = async () => (await rpc(ids.planner, 'get_department_work', [assignmentRequest])).requests[0]
  assignmentRevision = await assignmentAction(ids.manager, 'assign_supervisor', supervisor, assignmentRevision, '', '')
  assignmentRevision = await rpc(ids.manager, 'assign_work_request_category', [assignmentRequest, 'banner', null, assignmentRevision])
  const missingMiddle = await assignmentDetail()
  assert.equal(missingMiddle.categoryAssignments.find(row => row.categoryId === 'banner').assigneeId, '')
  const otherSupervisorDetail = (await rpc(otherSupervisor, 'get_department_work', [assignmentRequest])).requests[0]
  assert.equal(otherSupervisorDetail.revision, assignmentRevision)
  assert.equal(otherSupervisorDetail.visualCategoryWorkflow.approverId, supervisor)
  assert.equal(otherSupervisorDetail.visualCategoryWorkflow.categories.banner.state, 'assignment')
  assert.equal(otherSupervisorDetail.categoryAssignments.find(row => row.categoryId === 'banner').assigneeId, '')
  const assignmentOnly = { role: 'assignment', result: null, entries: [], assignments: [], canAssignWorker: true }
  assert.deepEqual(await review(otherSupervisor, 'banner', assignmentRequest), assignmentOnly)
  assert.equal((await review(supervisor, 'banner', assignmentRequest)).canAssignWorker, true)
  assert.equal((await review(ids.manager, 'banner', assignmentRequest)).canAssignWorker, false)
  assert.equal((await review(ids.planner, 'banner', assignmentRequest)).canAssignWorker, false)
  await rejected(() => review(otherSupervisor, 'missing', assignmentRequest))
  for (const unauthorized of [ids.planner, ids.ordinary, ids.outsider, middle, ids.manager]) {
    await rejected(() => assignmentAction(unauthorized, 'assign_worker', worker))
  }
  await rejected(() => review(ids.outsider, 'banner', assignmentRequest))
  await rejected(() => assignmentAction(otherSupervisor, 'receipt', null, assignmentRevision, '', ''))
  await assert.rejects(() => assignmentAction(otherSupervisor, 'assign_worker', ids.planner), { code: '22023' })
  await assert.rejects(() => assignmentAction(otherSupervisor, 'assign_worker', ids.outsider), { code: '22023' })
  await assert.rejects(() => assignmentAction(otherSupervisor, 'assign_worker', worker, assignmentRevision - 1), { code: '40001' })
  await db.exec('reset role')
  await db.query("update public.profiles set status='inactive' where id=any($1::uuid[])", [[supervisor, otherWorker]])
  await rejected(() => assignmentAction(supervisor, 'assign_worker', worker))
  await assert.rejects(() => assignmentAction(otherSupervisor, 'assign_worker', otherWorker), { code: '22023' })
  await db.exec('reset role')
  await db.query("update public.profiles set status='active' where id=any($1::uuid[])", [[supervisor, otherWorker]])

  assignmentRevision = await assignmentAction(otherSupervisor, 'assign_worker', worker)
  const assignedWithoutMiddle = await assignmentDetail()
  assert.equal(assignedWithoutMiddle.visualCategoryWorkflow.approverId, supervisor)
  assert.equal(assignedWithoutMiddle.visualCategoryWorkflow.receivedAt, undefined)
  assert.equal(assignedWithoutMiddle.visualCategoryWorkflow.categories.banner.workerId, worker)
  assert.deepEqual(assignedWithoutMiddle.categoryAssignments, missingMiddle.categoryAssignments)
  assert.deepEqual(await review(otherSupervisor, 'banner', assignmentRequest), assignmentOnly)
  assert.deepEqual(await rpc(otherSupervisor, 'list_visual_workflow_entries', [assignmentRequest, 'banner']), [])
  const assignedNotices = await rpc(worker, 'list_my_visual_workflow_notices')
  assert.ok(assignedNotices.some(row => row.requestId === assignmentRequest && row.categoryId === 'banner' && row.current))
  const designatedNotices = await rpc(supervisor, 'list_my_visual_workflow_notices')
  assert.ok(designatedNotices.some(row => row.requestId === assignmentRequest && row.kind === 'receipt' && row.current))

  // Replacing the worker still works before a middle manager is assigned.
  assignmentRevision = await assignmentAction(otherSupervisor, 'assign_worker', otherWorker)
  assignmentRevision = await assignmentAction(supervisor, 'receipt', null, assignmentRevision, '', '')
  assignmentRevision = await assignmentAction(otherWorker, 'submit', null, assignmentRevision, '검수할 결과')
  assert.equal((await assignmentDetail()).visualCategoryWorkflow.categories.banner.state, 'middle_review')
  await rejected(() => assignmentAction(otherSupervisor, 'assign_worker', worker))
  await rejected(() => assignmentAction(otherSupervisor, 'middle_approve'))
  await rejected(() => review(otherSupervisor, 'banner', assignmentRequest))
  assignmentRevision = await rpc(ids.manager, 'assign_work_request_category', [assignmentRequest, 'banner', middle, assignmentRevision])
  assert.equal((await assignmentDetail()).categoryAssignments.find(row => row.categoryId === 'banner').assigneeId, middle)
  assignmentRevision = await assignmentAction(middle, 'middle_approve')
  await rejected(() => assignmentAction(otherSupervisor, 'supervisor_approve'))
  assignmentRevision = await assignmentAction(supervisor, 'supervisor_approve')
  assert.equal((await assignmentDetail()).visualCategoryWorkflow.categories.banner.state, 'requester_review')
  assignmentRevision = await assignmentAction(otherSupervisor, 'assign_worker', worker, assignmentRevision, '', 'video')
  assignmentRevision = await assignmentAction(otherMiddle, 'assign_worker', otherWorker, assignmentRevision, '', 'video')
  assert.equal((await assignmentDetail()).visualCategoryWorkflow.categories.video.workerId, otherWorker)

  const publishVisual = async (requester, kind) => {
    const id = crypto.randomUUID()
    const draft = await rpc(requester, kind === 'internal' ? 'begin_department_work' : 'begin_work_request', [id, 'design'])
    const published = await rpc(requester, 'publish_visual_category_work', [id, draft, { values, status: 'requested' }, crypto.randomUUID()])
    let revision = published
    const apply = async (idOfActor, category, action, { person = null, note = '', command = crypto.randomUUID() } = {}) => {
      revision = await rpc(idOfActor, 'change_visual_category_work', [id, category, revision, action, person, note, '', command])
      return revision
    }
    const detail = async () => (await rpc(requester, 'get_department_work', [id])).requests[0]
    const activity = async (idOfActor, category, state) => {
      const version = (await detail()).visualCategoryWorkflow.categories[category].version
      revision = await rpc(idOfActor, 'set_visual_category_work_state', [id, category, state, version, crypto.randomUUID()])
    }
    return { id, apply, detail, activity }
  }
  const oldPending = await publishVisual(worker, 'internal')
  await oldPending.apply(middle, 'banner', 'assign_worker', { person: otherWorker })
  await oldPending.apply(otherWorker, 'banner', 'submit', { note: '기존 요청자 확인 대기 자체 업무' })
  await oldPending.apply(middle, 'banner', 'middle_approve')
  await oldPending.apply(supervisor, 'banner', 'supervisor_approve')
  const oldPendingDetail = await oldPending.detail()
  const requestNotices = async (recipient, id) => (await rpc(recipient, 'list_my_visual_workflow_notices')).filter(row => row.requestId === id)
  assert.equal(oldPendingDetail.visualCategoryWorkflow.categories.banner.state, 'requester_review')
  assert.ok((await requestNotices(worker, oldPending.id)).some(row => row.current && row.kind === 'requester_review'))

  const oldReceipt = await publishVisual(ids.planner, 'request')
  const oldReceiptDetail = await oldReceipt.detail()
  const oldReceiptNotices = await requestNotices(supervisor, oldReceipt.id)
  assert.ok(oldReceiptNotices.some(row => row.kind === 'receipt' && row.current))
  const classicReceiptId = crypto.randomUUID()
  const classicDraft = await rpc(ids.planner, 'begin_work_request', [classicReceiptId, 'design'])
  const classicRevision = await rpc(ids.planner, 'save_work_request',
    [classicReceiptId, classicDraft, { values, status: 'requested' }, crypto.randomUUID()])

  const boardBefore = await rpc(supervisor, 'list_department_work', ['design'])
  const createOtherDepartmentWork = async () => {
    const id = crypto.randomUUID()
    const draft = await rpc(ids.md, 'begin_department_work', [id, 'md'])
    await rpc(ids.md, 'save_department_work', [id, draft, { values, status: 'requested' }, crypto.randomUUID()])
    return id
  }
  const mdWork = await createOtherDepartmentWork()
  const mdBoardBefore = await rpc(ids.md, 'list_department_work', ['md'])
  await db.exec('reset role')
  const receiptSignatures = [
    ...statusCompletionSignatures, 'app.publish_visual_category_work(uuid,bigint,jsonb,uuid)', 'app.visual_workflow_targets(public.work_requests)',
  ]
  const receiptFunctionGrants = async () => (await db.query(`select oid,proowner,proacl,prosecdef,proconfig
    from pg_proc where oid in (select signature::regprocedure from unnest($1::text[]) signatures(signature)) order by oid`,
  [receiptSignatures])).rows
  const priorReceiptGrants = await receiptFunctionGrants()
  await db.exec('begin')
  await db.exec(skipReceiptMigration)
  assert.deepEqual(await receiptFunctionGrants(), priorReceiptGrants)
  const preCompletionPublication = await publishVisual(ids.planner, 'request')
  assert.equal((await preCompletionPublication.detail()).visualCategoryWorkflow.receiptRequired, false)
  await db.exec('savepoint prior_approval_receipt_guard')
  await rejected(() => preCompletionPublication.apply(supervisor, '', 'receipt'))
  await db.exec('rollback to savepoint prior_approval_receipt_guard; release savepoint prior_approval_receipt_guard')
  await preCompletionPublication.apply(middle, 'banner', 'assign_worker', { person: worker })
  await preCompletionPublication.apply(worker, 'banner', 'submit', { note: '공유 DB 기존 최종 승인 경로' })
  await preCompletionPublication.apply(middle, 'banner', 'middle_approve')
  await preCompletionPublication.apply(supervisor, 'banner', 'supervisor_approve')
  const preCompletionFlow = (await preCompletionPublication.detail()).visualCategoryWorkflow
  assert.equal(preCompletionFlow.categories.banner.state, 'requester_review')
  assert.equal(preCompletionFlow.receivedAt, undefined)
  assert.equal(preCompletionFlow.approverId, supervisor)
  await db.exec('reset role')
  await db.exec('rollback')
  const beforeCompletionWithAssignment = await statusCompletionFunctions()
  await db.exec(statusCompletionMigration)
  const afterCompletionWithAssignment = await statusCompletionFunctions()
  assert.deepEqual(statusCompletionGrants(afterCompletionWithAssignment), statusCompletionGrants(beforeCompletionWithAssignment))
  assert.ok(afterCompletionWithAssignment.some(row => row.definition.includes('not coalesce(actor=any(supervisors),false)')))
  await db.exec(skipReceiptMigration)
  assert.deepEqual(await receiptFunctionGrants(), priorReceiptGrants)

  const boardRows = () => rpc(supervisor, 'list_department_work', ['design'])
  const withoutCategoryStates = rows => rows.map(({ visualCategoryStates: _states, ...existing }) => existing)
  assert.deepEqual(withoutCategoryStates(await boardRows()), boardBefore)
  const boardWithStates = await boardRows()
  await db.exec('reset role')
  await db.exec(categorySummariesMigration)
  assert.deepEqual(await receiptFunctionGrants(), priorReceiptGrants)
  const withoutCategorySummaries = rows => rows.map(({ visualCategorySummaries: _summaries, ...existing }) => existing)
  assert.deepEqual(withoutCategorySummaries(await boardRows()), boardWithStates)
  const rowState = async id => (await boardRows()).find(row => row.id === id)?.visualCategoryStates
  const summaries = async id => (await boardRows()).find(row => row.id === id)?.visualCategorySummaries
  const detailSummary = (detail, categoryId) => {
    const { state, workState, revisionRequested, roundId, workerId } = detail.visualCategoryWorkflow.categories[categoryId]
    const assignment = detail.categoryAssignments?.find(row => row.categoryId === categoryId)
    const middleManagerId = assignment?.assigneeId
    const saved = detail.values.visualRequest?.categories?.find(row => row.id === categoryId)
    const categoryLabel = saved?.label?.trim() || assignment?.label?.trim()
    return {
      categoryId, ...(categoryLabel && { categoryLabel }), state,
      ...(workState && { workState }), ...(typeof revisionRequested === 'boolean' && { revisionRequested }),
      ...(roundId && { hasReviewRound: true }), ...(workerId && { workerId }), ...(middleManagerId && { middleManagerId }),
    }
  }
  const matchesDetail = async (id, detail) => assert.deepEqual(await summaries(id), [
    detailSummary(detail, 'banner'), detailSummary(detail, 'video'),
  ])
  assert.deepEqual(await rowState(oldClientWork), [])
  assert.deepEqual(await summaries(oldClientWork), [{ categoryId: 'banner', categoryLabel: '배너', middleManagerId: middle }])
  assert.deepEqual(await summaries(accepted), [
    { categoryId: 'banner', categoryLabel: '배너', middleManagerId: middle },
    { categoryId: 'video', categoryLabel: '영상', middleManagerId: otherMiddle },
  ])
  const mdBoardAfter = await rpc(ids.md, 'list_department_work', ['md'])
  assert.equal(mdBoardAfter.find(row => row.id === mdWork).visualCategoryStates, null)
  assert.equal(mdBoardAfter.find(row => row.id === mdWork).visualCategorySummaries, null)
  assert.deepEqual(withoutCategorySummaries(withoutCategoryStates(mdBoardAfter)), mdBoardBefore)
  assert.equal((await boardRows()).find(row => row.id === oldReceipt.id).visualReceiptPending, true)
  assert.equal((await boardRows()).find(row => row.id === classicReceiptId).visualReceiptPending, true)
  const projectedClassic = (await rpc(ids.planner, 'get_department_work', [classicReceiptId])).requests[0]
  assert.equal(projectedClassic.visualCategoryWorkflow.legacyReceiptPending, true)
  await matchesDetail(classicReceiptId, projectedClassic)
  assert.deepEqual(await oldReceipt.detail(), oldReceiptDetail)
  assert.deepEqual(await requestNotices(supervisor, oldReceipt.id), oldReceiptNotices)
  await oldReceipt.apply(supervisor, '', 'receipt')
  const receivedOldFlow = (await oldReceipt.detail()).visualCategoryWorkflow
  assert.ok(receivedOldFlow.receivedAt)
  assert.equal(receivedOldFlow.receiptRequired, undefined)
  await rpc(supervisor, 'change_visual_category_work', [
    classicReceiptId, '', classicRevision, 'receipt', null, '', '', crypto.randomUUID(),
  ])
  const receivedClassic = (await rpc(ids.planner, 'get_department_work', [classicReceiptId])).requests[0]
  assert.ok(receivedClassic.visualCategoryWorkflow.receivedAt)
  assert.equal(receivedClassic.visualCategoryWorkflow.receiptRequired, undefined)
  await matchesDetail(classicReceiptId, receivedClassic)
  for (const unauthorized of [ids.ordinary, ids.outsider, ids.md]) {
    await rejected(() => rpc(unauthorized, 'list_department_work', ['design']))
  }
  assert.deepEqual(await oldPending.detail(), oldPendingDetail)
  await oldPending.apply(worker, 'banner', 'requester_confirm')
  assert.equal((await oldPending.detail()).visualCategoryWorkflow.categories.banner.state, 'confirmed')
  assert.equal((await requestNotices(worker, oldPending.id)).some(row => row.current && row.kind === 'requester_review'), false)

  const labelsFixture = crypto.randomUUID()
  const labelsCategories = ['banner', 'video', 'image', 'workflow-only', 'Z-legacy']
  await db.exec('reset role')
  const noCategories = crypto.randomUUID()
  await db.query(`insert into public.work_requests(id,company_id,requester_id,owner,kind,status,data)
    values($1,$2,$3,'design','internal','inProgress',$4)`, [noCategories, company, worker,
    { values: { title: '분류 없는 기존 업무', blocks: values.blocks }, categoryAssignments: [] }])
  await db.query(`insert into public.work_requests(id,company_id,requester_id,owner,kind,status,data)
    values($1,$2,$3,'design','internal','inProgress',$4)`, [labelsFixture, company, worker, {
    values: {
      ...values,
      blocks: [
        { id: 'visual-request-section:video', type: 'text', text: '설정이 우선인 제목 작업 요청' },
        { id: 'visual-request-section:legacy-heading', type: 'text', text: '기존 제목 작업 요청' },
        { id: 'visual-request-section:banner', type: 'text', text: '저장 라벨이 우선인 제목 작업 요청' },
        { id: 'plain-text', type: 'text', text: '목록에 나타나지 않는 본문 내용' },
      ],
      visualRequest: { categories: [{ id: 'saved-only', label: '메타 전용 분류' }, { id: 'banner', label: ' 저장한 배너명 ' }] },
    },
    categoryAssignments: [
      { categoryId: 'assignment-only', label: '배정 전용 분류', assigneeId: middle },
      { categoryId: 'banner', label: '저장 이전 배너명', assigneeId: otherMiddle },
      { categoryId: 'banner', label: '중복 배정 행', assigneeId: middle },
    ],
    visualCategoryWorkflow: { categories: Object.fromEntries(labelsCategories.map(id => [id, {
      state: 'assignment', version: 1, resultId: crypto.randomUUID(), privateNote: '검수 기록은 조회하지 않음',
    }])) },
  }])
  assert.deepEqual(await summaries(labelsFixture), [
    { categoryId: 'video', categoryFallbackLabel: '설정이 우선인 제목', state: 'assignment' },
    { categoryId: 'legacy-heading', categoryFallbackLabel: '기존 제목' },
    { categoryId: 'banner', categoryLabel: '저장한 배너명', categoryFallbackLabel: '저장 라벨이 우선인 제목',
      state: 'assignment', middleManagerId: otherMiddle },
    { categoryId: 'saved-only', categoryLabel: '메타 전용 분류' },
    { categoryId: 'assignment-only', categoryLabel: '배정 전용 분류', middleManagerId: middle },
    { categoryId: 'Z-legacy', state: 'assignment' },
    { categoryId: 'image', state: 'assignment' },
    { categoryId: 'workflow-only', state: 'assignment' },
  ])
  assert.deepEqual(await summaries(noCategories), [])

  const direct = await publishVisual(worker, 'internal')
  assert.equal((await direct.detail()).visualCategoryWorkflow.receiptRequired, false)
  assert.equal((await direct.detail()).visualCategoryWorkflow.receivedAt, undefined)
  assert.equal((await boardRows()).find(row => row.id === direct.id).visualReceiptPending, false)
  for (const candidate of [supervisor, otherSupervisor]) {
    assert.equal((await requestNotices(candidate, direct.id)).some(row => row.kind === 'receipt'), false)
    await rejected(() => direct.apply(candidate, '', 'receipt'))
  }
  assert.ok((await requestNotices(middle, direct.id)).some(row => row.categoryId === 'banner' && row.current && row.kind === 'registered'))
  assert.deepEqual(await rowState(direct.id), [{ state: 'assignment' }, { state: 'assignment' }])
  await matchesDetail(direct.id, await direct.detail())
  await direct.apply(ids.manager, '', 'assign_supervisor', { person: supervisor })
  assert.equal((await requestNotices(supervisor, direct.id)).some(row => row.kind === 'receipt'), false)
  await direct.apply(middle, 'banner', 'assign_worker', { person: otherWorker })
  assert.ok((await requestNotices(otherWorker, direct.id)).some(row => row.categoryId === 'banner' && row.current && row.kind === 'working'))
  assert.deepEqual(await rowState(direct.id), [{ state: 'working', workState: 'queued' }, { state: 'assignment' }])
  await matchesDetail(direct.id, await direct.detail())
  await direct.activity(otherWorker, 'banner', 'working')
  await matchesDetail(direct.id, await direct.detail())
  await direct.activity(middle, 'banner', 'paused')
  assert.deepEqual(await rowState(direct.id), [{ state: 'working', workState: 'paused' }, { state: 'assignment' }])
  await direct.activity(middle, 'banner', 'working')
  const bannerResult = crypto.randomUUID()
  const bannerFile = (await rpc(otherWorker, 'reserve_visual_work_result_files', [direct.id, 'banner', bannerResult, fileSpec])).files[0].path
  await upload(otherWorker, bannerFile)
  await direct.apply(otherWorker, 'banner', 'submit', { command: bannerResult })
  assert.equal(await canReadFile(worker, bannerFile), false)
  await direct.apply(middle, 'banner', 'middle_return', { note: '색상 변경 요청' })
  assert.deepEqual(await rowState(direct.id), [
    { state: 'working', workState: 'queued', revisionRequested: true, hasReviewRound: true }, { state: 'assignment' },
  ])
  const finalResult = crypto.randomUUID()
  const finalFile = (await rpc(otherWorker, 'reserve_visual_work_result_files', [direct.id, 'banner', finalResult, fileSpec])).files[0].path
  await upload(otherWorker, finalFile)
  await direct.apply(otherWorker, 'banner', 'submit', { command: finalResult })
  await direct.apply(middle, 'banner', 'middle_approve')
  await matchesDetail(direct.id, await direct.detail())
  assert.ok((await requestNotices(supervisor, direct.id)).some(row => row.categoryId === 'banner' && row.current && row.kind === 'supervisor_review'))
  await rejected(() => direct.apply(otherSupervisor, 'banner', 'supervisor_approve'))
  await db.exec('reset role')
  await db.query("insert into public.work_request_time_entries(request_id,profile_id,accumulated_ms,mounted_at) values($1,$2,100,clock_timestamp()-interval '2 seconds')", [direct.id, otherWorker])
  const timer = async () => {
    await db.exec('reset role')
    return (await db.query('select accumulated_ms,mounted_at from public.work_request_time_entries where request_id=$1', [direct.id])).rows[0]
  }
  const runningTimer = await timer()
  await direct.apply(supervisor, 'banner', 'supervisor_approve')
  assert.equal((await direct.detail()).visualCategoryWorkflow.categories.banner.state, 'requester_review')
  assert.equal((await direct.detail()).status, 'inProgress')
  assert.equal((await direct.detail()).completedAt, undefined)
  assert.deepEqual(await timer(), runningTimer)
  assert.equal(await canReadFile(worker, finalFile), true)
  assert.equal(await canReadFile(worker, bannerFile), false)
  assert.equal(await canReadFile(ids.ordinary, finalFile), false)
  assert.equal((await review(worker, 'banner', direct.id)).result.id, finalResult)
  assert.ok((await requestNotices(worker, direct.id)).some(row => row.kind === 'requester_review' && row.current))
  assert.equal((await requestNotices(supervisor, direct.id)).some(row => row.kind === 'requester_review'), false)
  await rejected(() => direct.apply(supervisor, 'banner', 'requester_confirm'))
  await direct.apply(worker, 'banner', 'requester_confirm')
  assert.equal((await direct.detail()).visualCategoryWorkflow.categories.banner.state, 'confirmed')

  await direct.apply(otherMiddle, 'video', 'assign_worker', { person: otherWorker })
  await direct.apply(otherWorker, 'video', 'submit', { note: '영상 결과' })
  await direct.apply(otherMiddle, 'video', 'middle_approve')
  await direct.apply(supervisor, 'video', 'supervisor_approve')
  assert.equal((await direct.detail()).status, 'completionConfirm')
  assert.deepEqual(await timer(), runningTimer)
  await direct.apply(worker, 'video', 'requester_confirm')
  const completedInternal = await direct.detail()
  assert.equal(completedInternal.status, 'completed')
  assert.ok(completedInternal.completedAt)
  assert.ok(Object.values(completedInternal.visualCategoryWorkflow.categories).every(step => step.state === 'confirmed'))
  assert.equal(completedInternal.visualCategoryWorkflow.receiptRequired, false)
  assert.equal(completedInternal.visualCategoryWorkflow.receivedAt, undefined)
  assert.equal(completedInternal.visualCategoryWorkflow.approverId, supervisor)
  const closedTimer = await timer()
  assert.equal(closedTimer.mounted_at, null)
  assert.ok(Number(closedTimer.accumulated_ms) >= 2100)
  assert.deepEqual((await rowState(direct.id)).map(step => step.state), ['confirmed', 'confirmed'])
  await matchesDetail(direct.id, completedInternal)
  assert.equal((await requestNotices(worker, direct.id)).some(row => row.kind === 'requester_review' && row.current), false)
  for (const category of ['banner', 'video']) {
    const history = await review(supervisor, category, direct.id)
    assert.ok(history.entries.some(entry => entry.action === 'supervisor_approve'))
    assert.ok(history.entries.some(entry => entry.action === 'submit' && entry.sharedAt))
    assert.ok(history.entries.some(entry => entry.action === 'requester_confirm'))
  }

  await rejected(() => assignmentAction(otherSupervisor, 'supervisor_approve', null, assignmentRevision, '', 'video'))
  assignmentRevision = await assignmentAction(otherWorker, 'submit', null, assignmentRevision, '외부 요청의 영상 결과', 'video')
  assignmentRevision = await assignmentAction(otherMiddle, 'middle_approve', null, assignmentRevision, '', 'video')
  await rejected(() => assignmentAction(otherSupervisor, 'supervisor_approve', null, assignmentRevision, '', 'video'))
  const legacyExternalNotice = (await requestNotices(ids.planner, assignmentRequest)).find(row => row.categoryId === 'banner' && row.kind === 'requester_review' && row.current)
  assert.ok(legacyExternalNotice)
  assignmentRevision = await assignmentAction(supervisor, 'supervisor_approve', null, assignmentRevision, '', 'video')
  assert.equal((await assignmentDetail()).visualCategoryWorkflow.categories.video.state, 'requester_review')
  assert.equal((await assignmentDetail()).status, 'completionConfirm')
  const mixedNotices = await requestNotices(ids.planner, assignmentRequest)
  assert.ok(mixedNotices.some(row => row.categoryId === 'video' && row.kind === 'requester_review' && row.current))
  assert.deepEqual(mixedNotices.find(row => row.id === legacyExternalNotice.id), legacyExternalNotice)
  assert.equal((await review(ids.planner, 'video', assignmentRequest)).result.note, '외부 요청의 영상 결과')
  await rejected(() => assignmentAction(supervisor, 'requester_confirm', null, assignmentRevision, '', 'video'))
  assignmentRevision = await assignmentAction(ids.planner, 'requester_confirm', null, assignmentRevision, '', 'video')
  assert.equal((await assignmentDetail()).status, 'completionConfirm')
  assignmentRevision = await assignmentAction(ids.planner, 'requester_confirm')
  assert.equal((await assignmentDetail()).status, 'completed')
  assert.equal((await requestNotices(ids.planner, assignmentRequest)).some(row => row.current), false)

  const externalDirect = await publishVisual(ids.planner, 'request')
  assert.equal((await externalDirect.detail()).visualCategoryWorkflow.receiptRequired, false)
  assert.equal((await boardRows()).find(row => row.id === externalDirect.id).visualReceiptPending, false)
  await rejected(() => externalDirect.apply(supervisor, '', 'receipt'))
  await externalDirect.apply(middle, 'banner', 'assign_worker', { person: worker })
  const externalResult = crypto.randomUUID()
  const externalFile = (await rpc(worker, 'reserve_visual_work_result_files', [externalDirect.id, 'banner', externalResult, fileSpec])).files[0].path
  await upload(worker, externalFile)
  await externalDirect.apply(worker, 'banner', 'submit', { command: externalResult })
  assert.equal(await canReadFile(ids.planner, externalFile), false)
  await externalDirect.apply(middle, 'banner', 'middle_approve')
  await externalDirect.apply(supervisor, 'banner', 'supervisor_approve')
  const partlyReviewedExternal = await externalDirect.detail()
  assert.equal(partlyReviewedExternal.status, 'inProgress')
  assert.equal(partlyReviewedExternal.visualCategoryWorkflow.categories.banner.state, 'requester_review')
  assert.equal(await canReadFile(ids.planner, externalFile), true)
  const requesterResult = await review(ids.planner, 'banner', externalDirect.id)
  assert.equal(requesterResult.result.id, externalResult)
  assert.equal(requesterResult.result.files[0].path, externalFile)
  assert.deepEqual(requesterResult.entries, [])
  assert.equal(await canReadFile(ids.outsider, externalFile), false)
  await rejected(() => externalDirect.apply(supervisor, 'banner', 'requester_confirm'))
  await externalDirect.apply(ids.planner, 'banner', 'requester_confirm')
  await externalDirect.apply(otherMiddle, 'video', 'assign_worker', { person: otherWorker })
  await externalDirect.apply(otherWorker, 'video', 'submit', { note: '요청자가 확인할 영상 결과' })
  await externalDirect.apply(otherMiddle, 'video', 'middle_approve')
  await externalDirect.apply(supervisor, 'video', 'supervisor_approve')
  assert.equal((await externalDirect.detail()).status, 'completionConfirm')
  assert.ok((await requestNotices(ids.planner, externalDirect.id)).some(row => row.categoryId === 'video' && row.kind === 'requester_review' && row.current))
  assert.equal((await requestNotices(supervisor, externalDirect.id)).some(row => row.kind === 'requester_review'), false)
  await externalDirect.apply(ids.planner, 'video', 'requester_confirm')
  const completedExternal = await externalDirect.detail()
  assert.equal(completedExternal.status, 'completed')
  assert.ok(completedExternal.completedAt)
  assert.equal(completedExternal.visualCategoryWorkflow.receiptRequired, false)
  assert.equal(completedExternal.visualCategoryWorkflow.receivedAt, undefined)
  assert.equal(completedExternal.visualCategoryWorkflow.approverId, supervisor)
  assert.equal((await requestNotices(supervisor, externalDirect.id)).some(row => row.kind === 'receipt'), false)
  assert.equal((await requestNotices(ids.planner, externalDirect.id)).some(row => row.kind === 'requester_review' && row.current), false)
  assert.equal(await canReadFile(ids.planner, externalFile), true)

  for (const kind of ['internal', 'request']) {
    const own = await publishVisual(supervisor, kind)
    assert.equal((await own.detail()).kind, kind)
    await own.apply(ids.manager, '', 'assign_supervisor', { person: supervisor })
    await own.apply(middle, 'banner', 'assign_worker', { person: worker })
    await own.apply(worker, 'banner', 'submit', { note: '총괄 본인 요청의 배너 결과' })
    await own.apply(middle, 'banner', 'middle_approve')
    await rejected(() => own.apply(otherSupervisor, 'banner', 'supervisor_approve'))
    await own.apply(supervisor, 'banner', 'supervisor_approve')
    const first = await own.detail()
    assert.equal(first.visualCategoryWorkflow.categories.banner.state, 'confirmed')
    assert.equal(first.status, 'inProgress')
    assert.equal(first.completedAt, undefined)
    await rejected(() => own.apply(supervisor, 'banner', 'requester_confirm'))

    await own.apply(otherMiddle, 'video', 'assign_worker', { person: otherWorker })
    await own.apply(otherWorker, 'video', 'submit', { note: '총괄 본인 요청의 영상 결과' })
    await own.apply(otherMiddle, 'video', 'middle_approve')
    await own.apply(supervisor, 'video', 'supervisor_approve')
    const completed = await own.detail()
    assert.equal(completed.status, 'completed')
    assert.ok(completed.completedAt)
    await matchesDetail(own.id, completed)
    assert.equal((await requestNotices(supervisor, own.id)).some(row => row.kind === 'requester_review'), false)
  }

  const anotherSupervisorRequest = await publishVisual(otherSupervisor, 'request')
  await anotherSupervisorRequest.apply(ids.manager, '', 'assign_supervisor', { person: supervisor })
  await anotherSupervisorRequest.apply(middle, 'banner', 'assign_worker', { person: worker })
  await anotherSupervisorRequest.apply(worker, 'banner', 'submit', { note: '다른 총괄이 요청한 결과' })
  await anotherSupervisorRequest.apply(middle, 'banner', 'middle_approve')
  await rejected(() => anotherSupervisorRequest.apply(otherSupervisor, 'banner', 'supervisor_approve'))
  await anotherSupervisorRequest.apply(supervisor, 'banner', 'supervisor_approve')
  assert.equal((await anotherSupervisorRequest.detail()).visualCategoryWorkflow.categories.banner.state, 'requester_review')
  assert.ok((await requestNotices(otherSupervisor, anotherSupervisorRequest.id)).some(row => row.kind === 'requester_review' && row.current))
  await anotherSupervisorRequest.apply(otherSupervisor, 'banner', 'requester_confirm')
  assert.equal((await anotherSupervisorRequest.detail()).visualCategoryWorkflow.categories.banner.state, 'confirmed')

  await actor(ids.outsider)
  assert.equal((await db.query('select id from public.visual_workflow_notices')).rows.length, 0)
  await db.exec('reset role; set role anon')
  await assert.rejects(() => db.query('select public.get_visual_workflow_review($1,$2)', [request, 'banner']), { code: '42501' })
  await assert.rejects(() => db.query('select public.reserve_visual_work_result_files($1,$2,$3,$4)', [request, 'banner', crypto.randomUUID(), JSON.stringify(fileSpec)]), { code: '42501' })
  await assert.rejects(() => db.query('select public.list_my_visual_workflow_notices()'), { code: '42501' })
  await assert.rejects(() => db.query("select public.list_department_work('design')"), { code: '42501' })
  await assert.rejects(() => db.query('select public.set_visual_category_work_state($1,$2,$3,$4,$5)',
    [internal, 'banner', 'working', 1, crypto.randomUUID()]), { code: '42501' })
  console.log('PASS Visual workflow: own and other requester completion, existing receipts, scoped assignment, notices, files, timers and migration-order compatibility')
} catch (error) {
  console.error({ message: error.message, code: error.code, detail: error.detail, where: error.where, stack: error.stack?.split('\n').slice(0, 7).join('\n') })
  process.exitCode = 1
} finally {
  await db.close()
}
