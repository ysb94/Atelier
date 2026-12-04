import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useWorkspaceTabActivity } from '@/components/layout/workspace-tab-activity'
import { chinaOutboundPurchaseProductsPrefix, chinaShipmentPurchaseSourcesPrefix } from '@/lib/supabase/china-outbound-purchases'
import {
  listDraftTeamWork, saveDraftTeamWork, type DraftOrderAction, type DraftOrderNumbers, type DraftTeamRecord, type DraftTeamSection, type DraftTeamValues,
} from '@/lib/supabase/draft-team-work'

export type DraftTeamWork = {
  ready: boolean
  records?: ReadonlyMap<DraftTeamSection, DraftTeamRecord>
  reload?: () => Promise<void>
  save: <S extends DraftTeamSection>(section: S, value: DraftTeamValues[S], confirmed: boolean, revision: string | null, styleNumbers?: DraftOrderNumbers, orderAction?: DraftOrderAction) => Promise<string>
}

export function useDraftTeamWork(actorId: string | undefined, drafts: readonly { id: string; companyId?: string; brandId?: string | null }[], enabled = true) {
  const active = useWorkspaceTabActivity()
  const client = useQueryClient()
  const ids = useMemo(() => drafts.map(draft => draft.id).sort(), [drafts])
  const key = ['draft-team-work', actorId, ids] as const
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => listDraftTeamWork(ids, signal),
    enabled: active && enabled && Boolean(actorId) && ids.length > 0,
    retry: false,
    staleTime: 30_000,
  })
  const byDraft = useMemo(() => {
    const map = new Map<string, Map<DraftTeamSection, DraftTeamRecord>>()
    for (const row of query.data ?? []) {
      const records = map.get(row.draft_id) ?? new Map<DraftTeamSection, DraftTeamRecord>()
      records.set(row.section, row)
      map.set(row.draft_id, records)
    }
    return map
  }, [query.data])

  function forDraft(draftId: string): DraftTeamWork {
    return {
      ready: query.isSuccess,
      records: byDraft.get(draftId),
      reload: () => client.invalidateQueries({ queryKey: key, exact: true }),
      async save(section, value, confirmed, revision, styleNumbers, orderAction) {
        const sendToChina = orderAction === 'confirm-and-send-china'
        try {
          const row = await saveDraftTeamWork(draftId, section, value, confirmed, revision, styleNumbers, orderAction)
          await client.cancelQueries({ queryKey: key, exact: true })
          client.setQueryData<DraftTeamRecord[]>(key, current => [
            ...(current ?? []).filter(item => item.draft_id !== draftId || item.section !== section), row,
          ])
          void client.invalidateQueries({ queryKey: ['draft-team-work', actorId], refetchType: 'none' })
          const draft = styleNumbers || sendToChina ? drafts.find(item => item.id === draftId) : undefined
          if (styleNumbers) {
            const brandId = draft?.brandId
            if (brandId) void client.invalidateQueries({ predicate: ({ queryKey: [kind, scope, brands] }) =>
              (kind === 'styles' || kind === 'styles-page' || kind === 'styles-sorted') &&
              (scope === brandId || (scope === 'company' && Array.isArray(brands) && brands.includes(brandId))),
            })
            void client.invalidateQueries({ queryKey: ['brands'] })
          }
          if (sendToChina) {
            void client.invalidateQueries({
              queryKey: chinaOutboundPurchaseProductsPrefix,
              predicate: ({ queryKey }) => queryKey[2] === actorId,
            })
            if (draft?.companyId && actorId) void client.invalidateQueries({
              queryKey: [...chinaShipmentPurchaseSourcesPrefix, draft.companyId, actorId], exact: true,
            })
          }
          return row.revision
        } catch (error) {
          const code = (error as { code?: string })?.code
          if (code === '40001' || (sendToChina && code === 'PT409')) {
            void client.invalidateQueries({ queryKey: key, exact: true })
          }
          throw error
        }
      },
    }
  }
  return { forDraft, query, missingSchema: ['PGRST205', '42P01'].includes((query.error as { code?: string } | null)?.code ?? '') }
}

export function useDraftTeamSection<S extends DraftTeamSection>(
  work: DraftTeamWork, section: S, initial: DraftTeamValues[S], readOnly: boolean,
  prepareTemporarySave?: (value: DraftTeamValues[S]) => DraftTeamValues[S],
) {
  const record = work.records?.get(section) as DraftTeamRecord<S> | undefined
  const [edit, setEdit] = useState<{ value: DraftTeamValues[S]; revision: string | null; dirty: boolean }>()
  const [saving, setSaving] = useState<'manual' | 'temporary'>()
  const inFlight = useRef(false)
  const [error, setError] = useState('')
  const revision = record?.revision ?? null
  const value = edit?.value ?? record?.payload ?? initial
  const busy = Boolean(saving)
  const conflict = Boolean(!busy && edit && edit.revision !== revision)
  const inputLocked = readOnly || saving === 'manual' || !work.ready
  const locked = inputLocked || busy

  function change(update: (previous: DraftTeamValues[S]) => DraftTeamValues[S]) {
    setEdit(previous => ({ value: update(previous?.value ?? value), revision: previous ? previous.revision : revision, dirty: true }))
    setError('')
  }

  async function save(
    confirmed: boolean, payload = value, mode: 'manual' | 'temporary' = 'manual',
    styleNumbers?: DraftOrderNumbers, orderAction?: DraftOrderAction,
  ) {
    if (locked || conflict || inFlight.current) return false
    inFlight.current = true
    setSaving(mode)
    setError('')
    try {
      const savedRevision = await work.save(section, payload, confirmed, edit ? edit.revision : revision, styleNumbers, orderAction)
      setEdit(current => current && current !== edit ? { ...current, revision: savedRevision } : undefined)
      return true
    } catch (failure) {
      const { code, message } = (failure ?? {}) as { code?: string; message?: string }
      const sendToChina = orderAction === 'confirm-and-send-china'
      setError(code === '42501' ? '기획안을 편집할 권한이 없습니다.'
        : code === '40001' || (sendToChina && code === 'PT409') ? '다른 화면에서 먼저 저장했습니다.'
          : section === 'md-quantity' && code === 'P0001' && message ? message
          : section === 'md-quantity' && code === 'PGRST202' ? sendToChina
            ? '공유 DB 적용 후 중국 발주를 확정 및 전송할 수 있습니다.' : '공유 DB 적용 후 발주 수량을 확정할 수 있습니다.'
          : ['22023', '22007', '22008'].includes(code ?? '') ? '컬러 구성 또는 입력값을 다시 확인해 주세요.'
            : sendToChina ? '확정 및 전송 결과를 확인하지 못했습니다. 최신 상태를 다시 조회한 뒤 시도해 주세요.'
            : '저장하지 못했습니다. 입력값을 유지했습니다.')
      return false
    } finally {
      inFlight.current = false
      setSaving(undefined)
    }
  }

  function saveTemporary() {
    if (prepareTemporarySave && edit?.dirty) void save(false, prepareTemporarySave(edit.value), 'temporary')
  }

  const saveAfterTyping = useEffectEvent(saveTemporary)
  const autosave = Boolean(prepareTemporarySave)
  useEffect(() => {
    if (!autosave || !edit?.dirty || locked || conflict || error) return
    const timer = window.setTimeout(() => saveAfterTyping(), 400)
    return () => window.clearTimeout(timer)
  }, [autosave, edit, locked, conflict, error])

  return {
    value, busy, error, locked, inputLocked, conflict, editing: Boolean(edit), dirty: Boolean(edit?.dirty),
    confirmed: Boolean(record?.confirmed && !edit),
    change, save, saveTemporary,
    startEdit: () => setEdit({ value, revision, dirty: false }),
    reset: () => { setEdit(undefined); setError('') },
  }
}

export function matchesTeamColors(saved: object, colors: readonly { id: string }[]) {
  return Object.keys(saved).length === colors.length && colors.every(color => Object.hasOwn(saved, color.id))
}
