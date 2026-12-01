/**
 * 대표 샘플 합격 뒤 컬러 샘플·촬영 대기 검증.
 * 실행: npx tsx src/lib/drafts/draft-flow.verify.ts
 */
import type { DraftColorRow } from '../types'
import {
  colorWorkOrderFileName,
  filledColorWorkOrders,
  isColorSampleOrdered,
  isColorSampleReadyForPhoto,
  markLatestColorSampleReturned,
  attachOpenColorSampleRound,
  passLatestColorSampleRound,
  publishNextColorSampleRound,
  requestNextColorSampleRound,
  receiveColorSample,
  colorSampleLineStatus,
  isColorSampleComplete,
  canReceiveColorSample,
  colorSampleReadyForNextRound,
  isColorSampleReceived,
  isLegacyColorSampleRound,
  normalizeColorSampleDone,
  setColorSampleDone,
  normalizeColorSampleRounds,
  resolveColorSampleRounds,
  sanitizeColorWorkOrder,
  setColorWorkOrderShipped,
  startColorSamples,
} from './draft-flow'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

function color(partial: Partial<DraftColorRow> & Pick<DraftColorRow, 'id'>): DraftColorRow {
  return {
    name: '',
    orderQty: null,
    sampleInProgress: false,
    sampleWorkOrderUrl: null,
    sampleWorkOrderName: '',
    sampleWorkOrderShipped: false,
    sampleWorkOrderShippedAt: null,
    ...partial,
  }
}

const colors = startColorSamples([
  color({ id: 'c1', name: 'Black', orderQty: 10 }),
  color({ id: 'c2' }),
])
assert(colors[0]?.sampleInProgress === true, '이름 있는 컬러는 샘플 진행')
assert(colors[1]?.sampleInProgress === false, '빈 컬러는 그대로')

assert(!isColorSampleOrdered({}), '발주 전에는 촬영 목록에 안 넣는다')
assert(
  isColorSampleOrdered({ orderInProgress: true }),
  '컬러샘플 발주 완료면 목록에 넣는다',
)
assert(
  isColorSampleReadyForPhoto({ orderInProgress: true }),
  '발주 완료고 촬영 전이면 대기',
)
assert(
  !isColorSampleReadyForPhoto({
    orderInProgress: true,
    photoSampleDone: true,
  }),
  '촬영 완료는 대기에서 뺀다',
)

const withFile = sanitizeColorWorkOrder(
  color({
    id: 'c3',
    name: 'Silver',
    sampleWorkOrderUrl: '  data:file,c  ',
    sampleWorkOrderName: ' silver.xlsx ',
  }),
)
assert(withFile.sampleWorkOrderUrl === 'data:file,c', '컬러 지시서 URL을 정리한다')
assert(withFile.sampleInProgress === true, '컬러 지시서가 있으면 샘플 진행')
assert(
  colorWorkOrderFileName(withFile) === 'silver.xlsx',
  '올린 파일명을 쓴다',
)
assert(filledColorWorkOrders([withFile, color({ id: 'c4' })]).length === 1, '파일 있는 컬러만')

const shipped = setColorWorkOrderShipped([withFile], 'c3', true, '2026-09-08T00:00:00.000Z')
assert(shipped[0]?.sampleWorkOrderShipped === true, '그 컬러만 발송 완료')
assert(
  setColorWorkOrderShipped(shipped, 'c3', false)[0]?.sampleWorkOrderShipped === false,
  '발송을 되돌릴 수 있다',
)

const legacyRounds = resolveColorSampleRounds({
  specs: { colorSampleRequestedAt: '2026-10-14T00:00:00.000Z', colorSampleRounds: [] },
  colors: [withFile],
})
assert(legacyRounds.length === 1 && legacyRounds[0]?.round === 1, '파일이 있으면 1차로 본다')
const returned = markLatestColorSampleReturned(legacyRounds, '2026-10-14T03:00:00.000Z')
assert(returned[0]?.returnedAt === '2026-10-14T03:00:00.000Z', '회신일을 최신 차수에 남긴다')
const passed = passLatestColorSampleRound(returned)
assert(passed[0]?.passed === true, '돌아온 컬러 샘플만 합격한다')
assert(requestNextColorSampleRound(returned, { url: 'file', name: 'next' }).length === 1, '중국 발송만으로 다음 단계를 열지 않는다')
const received = receiveColorSample(returned, returned[0]!.id, '중국', '2026-10-14T03:30:00.000Z')
assert(received[0]?.receivedAt === '2026-10-14T03:30:00.000Z' && received[0]?.returnedAt === returned[0]?.returnedAt, '실물 수령과 발송을 구분한다')
assert(received[0]?.passed === false, '수령에 판정은 필요하지 않다')
assert(normalizeColorSampleRounds(JSON.parse(JSON.stringify(received)))[0]?.receivedAt === received[0]?.receivedAt, '수령 후 저장·재조회')
assert(receiveColorSample(received, received[0]!.id, '중국', '2026-10-15T01:00:00Z')[0]?.receivedAt === received[0]?.receivedAt, '반복 확인은 원래 수령일 유지')
assert(returned[0]?.receivedAt == null, '기존 입력은 바꾸지 않는다')
const again = requestNextColorSampleRound(received, { url: 'data:file,second', name: 'second.xlsx' }, '2026-10-14T04:00:00.000Z')
assert(again.length === 2 && again[1]?.round === 2, '새 파일로 2차를 연다')
assert(again[1]?.url === 'data:file,second' && again[1]?.name === 'second.xlsx', '2차는 첨부한 작업지시서를 쓴다')
assert(again[1]?.shippedAt === '2026-10-14T04:00:00.000Z' && again[1]?.returnedAt === null, '2차는 첨부한 뒤 요청한다')
assert(requestNextColorSampleRound(returned, { url: ' ', name: 'empty.xlsx' }).length === 1, '파일이 없으면 차수를 열지 않는다')
const openColor = again.map((round, index) => index === again.length - 1 ? { ...round, shippedAt: null } : round)
const attachedColor = attachOpenColorSampleRound(openColor, { url: 'data:file,real', name: 'real.xlsx' }, '2026-10-14T05:00:00.000Z')
assert(attachedColor[1]?.url === 'data:file,real' && attachedColor[1]?.shippedAt === '2026-10-14T05:00:00.000Z', '요청 전 컬러 차수에 작업지시서를 붙인다')
const published = publishNextColorSampleRound(
  [{ ...withFile, sampleWorkOrderShipped: true, sampleWorkOrderShippedAt: '2026-10-14T03:00:00.000Z' }],
  received,
  { url: 'data:file,china', name: 'china.xlsx' },
  '2026-10-14T06:00:00.000Z',
)
assert(published.rounds[1]?.url === 'data:file,china' && published.rounds[1]?.returnedAt == null, '다음 차수는 새 파일로 요청한다')
assert(published.colors[0]?.sampleWorkOrderUrl === 'data:file,china' && published.colors[0]?.sampleWorkOrderShipped === false, '중국팀에는 새 파일을 미발송으로 보낸다')
assert(again[0]?.returnedAt, '이전 차수 회신일은 남긴다')
assert(passLatestColorSampleRound(again)[1]?.passed !== true, '회신 전 차수는 합격하지 않는다')
assert(colorSampleLineStatus(false, false) === 'waiting', '컬러샘플 시작 전에는 대기')
assert(colorSampleLineStatus(true, false) === 'sampling', '수령 여부와 관계없이 미검수 색은 샘플중')
assert(colorSampleLineStatus(true, true) === 'done', '새 회차에서 이어받은 완료색도 완료 표시')
const marked = setColorSampleDone({}, received[0]!.id, 'color-1', true)
assert(marked[received[0]!.id]?.includes('color-1') === true, '완료 컬러를 차수에 남긴다')
assert(setColorSampleDone(marked, received[0]!.id, 'color-1', false)[received[0]!.id]?.length === 0, '마지막 완료를 해제하면 빈 목록을 저장')
assert(normalizeColorSampleDone({ [received[0]!.id]: ['color-1', 'color-1', ' '] })[received[0]!.id]?.join() === 'color-1', '완료 컬러는 비운 값 없이 한 번만 남긴다')

const legacyColor = { id: 'sheet-color', round: 0, originCountry: '중국', legacyTransfer: { state: 'working', assigneeName: '담당자', sourceDate: '2026-11-20' } }
const [working] = normalizeColorSampleRounds([legacyColor])
assert(working && isLegacyColorSampleRound(working) && working.url === '' && working.round === 0, '이관 컬러는 파일과 차수가 없는 기록으로 보존')
assert(working.legacyTransfer?.sourceDate === '2026-11-20' && !working.shippedAt && !working.returnedAt, '시트 기록일과 실제 발송일 분리')
assert(!canReceiveColorSample(working, '중국') && !colorSampleReadyForNextRound(working), '시트 기록일만으로 수령하거나 다음 차수를 등록하지 않음')
assert(normalizeColorSampleRounds([{ ...legacyColor, round: 1 }, { ...legacyColor, url: 'file' }, { ...legacyColor, originCountry: '한국' }]).length === 0, '유효한 이관 컬러만 파일 없이 포함')
assert(normalizeColorSampleRounds([{ ...legacyColor, legacyTransfer: { ...legacyColor.legacyTransfer, sourceDate: '2026-02-30' } }])[0]?.legacyTransfer?.sourceDate === undefined, '유효하지 않은 시트 날짜는 보존하지 않음')
const [arrived] = normalizeColorSampleRounds([{ ...legacyColor, legacyTransfer: { ...legacyColor.legacyTransfer, state: 'received' } }])
assert(arrived && isColorSampleReceived(arrived) && !arrived.receivedAt && !arrived.passed, '입고·판정 전에는 수령일과 합격을 만들지 않음')
assert(colorSampleReadyForNextRound(arrived) && !canReceiveColorSample(arrived, '중국'), '이미 입고된 기록은 중복 수령 없이 후속 지시서 등록 가능')
const [complete] = normalizeColorSampleRounds([{ ...arrived, passed: true }])
assert(complete && isColorSampleReceived(complete) && complete.passed, '완료는 시트의 별도 판정값을 사용')
assert(setColorSampleDone({}, complete.id, 'c1', true)[complete.id]?.[0] === 'c1', '완료한 컬러는 실제 컬러 ID에 남김')
const importedDone = { [complete.id]: ['c1'] }
const cleared = setColorSampleDone(importedDone, complete.id, 'c1', false)
assert(Object.hasOwn(cleared, complete.id) && cleared[complete.id]?.length === 0, '이관 회차의 마지막 완료 해제를 빈 배열로 저장')
const reloadedDone = normalizeColorSampleDone(JSON.parse(JSON.stringify(cleared)))
assert(Object.hasOwn(reloadedDone, complete.id) && reloadedDone[complete.id]?.length === 0, '재조회 후에도 이관 초기 완료값을 복원하지 않음')
const otherDone = setColorSampleDone(reloadedDone, received[0]!.id, 'other', true)
assert(Object.hasOwn(otherDone, complete.id) && otherDone[received[0]!.id]?.[0] === 'other', '다른 실제 회차를 변경해도 기존 해제 배열 보존')
assert(Object.hasOwn(normalizeColorSampleDone({ [received[0]!.id]: [] }), received[0]!.id), '실제 회차의 명시적 해제 목록도 보존')
assert(!Object.hasOwn(normalizeColorSampleDone({ [complete.id]: [' '] }), complete.id), '손상된 배열을 명시적 전체 해제로 취급하지 않음')
assert(complete.passed && complete.legacyTransfer?.state === 'received' && importedDone[complete.id]?.length === 1, '시트 원본과 이전 입력 보존')
const registeredColors = [color({ id: 'c1', name: '네이비' }), color({ id: 'c2', name: '아이보리' })]
assert(!isColorSampleComplete(again[1]!, registeredColors, ['c1', 'c2']), '모든 색을 이어받아도 새 회차 수령 전에는 SAMPLE 미완료')
assert(!isColorSampleComplete(received[0]!, registeredColors, ['c1']), '미검수 색이 있으면 수령 후에도 SAMPLE 미완료')
assert(isColorSampleComplete(received[0]!, registeredColors, ['c1', 'c2']), '수령 후 모든 등록 색을 검수하면 SAMPLE 완료')
assert(!isColorSampleComplete(complete, registeredColors, ['c1']), '시트 완료를 받은 뒤 추가된 색을 완료로 추정하지 않음')
assert(!isColorSampleComplete(complete, registeredColors, cleared[complete.id]), '명시적 해제는 시트의 완료 플래그로 덮어쓰지 않음')
assert(isColorSampleComplete(complete, []), '컬러가 없으면 승인된 시트 완료 상태 표시')
assert(!isColorSampleComplete(arrived, []) && !isColorSampleComplete(received[0]!, []), '색 없는 입고·실수령만으로 완료를 추정하지 않음')
const dispatched = { ...working, returnedAt: '2026-11-25T01:00:00Z' }
assert(canReceiveColorSample(dispatched, '중국'), '실제 발송 뒤 기획안 수령 버튼을 사용')
const [receivedLegacy] = receiveColorSample([dispatched], dispatched.id, '중국', '2026-11-26T01:00:00Z')
assert(receivedLegacy?.receivedAt === '2026-11-26T01:00:00Z' && !receivedLegacy.passed && receivedLegacy.legacyTransfer?.state === 'working', '실제 수령일을 저장하고 이관 이력 자체는 보존')
const withLegacyAndFile = resolveColorSampleRounds({ specs: { colorSampleRounds: [arrived] }, colors: [withFile] })
assert(withLegacyAndFile.map(round => round.round).join() === '0,1' && withLegacyAndFile[1]?.url === withFile.sampleWorkOrderUrl, '이관 기록이 기존 컬러 파일을 가리지 않음')

console.log('draft-flow.verify ok')
