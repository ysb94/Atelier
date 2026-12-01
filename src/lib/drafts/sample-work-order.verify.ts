/**
 * 샘플 작업 지시서 차수·발송 완료 검증.
 * 실행: npx tsx src/lib/drafts/sample-work-order.verify.ts
 */
import {
  addNextSampleWorkOrder,
  attachSampleWorkOrderFile,
  canAddNextSampleWorkOrder,
  canPassLatestSampleWorkOrder,
  draftHasSampleWorkOrder,
  failLatestSampleWorkOrder,
  hasSampleWorkOrder,
  latestFilledSampleWorkOrder,
  legacyWorkOrderFields,
  normalizeSampleWorkOrders,
  previousSampleFailReason,
  attachOpenSampleWorkOrder,
  requestNextSampleRound,
  sampleHistoryDay,
  sampleElapsedDays,
  sheetDay,
  sheetRegisteredDay,
  samplePhase,
  sampleTripSpanDays,
  sampleWorkOrderStartDate,
  samplePhaseLabel,
  sampleWorkOrderLabel,
  sanitizeSampleWorkOrders,
  setLatestSampleWorkOrderPassed,
  setLatestSampleWorkOrderShipped,
  setSampleWorkOrderShipped,
  withPendingNextSampleWorkOrder,
  wasLegacySampleReceived,
} from './sample-work-order'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

assert(sampleWorkOrderLabel(2) === '2차', '차수 라벨')

const transferred = normalizeSampleWorkOrders([
  { id: 'old-2', round: 2, legacyTransfer: { state: 'received', assigneeName: ' 담당자 ' }, passed: true },
  { id: 'invalid-3', round: 3, legacyTransfer: { state: 'unexpected', assigneeName: '담당자' } },
  { id: 'final-4', round: 4, sampleStage: 'final', legacyTransfer: { state: 'received', assigneeName: '담당자' } },
  { id: 'invalid-round', round: 1.5, legacyTransfer: { state: 'working', assigneeName: '담당자' } },
])
const carried = transferred[0]!
assert(transferred.length === 1 && hasSampleWorkOrder(carried) && wasLegacySampleReceived(carried), '유효한 일반 샘플 전달 기록만 포함')
assert(carried.round === 2 && carried.url === null && carried.legacyTransfer?.assigneeName === ' 담당자 ', '원래 차수와 담당자 원문을 보존')
assert(!carried.passed && !carried.receivedAt && !carried.returnedAt && !carried.shippedAt, '날짜 없는 기수령을 합격이나 날짜로 기록하지 않음')
assert(!legacyWorkOrderFields(transferred).sampleWorkOrderUrl && draftHasSampleWorkOrder({ sampleWorkOrders: transferred }), '지시서 URL 없이 등록 이력만 존재')
assert(!wasLegacySampleReceived({ ...carried, url: 'data:text/plain,real' }), '실첨부 샘플은 기존 파일 상태를 사용')

const workingTransfer = { round: 2, legacyTransfer: { state: 'working', assigneeName: '시트 담당자' } }
const serverAssignment = { assigneeId: 'assigned-worker', assigneeName: ' 등록 직원 ', assigneeCheckedAt: '2026-11-27T09:00:00Z', fileCheckedAt: '2026-11-27T08:00:00Z' }
const assignedTransfer = normalizeSampleWorkOrders([{ ...workingTransfer, ...serverAssignment }])[0]!
assert(assignedTransfer.assigneeId === serverAssignment.assigneeId && assignedTransfer.assigneeName === '등록 직원', '파일 없는 승인 회차의 서버 배정을 읽음')
assert(assignedTransfer.assigneeCheckedAt === serverAssignment.assigneeCheckedAt && !assignedTransfer.fileCheckedAt, '담당자 확인과 파일 확인을 구분')
const unassignedTransfer = normalizeSampleWorkOrders([workingTransfer])[0]!
assert(!unassignedTransfer.assigneeId && !unassignedTransfer.assigneeName && !unassignedTransfer.assigneeCheckedAt, '시트 이름만 있는 회차에서 실제 배정을 추정하지 않음')
assert(!normalizeSampleWorkOrders([{ round: 1, ...serverAssignment }])[0]?.assigneeId, '파일과 이관 기록이 없는 회차의 배정 값은 사용하지 않음')

const attached = attachSampleWorkOrderFile(
  [],
  { url: 'data:file,attached', name: 'attached.xlsx' },
  '2026-05-27T00:00:00.000Z',
)
assert(
  attached[0]?.url === 'data:file,attached' &&
    attached[0]?.name === 'attached.xlsx' &&
    attached[0]?.shipped === false &&
    attached[0]?.shippedAt === '2026-05-27T00:00:00.000Z' &&
    attached[0]?.returnedAt == null,
  '업로드하면 요청일을 남기고 반송일은 비운다',
)

const first = normalizeSampleWorkOrders(null, 'data:file,a', 'a.xlsx')
assert(first.length === 1 && first[0]?.url === 'data:file,a', '예전 1차 파일을 차수로 옮긴다')
assert(samplePhase(first) === 'in_progress', '올리면 진행중')
assert(samplePhaseLabel(first) === '1차 샘플 진행중', '1차 진행 라벨')
assert(!canAddNextSampleWorkOrder(first), '발송 전에는 다음 차수를 못 올린다')

const shipped = setLatestSampleWorkOrderShipped(first, true, '2026-09-08T00:00:00.000Z')
assert(shipped[0]?.shipped === true, '최신 차수를 발송 완료한다')
assert(samplePhaseLabel(shipped) === '1차 샘플 발송완료', '1차 발송 라벨')
assert(canAddNextSampleWorkOrder(shipped), '발송 완료 뒤 다음 차수를 올린다')
assert(canPassLatestSampleWorkOrder(shipped), '발송 완료 뒤 합격할 수 있다')

const passed = setLatestSampleWorkOrderPassed(shipped, true, '2026-09-08T01:00:00.000Z')
assert(samplePhase(passed) === 'received', '과거 완료 기록도 수령 단계로 호환한다')
assert(samplePhaseLabel(passed) === '1차 샘플 수령', '판정 대신 수령 라벨')
assert(!canAddNextSampleWorkOrder(passed), '합격 뒤에는 다음 차수를 안 올린다')

const withSecond = addNextSampleWorkOrder(shipped)
assert(withSecond.length === 2 && withSecond[1]?.round === 2, '2차 칸을 만든다')
assert(
  latestFilledSampleWorkOrder(withSecond)?.round === 1,
  '빈 2차는 아직 최신이 아니다',
)

const saved = sanitizeSampleWorkOrders(withSecond)
assert(saved.length === 1, '빈 다음 차수는 저장하지 않는다')

const failed = failLatestSampleWorkOrder(shipped, '  소매 기장 짧게  ')
assert(failed[0]?.failReason === '소매 기장 짧게', '불합격 사유를 남긴다')
assert(failed.length === 2 && !failed[1]?.url, '사유 저장 뒤 다음 칸을 연다')
assert(
  !canAddNextSampleWorkOrder(failed),
  '이미 불합격한 차수는 다시 다음 칸을 열지 않는다',
)
assert(
  previousSampleFailReason(failed, failed[1]!.id) === '소매 기장 짧게',
  '다음 칸에서 이전 불합격 사유를 본다',
)
assert(
  withPendingNextSampleWorkOrder(sanitizeSampleWorkOrders(failed)).length === 2,
  '저장 뒤에도 다음 업로드 칸을 다시 붙인다',
)
assert(
  failLatestSampleWorkOrder(shipped, '   ').length === 1,
  '사유 없이 불합격하지 않는다',
)

const both = sanitizeSampleWorkOrders([
  ...shipped,
  { id: 'swo-2', round: 2, url: 'data:file,b', name: 'b.xlsx', shipped: false, shippedAt: null, returnedAt: null, passed: false, passedAt: null, failReason: '', assigneeId: null, assigneeName: '', fileCheckedAt: null },
])
assert(both.length === 2 && both[1]?.round === 2, '2차까지 저장한다')
assert(legacyWorkOrderFields(both).sampleWorkOrderName === 'b.xlsx', '레거시 필드는 최신 차수')
assert(
  latestFilledSampleWorkOrder(both)?.shipped === false,
  '2차가 올라오면 다시 발송 전이다',
)
assert(samplePhaseLabel(both) === '2차 샘플 진행중', '2차 진행 라벨')
assert(
  setSampleWorkOrderShipped(both, 'swo-2', true)[1]?.shipped === true,
  '특정 행만 발송 완료한다',
)

const pendingWithUploadDate = sanitizeSampleWorkOrders([
  {
    id: 'swo-upload',
    round: 1,
    url: 'data:file,old',
    name: 'old.xlsx',
    shipped: false,
    shippedAt: '2026-09-08T00:00:00.000Z',
    returnedAt: null,
    passed: false,
    passedAt: null,
    failReason: '',
    assigneeId: null,
    assigneeName: '',
    fileCheckedAt: null,
  },
])
const marked = setSampleWorkOrderShipped(
  pendingWithUploadDate,
  'swo-upload',
  true,
  '2026-10-14T10:08:00.000Z',
)
assert(
  marked[0]?.shipped === true &&
    marked[0]?.shippedAt === '2026-09-08T00:00:00.000Z' &&
    marked[0]?.returnedAt === '2026-10-14T10:08:00.000Z',
  '발송 완료는 요청일을 유지하고 반송일만 기록한다',
)
const kept = setSampleWorkOrderShipped(
  marked,
  'swo-upload',
  true,
  '2026-10-15T00:00:00.000Z',
)
assert(
  kept[0]?.shippedAt === '2026-09-08T00:00:00.000Z' &&
    kept[0]?.returnedAt === '2026-10-14T10:08:00.000Z',
  '이미 기록한 요청일과 반송일은 유지한다',
)
const legacyShipped = sanitizeSampleWorkOrders([
  {
    id: 'swo-legacy',
    round: 1,
    url: 'data:file,legacy',
    name: 'legacy.xlsx',
    shipped: true,
    shippedAt: '2026-09-08T00:00:00.000Z',
    returnedAt: null,
    passed: false,
    passedAt: null,
    failReason: '',
    assigneeId: null,
    assigneeName: '',
    fileCheckedAt: null,
  },
])
assert(
  legacyShipped[0]?.shippedAt === '2026-09-08T00:00:00.000Z' &&
    legacyShipped[0]?.returnedAt == null,
  '반송일이 없는 예전 기록에는 반송일을 만들지 않는다',
)

assert(draftHasSampleWorkOrder({ sampleWorkOrders: both }), '차수가 있으면 목록에 넣는다')
assert(
  draftHasSampleWorkOrder({
    sampleWorkOrders: [],
    sampleWorkOrderUrl: '',
    colors: [{ sampleWorkOrderUrl: 'data:file,c' }],
  }),
  '컬러 지시서만 있어도 목록에 넣는다',
)
assert(
  !draftHasSampleWorkOrder({ sampleWorkOrders: [], sampleWorkOrderUrl: '' }),
  '없으면 목록에서 뺀다',
)

const rerequested = requestNextSampleRound(
  [
    {
      id: 'swo-back',
      round: 1,
      url: 'data:file,same',
      name: 'same.xlsx',
      shipped: true,
      shippedAt: '2026-10-14T08:00:00.000Z',
      returnedAt: '2026-10-14T10:00:00.000Z',
      passed: false,
      passedAt: null,
      failReason: '',
      assigneeId: 'staff-1',
      assigneeName: '중국담당',
      fileCheckedAt: '2026-10-14T09:00:00.000Z',
    },
  ],
  { url: 'data:file,second', name: 'second.xlsx' },
  '2026-10-14T11:00:00.000Z',
)
assert(rerequested.length === 2 && rerequested[1]?.round === 2, '재요청은 2차로 넘긴다')
assert(
  rerequested[1]?.url === 'data:file,second' &&
    rerequested[1]?.name === 'second.xlsx' &&
    rerequested[1]?.shippedAt === '2026-10-14T11:00:00.000Z' &&
    rerequested[1]?.returnedAt == null &&
    rerequested[0]?.url === 'data:file,same' &&
    rerequested[0]?.returnedAt === '2026-10-14T10:00:00.000Z',
  '재요청은 새로 첨부한 작업지시서로 요청하고 이전 파일은 남긴다',
)
assert(requestNextSampleRound(rerequested.slice(0, 1), { url: ' ', name: 'empty.xlsx' }).length === 1, '파일이 없으면 차수를 열지 않는다')
const opened = requestNextSampleRound(rerequested.slice(0, 1), { url: 'data:file,open', name: 'open.xlsx' }, '2026-10-14T11:00:00.000Z').map((order, index) => index === 1 ? { ...order, shippedAt: null } : order)
const attachedOpen = attachOpenSampleWorkOrder(opened, { url: 'data:file,real', name: 'real.xlsx' }, '2026-10-14T12:00:00.000Z')
assert(attachedOpen[1]?.url === 'data:file,real' && attachedOpen[1]?.shippedAt === '2026-10-14T12:00:00.000Z' && attachedOpen[0]?.url === 'data:file,same', '요청 전 차수에만 새 작업지시서를 붙인다')

assert(sampleTripSpanDays('2026-10-14T11:32:00.000Z', '2026-10-14T11:48:00.000Z') === 0, '같은 날 회신은 0일')
assert(sampleTripSpanDays('2026-10-14T11:32:00.000Z', '2026-10-17T01:00:00.000Z') === 3, '보낸 날부터 온 날까지 일수')
assert(sampleTripSpanDays('2026-10-14T11:32:00.000Z', null) == null, '아직 오지 않으면 일수를 비운다')
assert(sampleHistoryDay('2026-10-14T11:32:00.000Z') === '2026.10.14', '이력 날짜')
assert(sheetRegisteredDay('2026-10-14T11:32:00.000Z') === '26.10.14', '등록일')
assert(sheetRegisteredDay('') === '', '등록일이 없으면 비운다')
const dateOnlyShipment = { ...attached[0]!, shipped: false, returnedAt: '2026-10-28 10:00:00.123456+00' }
const restoredShipment = normalizeSampleWorkOrders([dateOnlyShipment])
assert(restoredShipment[0]?.shipped === true, '서버가 발송일만 저장해도 발송 완료로 조회한다')
assert(restoredShipment[0]?.returnedAt === dateOnlyShipment.returnedAt, '실제 중국 발송일을 보존한다')
assert(restoredShipment[0]?.receivedAt == null && !restoredShipment[0]?.passed, '발송 완료를 실물 수령이나 합격으로 취급하지 않는다')
assert(sanitizeSampleWorkOrders([dateOnlyShipment])[0]?.shipped === true, '이후 기획안 저장에서도 발송 상태를 보존한다')
assert(sanitizeSampleWorkOrders([dateOnlyShipment])[0]?.returnedAt === dateOnlyShipment.returnedAt, '이후 저장 시 발송일이 사라지지 않는다')
assert(normalizeSampleWorkOrders([{ ...dateOnlyShipment, returnedAt: '잘못된 날짜' }])[0]?.shipped === false, '잘못된 날짜로 발송 완료를 만들지 않는다')
assert(normalizeSampleWorkOrders([{ ...dateOnlyShipment, returnedAt: null }])[0]?.shipped === false, '발송일이 없는 요청은 대기로 유지한다')
const databaseTimestamp = '2026-10-28 10:17:23.538142+00'
const isoTimestamp = '2026-10-28T10:17:23.538Z'
assert(sampleHistoryDay(databaseTimestamp) === sampleHistoryDay(isoTimestamp), '실제 DB 날짜 형식이 ISO와 같은 날짜로 표시된다')
assert(sampleHistoryDay(databaseTimestamp) !== '', '저장된 중국 발송일을 날짜 없음으로 표시하지 않는다')
assert(sheetDay(databaseTimestamp) === sheetDay(isoTimestamp), '샘플 화살표의 짧은 날짜도 DB 형식을 읽는다')
assert(sampleElapsedDays(databaseTimestamp, new Date('2026-10-30T01:00:00Z')) === sampleElapsedDays(isoTimestamp, new Date('2026-10-30T01:00:00Z')), '경과일도 같은 날짜 기준을 쓴다')
assert(sampleTripSpanDays('2026-10-26 10:00:00.123456+00', databaseTimestamp) === 2, 'DB 형식의 등록일·발송일 사이 일수 계산')
assert(sampleHistoryDay('2026-10-28 23:30:00.123456+00') === sampleHistoryDay('2026-10-28T23:30:00.123Z'), '시차로 날짜가 바뀌어도 ISO와 동일하게 처리')
assert(sampleHistoryDay('2026-10-28 19:17:23.538142+09') === sampleHistoryDay(isoTimestamp), 'DB의 짧은 +09 시차를 처리')
assert(sheetDay('2026-10-28') === '10.28', '기존 날짜 전용 입력은 그대로 표시')
assert(sampleHistoryDay('2026-02-30') === '', '유효하지 않은 날짜를 임의 날짜로 만들지 않는다')
assert(sampleHistoryDay('') === '' && sheetDay(null) === '' && sampleElapsedDays('잘못된 날짜') === null, '누락·잘못된 값은 비워 둔다')

const transferredWork = { state: 'working' as const, assigneeName: '담당자', sourceDate: '2026-11-15' }
const decemberFirst = new Date(2026, 11, 1, 12)
const movedOn = sampleWorkOrderStartDate(null, transferredWork)
assert(movedOn === '2026-11-15' && sampleElapsedDays(movedOn, decemberFirst) === 16, '진행 중인 시트 전달일부터 16일')
assert(sampleHistoryDay(movedOn) === '2026.11.15', '기존 회차 날짜 형식 사용')
assert(sampleWorkOrderStartDate(undefined, { ...transferredWork, sourceDate: undefined }) === null, '전달일이 없으면 경과일 날짜 없음')
assert(sampleWorkOrderStartDate(null, { ...transferredWork, sourceDate: '2026-02-30' }) === null, '잘못된 시트 날짜를 사용하지 않음')
assert(sampleWorkOrderStartDate(null, { ...transferredWork, state: 'received' }) === null, '수령·완료 이관 회차에는 시트 전달일을 사용하지 않음')
const actualRegistration = '2026-11-20 08:00:00.123456+00'
assert(sampleWorkOrderStartDate(actualRegistration, transferredWork) === actualRegistration, '실제 등록 시각을 먼저 사용')
assert(sampleElapsedDays(sampleWorkOrderStartDate(actualRegistration, transferredWork), decemberFirst) === 11, '기존 실제 등록 시각을 기준으로 경과일 계산')
assert(sampleWorkOrderStartDate(actualRegistration, { ...transferredWork, state: 'received' }) === actualRegistration, '실제 등록일은 수령 기록에서 유지')
console.log('sample-work-order.verify ok')
