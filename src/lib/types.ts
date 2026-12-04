export type Brand = {
  id: string
  companyId?: string
  slug: string
  name: string
  nameKo: string
  description: string
  color: string
  styleCount: number
  /** 브랜드 설립/탄생 연도 */
  foundedYear: number
  /** data URL 또는 원격 URL. 없으면 이름 앞 2글자 아바타 */
  logoUrl?: string | null
  styleNumberPrefix?: string | null
  createdAt: string
  updatedAt: string
}

/** 브랜드 생성·수정 시 UI/API 입력 (id·집계 필드는 서버/저장소가 관리) */
export type BrandInput = {
  slug: string
  name: string
  nameKo: string
  description: string
  color: string
  foundedYear: number
  logoUrl?: string | null
  styleNumberPrefix?: string | null
}

/** 브랜드별 내부 상품 카테고리. 카페24 번호와 분리한 계층형 마스터다. */
export type ProductCategory = {
  id: string
  brandId: string
  parentId: string | null
  name: string
  depth: number
  sortOrder: number
  isActive: boolean
  createdAt: string
  updatedAt: string
}

export type ProductCategoryInput = {
  name: string
  parentId?: string | null
  isActive?: boolean
}

/**
 * M번호(SKU)와 최하위 카테고리 연결. M번호마다 대표 1개(sortOrder 0)와
 * 자사몰처럼 여러 칸에 진열하는 추가 분류를 둔다.
 */
export type StyleCategoryLink = {
  styleId: string
  categoryId: string
  isPrimary: boolean
  sortOrder: number
}

/** 사방넷 코드별 카테고리를 연결된 M번호 전체에 적용한 결과 */
export type SabangnetCategoryApplyResult = {
  /** 적용한 사방넷 코드 수 */
  applied: number
  /** 카테고리를 바꾼 M번호 수 */
  styles: number
  /** M번호가 연결되지 않아 건너뛴 코드 수 */
  noStyles: number
  /** DB에 없는 코드 수 */
  missing: number
}

/**
 * 출시 기획 묶음은 기획팀 관점만 본다.
 * 생산·판매·단종은 묶음이 아니라 상품 하나하나의 상태다.
 */
export type SeasonStatus = 'active' | 'archived'

/** 예전 4단계(기획·생산·판매·종료) 데이터를 두 값으로 옮긴다. */
export const LEGACY_SEASON_STATUS_MAP: Record<string, SeasonStatus> = {
  planning: 'active',
  in_production: 'active',
  selling: 'active',
  closed: 'archived',
  active: 'active',
  archived: 'archived',
}

/**
 * 출시 기획. 예전엔 시즌 코드(26SS) 중심이었지만,
 * 실제로는 "26.03 말 SS", "1학기 신학기"처럼 출시 묶음이다.
 * code는 URL·가져오기 호환용으로 앱이 만든다.
 */
export type SeasonOpening = { date: string | null; confirmed: boolean }

export type Season = {
  id: string
  brandId: string
  /** 내부·URL·가져오기 호환용. 사용자에게 직접 받지 않는다. */
  code: string
  /** 기획 이름. 예: SS, 1학기 신학기, 홀리데이 */
  name: string
  /** 출시 예정 자유 문구. 예: 26.03 말, 일정 미정 */
  releaseTiming: string
  opening?: SeasonOpening
  year: number
  status: SeasonStatus
}

/** 사용자가 적는 출시 기획 입력. code·year는 저장 시 자동 채운다. */
export type SeasonInput = {
  name: string
  releaseTiming: string
  /** 수정 시 보조. 없으면 active */
  status?: SeasonStatus
}

export function formatSeasonLabel(season: {
  name: string
  releaseTiming?: string | null
  code?: string
}): string {
  const timing = season.releaseTiming?.trim()
  const name = season.name.trim()
  if (timing && name) return `${timing} · ${name}`
  if (timing) return timing
  if (name) return name
  return season.code?.trim() || '출시 기획'
}

/** 필드가 붙는 상품 계층. SKU 층은 자리만 마련하고 이번엔 style만 쓴다. */
export type FieldLevel = 'style' | 'sku'

export type StyleStatus =
  'draft' | 'design' | 'sampling' | 'confirmed' | 'ordered' | 'received'

export type FieldOwner = 'common' | 'planning' | 'design' | 'md' | 'logistics'

export type FieldType =
  | 'text'
  | 'number'
  | 'list'
  | 'gender'
  | 'season'
  /** 이미지 주소를 담는 항목. 값은 공개 URL 문자열이다. */
  | 'image'
  /** 브랜드가 관리하는 단일 선택. 상품에는 정규 선택명 문자열을 저장한다. */
  | 'select'

/** 선택형 항목의 선택지 */
export type BrandFieldOption = {
  id: string
  brandId: string
  fieldId: string
  label: string
  aliases: string[]
  sortOrder: number
  isActive: boolean
}

export type BrandFieldOptionInput = {
  id?: string
  label: string
  aliases?: string[]
  sortOrder: number
  isActive: boolean
}

/** 브랜드별 업로드 양식 항목(헤더) 정의 */
export type BrandField = {
  id: string
  brandId: string
  label: string
  /** 시스템 필드 키. 사용자 추가 항목은 null */
  systemKey: string | null
  type: FieldType
  owner: FieldOwner
  required: boolean
  order: number
  /** 값이 붙는 계층. 기본 style */
  level: FieldLevel
  options: BrandFieldOption[]
}

/** 사용자 추가 항목 입력 */
export type BrandFieldInput = {
  label: string
  type: FieldType
  owner: FieldOwner
  required?: boolean
  level?: FieldLevel
}

export type Style = {
  id: string
  brandId: string
  seasonId: string
  styleNo: string
  name: string
  category: string
  gender: 'W' | 'M' | 'U'
  colors: string[]
  /** 미입력과 0을 구분한다. null이면 아직 아무도 입력하지 않은 값 */
  targetCost: number | null
  plannedQty: number | null
  retailPrice: number | null
  status: StyleStatus
  designer?: string
  planner?: string
  thumbnailColor: string
  description?: string
  /** 단품 실중량(g). 코드 포장 무게 제안의 기준값 */
  weightG?: number | null
  /**
   * 타입 속성이 아닌 항목 값.
   * 키는 field.systemKey 또는 field.id.
   */
  values: Record<string, string>
  /** 가져오기에서 시스템 필드로 매핑되지 않은 컬럼: 원본 헤더 이름 -> 값 */
  customFields?: Record<string, string>
}

export type StyleInput = {
  seasonId: string
  styleNo: string
  name: string
  category?: string
  gender?: 'W' | 'M' | 'U'
  colors?: string[]
  targetCost?: number | null
  plannedQty?: number | null
  retailPrice?: number | null
  status?: StyleStatus
  designer?: string
  planner?: string
  description?: string
  weightG?: number | null
  values?: Record<string, string>
  customFields?: Record<string, string>
}

/**
 * 기획안. 아직 상품이 아니라서 품번도 상품명도 미정일 수 있다.
 * 출시가 확정되면 상품으로 승격하고, 그때 품번이 발급된다.
 */
export type ProductDraftStatus = 'open' | 'confirmed' | 'dropped'

/** 기획 단계의 컬러 한 줄. 확정 시 SKU가 될 자리 */
export type DraftColorRow = {
  id: string
  name: string
  orderQty: number | null
  /** 이 컬러의 샘플이 진행 중인지 */
  sampleInProgress: boolean
  /** 이 컬러 샘플 작업 지시서. data URL */
  sampleWorkOrderUrl: string | null
  sampleWorkOrderName: string
  sampleWorkOrderShipped: boolean
  sampleWorkOrderShippedAt: string | null
}

export type DraftColorImageChoice = 'Image' | 'None'
export type DraftColorNames = { nameEn: string; nameKo: string }

/** 기획안에서 중국팀으로 보내는 샘플 작업 지시서 한 차수 */
export type DraftLegacySampleTransfer = {
  state: 'working' | 'received'
  assigneeName: string
  /** 시트에 남은 기록일. 작업지시서 발송일이나 실물 수령일과 구분한다. */
  sourceDate?: string
}

export type DraftSampleWorkOrder = {
  id: string
  /** 명시적으로 등록한 샘플 종류. 기존 차수는 numbered로 표시한다. */
  sampleStage?: 'numbered' | 'final'
  /** 1부터. 1차, 2차, 3차… */
  round: number
  /** data URL */
  url: string | null
  /** 서버가 이관한 첨부 없는 일반 샘플의 전달 기록. */
  legacyTransfer?: DraftLegacySampleTransfer
  name: string
  shipped: boolean
  /** 작업지시서를 올려 중국팀에 요청한 시각 */
  shippedAt: string | null
  /** 중국팀이 발송 완료를 누른 시각. 예전 기록에는 없을 수 있다. */
  returnedAt: string | null
  /** 실물을 받은 뒤 수령 확인한 시각. 이전 기록은 비어 있다. */
  receivedAt?: string | null
  /** 차수 등록·수령 당시의 제조국. 미기록 차수는 기획안의 제조국을 표시한다. */
  originCountry?: string
  /** 기획이 도착 샘플을 합격했는지. 합격하면 컬러별 샘플로 넘어간다. */
  passed: boolean
  passedAt: string | null
  /** 불합격일 때 다음 샘플에서 볼 점 */
  failReason: string
  /** 중국팀 담당 직원 */
  assigneeId: string | null
  assigneeName: string
  /** 작업 지시서 파일을 받아 확인한 시각 */
  fileCheckedAt: string | null
  /** 배정받은 직원이 받기로 확인한 시각. 담당자 화면의 받기와는 따로다. */
  assigneeCheckedAt?: string | null
}

/** 기획안에 함께 붙여 판매할 상품 한 줄 */
export type DraftOptionRow = {
  id: string
  styleId: string
  /** 상품이 나중에 바뀌거나 삭제되어도 보이게 하는 이름 스냅샷 */
  name: string
  price: number | null
}

/** 원가 통화. 중국 생산이 많아 위안이 기본이다. */
export type CostCurrency = 'CNY' | 'USD' | 'KRW'

export type DraftManualPrice = {
  destination: string
  destinationLabel?: string
  vendor: string
  currency: CostCurrency
  amounts: Record<string, number>
  savedAt: string
}

/** 값과 "확인 완료" 표시가 함께 다니는 스펙 항목 */
export type DraftSpec = {
  value: string
  confirmed: boolean
  /** 정형 입력으로 담기 어려운 예외 설명 */
  note: string
}

export type DraftSpecKey = 'size' | 'weight' | 'fabric' | 'coating'

/** 시트 INFORMATION 칸의 컬러 한 줄. 상품 공통 스펙과 따로 저장한다. */
export type DraftColorSpec = {
  size: string
  sizeNote: string
  fabric: string
  coating?: string
  weight: string
  specDoc: string
  sizeConfirmed?: boolean
  fabricConfirmed?: boolean
}

export type DraftSpecs = Record<DraftSpecKey, DraftSpec> & {
  colorSpecs: Record<string, DraftColorSpec>
  specDocumentConfirmed?: boolean
  proposer?: { id: string; name: string }
  openChannelTargetId?: string | null
  confirmedPriceRequestId?: string
  manualPrice?: DraftManualPrice
  colorNames?: Record<string, DraftColorNames>
  colorImageChoices?: Record<string, DraftColorImageChoice>
  colorPhotoUrls?: Record<string, string>
  releaseSchedule?: { seasonId: string; targetDate: string | null; certainty: 'tentative' | 'confirmed' }
  /** 상품명 최종 확정. 출시 전에도 이름은 고칠 수 있다. */
  nameConfirmed?: boolean
  /** 컬러 종류 확정. 컬러 샘플 작업지시서를 보내는 조건이다. */
  colorsConfirmed?: boolean
  /** 컬러명 최종 확정. 다른 부서가 이 이름을 보고 일한다. */
  colorNamesConfirmed?: boolean
  /** 컬러 샘플 작업지시서를 올린 시각. 대표 샘플 확정 뒤의 요청일이다. */
  colorSampleRequestedAt?: string | null
  /** 컬러 샘플 차수. 파일은 같고, 요청·회신·합격만 차수마다 남긴다. */
  colorSampleRounds?: DraftColorSampleRound[]
  /** 수령 확인한 컬러샘플 차수별로, 완료로 표시한 컬러 id */
  colorSampleDone?: Record<string, string[]>
  /** 중국 업무 배정으로 기획안 전체 회차를 넘긴 담당자 */
  chinaWorkAssignment?: {
    assigneeId: string
    assigneeName: string
    assignedAt: string
  } | null
}

/** 컬러 샘플 작업지시서 한 차수. 대표 샘플과 같이 회신 뒤에 합격 또는 다음 차수로 간다. */
export type DraftColorSampleRound = {
  id: string
  /** 차수별 제조국. 기존 기록은 기획안 제조국을 따른다. */
  originCountry?: string
  /** 실제 차수는 1부터 시작한다. 차수가 없는 이관 컬러 샘플은 0이다. */
  round: number
  url: string
  legacyTransfer?: DraftLegacySampleTransfer
  name: string
  /** 작업지시서를 올려 중국팀에 요청한 시각 */
  shippedAt: string | null
  /** 중국팀이 발송 완료를 누른 시각 */
  returnedAt: string | null
  /** 발송일과 구분되는 실물 수령 확인 시각. 이전 기록은 비어 있다. */
  receivedAt?: string | null
  passed: boolean
  /** 중국팀 담당 직원. 샘플 회차와 같이 진행 중인 컬러샘플에 남긴다. */
  assigneeId?: string | null
  assigneeName?: string
  /** 중국팀이 작업 지시서 파일을 받아 확인한 시각. */
  fileCheckedAt?: string | null
  /** 배정받은 직원이 받기로 확인한 시각. */
  assigneeCheckedAt?: string | null
}

export type ProductDraft = {
  id: string
  /** Immutable authenticated creator. Legacy drafts may have no known creator. */
  createdBy?: string | null
  companyId: string
  /** 출시 확정 전에는 비워 둘 수 있다. 상품·코드·물류 행의 brand_id와 달리 기획안만 예외다. */
  brandId: string | null
  /** 회사 공통 PL번호. 생성 때 정하고 브랜드를 바꿔도 유지한다. */
  draftNo: string
  seasonId: string | null
  status: ProductDraftStatus
  owner: string
  nameKo: string
  nameEn: string
  /** data URL. 기획 시트의 실물 사진 */
  imageUrl: string | null
  /** 최신 차수 작업 지시서. data URL. sampleWorkOrders에서 따라간다. */
  sampleWorkOrderUrl: string | null
  sampleWorkOrderName: string
  /** 1차부터 원하는 제품이 나올 때까지 반복하는 샘플 작업 지시서 */
  sampleWorkOrders: DraftSampleWorkOrder[]
  colors: DraftColorRow[]
  /** 대표 샘플 합격에서 따라간다. */
  sampleDone: boolean
  orderDone: boolean
  /** 컬러샘플 발주 완료. 디자인 촬영 목록에 올라간다. */
  orderInProgress: boolean
  /** 디자인이 컬러샘플 촬영을 끝냈는지 */
  photoSampleDone: boolean
  /** 진척과 달리 켜지면 멈추는 표시 */
  held: boolean
  holdReason: string
  heldAt: string | null
  targetCost: number | null
  costCurrency: CostCurrency
  /** 공장과 협의가 끝나 단가가 확정되었는지 */
  costConfirmed: boolean
  retailPrice: number | null
  /** 할인 판매가. 할인율은 화면에서 계산하지 않는다. */
  discountPrice: number | null
  originCountry: string
  registerType: string
  openType: string
  openTypeDetail: string
  releaseIssue: string
  specs: DraftSpecs
  hasOptions: boolean
  options: DraftOptionRow[]
  note: string
  /** 승격된 상품. 아직 없으면 null */
  promotedStyleId: string | null
  createdAt: string
  updatedAt: string
}

export type ProductDraftInput = Omit<
  ProductDraft,
  'id' | 'createdBy' | 'companyId' | 'draftNo' | 'createdAt' | 'updatedAt' | 'promotedStyleId'
> & { expectedUpdatedAt?: string }

export const DRAFT_STATUS_LABEL: Record<ProductDraftStatus, string> = {
  open: '검토중',
  confirmed: '출시 확정',
  dropped: '드롭',
}

export const DRAFT_SPEC_LABEL: Record<DraftSpecKey, string> = {
  size: 'Size',
  weight: 'Weight',
  fabric: 'Fabric',
  coating: 'Coating',
}

export const COST_CURRENCY_LABEL: Record<CostCurrency, string> = {
  CNY: '위안 (CNY)',
  USD: '달러 (USD)',
  KRW: '원 (KRW)',
}

/** 기획안 선택형 필드. 오타 방지용 고정 목록. 나중에 설정으로 옮길 수 있다. */
export const DRAFT_OWNER_OPTIONS = [
  '김기획',
  '이디자인',
  '박MD',
  '최물류',
] as const

export const DRAFT_REGISTER_TYPE_OPTIONS = [
  '모음등록',
  '단품등록',
  '세트등록',
] as const

export const DRAFT_OPEN_TYPE_OPTIONS = [
  '단독오픈',
  '동시오픈',
  '순차오픈',
] as const

/** 자사 발급 바코드(88코드)와 거래처 부여 코드를 같은 구조로 다룬다 */
export type ProductCodeKind = 'own' | 'partner'

/** 코드 하나에 담기는 단품과 수량 */
export type ProductCodeComponent = {
  styleId: string
  /** 단품이 삭제되어도 목록에 남기기 위한 스냅샷 */
  styleNo: string
  qty: number
}

/**
 * 바코드 행의 시스템 항목. code·name은 등록 식별과 생성에 반드시 필요하다.
 * 나머지는 헤더 관리에서 숨겨도 DB 값은 보존한다.
 */
export type BarcodeFieldSystemKey =
  | 'code'
  | 'name'
  | 'components'
  | 'weightG'
  | 'widthCm'
  | 'depthCm'
  | 'heightCm'
  | 'note'

export type BarcodeFieldType = 'text' | 'number'

export type BarcodeField = {
  id: string
  brandId: string
  label: string
  systemKey: BarcodeFieldSystemKey | null
  type: BarcodeFieldType
  order: number
}

export type BarcodeFieldInput = {
  label: string
  type: BarcodeFieldType
}

/**
 * 사방넷 일괄 등록 헤더. code·name은 삭제할 수 없다.
 * styles는 양식에서 숨길 수 있고, 추가 항목 값은 상품 values에 둔다.
 */
export type SabangnetFieldSystemKey = 'code' | 'name' | 'styles'

export type SabangnetField = {
  id: string
  brandId: string
  label: string
  systemKey: SabangnetFieldSystemKey | null
  type: BarcodeFieldType
  order: number
}

export type SabangnetFieldInput = {
  label: string
  type: BarcodeFieldType
}

/** 자사 바코드가 사용되는 판매처·납품처(면세점, 무신사 등) */
/** 판매 성격. 출고 방식과 독립된 축이라 자유롭게 조합된다. */
export type OutboundChannelType = 'unset' | 'online' | 'offline'

export type OutboundShippingMethod =
  | 'unset'
  | 'parcel'
  | 'fulfillment'
  | 'freight'
  | 'pickup'

/** `active`와 `isOneTime`을 합쳐 만드는 표시 상태. archived는 화면에서 비활성. */
export type OutboundPartnerStatus = 'ongoing' | 'one_time' | 'archived'

export type CodeUsageTargetFolder = {
  id: string
  brandId: string
  parentId: string | null
  name: string
  normalizedName: string
  order: number
  createdAt: string
  updatedAt: string
}

/** 여러 지점·채널 출고 단위를 묶는 업체 그룹. */
export type OutboundPartnerGroup = {
  id: string
  brandId: string
  name: string
  normalizedName: string
  order: number
  createdAt: string
  updatedAt: string
}

export type CodeUsageTarget = {
  id: string
  brandId: string
  name: string
  /** 선택한 출고 단위의 화면 표시 이름. 비우면 기존 표시를 사용한다. */
  displayName?: string | null
  /** 이름 비교용 압축 키. 띄어쓰기만 다른 중복을 막는다. */
  normalizedName: string
  /** 사용 종료해도 기존 바코드 연결 이력은 보존한다. */
  active: boolean
  /** 단발성 거래. 상시 업체와 섞이지 않게 목록에서 갈라 놓는다. */
  isOneTime: boolean
  channelType: OutboundChannelType
  shippingMethod: OutboundShippingMethod
  /** 분류 폴더. 비면 미분류다. */
  folderId: string | null
  /** 같은 업체의 지점·채널을 묶는 그룹. */
  groupId: string | null
  /** 그룹명. 그룹이 없으면 빈 문자열이다. */
  groupName: string
  /** 그룹 안의 지점 또는 업무 단위. */
  siteName: string
  normalizedSiteName: string
  /** 거래처 업무 담당자. 송장 고객 수령인이 아니다. */
  contactName: string
  contactPhone: string
  contactEmail: string
  address: string
  note: string
  order: number
  createdAt: string
  updatedAt: string
}

export type CodeUsageTargetInput = {
  name: string
  channelType?: OutboundChannelType
  shippingMethod?: OutboundShippingMethod
  isOneTime?: boolean
  note?: string
  folderId?: string | null
  groupId?: string | null
  siteName?: string
  contactName?: string
  contactPhone?: string
  contactEmail?: string
  address?: string
}

/** 부서·발주 사이트마다 다르게 부르는 이름. 정식명 1건에 N건이다. */
export type CodeUsageTargetAlias = {
  id: string
  brandId: string
  targetId: string
  alias: string
  normalizedAlias: string
  note: string
  createdAt: string
  updatedAt: string
}

/** 사방넷 CJ 최종 다운로드 1회. 원본 주문·개인정보는 두지 않는다. */
export type InvoiceWorkRun = {
  id: string
  brandId: string
  fileFingerprint: string
  sourceFileName: string
  completedBy: string | null
  workerLabel: string
  completedAt: string
  sourceRowCount: number
  sourceOrderCount: number
  exportedRowCount: number
  reviewRowCount: number
  createdAt: string
  updatedAt: string
  sites: InvoiceWorkSiteSummary[]
}

/** 공식 출고업체 1곳의 주문·출고 수량. 주문 식별값은 없다. */
export type InvoiceWorkSiteSummary = {
  id: string
  brandId: string
  runId: string
  usageTargetId: string
  targetName: string
  sourceMallNames: string
  orderCount: number
  sourceRowCount: number
  sourceQuantity: number
  cjOrderRowCount: number
  cjOrderQuantity: number
  cjGiftRowCount: number
  cjGiftQuantity: number
  createdAt: string
  updatedAt: string
}

/** 사용처에 등록된 자사 바코드의 운영 상태 */
export type CodeUsageStatus = 'active' | 'paused'

/**
 * 사용처 × 자사 바코드 운영 기록.
 * 자사 바코드 마스터와 분리되어, 사용처 화면에서만 추가·상태 변경한다.
 */
export type CodeUsageAssignment = {
  id: string
  brandId: string
  productCodeId: string
  usageTargetId: string
  status: CodeUsageStatus
  createdAt: string
  updatedAt: string
}

export type CodeUsageAssignmentInput = {
  productCodeId: string
  usageTargetId: string
  status?: CodeUsageStatus
}

/** 사용처 연결을 만들거나 상태를 바꿀 때의 한 줄. 같은 키는 마지막 값이 이긴다. */
export type CodeUsageAssignmentChange = {
  productCodeId: string
  usageTargetId: string
  status: CodeUsageStatus
}

/**
 * 출고 거래 단위. 재고를 갖지 않고 "이 구성으로 묶어 이 라벨을 붙인다"를 정의한다.
 * 단품 하나만 나가는 경우도 구성 1줄인 코드로 취급한다.
 * 사용처 연결은 CodeUsageAssignment로 관리한다.
 */
export type ProductCode = {
  id: string
  brandId: string
  kind: ProductCodeKind
  /** 거래처 코드일 때만 출고업체. 자사 코드는 null. */
  usageTargetId: string | null
  code: string
  name: string
  /** 포장 후 실측 무게(g). 미입력이면 null */
  weightG: number | null
  /** 포장 규격(cm). 소수 첫째 자리까지 */
  widthCm: number | null
  depthCm: number | null
  heightCm: number | null
  note: string
  /** barcode_fields의 사용자 추가 항목 id -> 값 */
  values: Record<string, string>
  components: ProductCodeComponent[]
  createdAt: string
  updatedAt: string
}

export type ProductCodeInput = {
  kind: ProductCodeKind
  /** kind='partner'이면 필수 */
  usageTargetId?: string | null
  code: string
  name: string
  weightG: number | null
  widthCm: number | null
  depthCm: number | null
  heightCm: number | null
  note: string
  /** barcode_fields의 사용자 추가 항목 id -> 값 */
  values: Record<string, string>
  components: ProductCodeComponent[]
}

/** 사방넷 품목명을 찾을 때 적용하는 exact-match 단계 */
export type InvoiceNameRuleMatchType =
  'own_product_code' | 'product_name' | 'product_and_item'

export type InvoiceNameRuleAction = 'rename' | 'exception'

/** 데이터 시트 상품을 가리키는 가벼운 참조. 연결은 styleId, 표시는 styleNo·name. */
export type StyleRef = {
  styleId: string
  styleNo: string
  name: string
}

/**
 * 사방넷 판매 상품. 출고 구성품이 아니라 색상·사이즈 SKU(M번호) 연결이다.
 * 수량은 저장하지 않는다.
 */
export type SabangnetProduct = {
  id: string
  brandId: string
  code: string
  name: string
  createdAt: string
  updatedAt: string
  /** sabangnet_fields id -> 값. 시스템 항목은 여기 두지 않는다. */
  values: Record<string, string>
  styles: StyleRef[]
}

export type SabangnetProductInput = {
  code: string
  name: string
  styleIds: string[]
  /** 없으면 수정 시 기존 추가 항목을 유지한다. */
  values?: Record<string, string>
}

/** 품목·옵션 조합에서 나가는 구성의 역할 */
export type InvoiceOptionComponentRole =
  | 'main'
  | 'included'
  | 'required'
  | 'paid_add'

export const INVOICE_OPTION_COMPONENT_ROLE_LABEL: Record<
  InvoiceOptionComponentRole,
  string
> = {
  main: '본품',
  included: '기본포함',
  required: '필수옵션',
  paid_add: '유료추가',
}

export const INVOICE_OPTION_COMPONENT_ROLE_SHORT: Record<
  InvoiceOptionComponentRole,
  string
> = {
  main: '본품',
  included: '포함',
  required: '필수',
  paid_add: '추가',
}

/** 확정된 조합에서 실제로 나가는 M번호 1건 */
export type InvoiceOptionMapComponent = {
  id: string
  mapId: string
  style: StyleRef
  role: InvoiceOptionComponentRole
  quantity: number
  sortOrder: number
}

/**
 * 사방넷 원본 품목명·내품명 조합을 본품 + 구성품 M번호로 연결하는 기준.
 * 쇼핑몰명을 비우면 모든 쇼핑몰에 적용한다.
 */
export type InvoiceOptionMap = {
  id: string
  brandId: string
  mallName: string
  normalizedMallName: string
  productName: string
  normalizedProductName: string
  itemName: string
  normalizedItemName: string
  ownProductCode: string
  normalizedOwnProductCode: string
  /** 승인된 변환 내품명. 비우면 원문을 유지한다. */
  displayItemName: string
  isActive: boolean
  note: string
  components: InvoiceOptionMapComponent[]
  createdAt: string
  updatedAt: string
}

/** 데이터 시트의 포장 규격 원문을 중복 제거한 한 줄. */
export type InvoicePackingSizeSourceValue = {
  fieldId: string
  sourceValue: string
  normalizedSourceValue: string
  styleCount: number
}

/**
 * 포장 규격 원문에 붙인 간단 표시값.
 * 기준정보에서 관리하며 송장 최종 품목명 표시·CJ 출력에 적용한다.
 */
export type InvoicePackingSizeMap = {
  id: string
  brandId: string
  fieldId: string
  sourceValue: string
  normalizedSourceValue: string
  displayValue: string
  createdAt: string
  updatedAt: string
}

export type WarehouseZone = 'box_storage' | 'picking'

export type InvoicePickingRoutePresetGroup = {
  zonePrefixes: string[]
}

export type InvoicePickingRoutePreset = {
  id: string
  brandId: string
  warehouseZone: WarehouseZone
  name: string
  sortOrder: number
  routeGroups: InvoicePickingRoutePresetGroup[]
  createdAt: string
  updatedAt: string
}

export type WarehouseInventoryKind = 'sandbox' | 'live'
export type WarehouseInventoryStatus = 'active' | 'archived'
export type WarehouseUsagePriority = 'first' | 'second' | 'fifo' | 'last'
export type WarehouseQuantityStatus = 'known' | 'unknown'
export type WarehouseReviewFlag =
  | 'missing_style'
  | 'date_review'
  | 'duplicate_suspect'
  | 'special_location'
  | 'quantity_unknown'
export type WarehouseStockAction =
  | 'import'
  | 'receive'
  | 'move'
  | 'deplete'
  | 'adjust'
  | 'replenish'
  | 'open'
  | 'label'
export type WarehouseBoxStatus = 'sealed' | 'opened' | 'depleted'
export type WarehouseBoxCompletionKind = 'depleted' | 'box_outbound'
export type WarehouseBoxAction =
  | 'create'
  | 'update'
  | 'move'
  | 'open'
  | 'deplete'
  | 'archive'
  | 'box_outbound'

export type WarehouseInventorySet = {
  id: string
  brandId: string
  warehouseId: string
  kind: WarehouseInventoryKind
  status: WarehouseInventoryStatus
  sourceFileName: string
  rowCount: number
  importedAt: string
  importedBy: string | null
}

export type WarehouseLocation = {
  id: string
  warehouseId: string
  code: string
  zone: WarehouseZone
}

export type WarehouseStockPosition = {
  id: string
  brandId: string
  setId: string
  warehouseId: string
  locationId: string
  locationCode: string
  zone: WarehouseZone
  styleId: string | null
  styleNo: string
  styleName: string
  sourceStyleNo: string
  sourceProductName: string
  receivedOn: string | null
  receivedOnRaw: string
  isForcedPriority: boolean
  isFinalLocation: boolean
  usagePriority: WarehouseUsagePriority
  quantityStatus: WarehouseQuantityStatus
  unitsPerBox: number | null
  remainingBoxes: number | null
  unitsPerBoxRaw: string
  remainingBoxesRaw: string
  openedUnits: number
  reviewFlags: WarehouseReviewFlag[]
  sourceRowNumber: number
  note: string
  externalRowId: string | null
  boxQr: string | null
  usageRank: number | null
  createdAt: string
  updatedAt: string
}

export type RoomListStockPosition = Pick<WarehouseStockPosition,
  'brandId' | 'warehouseId' | 'zone' | 'locationCode' | 'styleId' | 'styleNo' | 'styleName' |
  'sourceStyleNo' | 'receivedOn' | 'receivedOnRaw' | 'createdAt' | 'sourceRowNumber' |
  'quantityStatus' | 'unitsPerBox' | 'remainingBoxes' | 'openedUnits'>

export type WarehouseBox = {
  id: string
  brandId: string
  setId: string | null
  displayCode: string
  locationId: string
  locationCode: string
  zone: WarehouseZone
  styleId: string
  styleNo: string
  styleName: string
  receivedOn: string | null
  initialQty: number
  currentQty: number
  status: WarehouseBoxStatus
  usagePriority: WarehouseUsagePriority
  note: string
  sourcePositionId: string | null
  createdBy: string | null
  archivedAt: string | null
  archivedBy: string | null
  completedAt: string | null
  completedBy: string | null
  completionKind: WarehouseBoxCompletionKind | null
  createdAt: string
  updatedAt: string
}

export type WarehouseBoxMovement = {
  id: string
  brandId: string
  boxId: string
  action: WarehouseBoxAction
  fromLocationId: string | null
  fromLocationCode: string | null
  fromZone: WarehouseZone | null
  toLocationId: string | null
  toLocationCode: string | null
  toZone: WarehouseZone | null
  fromQty: number | null
  toQty: number | null
  reason: string
  actorId: string | null
  createdAt: string
}

export type WarehouseStockMovement = {
  id: string
  brandId: string
  setId: string
  action: WarehouseStockAction
  positionId: string | null
  boxId: string | null
  styleId: string | null
  fromLocationCode: string | null
  toLocationCode: string | null
  boxCount: number
  unitCount: number
  reason: string
  actorId: string | null
  createdAt: string
}

export type InvoiceItemNameRuleScope = 'global' | 'main_style' | 'lookup_key'
export type InvoiceItemNameRuleAction = 'delete' | 'components'

export const INVOICE_ITEM_NAME_RULE_SCOPE_LABEL: Record<
  InvoiceItemNameRuleScope,
  string
> = {
  global: '품목명 안 봐도 됨',
  main_style: '본품별로 봐야 함',
  lookup_key: '조회 키 선택',
}

export const INVOICE_ITEM_NAME_RULE_ACTION_LABEL: Record<
  InvoiceItemNameRuleAction,
  string
> = {
  delete: '지우기',
  components: '구성품으로 설정',
}

/** 내품명 부속품 인식 사전의 규칙 종류 */
export type InvoiceAccessoryRuleType =
  | 'label'
  | 'color'
  | 'token'
  | 'ignore'
  | 'default'

export const INVOICE_ACCESSORY_RULE_TYPE_LABEL: Record<
  InvoiceAccessoryRuleType,
  string
> = {
  label: '라벨 별칭',
  color: '색상 별칭',
  token: '문구 → M번호',
  ignore: '버릴 조각',
  default: '본품 기본 종류',
}

/**
 * 옵션 문구에서 부속품 M번호를 찾는 사전 1줄.
 * 인식 결과는 저장하지 않고 매 파일마다 다시 계산한다.
 */
export type InvoiceAccessoryRule = {
  id: string
  brandId: string
  ruleType: InvoiceAccessoryRuleType
  pattern: string
  normalizedPattern: string
  accessoryKind: string
  namePrefix: string
  colorName: string
  targetStyle: StyleRef | null
  isActive: boolean
  note: string
  createdAt: string
  updatedAt: string
}

/** 내품명 규칙이 추가하는 출고 구성품 1건. CJ 13열 행 확장은 하지 않는다. */
export type InvoiceItemNameRuleComponent = {
  id: string
  ruleId: string
  style: StyleRef
  role: Exclude<InvoiceOptionComponentRole, 'main'>
  quantity: number
  sortOrder: number
}

/**
 * 유효 내품명을 지우거나 구성품 M번호로 연결하는 기준.
 * global은 본품을 보지 않고, main_style은 확정 본품 styles.id로 나눈다.
 * lookup_key는 확정 본품과 품목명 단계 조회 키 exact 조합으로 나눈다.
 */
export type InvoiceItemNameRule = {
  id: string
  brandId: string
  scope: InvoiceItemNameRuleScope
  mainStyle: StyleRef | null
  itemName: string
  normalizedItemName: string
  productLookupKey: string
  normalizedProductLookupKey: string
  action: InvoiceItemNameRuleAction
  isActive: boolean
  note: string
  components: InvoiceItemNameRuleComponent[]
  createdAt: string
  updatedAt: string
}

/** 품목명 맨 앞 [태그]의 브랜드별 역할. 원문과 출고구성은 바꾸지 않는다. */
export type InvoiceProductNameTagRole =
  | 'product_composition'
  | 'event_marketing'
  | 'composition_gift'
  | 'identity_condition'
  | 'unknown'

export const INVOICE_PRODUCT_NAME_TAG_ROLE_LABEL: Record<
  InvoiceProductNameTagRole,
  string
> = {
  product_composition: '상품 구성',
  event_marketing: '행사/마케팅',
  composition_gift: '증정/사은',
  identity_condition: '상품 특징',
  unknown: '미분류',
}

export type InvoiceProductNameTagRoleEntry = {
  id: string
  brandId: string
  tagText: string
  normalizedTag: string
  role: InvoiceProductNameTagRole
  isActive: boolean
  note: string
  createdAt: string
  updatedAt: string
}

/**
 * 사방넷 원본 품목명(+내품명 문맥)을 본품 styles.id로 연결하는 품목명 전용 기준.
 * itemNameContext는 조회 키일 뿐 출력 내품명이 아니다.
 */
export type InvoiceProductNameMap = {
  id: string
  brandId: string
  mallName: string
  normalizedMallName: string
  productName: string
  normalizedProductName: string
  itemNameContext: string
  normalizedItemNameContext: string
  ownProductCode: string
  normalizedOwnProductCode: string
  /** 기존 원장 조회 키. 비우면 쇼핑몰+품목명+문맥 조합으로 매칭한다. */
  lookupKey: string
  normalizedLookupKey: string
  style: StyleRef
  isActive: boolean
  note: string
  createdAt: string
  updatedAt: string
}

/**
 * 사방넷 원본 쇼핑몰·품목명·내품명 exact 조합을 최종 송장에서 빼는 기준.
 * 본품 연결이 없고, 모든 쇼핑몰에 적용하는 규칙은 두지 않는다.
 */
export type InvoiceProductNameExclusion = {
  id: string
  brandId: string
  mallName: string
  normalizedMallName: string
  productName: string
  normalizedProductName: string
  itemName: string
  normalizedItemName: string
  isActive: boolean
  note: string
  createdAt: string
  updatedAt: string
}

/** 예발 진행 중 / 종료 / 목록에서 뺌 */
export type InvoicePreorderHoldStatus = 'active' | 'ended' | 'cleared'

/** 예발 출고 예정일 연장(지연) 1회 */
export type InvoicePreorderHoldExtension = {
  id: string
  holdId: string
  previousShipOn: string
  newShipOn: string
  reason: string
  createdAt: string
}

/** 브랜드·상품별 예발 구간. ended·cleared도 과거 참고용으로 남긴다. */
export type InvoicePreorderHold = {
  id: string
  brandId: string
  styleId: string
  styleNo: string
  name: string
  startedOn: string
  shipOn: string
  reason: string
  status: InvoicePreorderHoldStatus
  /** 예발이 실제로 끝난 업무일. ended일 때 있음. 예정일보다 이를 수 있다. */
  endedOn: string | null
  /** 종료일이 예정일과 다를 때(조기·지연) 사유. 같으면 빈 문자열. */
  endedReason: string
  clearedAt: string | null
  extensions: InvoicePreorderHoldExtension[]
  createdAt: string
  updatedAt: string
}

/** 송장 단종 제외 후보 리스트 */
export type InvoiceDiscontinuedStyle = {
  id: string
  brandId: string
  styleId: string
  styleNo: string
  name: string
  note: string
  createdAt: string
  updatedAt: string
}

/** 브랜드별 CJ 송장 품목명 변환 기준 */
export type InvoiceNameRule = {
  id: string
  brandId: string
  matchType: InvoiceNameRuleMatchType
  sourceValue: string
  normalizedSourceValue: string
  action: InvoiceNameRuleAction
  /** rename일 때 공식 상품. exception이면 null */
  targetStyleId: string | null
  /** styles.style_no (M번호). exception이면 null */
  targetStyleNo: string | null
  /** 연결된 상품의 현재 이름. exception이면 null */
  targetName: string | null
  isActive: boolean
  /** 기존 엑셀을 검증 중인 임시 규칙. 운영 확정 규칙과 구분한다. */
  isTest: boolean
  note: string
  createdAt: string
  updatedAt: string
}

/** 사은품 요청 건 안의 대상 원본 품목명 1건 */
export type InvoiceGiftItem = {
  id: string
  requestId: string
  productName: string
  normalizedProductName: string
  /** @deprecated 사은품은 별도 행으로 나가며 쓰지 않는다 */
  prefix: string
  /** 나갈 사은품 제품(M번호 참조) */
  outgoingProducts: StyleRef[]
  /** 나가는 제품이 여러 개일 때 랜덤 출고 여부 */
  isRandom: boolean
}

/** 사은품을 몇 개 낼지. 요청 건(행사) 단위로 정한다. */
export type InvoiceGiftCountBasis =
  | 'per_order'
  | 'per_product'
  | 'per_quantity'

/** 같은 합포장에서 사은품 개수를 줄이는 방식. */
export type InvoiceGiftMergeBasis = 'per_order' | 'per_shipment'

/** 선착순 행사 한도를 M번호별로 둘지, 모든 M번호의 실제 사은품 합계로 둘지. */
export type InvoiceGiftLimitMode = 'per_style' | 'shared_total'

/** 요청 건의 M번호별 선착순 행사 배정수량 */
export type InvoiceGiftQuota = {
  id: string
  requestId: string
  styleId: string
  styleNo: string
  styleName: string
  quantityLimit: number
  /** 활성 배정 수. 목록 조회 시 집계 */
  usedCount: number
  remainingCount: number
}

export type InvoiceGiftSourceAssignmentMode = 'fixed' | 'balanced_random'

/** 원본 [사은품]/[증정] 요청행을 실제 M번호로 치환하는 exact 매핑 */
export type InvoiceGiftSourceMap = {
  id: string
  brandId: string
  mallName: string
  normalizedMallName: string
  productName: string
  normalizedProductName: string
  assignmentMode: InvoiceGiftSourceAssignmentMode
  poolStyles: StyleRef[]
  /** 호환용. 배정은 파일 단위 받는분 다양성 resolver가 항상 담당한다. */
  uniquePerRecipient: boolean
  isActive: boolean
  note: string
  createdAt: string
  updatedAt: string
}

/**
 * 사은품 원본행 수량 슬롯 배정.
 * unique는 style과 무관한 allocation_key다. 수령인·전화·주소는 저장하지 않는다.
 */
export type InvoiceGiftSourceAllocation = {
  id: string
  mapId: string
  styleId: string
  styleNo: string
  styleName: string
  allocationKey: string
  orderFingerprint: string
  quantitySlot: number
  mallName: string
  customerOrderNo: string
  orderedAt: string
  sourceFileName: string
  createdAt: string
}

/**
 * 사은품 1개 단위 영속 배정.
 * 수령인·전화·주소는 저장하지 않는다.
 */
export type InvoiceGiftAllocation = {
  id: string
  requestId: string
  itemId: string
  styleId: string
  styleNo: string
  styleName: string
  mallName: string
  customerOrderNo: string
  /** YYYY-MM-DD HH:MM 또는 빈 문자열 */
  orderedAt: string
  orderFingerprint: string
  allocationKey: string
  giftSlotIndex: number
  sourceFileName: string
  cancelledAt: string | null
  createdAt: string
}

/**
 * 쇼핑몰 사은품 증정 요청 건.
 * 사방넷 주문일시가 행사 기간 안인 주문에만 사은품 행을 추가한다.
 */
export type InvoiceGiftRequest = {
  id: string
  brandId: string
  title: string
  taskNo: string
  mallName: string
  normalizedMallName: string
  /** YYYY-MM-DD HH:MM — 사방넷 주문일시와 같은 한국 벽시계 */
  startsAt: string
  /** YYYY-MM-DD HH:MM — 양끝 포함 */
  endsAt: string
  countBasis: InvoiceGiftCountBasis
  mergeBasis: InvoiceGiftMergeBasis
  /** true이면 선택한 한도 방식 안에서 주문일시 선착순으로 배정한다 */
  usesFirstCome: boolean
  firstComeLimitMode: InvoiceGiftLimitMode
  /** shared_total일 때 실제 사은품 전체 합계 한도 */
  firstComeTotalLimit: number | null
  /** 요청 건의 활성 배정 원장 행 수 */
  firstComeUsedCount: number
  /** 취소 이력을 포함해 배정 원장이 한 번이라도 생겼는지 */
  hasAllocationHistory: boolean
  isActive: boolean
  note: string
  items: InvoiceGiftItem[]
  quotas: InvoiceGiftQuota[]
  createdAt: string
  updatedAt: string
}

export type InvoiceGiftRequestStatus =
  | 'scheduled'
  | 'running'
  | 'ended'
  | 'paused'

/** @deprecated InvoiceGiftItem 사용 */
export type InvoicePrefixItem = InvoiceGiftItem
/** @deprecated InvoiceGiftCountBasis 사용 */
export type InvoicePrefixCountBasis = InvoiceGiftCountBasis
/** @deprecated InvoiceGiftMergeBasis 사용 */
export type InvoicePrefixMergeBasis = InvoiceGiftMergeBasis
/** @deprecated InvoiceGiftRequest 사용 */
export type InvoicePrefixRequest = InvoiceGiftRequest
/** @deprecated InvoiceGiftRequestStatus 사용 */
export type InvoicePrefixRequestStatus = InvoiceGiftRequestStatus

export const INVOICE_GIFT_REQUEST_STATUS_LABEL: Record<
  InvoiceGiftRequestStatus,
  string
> = {
  scheduled: '예정',
  running: '진행중',
  ended: '종료',
  paused: '중지',
}

/** @deprecated INVOICE_GIFT_REQUEST_STATUS_LABEL 사용 */
export const INVOICE_PREFIX_REQUEST_STATUS_LABEL =
  INVOICE_GIFT_REQUEST_STATUS_LABEL

export const INVOICE_GIFT_COUNT_BASIS_LABEL: Record<
  InvoiceGiftCountBasis,
  string
> = {
  per_order: '주문당 1개',
  per_product: '대상 상품 종류당 1개',
  per_quantity: '대상 수량만큼',
}

/** @deprecated INVOICE_GIFT_COUNT_BASIS_LABEL 사용 */
export const INVOICE_PREFIX_COUNT_BASIS_LABEL = INVOICE_GIFT_COUNT_BASIS_LABEL

export const INVOICE_GIFT_MERGE_BASIS_LABEL: Record<
  InvoiceGiftMergeBasis,
  string
> = {
  per_order: '주문 수만큼',
  per_shipment: '합포장당 1개만',
}

/** @deprecated INVOICE_GIFT_MERGE_BASIS_LABEL 사용 */
export const INVOICE_PREFIX_MERGE_BASIS_LABEL = INVOICE_GIFT_MERGE_BASIS_LABEL

/** 작업 지시 포장재 산정 단위 */
export type InvoiceWorkInstructionCountBasis =
  | 'per_shipment'
  | 'per_order'
  | 'per_row'
  | 'per_quantity'

export const INVOICE_WORK_INSTRUCTION_COUNT_BASIS_LABEL: Record<
  InvoiceWorkInstructionCountBasis,
  string
> = {
  per_shipment: '합포장당 1개',
  per_order: '주문건당 1개',
  per_row: '대상 행당 1개',
  per_quantity: '내품수량만큼',
}

/** 작업 지시 대상 원본 품목명 */
export type InvoiceWorkInstructionItem = {
  id: string
  instructionId: string
  productName: string
  normalizedProductName: string
}

/** 작업 지시 품목명 매칭. prefix는 등록 글자 그대로 앞에 있을 때만 맞춘다. */
export type InvoiceWorkInstructionMatchMode = 'exact' | 'prefix'

export const INVOICE_WORK_INSTRUCTION_MATCH_MODE_LABEL: Record<
  InvoiceWorkInstructionMatchMode,
  string
> = {
  exact: '완전일치',
  prefix: '시작어',
}

/**
 * 포장·특이사항 작업 지시.
 * matchMode가 exact면 원본 품목명 완전일치, prefix면 등록 글자로 시작할 때만
 * 최종 품목명 앞에 표시 문구를 붙인다. 시작어는 대괄호·공백을 쪼개지 않는다.
 * 적용 기간(startsAt/endsAt)이 있으면 주문일시가 그 안일 때만 적용하고,
 * 비어 있으면 중지 전까지 항상 적용한다.
 * outgoingProducts는 Gift box처럼 지시가 적용될 때 나가는 포장재다.
 */
export type InvoiceWorkInstruction = {
  id: string
  brandId: string
  title: string
  labelText: string
  isActive: boolean
  note: string
  startsAt: string | null
  endsAt: string | null
  matchMode: InvoiceWorkInstructionMatchMode
  countBasis: InvoiceWorkInstructionCountBasis
  outgoingProducts: StyleRef[]
  items: InvoiceWorkInstructionItem[]
  createdAt: string
  updatedAt: string
}

export const CODE_USAGE_STATUS_LABEL: Record<CodeUsageStatus, string> = {
  active: '사용중',
  paused: '일시중지',
}

export const STYLE_STATUS_LABEL: Record<StyleStatus, string> = {
  draft: '기획중',
  design: '디자인',
  sampling: '샘플링',
  confirmed: '확정',
  ordered: '발주',
  received: '입고',
}

export const SEASON_STATUS_LABEL: Record<SeasonStatus, string> = {
  active: '진행 중',
  archived: '마감',
}

export type AiProvider = 'openai' | 'anthropic' | 'gemini'

export type AiFeatureKey =
  | 'invoice_product_recommendation'
  | 'invoice_accessory_recommendation'
  | 'invoice_item_name_recommendation'
  | 'company_assistant'

export type AiLearningMode = 'observe' | 'assist'

export type AiRecommendationPolicy = 'hybrid_auto' | 'always_ai' | 'local_only'

export type AiFeatureRoute = {
  id: string
  brandId: string
  featureKey: string
  provider: AiProvider
  modelId: string
  isActive: boolean
  recommendationPolicy: AiRecommendationPolicy
  learningMode: AiLearningMode
  monthlyBudgetUsd: number | null
  decisionConfig: {
    high: number
    margin: number
    low: number
    aiTopN: number
  }
  createdAt: string
  updatedAt: string
}

export type AiProductCandidate = {
  source: string
  lookupKey: string
  styleId: string
  styleNo: string
  name: string
  score: number
  rank?: number
}

export type AiRecommendProduct = {
  styleId: string
  styleNo: string
  name: string
  reason: string
  confidence: number
}

export type AiRecommendationSource = 'local' | 'manual' | 'ai' | 'cache'

export type AiAccessorySuggestRule = {
  ruleType: InvoiceAccessoryRuleType
  pattern: string
  accessoryKind: string
  namePrefix: string
  colorName: string
  styleId: string
  styleNo: string
  name: string
  reason: string
  confidence: number
}

export type AiAccessoryContextDecision = {
  contextId: string
  action: 'components' | 'delete' | 'hold'
  components: Array<{
    styleId: string
    styleNo: string
    name: string
    quantity: number
  }>
  reason: string
  confidence: number
}

export type AiAccessoryRecommendation = {
  reason: string
  rules: AiAccessorySuggestRule[]
  contexts: AiAccessoryContextDecision[]
  provider: AiProvider
  modelId: string
  source: AiRecommendationSource
  cacheId: string | null
  skippedAi: boolean
  cacheHit: boolean
}

export type AiItemNameRecommendation = {
  reason: string
  contexts: AiAccessoryContextDecision[]
  provider: AiProvider
  modelId: string
  source: AiRecommendationSource
  cacheId: string | null
  skippedAi: boolean
  cacheHit: boolean
}

export type AiProductRecommendation = {
  lookupKey: string
  reason: string
  products: AiRecommendProduct[]
  provider: AiProvider
  modelId: string
  source: AiRecommendationSource
  cacheId: string | null
  skippedAi: boolean
  cacheHit: boolean
}

export type AiUsageModelSummary = {
  provider: string
  modelId: string
  total: number
  inputTokens: number
  outputTokens: number
  estimatedCostUsd: number | null
}

export type AiUsageFeatureSummary = {
  featureKey: string
  total: number
  localCount: number
  aiCount: number
  cacheCount: number
  skippedAiCount: number
  inputTokens: number
  outputTokens: number
  estimatedCostUsd: number | null
  monthlyBudgetUsd: number | null
  budgetWarning: boolean
  caseCount: number
  confirmedRate: number | null
  correctionRate: number | null
  top1Rate: number | null
  top3Rate: number | null
  models: AiUsageModelSummary[]
}

export type AiUsageSummary = {
  total: number
  localCount: number
  aiCount: number
  cacheCount: number
  skippedAiCount: number
  inputTokens: number
  outputTokens: number
  estimatedCostUsd: number | null
  top1Rate: number | null
  top3Rate: number | null
  editRate: number | null
  features: AiUsageFeatureSummary[]
}
