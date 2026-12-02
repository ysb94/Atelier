import { getSupabase } from './client'
import { errorMessage } from './map-error'

type PhotoRead = {
  draftId: string
  signal: AbortSignal
  resolve: (url: string | null) => void
  reject: (error: unknown) => void
}

const pending = new Map<string, PhotoRead[]>()
const batchSize = 8

export async function assertDraftListActor(actorId: string) {
  const { data, error } = await getSupabase().auth.getSession()
  if (error || !actorId || data.session?.user.id !== actorId) {
    throw new Error('직원 계정이 변경되었습니다. 다시 조회해 주세요.')
  }
}

async function loadPhotos(companyId: string, actorId: string, reads: PhotoRead[]) {
  let active = reads
  try {
    await assertDraftListActor(actorId)
    active = reads.filter(read => !read.signal.aborted)
    if (!active.length) return
    const ids = [...new Set(active.map(read => read.draftId))]
    const { data, error } = await getSupabase().from('product_drafts')
      .select('id, image_url').eq('company_id', companyId).in('id', ids)
    if (error) throw new Error(errorMessage(error, '대표사진을 불러오지 못했습니다.'))
    await assertDraftListActor(actorId)
    const photos = new Map((data ?? []).map(row => [row.id as string, row.image_url as string | null]))
    for (const read of active) {
      if (!read.signal.aborted) read.resolve(photos.get(read.draftId) ?? null)
    }
  } catch (error) {
    for (const read of active) {
      if (!read.signal.aborted) read.reject(error)
    }
  }
}

async function flushPhotos(key: string, companyId: string, actorId: string) {
  const reads = pending.get(key) ?? []
  pending.delete(key)
  for (let index = 0; index < reads.length; index += batchSize) {
    const batch = reads.slice(index, index + batchSize).filter(read => !read.signal.aborted)
    if (batch.length) await loadPhotos(companyId, actorId, batch)
  }
}

/** Only viewport consumers call this; duplicate readers share their query and transport. */
export function getDraftListPhoto(companyId: string, actorId: string, draftId: string, signal: AbortSignal) {
  return new Promise<string | null>((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason)
      return
    }
    const onAbort = () => reject(signal.reason)
    signal.addEventListener('abort', onAbort, { once: true })
    const read = {
      draftId, signal,
      resolve: (url: string | null) => { signal.removeEventListener('abort', onAbort); resolve(url) },
      reject: (error: unknown) => { signal.removeEventListener('abort', onAbort); reject(error) },
    }
    const key = JSON.stringify([companyId, actorId])
    const queue = pending.get(key)
    if (queue) queue.push(read)
    else {
      pending.set(key, [read])
      setTimeout(() => { void flushPhotos(key, companyId, actorId) }, 16)
    }
  })
}
