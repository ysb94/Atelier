export const liveChannelMallsPath = '/__atelier-sabangnet-live/channel-malls'
export const liveChannelDescriptionPath = '/__atelier-sabangnet-live/channel-description'
export const maxLiveChannelDescriptionBytes = 512 * 1024

export type LiveChannelMall = { shopCode: string; shopName: string }
export type LiveChannelDescriptionError = 'invalid_input' | 'not_configured' | 'authentication' | 'permission'
  | 'not_found' | 'conflict' | 'vendor_rejected' | 'unverified' | 'lookup' | 'unavailable' | 'busy'

export type LiveChannelMallsResult = { malls: LiveChannelMall[]; partial: boolean }
  | { error: LiveChannelDescriptionError; reason?: string }

export type LiveChannelDescriptionRequest = {
  productCode: string
  customProductCode: string
  shopCode: string
  detailHtml: string
}

export type LiveChannelDescriptionResult =
  | { status: 'registered' | 'updated'; productCode: string; customProductCode: string; shopCode: string }
  | { error: LiveChannelDescriptionError; reason?: string }
