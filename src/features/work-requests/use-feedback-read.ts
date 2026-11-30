import { useRef, useState } from 'react'

/** Track the explicit retry separately from polling and cache refreshes. */
export function useFeedbackRead() {
  const sequence = useRef(0)
  const [result, setResult] = useState({ pending: false, failedAt: 0, attempt: 0 })

  async function run(read: () => Promise<{ isError: boolean; errorUpdatedAt: number }>) {
    const attempt = ++sequence.current
    setResult({ pending: true, failedAt: 0, attempt })
    let failedAt = 0
    try {
      const { isError, errorUpdatedAt } = await read()
      if (isError) failedAt = errorUpdatedAt
    } finally {
      if (attempt === sequence.current) setResult({ pending: false, failedAt, attempt })
    }
  }

  return { ...result, run }
}
