import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { useQueries, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { Plus } from 'lucide-react'
import { useCompanyBrandScope } from '@/components/layout/company-brand-scope'
import { Button } from '@/components/ui/button'
import { FilterTabs, type FilterTab } from '@/components/ui/filter-tabs'
import { useRenderWatch } from '@/lib/diagnostics'
import { startWorkflow, tracedInput, type DiagnosticContext } from '@/lib/diagnostics/workflow-trace'
import { createSeason, deleteSeason, getProductDraftById, getSeasonsByBrand, updateProductDraft, updateSeason } from '@/lib/api'
import {
  DEFAULT_COMPANY_ID,
  canViewDraftsByOwner,
} from '@/lib/company/capabilities'
import {
  DRAFT_NAMES_REQUIRED,
  UNASSIGNED_DRAFT_BRAND,
  UNASSIGNED_DRAFT_OWNER,
  countDesignerDevelopment,
  hasBothDraftNames,
  matchesDraftBrandScope,
  matchesDraftOwnerScope,
  type DraftBrandScope,
  type DraftOwnerScope,
} from '@/lib/drafts/company-draft'
import { isColorSampleReceived, receiveColorSample, resolveColorSampleRounds, setColorSampleDone } from '@/lib/drafts/draft-flow'
import { registerDraftSampleStage } from '@/lib/drafts/sample-registration'
import { draftToInput, attachSampleWorkOrderFile, latestFilledSampleWorkOrder, legacyWorkOrderFields } from '@/lib/drafts/sample-work-order'
import { normalizeDraftManualPrice } from '@/lib/drafts/manual-price'
import { receiveSample, registerNextReceivedSample } from '@/lib/drafts/sample-receipt'
import { reopenDraftInformation, writeColorSpec } from '@/lib/drafts/color-spec'
import { useAuth } from '@/lib/supabase/auth'
import { useBasicWorkAccess, canWriteDraft, hasDraftOwnerAccess } from '@/lib/supabase/basic-work-access'
import { draftPriceError, type DraftPriceRequest } from '@/lib/supabase/draft-price-requests'
import { draftListRevisionMatches, fillDraftOwner, saveDraftColors, saveDraftReleaseFolder, toProductDraftSummary, type ProductDraftSummary } from '@/lib/supabase/product-drafts'
import { assertDraftListActor } from '@/lib/supabase/draft-list-photos'
import { saveSeasonOpening } from '@/lib/supabase/seasons'
import {
  type ProductDraft,
  type ProductDraftInput,
  type Season,
} from '@/lib/types'
import { combineListQueries, flattenListQueries } from '@/lib/query/list-queries'
import { draftDetailPath, draftNewPath } from '@/lib/workspace/company-paths'
import { cn, formatNumber, emptyList } from '@/lib/utils'
import { DraftBrandScopeBar, countScheduleRows } from './DraftBrandScopeBar'
import { DraftFolderBar, DraftFolderHeading } from './DraftFolderBar'
import { DraftFolderOpeningDate } from './DraftFolderOpeningDate'
import { useDraftFolderOrder } from './use-draft-folder-order'
import { useDraftFolderRowOrder } from './use-draft-folder-row-order'
import { matchesDraftFolder, UNASSIGNED_DRAFT_FOLDER_LABEL } from './draft-folder-filter'
import { DraftSheetRow, type DraftConfirmFlag } from './DraftSheetRow'
import { DraftBoardView } from './DraftBoardView'
import { DraftLoadingProvider, useDraftLoading } from './DraftLoading'
import { WorkspaceFeedback, workspaceReadError } from '@/components/layout/WorkspaceFeedback'
import { useDraftSheetLayout } from './draft-sheet-layout'
import { useDraftPriceRequests } from './useDraftPriceRequests'
import { useDraftPriceDestinations } from './use-draft-price-destinations'
import { useDraftTeamWork } from './use-draft-team-work'
import { draftVisualBoardKey, useDraftVisualBoard } from './use-draft-visual-board'
import { useDraftSpecDocumentTemporary } from './use-draft-spec-document-temporary'
import { cacheDraftListPhoto, companyDraftSummaryKey, productDraftDetailKey, reuseDraftListPhoto, useCompanyDraftSummaries } from './use-draft-list'
import {
  formatReleaseGroupLabel,
  isUnassignedReleaseFolder,
  resolveReleaseSchedule,
  seasonToPreviewGroup,
  type PreviewReleaseGroup,
} from './release-schedule-preview'

const designerSummaryYear = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric' })

type BoardFilter = 'all' | 'unassigned' | 'scheduled'
type FolderView = 'drafts' | 'completed'

const folderViewTabs: FilterTab<FolderView>[] = [
  { value: 'drafts', label: '기획안' },
  { value: 'completed', label: '완료 (0)' },
]

const normalizeDraftSearch = (value: string) => value.normalize('NFKC').toLowerCase().trim().replace(/\s+/g, ' ')

function emptyMessage(
  hasAny: boolean,
  myOnly: boolean,
  folderFilter: string,
  boardFilter: BoardFilter,
  brandScope: DraftBrandScope,
  ownerScope: DraftOwnerScope,
) {
  if (hasAny) return '조건에 맞는 기획안이 없습니다.'
  if (myOnly) return '내가 만든 기획안이 없습니다.'
  if (ownerScope === UNASSIGNED_DRAFT_OWNER) {
    return '담당 미정 기획안이 없습니다.'
  }
  if (ownerScope !== 'all') {
    return '이 담당자의 기획안이 없습니다.'
  }
  if (brandScope === UNASSIGNED_DRAFT_BRAND) {
    return '브랜드 미정 기획안이 없습니다. 오른쪽 위에서 추가하세요.'
  }
  if (boardFilter === 'unassigned' || folderFilter === 'unassigned') {
    return '출시 미정인 기획안이 없습니다.'
  }
  if (boardFilter === 'scheduled') {
    return '출시 폴더가 지정된 기획안이 없습니다.'
  }
  if (folderFilter !== 'all') return '이 폴더에 담긴 기획안이 없습니다.'
  return '아직 기획안이 없습니다. 오른쪽 위에서 추가하세요.'
}

export function CompanyDraftsPage() {
  const { profile, session } = useAuth()
  return <DraftLoadingProvider><CompanyDraftsContent key={JSON.stringify([profile?.companyId, profile?.id, profile?.status, session?.user.id])} /></DraftLoadingProvider>
}

function CompanyDraftsContent() {
  useRenderWatch('CompanyDraftsPage')
  const { brands, brandById, loading: brandsLoading, error: brandsError } = useCompanyBrandScope()
  const { profile, session } = useAuth()
  const workAccess = useBasicWorkAccess()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [searchParams, setSearchParams] = useSearchParams()
  const [boardFilter, setBoardFilter] = useState<BoardFilter>('all')
  const [search, setSearch] = useState('')
  const [myOnly, setMyOnly] = useState(false)
  const [completedFolderId, setCompletedFolderId] = useState<string | null>(null)
  const [rowOrderFailure, setRowOrderFailure] = useState<{ folderId: string; message: string } | null>(null)
  const folderParam = searchParams.get('folder')
  const requestedFolder = folderParam ?? searchParams.get('season') ?? 'all'
  const brandScope = (searchParams.get('scope') ?? 'all') as DraftBrandScope
  const canViewByOwner = canViewDraftsByOwner(profile)
  const ownerScope = (
    canViewByOwner ? (searchParams.get('owner') ?? 'all') : 'all'
  ) as DraftOwnerScope
  const companyId = profile?.companyId ?? DEFAULT_COMPANY_ID
  const profileId = profile?.id
  const sheetLayout = useDraftSheetLayout(profileId)
  const brandIdBySlug = useMemo(
    () => new Map(brands.map((item) => [item.slug, item.id])),
    [brands],
  )

  const draftsQuery = useCompanyDraftSummaries(companyId)
  const prices = useDraftPriceRequests('planning')
  const priceDestinations = useDraftPriceDestinations(companyId, profileId,
    profile?.status === 'active' && profile.id === session?.user.id)
  const priceByDraft = useMemo(() => {
    const byDraft = new Map<string, { latest: DraftPriceRequest; reply?: DraftPriceRequest }>()
    for (const request of prices.requests) {
      const current = byDraft.get(request.draftId)
      const latest = !current || request.round > current.latest.round ? request : current.latest
      const reply = request.answeredAt && (!current?.reply || request.round > current.reply.round) ? request : current?.reply
      byDraft.set(request.draftId, { latest, reply })
    }
    return byDraft
  }, [prices.requests])
  const priceListError = prices.query.error ? draftPriceError(prices.query.error, '단가요청을 불러오지 못했습니다.') : ''
  const seasonQueries = useQueries({
    queries: brands.map((item) => ({
      queryKey: ['seasons', item.id] as const,
      queryFn: () => getSeasonsByBrand(item.id),
    })),
    // 기본 반환 배열은 매 렌더 새 참조라 아래 useMemo 가 매번 다시 돈다. list-queries.ts 참고.
    combine: combineListQueries<Season>,
  })

  const drafts = draftsQuery.data ?? emptyList<ProductDraftSummary>()
  const designer = useMemo(() => profile && {
    name: profile.displayName?.trim() || '이름 미등록',
    ...countDesignerDevelopment(drafts, profile),
  }, [drafts, profile])
  const saveChainRef = useRef(new Map<string, Promise<void>>())
  const summaryKey = companyDraftSummaryKey(companyId, profileId)

  function currentDraft(draftId: string) {
    return queryClient.getQueryData<ProductDraftSummary[]>(summaryKey)?.find(item => item.id === draftId)
  }

  function queueDraftSave(
    draftId: string,
    action: string,
    save: (current: ProductDraftSummary, context: DiagnosticContext) => Promise<ProductDraftSummary | ProductDraft>,
    readsSavedDetail = false,
  ) {
    const previous = saveChainRef.current.get(draftId) ?? Promise.resolve()
    // 앞선 저장 실패는 그 호출을 기다린 쪽에 이미 전달됐다. 다음 수정은 이어서 저장한다.
    const task = previous.catch(() => undefined).then(async () => {
      const trace = startWorkflow('app', action)
      try {
        trace.step('check_access')
        if (!profileId || profileId !== session?.user.id) throw new Error('직원 계정을 확인해 주세요.')
        await assertDraftListActor(profileId)
        const current = currentDraft(draftId)
        if (!current) throw new Error('기획안을 찾지 못했습니다.')
        if (!canWriteDraft(workAccess.access, current)) throw new Error('기획안을 수정할 권한이 없습니다.')
        trace.step('validate_input')
        const detailKey = productDraftDetailKey(draftId, profileId, companyId)
        const detailBeforeSave = queryClient.getQueryState<ProductDraft>(detailKey)
        const updated = await trace.run('save', (context) => save(current, context))
        await trace.run('refresh_queries', async () => {
          await assertDraftListActor(profileId)
          const full = 'imageUrl' in updated ? updated : undefined
          const summary = full ? toProductDraftSummary(full) : updated
          if (full) cacheDraftListPhoto(queryClient, full, profileId)
          else reuseDraftListPhoto(queryClient, current, summary, profileId)
          queryClient.setQueryData<ProductDraftSummary[]>(
            summaryKey,
            (current) =>
              current?.map((item) => (item.id === summary.id && item.updatedAt <= summary.updatedAt ? summary : item)),
          )
          const detail = queryClient.getQueryState<ProductDraft>(detailKey)
          if (readsSavedDetail && full && detail?.data && detail.fetchStatus === 'idle' && detail === detailBeforeSave) {
            queryClient.setQueryData(detailKey, full)
            await queryClient.invalidateQueries({ queryKey: ['product-drafts'] })
          } else {
            await Promise.all([
              queryClient.invalidateQueries({ queryKey: ['product-drafts'] }),
              queryClient.invalidateQueries({ queryKey: detailKey, exact: true }),
            ])
          }
        }, { writeOutcome: 'committed' })
        trace.done({ writeOutcome: 'committed' })
        return updated
      } catch (err) {
        trace.fail(err)
        throw err
      }
    })
    saveChainRef.current.set(
      draftId,
      task.then(
        () => undefined,
        () => undefined,
      ),
    )
    return task
  }

  function saveDraftChange(
    draftId: string,
    change: (current: ProductDraft) => ProductDraftInput,
    action = 'draft_save',
    temporaryInformationRevision?: string,
  ) {
    return queueDraftSave(draftId, action, async (listed, context) => {
      const current = await getProductDraftById(draftId)
      await assertDraftListActor(profileId ?? '')
      if (!current || current.companyId !== listed.companyId) throw new Error('기획안 원본을 다시 확인해 주세요.')
      if (!draftListRevisionMatches(listed, current)) {
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: summaryKey, exact: true }),
          queryClient.invalidateQueries({ queryKey: productDraftDetailKey(draftId, profileId, companyId), exact: true }),
        ])
        throw new Error('다른 직원이 기획안을 수정했습니다. 목록을 새로고침했습니다. 변경 내용을 확인한 뒤 다시 저장해 주세요.')
      }
      if (!canWriteDraft(workAccess.access, current)) throw new Error('기획안을 수정할 권한이 없습니다.')
      return updateProductDraft(draftId, tracedInput({ ...change(current), expectedUpdatedAt: listed.updatedAt }, context),
        temporaryInformationRevision)
    }, true)
  }

  const ownerFillRef = useRef(new Set<string>())
  const fillOwnerInQueue = useEffectEvent((draftId: string, creator: string) => {
    void queueDraftSave(draftId, 'draft_save', (current, context) =>
      fillDraftOwner(current, creator, context)).catch((err: unknown) => {
      ownerFillRef.current.delete(draftId)
      console.warn('[drafts] 기획안 작성자 저장 실패', err)
    })
  })
  useEffect(() => {
    const creator = profile?.displayName?.trim()
    if (!creator) return
    for (const draft of drafts) {
      if (draft.owner.trim() || ownerFillRef.current.has(draft.id) || !hasDraftOwnerAccess(workAccess.access, draft)) continue
      ownerFillRef.current.add(draft.id)
      fillOwnerInQueue(draft.id, creator)
    }
  }, [drafts, profile?.displayName, workAccess.access])

  const seasons = useMemo(
    () => flattenListQueries(seasonQueries),
    [seasonQueries],
  )
  const seasonMap = useMemo(
    () => new Map(seasons.map((season) => [season.id, season])),
    [seasons],
  )
  const folderFilter = requestedFolder.toLowerCase() === 'unassigned' || isUnassignedReleaseFolder(seasonMap.get(requestedFolder))
    ? 'unassigned'
    : requestedFolder
  const releaseFoldersByBrand = useMemo(() => {
    const byBrand = new Map<string, Season[]>()
    for (const season of seasons) {
      if (isUnassignedReleaseFolder(season)) continue
      const folders = byBrand.get(season.brandId)
      if (folders) folders.push(season)
      else byBrand.set(season.brandId, [season])
    }
    return byBrand
  }, [seasons])
  const previewGroups = useMemo(() => {
    const byId = new Map<string, PreviewReleaseGroup>()
    for (const season of seasons) {
      if (!isUnassignedReleaseFolder(season)) byId.set(season.id, seasonToPreviewGroup(season))
    }
    return [...byId.values()]
  }, [seasons])

  const ownerAllDrafts = useMemo(
    () =>
      drafts.filter((draft) =>
        matchesDraftOwnerScope(draft.owner, ownerScope) &&
        (!myOnly || (profileId != null && draft.createdBy === profileId)),
      ),
    [drafts, myOnly, ownerScope, profileId],
  )

  const ownerDrafts = useMemo(
    () =>
      ownerAllDrafts.filter((draft) =>
        matchesDraftBrandScope(draft.brandId, brandScope, brandIdBySlug),
      ),
    [brandIdBySlug, brandScope, ownerAllDrafts],
  )

  const targetBrandSlug = brandScope !== 'all' && brandScope !== UNASSIGNED_DRAFT_BRAND ? brandScope : undefined
  const scopedBrand = targetBrandSlug ? brands.find(item => item.slug === targetBrandSlug) : undefined
  const folderOrder = useDraftFolderOrder(scopedBrand?.id,
    profile?.status === 'active' && profile.id === session?.user.id ? profile.id : undefined, companyId)
  const canReorderFolders = Boolean(scopedBrand &&
    (workAccess.access?.legacyEdit || workAccess.access?.operator || canWriteDraft(workAccess.access, null, scopedBrand.id)))

  const scheduleByDraft = useMemo(() => {
    const map = new Map(
      ownerAllDrafts.map((draft) => [
        draft.id,
        resolveReleaseSchedule(draft, seasonMap, [], {}),
      ]),
    )
    return map
  }, [ownerAllDrafts, seasonMap])

  const allScopeCounts = useMemo(
    () => countScheduleRows(ownerAllDrafts, scheduleByDraft),
    [ownerAllDrafts, scheduleByDraft],
  )
  const brandCards = useMemo(() => {
    return brands.map((brand) => {
      const rows = ownerAllDrafts.filter((draft) => draft.brandId === brand.id)
      return { brand, ...countScheduleRows(rows, scheduleByDraft) }
    })
  }, [brands, ownerAllDrafts, scheduleByDraft])

  const unassignedScopeCounts = useMemo(
    () =>
      countScheduleRows(
        ownerAllDrafts.filter((draft) => !draft.brandId),
        scheduleByDraft,
      ),
    [ownerAllDrafts, scheduleByDraft],
  )

  const folderDrafts = useMemo(() => ownerDrafts.filter(draft => {
    const groupId = scheduleByDraft.get(draft.id)?.group?.id
    return matchesDraftFolder(groupId, folderFilter, !folderParam && groupId ? seasonMap.get(groupId)?.code : undefined)
  }), [ownerDrafts, scheduleByDraft, folderFilter, folderParam, seasonMap])

  const folderItems = useMemo(() => {
    const counts = new Map<string, number>()
    for (const draft of ownerDrafts) {
      const id = scheduleByDraft.get(draft.id)?.group?.id
      if (id) counts.set(id, (counts.get(id) ?? 0) + 1)
    }
    const items = previewGroups
      .filter(group => matchesDraftBrandScope(group.brandId, brandScope, brandIdBySlug))
      .map(group => {
        return {
          id: group.id,
          label: formatReleaseGroupLabel(group),
          brandId: group.brandId,
          brandName: scopedBrand ? undefined : brandById.get(group.brandId)?.name,
          name: group.name,
          total: counts.get(group.id) ?? 0,
          editable: seasonMap.has(group.id),
        }
      })
    if (!folderOrder.ids?.length) return items
    const ranks = new Map(folderOrder.ids.map((id, index) => [id, index]))
    return items.sort((a, b) => (ranks.get(a.id) ?? ranks.size) - (ranks.get(b.id) ?? ranks.size))
  }, [ownerDrafts, scheduleByDraft, previewGroups, brandScope, brandIdBySlug, scopedBrand, brandById, seasonMap, folderOrder.ids])
  const selectedFolderIds = folderFilter === 'all' || folderFilter === 'unassigned'
    ? [folderFilter]
    : folderItems.filter(folder => matchesDraftFolder(folder.id, folderFilter, !folderParam ? seasonMap.get(folder.id)?.code : undefined)).map(folder => folder.id)
  const activeFolder = folderFilter === 'all' || folderFilter === 'unassigned'
    ? null
    : folderItems.find((folder) => selectedFolderIds.includes(folder.id)) ?? null
  const showingCompleted = activeFolder !== null && activeFolder.id === completedFolderId
  const rowFolder = !showingCompleted && selectedFolderIds.length === 1 ? activeFolder : null
  const rowFolderId = rowFolder?.id
  const rowFolderBrand = rowFolder?.brandId
  const rowOrder = useDraftFolderRowOrder(rowFolderId,
    profile?.status === 'active' && profile.id === session?.user.id ? profile.id : undefined, companyId)
  const canReorderRows = Boolean(rowFolderBrand &&
    (workAccess.access?.legacyEdit || workAccess.access?.operator || canWriteDraft(workAccess.access, null, rowFolderBrand)))
  const folderRowIds = useMemo(() => {
    if (!rowFolderId) return []
    const remaining = new Set(drafts.filter(draft => draft.seasonId === rowFolderId && draft.brandId === rowFolderBrand).map(draft => draft.id))
    const saved = (rowOrder.ids ?? []).filter(id => remaining.delete(id))
    return [...saved, ...remaining]
  }, [drafts, rowFolderId, rowFolderBrand, rowOrder.ids])
  const rowRanks = useMemo(() => new Map(folderRowIds.map((id, index) => [id, index + 1])), [folderRowIds])
  const canDragRows = canReorderRows && rowOrder.ready && !rowOrder.isPending && !draftsQuery.isFetching && folderRowIds.length > 1

  async function moveDraftPosition(draftId: string, targetId: string, after: boolean) {
    if (!rowFolderId || !canDragRows || !rowRanks.has(draftId) || draftId === targetId) return
    const next = folderRowIds.filter(id => id !== draftId)
    const target = next.indexOf(targetId)
    if (target === -1) return
    next.splice(target + Number(after), 0, draftId)
    if (next.every((id, index) => id === folderRowIds[index])) return
    setRowOrderFailure(null)
    try {
      await rowOrder.reorder(next)
    } catch (cause) {
      setRowOrderFailure({ folderId: rowFolderId, message: cause instanceof Error ? cause.message : '순번을 저장하지 못했습니다.' })
    }
  }

  const unassignedFolderCount = ownerDrafts.filter(draft =>
    matchesDraftFolder(scheduleByDraft.get(draft.id)?.group?.id, 'unassigned'),
  ).length

  const sheetCounts = useMemo(() => {
    let pending = 0
    let scheduled = 0
    let planningOpen = 0
    let mdOpen = 0
    for (const draft of folderDrafts) {
      const schedule = scheduleByDraft.get(draft.id)
      if (schedule?.group) scheduled += 1
      else pending += 1
      if (draft.status === 'open') planningOpen += 1
      if (!schedule?.group || schedule.certainty !== 'confirmed') mdOpen += 1
    }
    return {
      total: folderDrafts.length,
      pending,
      scheduled,
      planningOpen,
      mdOpen,
    }
  }, [folderDrafts, scheduleByDraft])

  const visible = useMemo(() => {
    const filtered = folderDrafts.filter((draft) => {
      const scheduled = Boolean(scheduleByDraft.get(draft.id)?.group)
      if (boardFilter === 'unassigned' && scheduled) return false
      if (boardFilter === 'scheduled' && !scheduled) return false
      return true
    })
    const unranked = rowRanks.size + 1
    return rowRanks.size ? filtered.sort((a, b) => (rowRanks.get(a.id) ?? unranked) - (rowRanks.get(b.id) ?? unranked)) : filtered
  }, [boardFilter, folderDrafts, rowRanks, scheduleByDraft])
  const teamWork = useDraftTeamWork(profileId, visible, !showingCompleted)
  const visualBoard = useDraftVisualBoard(profileId, visible, !showingCompleted)
  const editableVisible = useMemo(() => showingCompleted ? [] : visible.filter(draft => canWriteDraft(workAccess.access, draft)),
    [showingCompleted, visible, workAccess.access])
  const specDocumentTemporarySources = useDraftSpecDocumentTemporary(profileId, editableVisible)
  const searchIndex = useMemo(() => {
    const issuedByDraft = new Map<string, Record<string, { number: string }>>()
    for (const record of teamWork.query.data ?? []) {
      if (record.section === 'md-quantity' && record.issued_style_numbers) {
        issuedByDraft.set(record.draft_id, record.issued_style_numbers)
      }
    }
    return new Map(visible.map(draft => {
      const issued = issuedByDraft.get(draft.id)
      const fields = [draft.nameKo, draft.nameEn, draft.draftNo, draft.draftNo.replaceAll('-', '')]
      for (const color of draft.colors) {
        const number = issued?.[color.id]?.number
        if (typeof number === 'string') fields.push(number)
      }
      return [draft.id, fields.map(normalizeDraftSearch)]
    }))
  }, [visible, teamWork.query.data])
  const searchTerm = normalizeDraftSearch(search)
  const searchResults = useMemo(() => {
    if (!searchTerm) return visible
    const compactNumber = /^[a-z]+[- ]\d+$/.test(searchTerm) ? searchTerm.replace(/[- ]/g, '') : searchTerm
    return visible.filter(draft => searchIndex.get(draft.id)?.some(field => field.includes(searchTerm) || field.includes(compactNumber)))
  }, [searchIndex, searchTerm, visible])
  const searchPositions = useMemo(() => new Map(searchResults.map((draft, index) => [draft.id, index])), [searchResults])
  const searchEmpty = Boolean(!showingCompleted && searchTerm && searchResults.length === 0)
  const canDragSearchRows = canDragRows && (!searchTerm || searchResults.length > 1)

  const loading =
    draftsQuery.isLoading || seasonQueries.loading
  useDraftLoading((loading || brandsLoading) && '기획안과 폴더를 불러오는 중…')
  useDraftLoading(workAccess.isLoading && '기획안 권한을 확인하는 중…')
  useDraftLoading(!showingCompleted && (prices.query.isLoading || teamWork.query.isLoading || visualBoard.query.isLoading) &&
    '단가와 팀별 작업 상태를 불러오는 중…')

  const scopedFolderPending = (brandsLoading || seasonQueries.loading) && Boolean(targetBrandSlug)
    && (!scopedBrand || (folderFilter !== 'all' && folderFilter !== 'unassigned' && !activeFolder))
  function newDraftHref(entry: string | null = null) {
    // Keep an explicit selection even when its lookup fails. The editor checks the target before allowing a save.
    const season = !targetBrandSlug || folderFilter === 'all'
      ? null
      : folderFilter === 'unassigned' ? 'none' : activeFolder?.id ?? folderFilter
    return draftNewPath(targetBrandSlug, {
      season,
      scope: brandScope === UNASSIGNED_DRAFT_BRAND ? UNASSIGNED_DRAFT_BRAND : null,
      entry,
    })
  }

  function setFolderFilter(value: string) {
    setBoardFilter('all')
    setCompletedFolderId(null)
    setSearchParams(prev => {
      const next = new URLSearchParams(prev)
      next.delete('season')
      if (value === 'all') next.delete('folder')
      else next.set('folder', value)
      return next
    }, { replace: true })
  }

  function setBrandScope(value: DraftBrandScope) {
    setBoardFilter('all')
    setCompletedFolderId(null)
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        next.delete('folder')
        next.delete('season')
        if (!value || value === 'all') next.delete('scope')
        else next.set('scope', value)
        return next
      },
      { replace: true },
    )
  }

  async function changeReleaseFolder(draft: ProductDraftSummary, seasonId: string | null) {
    await queueDraftSave(draft.id, 'draft_save_release_folder', (current, context) => {
      if (!current.brandId || current.brandId !== draft.brandId) {
        throw new Error('기획안의 브랜드를 다시 확인해 주세요.')
      }
      const folder = seasonId ? seasonMap.get(seasonId) : undefined
      if (seasonId && (folder?.brandId !== current.brandId || isUnassignedReleaseFolder(folder))) {
        throw new Error('해당 브랜드의 출시 폴더를 다시 선택해 주세요.')
      }
      return saveDraftReleaseFolder(current, seasonId, context)
    })
  }

  return (
    <div>
      <WorkspaceFeedback
        error={draftsQuery.isLoadingError && !draftsQuery.isFetching
          ? workspaceReadError(draftsQuery.error, '기획안 목록을 불러오지 못했습니다.')
          : !brandsLoading && !brands.length && brandsError ? '기획안 브랜드 목록을 불러오지 못했습니다.' : false}
        onRetry={draftsQuery.isLoadingError ? () => { void draftsQuery.refetch() } : undefined}
      />
      <DraftBrandScopeBar
        brandScope={brandScope}
        allScopeCounts={allScopeCounts}
        brandCards={brandCards}
        unassignedScopeCounts={unassignedScopeCounts}
        onSelect={setBrandScope}
        showUnassigned
        unassignedFirst
      />

      <div className="mb-3 border-b border-border pb-2">
        <div className="mb-1 flex flex-wrap gap-x-3 text-[11px] leading-4 text-warning">
          <span>미확정 : 기획 {formatNumber(sheetCounts.planningOpen)}건</span>
          <span>미확정 : MD {formatNumber(sheetCounts.mdOpen)}건</span>
        </div>
        <div className="flex min-w-0 flex-col gap-1.5 lg:flex-row lg:items-start lg:gap-4 xl:gap-6">
          <div className="flex shrink-0 flex-wrap items-center gap-1">
            {brandScope === 'all' && (
              <div className="flex flex-wrap items-center gap-1" role="group" aria-label="기획안 출시 필터">
                <BoardFilterChip
                  selected={boardFilter === 'all'}
                  onSelect={() => setBoardFilter('all')}
                  label="전체"
                  count={sheetCounts.total}
                />
                <BoardFilterChip
                  selected={boardFilter === 'unassigned'}
                  onSelect={() => setBoardFilter('unassigned')}
                  label={UNASSIGNED_DRAFT_FOLDER_LABEL}
                  count={sheetCounts.pending}
                />
                <BoardFilterChip
                  selected={boardFilter === 'scheduled'}
                  onSelect={() => setBoardFilter('scheduled')}
                  label="출시 확정"
                  count={sheetCounts.scheduled}
                />
              </div>
            )}
            <label className="ml-1 inline-flex h-7 cursor-pointer items-center gap-1.5 px-1 text-xs font-medium">
              <input
                type="checkbox"
                className="size-3.5 accent-primary"
                checked={myOnly}
                disabled={!profileId}
                onChange={(event) => setMyOnly(event.currentTarget.checked)}
              />
              my<span className="sr-only"> 내가 만든 기획안만 보기</span>
            </label>
          </div>
          {brandScope !== 'all' && (
            <DraftFolderBar
              key={scopedBrand?.id ?? brandScope}
              folders={folderItems}
              brands={brands.map((brand) => ({ id: brand.id, name: brand.name }))}
              defaultBrandId={scopedBrand?.id}
              selectedIds={selectedFolderIds}
              unassignedCount={unassignedFolderCount}
              onSelect={setFolderFilter}
              onReorder={canReorderFolders && folderOrder.ready ? folderOrder.reorder : undefined}
              reordering={folderOrder.isPending}
              orderError={canReorderFolders ? folderOrder.error : ''}
              onCreate={async (value) => {
                await createSeason(value.brandId, {
                  name: value.name,
                  releaseTiming: '',
                })
                await queryClient.invalidateQueries({ queryKey: ['seasons', value.brandId] })
              }}
            />
          )}
          {!scopedFolderPending && canWriteDraft(workAccess.access) && <Link
            to={newDraftHref()}
            onClick={event => {
              if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.altKey || event.ctrlKey || event.shiftKey) return
              event.preventDefault()
              // The workspace keeps this tab alive. A deliberate new draft starts a new form.
              navigate(newDraftHref(crypto.randomUUID()))
            }}
            className="ml-auto inline-flex h-7 shrink-0 items-center gap-1 self-end rounded-md bg-primary px-2 text-xs font-medium text-primary-foreground hover:bg-primary/90 lg:self-start"
          >
            <Plus className="size-3" aria-hidden="true" />
            기획안 추가
          </Link>}
        </div>
        {designer && (
          <div aria-label="내 상품 개발 현황" role="group" className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 px-1 py-1 text-xs text-muted-foreground">
            <p>{designerSummaryYear.format(new Date())} 디자이너 <strong className="font-semibold text-foreground">{designer.name}</strong></p>
            <p className="flex flex-wrap gap-x-4 gap-y-1 sm:border-l sm:border-border sm:pl-4">
              <span>개발 중 <strong className="font-semibold tabular-nums text-foreground">{draftsQuery.data ? `${formatNumber(designer.inProgress)}건` : '—'}</strong></span>
              <span>개발 완료 <strong className="font-semibold tabular-nums text-foreground">{draftsQuery.data ? `${formatNumber(designer.completed)}건` : '—'}</strong></span>
            </p>
            <p className="sm:border-l sm:border-border sm:pl-4">기여 매출 <strong className="font-semibold tabular-nums text-foreground">0원</strong></p>
          </div>
        )}
      </div>

      {draftsQuery.isError ? (
        <p className="mb-3 text-sm text-danger">기획안을 불러오지 못했습니다.</p>
      ) : null}
      {rowFolderId && rowOrder.error && <p role="status" className="mb-2 text-xs text-muted-foreground">{rowOrder.error}</p>}
      {rowFolderId && rowOrderFailure?.folderId === rowFolderId &&
        <p role="alert" className="mb-2 text-xs text-danger">{rowOrderFailure.message}</p>}

      <DraftBoardView
        key={profileId}
        accountId={profileId}
        layout={sheetLayout}
        showRowOrder={Boolean(rowFolderId)}
        search={search}
        searchEmpty={searchEmpty}
        onSearchChange={setSearch}
        onMoveRow={canDragSearchRows ? (id, target, after) => { void moveDraftPosition(id, target, after) } : undefined}
        label={showingCompleted ? '완료된 기획안 목록' : '기획안 목록'}
        emptyMessage={showingCompleted ? '이 폴더에 완료된 기획안이 없습니다.'
          : loading ? '불러오는 중...'
          : searchEmpty ? '검색 결과가 없습니다.'
          : visible.length === 0 ? emptyMessage(folderDrafts.length > 0, myOnly, folderFilter, boardFilter, brandScope, ownerScope)
          : undefined}
        folderControls={activeFolder ? <>
          <DraftFolderHeading
            folder={activeFolder}
            onUpdate={async (id, name) => {
              const season = seasonMap.get(id)
              const updated = await updateSeason(id, {
                name,
                releaseTiming: '',
                status: season?.status,
              })
              await queryClient.invalidateQueries({ queryKey: ['seasons', updated.brandId] })
            }}
            onDelete={async (id) => {
              const season = seasonMap.get(id)
              await deleteSeason(id)
              if (folderFilter === id) setFolderFilter('all')
              if (season) {
                await queryClient.invalidateQueries({ queryKey: ['seasons', season.brandId] })
              }
            }}
          />
          <FilterTabs
            size="compact"
            tabs={folderViewTabs}
            value={showingCompleted ? 'completed' : 'drafts'}
            onChange={(view) => setCompletedFolderId(view === 'completed' ? activeFolder.id : null)}
            ariaLabel={`${activeFolder.label} 목록 보기`}
          />
          <DraftFolderOpeningDate
            key={`${profileId}:${activeFolder.id}`}
            opening={seasonMap.get(activeFolder.id)?.opening}
            editable={Boolean(workAccess.access?.legacyEdit || workAccess.access?.operator || canWriteDraft(workAccess.access, null, activeFolder.brandId))}
            onSave={async (next, expected) => {
              const queryKey = ['seasons', activeFolder.brandId] as const
              try {
                const opening = await saveSeasonOpening(activeFolder.id, activeFolder.brandId, next, expected)
                await queryClient.cancelQueries({ queryKey })
                queryClient.setQueryData<Season[]>(queryKey, current => current?.map(season => season.id === activeFolder.id ? { ...season, opening } : season))
              } finally {
                await queryClient.invalidateQueries({ queryKey })
              }
            }}
          />
        </> : null}
        tableNotice={!showingCompleted && <>
          {teamWork.query.isError && <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
            <p role="status" className="text-muted-foreground">{teamWork.missingSchema
              ? 'AMD·MD 저장 기능은 공유 DB 적용 후 사용할 수 있습니다.' : 'AMD·MD 저장 정보를 불러오지 못했습니다.'}</p>
            <Button type="button" size="sm" variant="outline" disabled={teamWork.query.isFetching}
              onClick={() => { void teamWork.query.refetch() }}>AMD·MD 다시 조회</Button>
          </div>}
          {visualBoard.query.isError && <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
            <p role="status" className="text-muted-foreground">Visual 팀 저장 상태와 담당자를 불러오지 못했습니다.</p>
            <Button type="button" size="sm" variant="outline" disabled={visualBoard.query.isFetching}
              onClick={() => { void visualBoard.query.refetch() }}>Visual 다시 조회</Button>
          </div>}
        </>}
        renderRows={mode => (mode === 'table' ? visible : searchResults).map(draft => {
                const brand = draft.brandId ? brandById.get(draft.brandId) : undefined
                const price = priceByDraft.get(draft.id)
                const position = rowRanks.get(draft.id)
                const searchPosition = searchPositions.get(draft.id)
                return (
                  <DraftSheetRow
                    key={draft.id}
                    searchHidden={searchPosition === undefined}
                    mode={mode}
                    layout={sheetLayout}
                    draft={draft}
                    rowPosition={rowFolderId && (canReorderRows && position && folderRowIds.length > 1
                      ? <button type="button" className="draft-row-position-handle" draggable={canDragSearchRows} data-draft-order-handle
                          aria-disabled={!canDragSearchRows}
                          aria-label={`${draft.draftNo} 순번 ${position}`} aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
                          title="끌어서 순서 변경 · Alt + 위/아래 방향키"
                          onKeyDown={event => {
                            const after = event.key === 'ArrowDown'
                            if (!canDragSearchRows || !event.altKey || (!after && event.key !== 'ArrowUp')) return
                            event.preventDefault()
                            const offset = after ? 1 : -1
                            const target = searchTerm && searchPosition !== undefined
                              ? searchResults[searchPosition + offset]?.id
                              : folderRowIds[position - 1 + offset]
                            if (target) void moveDraftPosition(draft.id, target, after)
                          }}>{position}</button>
                      : <span className="tabular-nums" aria-label={`${draft.draftNo} 순번 ${position ?? ''}`}>{position}</span>)}
                    teamWork={teamWork.forDraft(draft.id)}
                    visualBoard={visualBoard.forDraft(draft.id)}
                    readOnly={!canWriteDraft(workAccess.access,draft)}
                    informationEditorId={profile?.id}
                    specDocumentTemporarySource={specDocumentTemporarySources.get(draft.id)}
                    brand={brand}
                    releaseFolders={(draft.brandId && releaseFoldersByBrand.get(draft.brandId)) || emptyList<Season>()}
                    onChangeReleaseFolder={(seasonId) => changeReleaseFolder(draft, seasonId)}
                    price={{
                      ...price, loading: prices.query.isPending, error: priceListError,
                      retry: () => { void prices.query.refetch() },
                      destinations: {
                        ...priceDestinations,
                        add: name => priceDestinations.add(draft.id, name),
                        change: (option, name) => priceDestinations.change(draft.id, option, name),
                      },
                      request: () => prices.change({
                        action: 'request', draftId: draft.id, revision: currentDraft(draft.id)?.updatedAt ?? draft.updatedAt, previousId: price?.latest.id ?? null,
                      }),
                      saveManual: async (record) => {
                        await saveDraftChange(draft.id, (current) => {
                          const manualPrice = normalizeDraftManualPrice({ ...record, savedAt: new Date().toISOString() })
                          if (!manualPrice || current.colors.length !== Object.keys(manualPrice.amounts).length ||
                            current.colors.some(color => !Object.hasOwn(manualPrice.amounts, color.id))) {
                            throw new Error('현재 컬러와 입력한 단가를 다시 확인해 주세요.')
                          }
                          const input = draftToInput(current)
                          return { ...input, specs: { ...input.specs, manualPrice } }
                        }, 'draft_price_manual_save')
                      },
                      confirm: async (reply) => {
                        await saveDraftChange(draft.id, (current) => {
                          const amounts = reply.amounts
                          if (reply.id !== price?.latest.id || !reply.answeredAt || !amounts) {
                            throw new Error('최신 회신을 다시 확인해 주세요.')
                          }
                          if (current.colors.length === 0 || current.colors.length !== Object.keys(amounts).length ||
                            current.colors.some(color => !Object.hasOwn(amounts, color.id))) {
                            throw new Error('컬러 구성이 변경됐습니다. 현재 컬러로 단가를 다시 요청해 주세요.')
                          }
                          const input = draftToInput(current)
                          return { ...input, specs: { ...input.specs, confirmedPriceRequestId: reply.id } }
                        }, 'draft_price_confirm')
                      },
                    }}
                    onOpen={() => navigate(draftDetailPath(draft.id))}
                    onNextSample={() => navigate(`${draftDetailPath(draft.id)}#next-sample`)}
                    onReviseSample={id => navigate(`${draftDetailPath(draft.id)}#sample-history-${encodeURIComponent(id)}`)}
                    onSaveColors={async (rows, revision) => {
                      await queueDraftSave(draft.id, 'draft_save_colors', (current, context) =>
                        saveDraftColors(current, rows, revision, context))
                      if (rows.length !== draft.colors.length || rows.some(row => row.photoChange)) {
                        await Promise.all([
                          queryClient.invalidateQueries({ queryKey: draftVisualBoardKey(profileId) }),
                          queryClient.invalidateQueries({ queryKey: ['draft-visual-content', profileId, draft.id] }),
                        ])
                      }
                    }}
                    onSharedPhotoChange={async () => {
                      await Promise.all([
                        queryClient.invalidateQueries({ queryKey: ['product-drafts'] }),
                        queryClient.invalidateQueries({ queryKey: ['product-draft', draft.id] }),
                      ])
                    }}
                    onRenameProduct={async (field, name) => {
                      await saveDraftChange(draft.id, (current) => {
                        const input = draftToInput(current)
                        const other = field === 'nameKo' ? current.nameEn.trim() : current.nameKo.trim()
                        if (!name && !other) {
                          throw new Error('상품 이름을 비울 수 없습니다.')
                        }
                        return { ...input, [field]: name }
                      })
                    }}
                    onSaveSheetValue={async (colorId, changes, applyAll, field, temporaryRevision) => {
                      await saveDraftChange(draft.id, (current) => {
                        const input = draftToInput(current)
                        if (!input.colors.some((color) => color.id === colorId)) {
                          throw new Error('컬러를 찾지 못했습니다.')
                        }
                        if (applyAll && input.colors[0]?.id !== colorId) {
                          throw new Error('컬러 순서가 변경됐습니다. 맨 위 컬러를 확인하고 다시 적용해 주세요.')
                        }
                        const ids = applyAll ? input.colors.map(color => color.id) : [colorId]
                        return {
                          ...input,
                          specs: writeColorSpec(input.specs, ids, changes, field, !applyAll),
                        }
                      }, 'draft_information_save', temporaryRevision)
                    }}
                    onSaveSpecDocument={async (value, temporaryRevision) => {
                      await saveDraftChange(draft.id, current => {
                        const input = draftToInput(current)
                        return { ...input, specs: { ...input.specs, specDocumentConfirmed: true, coating: { ...input.specs.coating, note: value } } }
                      }, 'draft_information_save', temporaryRevision)
                    }}
                    onReopenInformation={async (field, colorId) => {
                      await saveDraftChange(draft.id, current => {
                        if (field !== 'specDoc' && !current.colors.some(color => color.id === colorId)) {
                          throw new Error('컬러를 찾지 못했습니다.')
                        }
                        const input = draftToInput(current)
                        return { ...input, specs: reopenDraftInformation(input.specs, field, colorId) }
                      }, 'draft_information_save')
                    }}
                    onUploadSampleWorkOrder={async (file) => {
                      await saveDraftChange(draft.id, (current) => {
                        const input = draftToInput(current)
                        const sampleWorkOrders = attachSampleWorkOrderFile(
                          input.sampleWorkOrders,
                          file,
                        )
                        return {
                          ...input,
                          sampleWorkOrders,
                          ...legacyWorkOrderFields(sampleWorkOrders),
                        }
                      })
                    }}
                    onReceiveColorSample={async (id) => {
                      await saveDraftChange(draft.id, (current) => {
                        const input = draftToInput(current)
                        return { ...input, specs: { ...input.specs, colorSampleRounds: receiveColorSample(resolveColorSampleRounds(input), id, input.originCountry) } }
                      })
                    }}
                    onSetColorSampleDone={(roundId, colorId, done) => {
                      return saveDraftChange(draft.id, (base) => {
                        const next = draftToInput(base)
                        const round = resolveColorSampleRounds(next).at(-1)
                        if (round?.id !== roundId || !isColorSampleReceived(round)) throw new Error('현재 수령한 컬러샘플을 다시 확인해 주세요.')
                        if (!next.colors.some(color => color.id === colorId && color.name.trim())) throw new Error('현재 등록된 컬러를 다시 확인해 주세요.')
                        return { ...next, specs: { ...next.specs, colorSampleDone: setColorSampleDone(next.specs.colorSampleDone, roundId, colorId, done) } }
                      }).then(() => undefined)
                    }}
                    onUploadColorWorkOrder={async (file) => {
                      await saveDraftChange(draft.id, (current) => {
                        const input = draftToInput(current)
                        return registerDraftSampleStage(input, 'color', file, input.originCountry)
                      })
                    }}
                    onReceiveSample={async (id) => {
                      await saveDraftChange(draft.id, (current) => {
                        const input = draftToInput(current)
                        return { ...input, sampleWorkOrders: receiveSample(input.sampleWorkOrders, id, input.originCountry) }
                      })
                    }}
                    onRequestNextSampleRound={async (file, country) => {
                      await saveDraftChange(draft.id, (current) => {
                        const input = draftToInput(current)
                        const before = latestFilledSampleWorkOrder(input.sampleWorkOrders)?.round
                        const sampleWorkOrders = registerNextReceivedSample(input.sampleWorkOrders, file, country || input.originCountry, input.originCountry)
                        if (latestFilledSampleWorkOrder(sampleWorkOrders)?.round === before) {
                          throw new Error('다음 차수로 넘기지 못했습니다.')
                        }
                        return {
                          ...input,
                          sampleWorkOrders,
                          ...legacyWorkOrderFields(sampleWorkOrders),
                          originCountry: country || input.originCountry,
                        }
                      })
                    }}
                    onToggleConfirm={async (flag: DraftConfirmFlag, next) => {
                      await saveDraftChange(draft.id, (current) => {
                        if (flag === 'nameConfirmed' && next && !hasBothDraftNames(current)) throw new Error(DRAFT_NAMES_REQUIRED)
                        const input = draftToInput(current)
                        return {
                          ...input,
                          specs: { ...input.specs, [flag]: next },
                        }
                      })
                    }}
                    onRenameColor={async (colorId, name) => {
                      const next = name.trim()
                      if (!next) throw new Error('컬러 이름을 입력하세요.')
                      await saveDraftChange(draft.id, (current) => {
                        const input = draftToInput(current)
                        if (!input.colors.some((color) => color.id === colorId)) {
                          throw new Error('컬러를 찾지 못했습니다.')
                        }
                        return {
                          ...input,
                          colors: input.colors.map((color) =>
                            color.id === colorId ? { ...color, name: next } : color,
                          ),
                        }
                      })
                    }}
                  />
                )
        })}
      />

    </div>
  )
}

function BoardFilterChip({
  selected,
  onSelect,
  label,
  count,
}: {
  selected: boolean
  onSelect: () => void
  label: string
  count: number
}) {
  return (
    <Button
      variant="outline"
      size="sm"
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      className={cn(
        'h-7 gap-1 rounded-sm px-1.5 text-[13px]! font-semibold! leading-none! shadow-none',
        selected
          ? 'border-primary/45 text-primary hover:border-primary/65 hover:bg-primary/5'
          : 'border-transparent text-muted-foreground hover:border-border hover:text-foreground',
      )}
    >
      {label}{' '}
      <span className="tabular-nums">{formatNumber(count)}</span>
    </Button>
  )
}

export function DraftsPage() {
  return <CompanyDraftsPage />
}

export function AllDraftsPage() {
  return <CompanyDraftsPage />
}

export function SeasonDraftsPage() {
  return <CompanyDraftsPage />
}
