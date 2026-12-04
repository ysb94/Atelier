import assert from 'node:assert/strict'
import { once } from 'node:events'
import { QueryClient } from '@tanstack/react-query'
import { tsImport } from 'tsx/esm/api'

const { refreshBrandProfilesAfterSave, watchBrandProfileChanges } =
  await tsImport('../src/lib/query/brand-profile-cache.ts', import.meta.url)
const client = new QueryClient()
const channel = new BroadcastChannel('atelier:brand-profile-change')
const stop = watchBrandProfileChanges(client)
assert.equal(typeof stop, 'function')
const keys = [['brands'], ['brand', 'managed-brand']]
const seed = () => keys.forEach(key => client.setQueryData(key, {}))

try {
  seed()
  const notification = once(channel, 'message', { signal: AbortSignal.timeout(1000) })
  await refreshBrandProfilesAfterSave(client)
  assert.ok(keys.every(key => client.getQueryState(key)?.isInvalidated))
  const [message] = await notification
  assert.equal(message.data.type, 'brand-profile-changed')
  assert.deepEqual(Object.keys(message.data).sort(), ['sender', 'type'])

  seed()
  const changed = new Promise(resolve => {
    const unsubscribe = client.getQueryCache().subscribe(() => {
      if (keys.every(key => client.getQueryState(key)?.isInvalidated)) {
        unsubscribe()
        resolve(true)
      }
    })
  })
  channel.postMessage({ type: 'brand-profile-changed', sender: 'other-tab' })
  const timeout = new Promise(resolve => setTimeout(() => resolve(false), 1000))
  assert.equal(await Promise.race([changed, timeout]), true)
  console.log('Brand profile cache: same-tab and cross-tab brand queries invalidated, signal contains no brand data')
} finally {
  stop()
  channel.close()
  client.clear()
}
