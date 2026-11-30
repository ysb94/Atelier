import { useEffect, useRef, useState } from 'react'
import { workspaceReadError } from '@/components/layout/WorkspaceFeedback'
import { diagnosticError } from '@/lib/diagnostics/workflow-trace'

type ReadResult = { error?: unknown }

/** Keep a dismissed first-load error quiet through polling attempts. */
export function useInitialReadFailure(error: unknown, ready: boolean, key = '') {
  const [failure, setFailure] = useState<{ key: string; error: unknown } | null>(null)
  useEffect(() => {
    if (ready) setFailure(null)
    else if (error) setFailure(previous => previous?.key === key ? previous : { key, error })
  }, [error, ready, key])
  return ready ? null : failure?.key === key ? failure.error : error
}

export function useOperationRefresh(errorMessage: string) {
  const [refreshing, setRefreshing] = useState(false)
  const [refreshError, setRefreshError] = useState<string | false>(false)
  const pending = useRef(false)

  async function refresh(read: () => Promise<ReadResult | readonly unknown[] | void> | void) {
    if (pending.current) return
    pending.current = true
    setRefreshing(true)
    setRefreshError(false)
    try {
      const result = await read()
      const results = Array.isArray(result) ? result.flat(Infinity) : [result]
      const failed = results.find((item): item is ReadResult => Boolean(item && typeof item === 'object' && 'error' in item && item.error))
      if (failed) setRefreshError(workspaceReadError(failed.error, errorMessage))
    } catch (error) {
      setRefreshError(workspaceReadError(error, errorMessage))
    } finally {
      pending.current = false
      setRefreshing(false)
    }
  }

  return { refresh, refreshing, refreshError }
}

/** A missing response does not prove that a write failed. Offer only a read to recover. */
export function operationWriteFeedback(error: unknown, fallback: string) {
  const { category } = diagnosticError(error)
  if (category === 'timeout' || category === 'network' || category === 'database_connection' || category === 'server_error') {
    return '처리 결과를 확인하지 못했습니다. 목록을 다시 조회해 반영 여부를 먼저 확인해 주세요.'
  }
  return fallback
}
