import type { ShipmentDocumentDetails, ShipmentIssuedBox } from './china-shipment-documents'
import printCss from './china-shipment-label-print.css?inline'

const quantities = new Intl.NumberFormat('ko-KR')

export async function printShipmentLabels(details: ShipmentDocumentDetails, boxes: readonly ShipmentIssuedBox[]): Promise<void> {
  if (!boxes.length) return

  const frame = window.document.createElement('iframe')
  frame.title = '출고 박스 라벨 인쇄'
  frame.tabIndex = -1
  frame.setAttribute('aria-hidden', 'true')
  Object.assign(frame.style, { position: 'fixed', left: '-120mm', top: '0', width: '100mm', height: '70mm', border: '0' })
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
    const textElement = (tag: string, text: string) => {
      const node = target.createElement(tag)
      node.textContent = text
      return node
    }
    target.head.append(textElement('style', printCss))
    const labels: { label: HTMLElement; items: HTMLElement; count: number }[] = []
    for (const box of boxes) {
      const label = target.createElement('section')
      label.className = 'shipment-box-label'
      label.append(
        textElement('h1', 'SD-' + box.sd),
        ...(box.factory ? [textElement('p', box.factory.name)] : []),
        textElement('p', `${details.shippedOn} · ${details.shipmentRegion}`),
        textElement('p', '총수량 ' + quantities.format(box.items.reduce((sum, item) => sum + BigInt(item.quantity), 0n)) + '개'),
      )
      const items = target.createElement('ul')
      for (const item of box.items) {
        const line = target.createElement('li')
        line.append(
          textElement('span', [item.sku, item.name].filter(Boolean).join(' · ')),
          textElement('strong', quantities.format(item.quantity) + '개'),
        )
        items.append(line)
      }
      label.append(items)
      target.body.append(label)
      labels.push({ label, items, count: box.items.length })
    }
    await target.fonts?.ready
    for (const { label, items, count } of labels) {
      if (label.scrollHeight <= label.clientHeight) continue
      label.classList.add('compact')
      if (label.scrollHeight > label.clientHeight) {
        label.classList.add('summary')
        items.replaceWith(textElement('p', `품목 ${quantities.format(count)}개 · 상세 납품서 참조`))
      }
    }
    printer.addEventListener('afterprint', cleanup, { once: true })
    cleanupTimer = window.setTimeout(cleanup, 120_000)
    printer.focus()
    printer.print()
  } catch (error) {
    cleanup()
    throw error
  }
}
