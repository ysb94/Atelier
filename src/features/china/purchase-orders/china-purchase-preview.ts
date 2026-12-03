import type { ChinaPurchaseData, ChinaPurchaseReceipt, ChinaPurchaseRound } from './china-purchase-model'

const photo = 'data:image/jpeg;base64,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'

function round(
  id: string,
  number: number,
  orderedOn: string,
  orderedQuantity: number,
  folderId: string,
  receipts: readonly ChinaPurchaseReceipt[] = [],
  source: ChinaPurchaseRound['source'] = 'purchase-management',
): ChinaPurchaseRound {
  return { id, number, source, orderedOn, orderedQuantity, folderId, receipts }
}

export const purchasePreviewData: ChinaPurchaseData = {
  brands: [
    { id: 'mas', code: 'MAS', name: 'Masmarulez', tone: 'mas' },
    { id: 'nee', code: 'NEE', name: 'Neeoru', tone: 'nee' },
    { id: 'voy', code: 'VOY', name: 'Voyatton', tone: 'voy' },
    { id: 'kb', code: 'KB', name: 'KinkBlack', tone: 'kb' },
  ],
  folders: [
    { id: 'season-27', name: '27 SS', brandId: 'voy', openedOn: '2027-02-10', plannedProductCount: 20 },
    { id: 'mas-26', name: '26.12.10', brandId: 'mas' },
    { id: 'nee-25', name: '25.12.10', brandId: 'nee' },
    { id: 'season-26', name: '26 W', brandId: 'voy', openedOn: '2026-02-16', plannedProductCount: 3 },
  ],
  products: [
    { id: 'mas-0522', brandId: 'mas', sku: 'M0522', name: '미니 리본포켓백팩 [포그그린]', imageUrl: photo, factoryIds: ['guangzhou-bags'], rounds: [
      round('mas-0522-1', 1, '2026-09-24', 3000, 'season-27', [
        { id: 'mas-delivery-1', shippedOn: '2026-11-19', quantity: 800, documentNo: 'DN-261119-01' },
        { id: 'mas-delivery-2', shippedOn: '2026-11-29', quantity: 500, documentNo: 'DN-261129-01' },
      ], 'planning'),
      round('mas-0522-2', 2, '2026-10-02', 3000, 'mas-26', [
        { id: 'mas-delivery-3', shippedOn: '2026-11-25', quantity: 2000, documentNo: 'DN-261125-01' },
      ]),
      round('mas-0522-3', 3, '2026-11-08', 2000, 'mas-26'),
      round('mas-0522-4', 4, '2026-11-27', 3300, 'mas-26'),
    ] },
    { id: 'nee-0834', brandId: 'nee', sku: 'N0834', name: '데일리 스트링 파우치 [블랙]', factoryIds: ['yiwu'], rounds: [
      round('nee-0834-1', 1, '2026-09-29', 3000, 'nee-25', [
        { id: 'nee-delivery-1', shippedOn: '2026-11-25', quantity: 2000 },
      ]),
      round('nee-0834-2', 2, '2026-10-15', 3000, 'nee-25'),
    ] },
    { id: 'voy-1046', brandId: 'voy', sku: 'V1046', name: '라이트 트래블 토트 [샌드]', factoryIds: ['yiwu'], rounds: [
      round('voy-1046-1', 1, '2026-10-04', 3300, 'season-27', [], 'planning'),
      round('voy-1046-2', 2, '2026-11-08', 3000, 'season-26'),
    ] },
    { id: 'mas-0524', brandId: 'mas', sku: 'M0524', name: '미니 리본포켓백팩 [블랙]', factoryIds: ['guangzhou-wallets'], rounds: [
      round('mas-0524-1', 1, '2026-11-19', 3000, 'mas-26'),
      round('mas-0524-2', 2, '2026-11-27', 3000, 'mas-26'),
    ] },
  ],
  requests: [
    { roundId: 'mas-0522-3', status: 'pending' },
    { roundId: 'nee-0834-1', status: 'pending' },
    { roundId: 'voy-1046-2', status: 'pending' },
  ],
}

export const purchasePreviewUnreadFolderIds: readonly string[] = ['season-27', 'mas-26']
