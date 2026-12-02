/**
 * 창고 연습 운영 우선순위·가져오기·이동 검증.
 * 실행: npm run verify:warehouse-stock
 */
import { normalizeStyleNo } from '@/lib/import/transform'
import { popularProductAvailability, popularProductEntries, popularProductLocations, type PopularProductPosition } from './popular-products'
import { missingStyleWarehouseProducts, type MissingStyleWarehousePosition } from './missing-style-products'
import { indexRoomListLocations, indexRoomListStyleNumbers, roomListLocationCodes } from '@/features/logistics/room-list-locations'
import { roomListBulkPacking } from '@/features/logistics/room-list-paste'
import type { StyleRef, WarehouseStockPosition } from '@/lib/types'
import { linkFixedLocationStyles } from './fixed-location-styles'
import { finalizeWarehouseFinderResults, normalizeWarehouseFinderQuery, toWarehouseFinderCard } from './finder'
import {
  assignWarehouseUsageRanks,
  compareWarehouseUsageOrder,
  createLatestReceivedStockLookup,
  formatWarehouseLocation,
  formatWarehouseReceivedOn,
  LAST_PRIORITY_DATE,
  parseWarehouseLocation,
  parseWarehouseQuantity,
  parseWarehouseReceivedOn,
  parseWarehouseUploadRows,
  planWarehouseBoxMove,
  prepareWarehouseImportRows,
  SECOND_PRIORITY_DATE,
  summarizeWarehouseImport,
  summarizeWarehouseStockByStyle,
  resolveLatestReceivedStockByStyle,
  toWarehouseImportRpcRows,
  warehouseInventoryTemplateSheets,
  warehousePositionQty,
} from './stock'
import {
  buildWarehouseSheetSyncFixture,
  prepareWarehouseSheetSyncRows,
  summarizeWarehouseSheetSync,
  toWarehouseSnapshotRpcRows,
  validateWarehouseSheetSyncPayload,
} from './sheet-sync'
import {
  isWarehouseNoStockMarker,
  prepareWarehouseSheetSyncRows as prepareEdgeWarehouseSheetSyncRows,
  toWarehouseSnapshotRpcRows as toEdgeWarehouseSnapshotRpcRows,
  validateWarehouseSheetSyncPayload as validateEdgeWarehouseSheetSyncPayload,
} from '../../../supabase/functions/_shared/warehouse-sheet-sync'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

const loc = parseWarehouseLocation('  4-4-17// ')
assert(loc.locationCode === '4-4-17', '위치 끝 //는 코드에서 분리해야 한다')
assert(loc.isFinalLocation, '// 위치는 마지막 위치로 표시해야 한다')
assert(
  parseWarehouseLocation('2-8-3').isFinalLocation === false,
  '일반 위치는 마지막이 아니다',
)
assert(
  formatWarehouseLocation(loc) === '4-4-17//',
  '마지막 위치는 회사 표기 //로 보여준다',
)
assert(
  formatWarehouseLocation({ locationCode: '2-8-3', isFinalLocation: false }) ===
    '2-8-3',
  '일반 위치는 자리번호만 보여준다',
)

const forced = parseWarehouseReceivedOn('000000')
assert(forced.isForcedPriority, '000000은 강제 우선이다')
assert(forced.usagePriority === 'first', '000000은 최우선이다')
assert(forced.receivedOn === null, '000000은 입고일이 아니다')
assert(forced.dateValid, '000000은 검수 대상이 아니다')

const second = parseWarehouseReceivedOn(SECOND_PRIORITY_DATE)
assert(second.usagePriority === 'second', '000001은 차순위다')
assert(second.dateValid, '000001은 검수 대상이 아니다')
assert(second.receivedOn === null, '000001은 입고일이 아니다')

const lastPriority = parseWarehouseReceivedOn(LAST_PRIORITY_DATE)
assert(lastPriority.usagePriority === 'last', '999999는 마지막이다')
assert(lastPriority.dateValid, '999999는 검수 대상이 아니다')
assert(lastPriority.receivedOn === null, '999999는 입고일이 아니다')

assert(parseWarehouseQuantity('', { min: 1 }).value === null, '빈 입수는 미확인')
assert(parseWarehouseQuantity('20', { min: 1 }).value === 20, '입수를 숫자로 읽는다')
assert(parseWarehouseQuantity('0', { min: 1 }).value === null, '0 입수는 미확인')

const dated = parseWarehouseReceivedOn('250817')
assert(dated.receivedOn === '2025-08-17', 'YYMMDD를 입고일로 바꿔야 한다')
assert(dated.isForcedPriority === false, '일반 입고일은 우선이 아니다')

const iso = parseWarehouseReceivedOn('2026-01-03 00:00')
assert(iso.receivedOn === '2026-01-03', '엑셀 날짜 문자열도 받아야 한다')

const invalid = parseWarehouseReceivedOn('265028')
assert(invalid.dateValid === false, '잘못된 날짜는 검수 대상이다')
assert(invalid.receivedOn === null, '잘못된 날짜는 입고일을 비운다')

assert(
  formatWarehouseReceivedOn(forced) === '000000',
  '강제우선 행의 입고일은 엑셀 원본 000000을 그대로 보여준다',
)
assert(
  formatWarehouseReceivedOn({
    receivedOn: '2026-08-27',
    receivedOnRaw: '260827',
  }) === '26.08.27',
  '정상 입고일은 YY.MM.DD로 보여준다',
)
assert(
  formatWarehouseReceivedOn({ receivedOn: null, receivedOnRaw: '' }) === '—',
  '입고일 값이 없으면 —로 보여준다',
)

const styles: StyleRef[] = [
  { styleId: 's-m100', styleNo: 'M100', name: '검정 티셔츠' },
  { styleId: 's-m0487', styleNo: 'M0487', name: '슬림백 블랙' },
]
const parsed = parseWarehouseUploadRows([
  {
    name: '상품업로드',
    rows: [
      [
        'm번호',
        '제품명 [Connected]',
        '창고 관리 번호',
        '입고일',
        '박스당 갯수',
        '박스 수',
        '비고',
      ],
      ['m100', '검정 티셔츠', 'A-01', '000000', '20', '2', ''],
      ['M100', '검정 티셔츠', 'A-02', '250101', '20', '3', ''],
      ['M100', '검정 티셔츠', 'A-03//', '241201', '20', '1', ''],
      ['M0487', '슬림백 블랙', '2-8-3', '250817', '20', '4', ''],
      ['M0487', '슬림백 블랙', '4-3-15//', '250825', '20', '3', ''],
      ['M9999', '없는 상품', 'X', '265028', '10', '1', ''],
      ['M0487', '슬림백 블랙', '2-8-3', '250817', '20', '4', ''],
    ],
  },
])
assert(parsed.length === 7, '데이터 행을 모두 읽어야 한다')
assert(
  parsed[0]?.normalizedStyleNo === 'M100',
  'M번호는 대문자로 정규화해야 한다',
)
assert(parsed[0]?.normalizedStyleNo === normalizeStyleNo('m100'), '정규화 규칙을 공유한다')

const prepared = prepareWarehouseImportRows(parsed, styles)
const summary = summarizeWarehouseImport(prepared)
assert(summary.total === 7, '3,459행과 같은 방식으로 전체 건수를 센다')
assert(summary.missingStyle === 1, '미연결 상품을 검수한다')
assert(summary.dateReview === 1, '잘못된 날짜를 검수한다')
assert(summary.duplicateSuspect === 2, '완전 중복은 삭제하지 않고 표시한다')
assert(
  prepared.filter((row) => row.sourceRowNumber === 8).length === 1,
  '원본 행번호를 보존해야 한다',
)
assert(
  toWarehouseImportRpcRows(prepared, 'box_storage').every(
    (row) => row.zone === 'box_storage',
  ),
  '박스창고 업로드 행은 박스 존으로 보낸다',
)
assert(
  toWarehouseImportRpcRows(prepared, 'picking').every(
    (row) => row.zone === 'picking',
  ),
  '출고창고 업로드 행은 피킹 존으로 보낸다',
)

const emptyLocation = prepareWarehouseImportRows(
  parseWarehouseUploadRows([
    {
      name: '상품업로드',
      rows: [
        ['m번호', '제품명', '창고 관리 번호', '입고일', '박스당 갯수', '박스 수'],
        ['M100', '검정 티셔츠', '', '000000', '20', '1'],
      ],
    },
  ]),
  styles,
)
assert(
  emptyLocation[0]?.reviewFlags.includes('special_location'),
  '빈 자리는 특수 위치로 검수한다',
)

const nameFallbackStyles: StyleRef[] = [
  { styleId: 's-m1360', styleNo: 'M1360', name: '기어 업 다크그레이 M' },
  { styleId: 's-dup-1', styleNo: 'M2001', name: '중복 이름' },
  { styleId: 's-dup-2', styleNo: 'M2002', name: '중복 이름' },
]
const nameFallback = prepareWarehouseImportRows(
  parseWarehouseUploadRows([
    {
      name: '상품업로드',
      rows: [
        ['m번호', '제품명', '창고 관리 번호', '입고일', '박스당 갯수', '박스 수'],
        ['', '기어 업 다크그레이 M', '*1-112', '000000', '100', '1'],
        ['', '중복 이름', 'B-01', '000000', '10', '1'],
        ['M9999', '기어 업 다크그레이 M', 'C-01', '000000', '10', '1'],
        ['', '없는 이름', 'D-01', '000000', '10', '1'],
      ],
    },
  ]),
  nameFallbackStyles,
)
assert(nameFallback[0]?.styleId === 's-m1360', '빈 M번호는 공식명 단일 일치로 연결한다')
assert(nameFallback[0]?.normalizedStyleNo === 'M1360', '이름 연결 시 확정 M번호를 채운다')
assert(nameFallback[0]?.sourceStyleNo === '', '원본 빈 M번호는 그대로 둔다')
assert(
  nameFallback[0]?.reviewFlags.includes('missing_style') === false,
  '이름 단일 일치 행은 미연결이 아니다',
)
assert(nameFallback[1]?.styleId === null, '같은 이름이 둘이면 추정하지 않는다')
assert(
  nameFallback[1]?.reviewFlags.includes('missing_style'),
  '중복 이름은 미연결로 남긴다',
)
assert(nameFallback[2]?.styleId === null, '잘못된 M번호는 이름으로 우회하지 않는다')
assert(
  nameFallback[2]?.sourceStyleNo === 'M9999',
  '잘못된 M번호의 원본 값은 유지한다',
)
assert(
  nameFallback[2]?.normalizedStyleNo === 'M9999',
  '잘못된 M번호는 이름 정규화로 바꾸지 않는다',
)
assert(nameFallback[3]?.styleId === null, '일치 없는 이름은 미연결이다')

const fixedSheetRows = [
  { sheetRow: 3, productName: `  ${'기어 업 다크그레이 M'.normalize('NFD')}  `, location: '02-01_A1' },
  { sheetRow: 4, productName: '기어 업 다크그레이 L', location: '02-01_A2' },
  { sheetRow: 5, productName: '중복 이름', location: '02-01_A3' },
  { sheetRow: 6, productName: '슬림백 블랙', location: '02-01_A4' },
]
const linkedFixedRows = linkFixedLocationStyles(fixedSheetRows, [...styles, ...nameFallbackStyles])
assert(linkedFixedRows[0].styleId === 's-m1360' && linkedFixedRows[0].styleNo === 'M1360', '고정 자리 전체 상품명이 일치하는 SKU의 M번호를 연결한다')
assert(
  linkedFixedRows[0].productName === fixedSheetRows[0].productName &&
  linkedFixedRows[0].location === fixedSheetRows[0].location && linkedFixedRows[0].sheetRow === 3,
  '연결 후에도 고정 자리 시트의 상품명·자리·행 번호를 보존한다',
)
assert(!linkedFixedRows[1].styleNo, '사이즈가 다른 SKU의 M번호를 연결하지 않는다')
assert(linkedFixedRows[2].ambiguousStyle && !linkedFixedRows[2].styleNo, '같은 이름의 SKU가 여러 개면 고정 자리 M번호를 비운다')
const oldFixedRow = { ...fixedSheetRows[0], styleId: 'old-sku', styleNo: 'M9999' }
assert(linkFixedLocationStyles([oldFixedRow], nameFallbackStyles)[0].styleNo === 'M1360', '저장된 고정 자리 행에 번호가 있어도 현재 상품 원본을 조회한다')
assert(!linkFixedLocationStyles([oldFixedRow], [])[0].styleNo, '상품을 조회할 수 없으면 저장된 행의 예전 M번호를 표시하지 않는다')

const roomStock = [
  { styleName: '중복 이름', styleId: 's-dup-1', styleNo: 'M2001' },
  { styleName: '슬림백 블랙', styleId: 's-m0487', styleNo: 'M0487' },
]
const roomNumbers = indexRoomListStyleNumbers(linkedFixedRows, roomStock)
assert(roomNumbers.get('기어 업 다크그레이 M') === 'M1360', '활성 재고가 없는 고정 자리도 방별리스트에 M번호를 표시한다')
assert(roomListLocationCodes(linkedFixedRows, new Map()).get('기어 업 다크그레이 M')?.[0] === '02-01_A1', '방별리스트에 원래 고정 자리를 표시한다')
assert(roomNumbers.get('슬림백 블랙') === 'M0487', '두 출처가 같은 SKU를 가리키면 M번호 하나를 표시한다')
assert(!roomNumbers.has('중복 이름'), '상품명이 모호하면 활성 재고의 번호도 고정 자리와 함께 표시하지 않는다')
assert(indexRoomListStyleNumbers(fixedSheetRows, roomStock).get('슬림백 블랙') === 'M0487', '구버전 고정 자리 행과 기존 재고의 M번호를 읽는다')
assert(!indexRoomListStyleNumbers(linkedFixedRows, [
  { styleName: '슬림백 블랙', styleId: 's-other-brand', styleNo: 'M0487' },
]).has('슬림백 블랙'), '이름과 M번호가 같아도 두 출처의 SKU가 다르면 표시하지 않는다')

const roomStockPosition: WarehouseStockPosition = {
  id: 'old-position', brandId: 'brand', setId: 'set', warehouseId: 'warehouse',
  locationId: 'room-location', locationCode: '2-1-1', zone: 'box_storage',
  styleId: 's-m0487', styleNo: 'M0487', styleName: '슬림백 블랙',
  sourceStyleNo: 'M0487', sourceProductName: '슬림백 블랙',
  receivedOn: '2026-10-01', receivedOnRaw: '2026-10-01', isForcedPriority: false,
  isFinalLocation: false, usagePriority: 'fifo', quantityStatus: 'known',
  unitsPerBox: 200, remainingBoxes: 1, unitsPerBoxRaw: '200', remainingBoxesRaw: '1',
  openedUnits: 0, reviewFlags: [], sourceRowNumber: 1, note: '', externalRowId: null, boxQr: null,
  usageRank: 1, createdAt: '2026-11-01T00:00:00Z', updatedAt: '2026-11-01T00:00:00Z',
}
const roomLocationIndex = indexRoomListLocations([
  roomStockPosition,
  { ...roomStockPosition, id: 'recent-position', receivedOn: '2026-10-02', unitsPerBox: 100 },
  { ...roomStockPosition, id: 'empty-position', receivedOn: '2026-10-03', remainingBoxes: 0 },
])
assert(roomLocationIndex.locations.get('슬림백 블랙')?.[0]?.id === 'old-position', '일반 피킹은 기존 위치 우선순위를 사용한다')
const sameDateLocations = indexRoomListLocations([
  { ...roomStockPosition, boxQr: '1' },
  { ...roomStockPosition, locationCode: '9-1-1', zone: 'picking', boxQr: '2' },
  { ...roomStockPosition, locationCode: '2-1-2', receivedOn: '2026-09-30', receivedOnRaw: '260930', boxQr: '3' },
])
assert(
  roomListLocationCodes([], sameDateLocations.locations).get('슬림백 블랙')?.join(',') === '2-1-2,9-1-1,2-1-1',
  '방별리스트는 오래된 입고를 먼저 표시하고 입고일이 같으면 출고창고 자리를 먼저 표시한다',
)
const productM0139 = '스웨이드 셔링 미니플랩백팩 베이지'
const boxM0139 = {
  ...roomStockPosition, styleId: 's-m0139', styleNo: 'M0139', styleName: productM0139,
  locationCode: '#-7-1', receivedOn: '2024-12-03', receivedOnRaw: '241203', unitsPerBox: 30, remainingBoxes: 8,
}
const pickingM0139 = {
  ...boxM0139, locationCode: '3-2-4_C1', zone: 'picking' as const, remainingBoxes: 1,
}
const fixedM0139 = [{ sheetRow: 4696, productName: productM0139, location: '#-7-1' }]
assert(
  roomListLocationCodes(fixedM0139, indexRoomListLocations([boxM0139, pickingM0139]).locations)
    .get(productM0139)?.join(',') === '3-2-4_C1,#-7-1',
  'M0139은 박스창고 고정 자리가 등록되어도 같은 날 입고한 출고창고 자리를 먼저 표시한다',
)
assert(
  roomListLocationCodes(fixedM0139, indexRoomListLocations([
    boxM0139, { ...pickingM0139, receivedOn: '2024-12-04', receivedOnRaw: '241204' },
  ]).locations).get(productM0139)?.join(',') === '#-7-1,3-2-4_C1',
  '출고창고 입고일이 다르면 박스창고 고정 자리 순서를 유지한다',
)
const latestBoxSize = roomLocationIndex.latestPositions.get('슬림백 블랙')?.unitsPerBox ?? null
assert(latestBoxSize === 100, '같은 자리에 재고 행이 여러 개면 가장 최근의 남은 재고에서 입수를 읽는다')
assert(roomListBulkPacking('80', latestBoxSize) === '낱개 80개', '100개입 상품 80개는 대량출고다')
assert(roomListBulkPacking('70', 100) === '낱개 70개', '박스 입수의 70%부터 대량출고다')
assert(roomListBulkPacking('69.9999999999999999', 100) === undefined, '70% 미만의 소수 수량은 일반 피킹이다')
assert(roomListBulkPacking('55', 40) === '1박스 + 낱개 15개', '대량출고 목록에 박스와 낱개 수량을 함께 표시한다')
assert(roomListBulkPacking('80', null) === undefined, '박스 입수가 없으면 일반 피킹이다')

const ranked = assignWarehouseUsageRanks(
  prepared.map((row, index) => ({
    id: String(index),
    styleNo: row.normalizedStyleNo,
    isFinalLocation: row.isFinalLocation,
    isForcedPriority: row.isForcedPriority,
    receivedOn: row.receivedOn,
    sourceRowNumber: row.sourceRowNumber,
    remainingBoxes: row.remainingBoxes,
    openedUnits: 0,
  })),
)
const m100 = ranked
  .filter((row) => row.styleNo === 'M100')
  .sort((left, right) => (left.usageRank ?? 99) - (right.usageRank ?? 99))
assert(m100[0]?.isForcedPriority, '000000 일반 위치가 먼저다')
assert(
  m100[1]?.receivedOn === '2025-01-01',
  '다음으로 일반 위치 입고일 오름차순이다',
)
assert(m100[2]?.isFinalLocation, '// 위치는 항상 마지막이다')

assert(
  compareWarehouseUsageOrder(
    {
      isFinalLocation: true,
      isForcedPriority: false,
      receivedOn: '2024-01-01',
      sourceRowNumber: 1,
    },
    {
      isFinalLocation: false,
      isForcedPriority: false,
      receivedOn: '2026-08-01',
      sourceRowNumber: 2,
    },
  ) > 0,
  '오래된 // 위치도 일반 위치보다 뒤다',
)

const split = planWarehouseBoxMove({ remainingBoxes: 5, moveBoxes: 2 })
assert(split.splitsRow, '일부 박스 이동은 행을 나눈다')
assert(split.sourceRemaining === 3, '출발 자리 잔여를 유지한다')
assert(split.movedBoxes === 2, '옮긴 박스 수를 기록한다')

let blocked = false
try {
  planWarehouseBoxMove({ remainingBoxes: 1, moveBoxes: 2 })
} catch {
  blocked = true
}
assert(blocked, '남은 박스보다 많이 옮기면 막는다')

assert(
  warehousePositionQty({
    remainingBoxes: 2,
    unitsPerBox: 20,
    openedUnits: 3,
  }) === 43,
  '총수량은 박스 잔여와 개봉 낱개를 합친다',
)

const templateParsed = parseWarehouseUploadRows(
  warehouseInventoryTemplateSheets(),
)
assert(templateParsed.length === 3, '양식 예시 3행을 읽어야 한다')
assert(templateParsed[0]?.isForcedPriority, '양식 첫 예시는 강제우선')
assert(
  templateParsed[1]?.receivedOn === '2025-01-01',
  '양식 둘째 예시는 YYMMDD 입고일',
)
assert(templateParsed[2]?.isFinalLocation, '양식 셋째 예시는 마지막 위치')

const stockByStyle = summarizeWarehouseStockByStyle([
  {
    styleNo: 'm100',
    locationCode: 'A-01',
    isFinalLocation: false,
    isForcedPriority: true,
    receivedOn: null,
    sourceRowNumber: 1,
    remainingBoxes: 2,
    openedUnits: 0,
    unitsPerBox: 20,
    zone: 'box_storage',
  },
  {
    styleNo: 'M100',
    locationCode: 'A-02',
    isFinalLocation: false,
    isForcedPriority: false,
    receivedOn: '2025-01-01',
    sourceRowNumber: 2,
    remainingBoxes: 3,
    openedUnits: 0,
    unitsPerBox: 20,
    zone: 'box_storage',
  },
  {
    styleNo: 'M100',
    locationCode: 'A-03',
    isFinalLocation: true,
    isForcedPriority: false,
    receivedOn: '2024-12-01',
    sourceRowNumber: 3,
    remainingBoxes: 1,
    openedUnits: 0,
    unitsPerBox: 20,
    zone: 'box_storage',
  },
  {
    styleNo: 'M200',
    locationCode: 'B-01',
    isFinalLocation: false,
    isForcedPriority: false,
    receivedOn: '2024-01-01',
    sourceRowNumber: 4,
    remainingBoxes: 0,
    openedUnits: 0,
    unitsPerBox: 20,
    zone: 'box_storage',
  },
  {
    styleNo: 'M300',
    locationCode: '2-8-3',
    isFinalLocation: false,
    isForcedPriority: false,
    receivedOn: '2025-08-17',
    sourceRowNumber: 5,
    remainingBoxes: 4,
    openedUnits: 0,
    unitsPerBox: 20,
    zone: 'box_storage',
  },
  {
    styleNo: 'M300',
    locationCode: '2-8-3',
    isFinalLocation: false,
    isForcedPriority: false,
    receivedOn: '2025-08-17',
    sourceRowNumber: 6,
    remainingBoxes: 4,
    openedUnits: 0,
    unitsPerBox: 20,
    zone: 'box_storage',
  },
  {
    styleNo: 'M300',
    locationCode: '4-3-15',
    isFinalLocation: true,
    isForcedPriority: false,
    receivedOn: '2025-08-25',
    sourceRowNumber: 7,
    remainingBoxes: 0,
    openedUnits: 3,
    unitsPerBox: 20,
    zone: 'picking',
  },
  {
    styleNo: 'M400',
    locationCode: '4-3-9',
    isFinalLocation: true,
    isForcedPriority: false,
    receivedOn: '2023-01-01',
    sourceRowNumber: 8,
    remainingBoxes: 1,
    openedUnits: 0,
    unitsPerBox: 10,
    zone: 'box_storage',
  },
  {
    styleNo: 'M400',
    locationCode: '1-1-1',
    isFinalLocation: false,
    isForcedPriority: false,
    receivedOn: '2026-08-01',
    sourceRowNumber: 9,
    remainingBoxes: 1,
    openedUnits: 0,
    unitsPerBox: 10,
    zone: 'picking',
  },
])
const m100Stock = stockByStyle.get('M100')
assert(m100Stock?.boxLocation === 'A-01', '강제우선 자리가 박스창고 칸이다')
assert(m100Stock?.pickingLocation === null, '출고지 재고가 없으면 자리를 비운다')
assert(m100Stock?.boxQty === 120, '박스 자리 수량을 모두 합친다')
assert(m100Stock?.pickingQty === 0, '출고지 행이 없으면 0이다')
assert(m100Stock?.totalQty === 120, '총재고는 존 합계다')
const m200Stock = stockByStyle.get('M200')
assert(m200Stock?.boxLocation === null, '0재고 상품은 박스 자리를 비운다')
assert(m200Stock?.pickingLocation === null, '0재고 상품은 출고지 자리를 비운다')
assert(m200Stock?.totalQty === 0, '0재고 상품의 합은 0이다')
const m300Stock = stockByStyle.get('M300')
assert(m300Stock?.boxLocation === '2-8-3', '박스창고 출고 순서 1번을 고른다')
assert(
  m300Stock?.pickingLocation === '4-3-15//',
  '출고지 개봉 낱개가 있으면 픽업 자리를 표시한다',
)
assert(m300Stock?.boxQty === 160, '중복 박스 행을 각각 합친다')
assert(m300Stock?.pickingQty === 3, '출고지 개봉 낱개를 따로 센다')
assert(m300Stock?.totalQty === 163, '총재고는 박스+출고지다')
const m400Stock = stockByStyle.get('M400')
assert(m400Stock?.boxLocation === '4-3-9//', '박스창고 마지막 위치를 //로 표시한다')
assert(
  m400Stock?.pickingLocation === '1-1-1',
  '출고지 자리는 박스창고와 따로 고른다',
)
assert(m400Stock?.boxQty === 10, '박스재고만 박스 존을 센다')
assert(m400Stock?.pickingQty === 10, '출고지재고만 피킹 존을 센다')
assert(m400Stock?.totalQty === 20, '혼합 존 총재고를 맞춘다')
assert(
  stockByStyle.has('M999') === false,
  '자리 없는 상품은 집계 맵에 넣지 않는다',
)

const latestM100 = resolveLatestReceivedStockByStyle(
  [
    {
      styleNo: 'M100',
      locationCode: 'A-01',
      isFinalLocation: false,
      receivedOn: '2025-01-01',
      remainingBoxes: 2,
    },
    {
      styleNo: 'M100',
      locationCode: 'A-02',
      isFinalLocation: false,
      receivedOn: '2025-08-01',
      remainingBoxes: 3,
    },
    {
      styleNo: 'M100',
      locationCode: 'A-03',
      isFinalLocation: false,
      receivedOn: '2025-08-01',
      remainingBoxes: 1,
    },
    {
      styleNo: 'M100',
      locationCode: 'B-01',
      isFinalLocation: false,
      receivedOn: '2024-12-01',
      remainingBoxes: 9,
    },
  ],
  'm100',
)
assert(latestM100.found, '최신 입고일 자리가 있어야 한다')
assert(latestM100.receivedOn === '2025-08-01', '가장 늦은 입고일을 고른다')
assert(
  latestM100.locationLabel === 'A-02, A-03',
  '같은 최신 입고일 자리를 모두 표기한다',
)
assert(latestM100.totalBoxes === 4, '최신 입고일 자리 박스만 합친다')

const latestSameSlot = resolveLatestReceivedStockByStyle(
  [
    {
      styleNo: 'M200',
      locationCode: '6-1-10',
      isFinalLocation: false,
      receivedOn: '2025-01-01',
      remainingBoxes: 5,
    },
    {
      styleNo: 'M200',
      locationCode: '6-1-10',
      isFinalLocation: true,
      receivedOn: '2025-08-01',
      remainingBoxes: 4,
    },
  ],
  'M200',
)
assert(
  latestSameSlot.locationLabel === '6-1-10',
  '6-1-10 과 6-1-10// 는 같은 자리로 본다',
)
assert(
  latestSameSlot.receivedOn === '2025-08-01',
  '같은 자리의 최신 입고일을 쓴다',
)
assert(
  latestSameSlot.totalBoxes === 9,
  '같은 자리 박스는 // 표시와 관계없이 합친다',
)

const latestMissing = resolveLatestReceivedStockByStyle([], 'M999')
assert(!latestMissing.found, '재고 없으면 found=false')

const latestByStyle = createLatestReceivedStockLookup([
  { styleNo: ' m700_a ', locationCode: '3-2-1//', receivedOn: '2026-02-01', remainingBoxes: 3 },
  { styleNo: 'M700/A', locationCode: '3-2-1', receivedOn: '2026-03-01', remainingBoxes: 4 },
  { styleNo: 'M700-A', locationCode: '3-2-2', receivedOn: '2026-03-01', remainingBoxes: null },
  { styleNo: 'M700-A', locationCode: '3-2-3', receivedOn: null, remainingBoxes: 99 },
  { styleNo: 'M700-B', locationCode: '3-2-4', receivedOn: '2026-03-02', remainingBoxes: 8 },
  { styleNo: 'M701', locationCode: '4-1-1', receivedOn: '2026-03-03', remainingBoxes: 0 },
], ['M700-A', 'm700/a', 'M701', 'M999', ' '])
assert(latestByStyle('M700--A').locationLabel === '3-2-1, 3-2-2', '보조 구분자 표기와 // 자리를 같은 SKU·위치로 묶는다')
assert(latestByStyle('M700-A').totalBoxes === 7, '같은 자리의 이전 재고를 합치고 날짜 미확인 또는 다른 SKU를 제외한다')
assert(latestByStyle('M701').found && latestByStyle('M701').totalBoxes === 0, '수량 0인 위치는 계속 표시한다')
assert(!latestByStyle('M700-B').found && !latestByStyle('M999').found, '조회 대상 밖 또는 없는 SKU는 찾지 못한 상태로 유지한다')
assert(latestByStyle(' -- ').styleNo === '--' && !latestByStyle(' -- ').found, '빈 정규화 키는 원래 표시용 표기를 유지한다')

const unknownQtyStock = summarizeWarehouseStockByStyle([
  {
    styleNo: 'M500',
    locationCode: 'Z-01',
    isFinalLocation: false,
    isForcedPriority: false,
    receivedOn: '2026-01-01',
    sourceRowNumber: 1,
    remainingBoxes: null,
    openedUnits: 0,
    unitsPerBox: null,
    quantityStatus: 'unknown',
    zone: 'box_storage',
  },
  {
    styleNo: '',
    locationCode: '불량-1',
    isFinalLocation: false,
    isForcedPriority: false,
    receivedOn: null,
    sourceRowNumber: 2,
    remainingBoxes: 1,
    openedUnits: 0,
    unitsPerBox: 10,
    zone: 'box_storage',
  },
])
assert(
  unknownQtyStock.get('M500')?.totalQty === 0,
  '수량 미확인은 총재고에서 뺀다',
)
assert(unknownQtyStock.has('') === false, 'M번호 없는 행은 SKU 합계에 넣지 않는다')

const fixture = buildWarehouseSheetSyncFixture(2028)
assert(fixture.rows.length === 2028, '2,028행 fixture를 만든다')
const qrInput = [
  { ...fixture.rows[0], boxQr: ' 001234 ' },
  fixture.rows[1],
]
const qrPayload = validateWarehouseSheetSyncPayload(qrInput)
const markerCases = validateEdgeWarehouseSheetSyncPayload([
  { externalRowId: 'marker', locationRaw: ' 0-0-0 ', receivedOnRaw: '991231' },
  { externalRowId: 'qty', locationRaw: '0-0-0', remainingBoxesRaw: '0' },
  { externalRowId: 'qr', locationRaw: '0-0-0', boxQr: 'LIVE-QR' },
  { externalRowId: 'actual', locationRaw: '2-1-1' },
]).rows
assert(markerCases.filter(isWarehouseNoStockMarker).map((row) => row.externalRowId).join(',') === 'marker',
  'only the exact 0-0-0 location with both box count and QR blank is filtered')
const edgeQrPayload = validateEdgeWarehouseSheetSyncPayload(qrInput)
assert(qrPayload.issues.length === 0 && edgeQrPayload.issues.length === 0, 'QR 유무와 관계없이 동기화할 수 있다')
const qrRows = toWarehouseSnapshotRpcRows(prepareWarehouseSheetSyncRows(qrPayload.rows, styles, []))
const edgeQrRows = toEdgeWarehouseSnapshotRpcRows(prepareEdgeWarehouseSheetSyncRows(edgeQrPayload.rows, styles, []))
assert(qrRows[0].box_qr === '001234' && edgeQrRows[0].box_qr === '001234', 'S열 QR의 앞자리 0을 RPC까지 보존한다')
assert(qrRows[1].box_qr === '' && edgeQrRows[1].box_qr === '', 'S열이 없는 기존 요청도 보존한다')
const duplicateQrCases = validateEdgeWarehouseSheetSyncPayload([
  { ...fixture.rows[0], externalRowId: 'distinct-a', locationRaw: '2-1-1', boxQr: 'BOX-A' },
  { ...fixture.rows[0], externalRowId: 'distinct-b', locationRaw: '2-1-1', boxQr: 'BOX-B' },
  { ...fixture.rows[0], externalRowId: 'repeat-a', locationRaw: '2-1-2', boxQr: ' BOX-C ' },
  { ...fixture.rows[0], externalRowId: 'repeat-b', locationRaw: '2-1-3', boxQr: 'box-c' },
  { ...fixture.rows[0], externalRowId: 'mixed-known', locationRaw: '2-1-4', boxQr: 'BOX-D' },
  { ...fixture.rows[0], externalRowId: 'mixed-blank', locationRaw: '2-1-4' },
  { ...fixture.rows[0], externalRowId: 'legacy-a', locationRaw: '2-1-5' },
  { ...fixture.rows[0], externalRowId: 'legacy-b', locationRaw: '2-1-5' },
]).rows
const duplicateQrWarnings = prepareEdgeWarehouseSheetSyncRows(duplicateQrCases, styles)
  .filter(row => row.reviewFlags.includes('duplicate_suspect'))
  .map(row => row.externalRowId)
assert(duplicateQrWarnings.join(',') === 'repeat-a,repeat-b,mixed-known,mixed-blank,legacy-a,legacy-b',
  '서로 다른 QR은 통과하고, 동일 QR 반복과 QR이 빈 기존 중복 후보만 검수한다')
const swatchPayload = validateEdgeWarehouseSheetSyncPayload([{
  sourceRowNumber: 2522,
  externalRowId: 'finder-swatch',
  sourceStyleNo: '',
  sourceProductName: '스와치',
  locationRaw: '3-4-4_B2',
  receivedOnRaw: '261113',
  unitsPerBoxRaw: '1',
  remainingBoxesRaw: '1',
  note: '',
  boxQr: '',
}])
assert(swatchPayload.issues.length === 0, 'M번호와 QR 없이 스와치를 동기화할 수 있다')
const [swatch] = prepareEdgeWarehouseSheetSyncRows(swatchPayload.rows, styles, ['3-4-4_B2'])
const [swatchRpcRow] = toEdgeWarehouseSnapshotRpcRows([swatch])
const manualProduct = { ...swatchPayload.rows[0],
  externalRowId: 'at_manual_12345678123440008000000000000001',
  sourceProductName: '캐논 콜라보 토트백',
}
const laterCatalog = [...styles, { styleId: 'later-style', styleNo: 'M9999', name: manualProduct.sourceProductName }]
const [eventReceipt, oldNameMatch] = prepareEdgeWarehouseSheetSyncRows([
  manualProduct, { ...manualProduct, externalRowId: 'existing-catalog-row' },
], laterCatalog, ['3-4-4_B2'])
assert(eventReceipt?.styleId === null && eventReceipt.normalizedStyleNo === '' && eventReceipt.zone === 'picking',
  '직접 입력한 입고는 동명 상품이 있어도 M번호 없이 출고창고 재고로 유지한다')
assert(oldNameMatch?.styleId === 'later-style', '기존 시트 행은 상품명 조회 규칙을 유지한다')
assert(
  swatchRpcRow.external_row_id === 'finder-swatch' && swatchRpcRow.box_qr === '' &&
    swatchRpcRow.style_id === null && swatchRpcRow.source_product_name === '스와치' &&
    swatchRpcRow.location_code === '3-4-4_B2',
  '스와치의 이름, 자리와 AA를 유지하고 M번호와 박스 QR은 비워둔다',
)
const swatchCards = finalizeWarehouseFinderResults(normalizeWarehouseFinderQuery('product', '스와치'), [
  toWarehouseFinderCard({
    ...swatch,
    positionId: 'swatch-position',
    setId: 'active',
    productName: swatch.sourceProductName,
  }),
])
assert(
  swatchCards[0]?.locationDisplay === '3-4-4_B2' && swatchCards[0]?.computedQty === 1,
  'M번호 없이도 품명 검색 결과에서 자리와 수량을 보여준다',
)
const customLocationCodes = ['3-1-1_C1', '3-1-1-C-1', '3-1-1_C2', '임시 자리 7', '3-1-1']
const customLocationRows = customLocationCodes.map((locationRaw, index) => ({ ...fixture.rows[index], locationRaw }))
const customLocations = prepareWarehouseSheetSyncRows(customLocationRows, styles, ['3-1-1_C1', '임시 자리 7'])
assert(customLocations.every((row, index) => row.locationCode === customLocationCodes[index]), '직접 입력한 기호·문자·내부 공백을 시트 분류에서도 그대로 유지한다')
assert(customLocations.map((row) => row.zone).join(',') === 'picking,box_storage,box_storage,picking,box_storage', '등록한 전체 번호만 출고창고이며 비슷한 형식과 같은 렉의 미등록 자리는 박스창고다')
const bothFormats = prepareWarehouseSheetSyncRows(customLocationRows, styles, ['3-1-1_C1', '3-1-1-C-1'])
assert(bothFormats[0].zone === 'picking' && bothFormats[1].zone === 'picking', '두 형식을 각각 등록하면 둘 다 출고창고로 분류한다')
const payloadIssues = validateWarehouseSheetSyncPayload([
  ...fixture.rows,
  { ...fixture.rows[0], sourceRowNumber: 9999 },
])
assert(
  payloadIssues.issues.some((issue) => issue.message.includes('중복')),
  'AA 중복을 막는다',
)
const preparedSheet = prepareWarehouseSheetSyncRows(
  fixture.rows,
  styles,
  fixture.pickingCodes,
)
const sheetSummary = summarizeWarehouseSheetSync(preparedSheet)
assert(sheetSummary.total === 2028, '시트 동기화는 전체 행을 보존한다')
assert(sheetSummary.unlinked >= 1, 'M번호 없는 행을 보존한다')
assert(sheetSummary.quantityUnknown >= 1, '부분 수량을 미확인으로 보존한다')
assert(sheetSummary.second >= 1, '000001을 차순위로 읽는다')
assert(sheetSummary.last >= 1, '999999를 마지막으로 읽는다')
assert(sheetSummary.picking === 1, '등록된 출고 자리만 출고창고로 분류한다')
assert(
  preparedSheet.filter((row) => row.zone === 'box_storage').length === 2027,
  '등록되지 않은 자리는 박스창고다',
)

const popularEntries = popularProductEntries(' M1000\r\n\r\n후드 Black M\nM1000\n M1001 ')
assert(JSON.stringify(popularEntries) === JSON.stringify(['M1000', '후드 Black M', 'M1001']), '인기상품 입력은 빈 줄과 중복만 정리한다')
const popularProducts = [{ name: '후드 Black M', styleNo: 'M1000' }, { name: '후드 Blue L', styleNo: 'M1002' }]
const popularAvailability = popularProductAvailability(['m1000', '후드 Black M', 'M1001', '후드', '후드 Black L'], popularProducts)
assert(JSON.stringify(popularAvailability.map(item => item.available)) === JSON.stringify([true, true, false, false, false]), 'M번호와 전체 상품명만 비교하며 다른 색상·사이즈를 대신 배치로 집계하지 않는다')
assert(popularProductAvailability(['M1000'], []).every(item => !item.available), '전용 자리 재고가 비어 있으면 미배치다')
assert(JSON.stringify(popularProductEntries('M1000\t후드 Black M\r\nM1001\t후드 Blue L')) === JSON.stringify(['M1000','M1001']), '엑셀 M번호·상품명 두 열을 붙여넣으면 M번호로 조회한다')
const popularPositionBase: PopularProductPosition = {
  styleNo: 'M1000', name: '공용 상품명', locationCode: '3-1-1_A1', quantityStatus: 'known',
  unitsPerBox: 10, remainingBoxes: 1, openedUnits: 0, receivedOn: '2026-01-01', receivedOnRaw: '20260101',
  isForcedPriority: false, isFinalLocation: false, usagePriority: 'fifo', sourceRowNumber: 1,
}
const popularPositions = [
  { ...popularPositionBase, locationCode: '(빈 자리)', usagePriority: 'first' as const },
  { ...popularPositionBase, locationCode: '3-1-1_A2', remainingBoxes: 0 },
  { ...popularPositionBase, locationCode: '3-1-1_A3', receivedOn: '2026-03-01' },
  { ...popularPositionBase, locationCode: '3-1-1_A4', usagePriority: 'first' as const, isFinalLocation: true },
  { ...popularPositionBase, locationCode: '3-1-1_A5', usagePriority: 'second' as const },
  { ...popularPositionBase, styleNo: 'M1001', locationCode: '3-1-1_B1' },
]
const popularPositionSnapshot = JSON.stringify(popularPositions)
const locatedPopular = popularProductLocations(['m1000','공용 상품명','없는 상품'], popularPositions)
assert(locatedPopular[0].location === '3-1-1_A5', '재고가 있는 자리 중 기존 사용 우선순위의 첫 번째 위치를 사용한다')
assert(locatedPopular.filter(row => row.entry === '공용 상품명').length === 2, '같은 상품명의 여러 SKU를 각각 표시한다')
assert(locatedPopular.at(-1)?.name === '없는 상품' && !locatedPopular.at(-1)?.matched, '조회되지 않은 원본 입력도 목록에 남긴다')
assert(JSON.stringify(popularPositions) === popularPositionSnapshot, '위치를 정렬해도 원본 재고를 변경하지 않는다')
assert(popularProductLocations(['M1000'], [{ ...popularPositionBase, remainingBoxes: 0 }])[0].location === '', '수량 0인 자리를 현재 위치로 표시하지 않는다')
assert(popularProductLocations(['M1000'], [{ ...popularPositionBase, quantityStatus: 'unknown' }])[0].quantityUnknown, '수량이 미확인이면 위치와 함께 상태를 알린다')

const missingNumberBase: MissingStyleWarehousePosition = {
  id: 'no-number', styleNo: '', sourceStyleNo: '', styleName: '번호 없는 상품',
  locationCode: '3-1-1_A1', zone: 'box_storage', isFinalLocation: false,
  quantityStatus: 'known', unitsPerBox: 10, remainingBoxes: 2, openedUnits: 3,
  receivedOn: '2026-11-19', receivedOnRaw: '20261119',
}
const missingNumberRows: MissingStyleWarehousePosition[] = [
  missingNumberBase,
  { ...missingNumberBase, id: 'second-location', locationCode: '3-1-1_A2' },
  { ...missingNumberBase, id: 'source-number', sourceStyleNo: 'M0010' },
  { ...missingNumberBase, id: 'normalized-number', styleNo: 'M0011' },
  { ...missingNumberBase, id: 'picking', zone: 'picking' },
  { ...missingNumberBase, id: 'depleted', remainingBoxes: 0, openedUnits: 0 },
  { ...missingNumberBase, id: 'opened-only', remainingBoxes: 0, openedUnits: 5 },
  { ...missingNumberBase, id: 'unknown', quantityStatus: 'unknown', unitsPerBox: null },
  { ...missingNumberBase, id: 'placeholder', locationCode: '(빈 자리)' },
  { ...missingNumberBase, id: 'no-location', locationCode: '' },
]
const missingNumberSnapshot = JSON.stringify(missingNumberRows)
const missingNumberProducts = missingStyleWarehouseProducts(missingNumberRows)
assert(JSON.stringify(missingNumberProducts.map(row => row.id)) === JSON.stringify(['no-number', 'second-location', 'opened-only', 'unknown']), 'M번호 없는 박스창고의 남은 재고만 위치별로 보존하고 미확인 수량을 버리지 않는다')
assert(warehousePositionQty(missingNumberProducts[0]) === 23, '총 수량은 잔여 박스 × 박스당 수량 + 개봉 낱개 수량이다')
assert(JSON.stringify(missingNumberRows) === missingNumberSnapshot, 'M번호 없는 상품 조회는 원본 재고를 바꾸지 않는다')

console.log('warehouse-stock verify: ok')
