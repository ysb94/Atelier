import type { QueryClient } from '@tanstack/react-query'

const channelName = 'atelier:brand-profile-change'
const changeEvent = 'brand-profile-changed'
const tabId = Math.random().toString(36).slice(2)

function openBrandChannel() {
  try {
    return typeof BroadcastChannel === 'undefined' ? undefined : new BroadcastChannel(channelName)
  } catch {
    return undefined
  }
}

function invalidateBrandProfiles(client: QueryClient) {
  return Promise.all([
    client.invalidateQueries({ queryKey: ['brands'] }),
    client.invalidateQueries({ queryKey: ['brand'] }),
  ])
}

export function refreshBrandProfilesAfterSave(client: QueryClient) {
  const channel = openBrandChannel()
  try {
    channel?.postMessage({ type: changeEvent, sender: tabId })
  } catch {
    // The current tab still refreshes when the browser cannot notify its other tabs.
  } finally {
    channel?.close()
  }
  return invalidateBrandProfiles(client)
}

export function watchBrandProfileChanges(client: QueryClient) {
  const channel = openBrandChannel()
  if (!channel) return

  channel.onmessage = event => {
    if (event.data?.type === changeEvent && event.data.sender !== tabId) {
      void invalidateBrandProfiles(client)
    }
  }
  return () => channel.close()
}
