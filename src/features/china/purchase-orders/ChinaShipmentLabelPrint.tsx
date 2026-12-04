import { shipmentLabelImage, shipmentLabelImages, type ShipmentDocument, type ShipmentDocumentDetails, type ShipmentIssuedBox, type ShipmentLabelItem } from './china-shipment-documents'
import printCss from './china-shipment-label-print.css?inline'

const quantities = new Intl.NumberFormat('ko-KR')
const IMAGE_WAIT_MS = 3_000

function element<Tag extends keyof HTMLElementTagNameMap>(doc: Document, tag: Tag, className = '', text?: string) {
  const node = doc.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

function textRow(doc: Document, className: string, ...values: string[]) {
  const row = element(doc, 'div', 'shipment-label-row ' + className)
  row.append(...values.map(value => element(doc, 'span', '', value)))
  return row
}

function factoryNames(box: ShipmentIssuedBox) {
  return [...new Set(box.items.map(item => item.factory?.name.trim() || box.factory?.name.trim()).filter(Boolean))].join(', ')
}

function shipmentQuantity(item: ShipmentLabelItem) {
  const value = item.shipmentQuantity?.trim()
  if (!value) return '—'
  if (/^\d+$/.test(value)) return quantities.format(BigInt(value)) + ' EA'
  return /\bEA$/i.test(value) ? value : value + ' EA'
}

function singleProduct(doc: Document, item: ShipmentLabelItem) {
  const content = element(doc, 'div', 'shipment-label-body shipment-label-single')
  const visual = textRow(doc, 'shipment-label-image-row', 'IMAGE')
  const photo = element(doc, 'div', 'shipment-label-visual')
  if (item.imageUrl?.trim()) {
    const image = element(doc, 'img', 'shipment-label-photo')
    image.alt = ''
    image.src = item.imageUrl
    photo.append(image)
  }
  photo.append(element(doc, 'strong', 'shipment-label-sku', item.sku ?? ''))
  visual.append(photo)
  const name = textRow(doc, 'shipment-label-item-row', 'ITEM', item.name)
  name.lastElementChild?.classList.add('shipment-label-fit')
  const space = textRow(doc, 'shipment-label-space', '', '')
  content.append(visual, name, space)
  return content
}

function combinedProducts(doc: Document, items: readonly ShipmentLabelItem[]) {
  const content = element(doc, 'div', 'shipment-label-body shipment-label-combined')
  const table = element(doc, 'table', 'shipment-label-products')
  const header = element(doc, 'tr')
  for (const label of ['품번', '상품명', '수량']) {
    const cell = element(doc, 'th', '', label)
    cell.scope = 'col'
    header.append(cell)
  }
  table.append(element(doc, 'thead'))
  table.tHead?.append(header)
  const rows = table.createTBody()
  for (const item of items) {
    const row = rows.insertRow()
    row.append(
      element(doc, 'td', 'shipment-label-product-sku', item.sku ?? ''),
      element(doc, 'td', 'shipment-label-product-name', item.name),
      element(doc, 'td', 'shipment-label-product-quantity', quantities.format(item.quantity) + ' EA'),
    )
  }
  content.append(table)
  return content
}

function boxLabel(doc: Document, details: ShipmentDocumentDetails, box: ShipmentIssuedBox) {
  const label = element(doc, 'article', 'shipment-box-label')
  const number = textRow(doc, 'shipment-label-number', 'C/T NO', 'SD-' + box.sd)
  number.lastElementChild?.classList.add('shipment-label-fit')
  const single = box.items.length === 1 ? box.items[0] : undefined
  const total = box.items.reduce((sum, item) => sum + BigInt(item.quantity), 0n)
  const quantity = single
    ? textRow(doc, 'shipment-label-quantity', "Q'TY", shipmentQuantity(single), quantities.format(single.quantity) + ' / BOX')
    : textRow(doc, 'shipment-label-quantity', "Q'TY", '합계 ' + quantities.format(total) + ' EA', '/ BOX')
  for (const cell of Array.from(quantity.children).slice(1)) cell.classList.add('shipment-label-fit')
  const factories = factoryNames(box)
  const footer = textRow(doc, 'shipment-label-footer', details.shippedOn.replaceAll('-', '.'), factories ? 'MADE IN CHINA (' + factories + ')' : 'MADE IN CHINA')
  footer.lastElementChild?.classList.add('shipment-label-fit')
  label.append(number, single ? singleProduct(doc, single) : combinedProducts(doc, box.items), quantity, footer)
  return label
}

function appendSheets(doc: Document, details: ShipmentDocumentDetails, boxes: readonly ShipmentIssuedBox[]) {
  for (let index = 0; index < boxes.length; index += 2) {
    const sheet = element(doc, 'section', 'shipment-label-sheet')
    for (const box of boxes.slice(index, index + 2)) {
      const label = boxLabel(doc, details, box)
      sheet.append(label, label.cloneNode(true))
    }
    doc.body.append(sheet)
  }
}

async function waitForPhotos(doc: Document) {
  const photos = new Map<string, HTMLImageElement[]>()
  for (const image of doc.querySelectorAll<HTMLImageElement>('.shipment-label-photo')) {
    const copies = photos.get(image.src) ?? []
    copies.push(image)
    photos.set(image.src, copies)
  }
  if (!photos.size) return
  const loaded = new Set<string>()
  let timeout: number | undefined
  try {
    await Promise.race([
      Promise.allSettled([...photos].map(async ([src, images]) => {
        await Promise.all(images.map(image => image.decode()))
        loaded.add(src)
      })),
      new Promise<void>(resolve => { timeout = window.setTimeout(resolve, IMAGE_WAIT_MS) }),
    ])
    for (const [src, images] of photos) if (!loaded.has(src)) images.forEach(image => image.remove())
  } finally {
    window.clearTimeout(timeout)
  }
}

function fitPrintContent(doc: Document) {
  const view = doc.defaultView
  if (!view) return
  for (const cell of doc.querySelectorAll<HTMLElement>('.shipment-label-fit, .shipment-label-sku')) {
    let size = Number.parseFloat(view.getComputedStyle(cell).fontSize)
    while (size > 2 && (cell.scrollHeight > cell.clientHeight + 1 || cell.scrollWidth > cell.clientWidth + 1)) {
      size *= 0.87
      cell.style.fontSize = size + 'px'
    }
  }
  for (const body of doc.querySelectorAll<HTMLElement>('.shipment-label-combined')) {
    const table = body.querySelector('table')
    if (!table) continue
    let scale = 1
    while (table.getBoundingClientRect().height > body.clientHeight + 1 && scale > 0.015) {
      scale *= body.clientHeight / table.getBoundingClientRect().height * 0.98
      table.style.setProperty('--shipment-detail-scale', String(scale))
    }
  }
}

export async function printShipmentLabels(details: ShipmentDocumentDetails & Partial<Pick<ShipmentDocument, 'history'>>, boxes: readonly ShipmentIssuedBox[]): Promise<void> {
  if (!boxes.length) return

  const frame = window.document.createElement('iframe')
  frame.title = '출고 박스 라벨 인쇄'
  frame.tabIndex = -1
  frame.setAttribute('aria-hidden', 'true')
  Object.assign(frame.style, { position: 'fixed', left: '-310mm', top: '0', width: '297mm', height: '210mm', border: '0' })
  window.document.body.append(frame)
  let cleanupTimer: number | undefined
  const cleanup = () => {
    window.clearTimeout(cleanupTimer)
    frame.remove()
  }

  try {
    const target = frame.contentDocument
    const printer = frame.contentWindow
    if (!target || !printer || typeof printer.print !== 'function') throw new Error('인쇄 창을 열 수 없습니다.')
    target.documentElement.lang = 'ko'
    target.title = '출고 박스 라벨'
    target.head.append(element(target, 'style', '', printCss))
    const images = shipmentLabelImages(details.history ?? [])
    const printable = boxes.map(box => box.items.some(item => item.imageRef)
      ? { ...box, items: box.items.map(item => ({ ...item, imageUrl: shipmentLabelImage(item, images) })) }
      : box)
    appendSheets(target, details, printable)
    await Promise.all([target.fonts?.ready, waitForPhotos(target)])
    fitPrintContent(target)
    printer.addEventListener('afterprint', cleanup, { once: true })
    cleanupTimer = window.setTimeout(cleanup, 120_000)
    printer.focus()
    printer.print()
  } catch (error) {
    cleanup()
    throw error
  }
}
