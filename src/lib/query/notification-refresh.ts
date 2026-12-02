import type { Query, QueryClient, QueryKey } from '@tanstack/react-query'
import { readPollInterval, sharedReadPolicy } from './shared-read-policy'

type RefreshReason = 'initial' | 'resume' | 'change'
type PendingRefresh = { reason: RefreshReason; dueAt: number; waiting: boolean }
const debounceMs = 150
const failureDelay = readPollInterval(0)

/** Coalesce background refresh signals without interrupting an active read. */
export function createNotificationRefresh(cache: QueryClient, allowBackground = () => false) {
  const queries = cache.getQueryCache()
  const pending = new Map<Query, PendingRefresh>()
  let timer: ReturnType<typeof setTimeout> | undefined
  let disposed = false

  function schedule() {
    clearTimeout(timer)
    if (document.visibilityState !== 'visible' && !allowBackground()) return
    let next = Infinity
    for (const item of pending.values()) {
      if (!item.waiting) next = Math.min(next, item.dueAt)
    }
    if (Number.isFinite(next)) timer = setTimeout(flush, Math.max(0, next - Date.now()))
  }

  function flush() {
    if (document.visibilityState !== 'visible' && !allowBackground()) return
    const now = Date.now()
    const ready = new Set<Query>()
    for (const [query, item] of pending) {
      if (item.waiting || item.dueAt > now) continue
      const { fetchStatus, status, isInvalidated, dataUpdatedAt, errorUpdatedAt } = query.state
      if (fetchStatus !== 'idle' && item.reason === 'change') {
        item.waiting = true
        continue
      }
      if (item.reason === 'change' && status === 'error') {
        // Keep a real change pending even for a cache consumer without its own poll.
        const retryAt = errorUpdatedAt + (failureDelay(query) || 0)
        if (retryAt > now) {
          item.dueAt = retryAt
          continue
        }
      }
      pending.delete(query)
      if (fetchStatus !== 'idle') continue
      if (item.reason === 'initial' && (!query.isActive() || status === 'error' ||
          (status === 'success' && !isInvalidated && now - dataUpdatedAt < sharedReadPolicy.staleTime))) continue
      ready.add(query)
    }
    if (ready.size) void cache.invalidateQueries({ predicate: query => ready.has(query) }, { cancelRefetch: false })
    schedule()
  }

  const unsubscribe = queries.subscribe(event => {
    const item = pending.get(event.query)
    if (!item) return
    // A read that starts after the signal already covers the pending change.
    if (event.type === 'removed' || (event.type === 'updated' && event.action.type === 'fetch')) {
      pending.delete(event.query)
    } else if (event.type === 'updated' && item.waiting && event.query.state.fetchStatus === 'idle') {
      item.waiting = false
    } else return
    schedule()
  })
  document.addEventListener('visibilitychange', schedule)

  return {
    request(queryKey: QueryKey, reason: RefreshReason, exact = false) {
      if (disposed) return
      const dueAt = Date.now() + debounceMs
      for (const query of queries.findAll({ queryKey, exact })) {
        const previous = pending.get(query)
        const nextReason = previous?.reason === 'change' || reason === 'change' ? 'change'
          : previous?.reason === 'resume' ? 'resume' : reason
        pending.set(query, { reason: nextReason, dueAt,
          waiting: nextReason === 'change' && query.state.fetchStatus !== 'idle' })
      }
      schedule()
    },
    dispose() {
      disposed = true
      clearTimeout(timer)
      pending.clear()
      unsubscribe()
      document.removeEventListener('visibilitychange', schedule)
    },
  }
}
