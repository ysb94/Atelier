import previewStyles from './visual-attachment-preview.css?inline'

const imageTypes = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/avif', 'image/bmp'])
const textTypes = new Set(['text/plain', 'text/csv', 'text/tab-separated-values', 'text/markdown', 'application/json'])
const videoTypes = new Set(['video/mp4', 'video/webm', 'video/ogg', 'video/quicktime'])
const audioTypes = new Set(['audio/mpeg', 'audio/mp4', 'audio/ogg', 'audio/wav', 'audio/webm'])
const maxPreviewTextBytes = 1024 * 1024

export async function openVisualAttachmentPreview(
  file: { name: string; type: string },
  load: () => Blob | Promise<Blob>,
): Promise<void> {
  const popup = window.open('', '_blank', 'popup,width=1100,height=850')
  if (!popup) throw new Error('미리보기 창을 열 수 없습니다. 팝업을 허용하고 다시 시도해 주세요.')
  popup.opener = null

  const doc = popup.document
  doc.documentElement.lang = 'ko'
  doc.title = file.name
  const style = doc.createElement('style')
  style.textContent = previewStyles
  doc.head.append(style)
  const theme = getComputedStyle(document.documentElement)
  for (const color of ['background', 'foreground', 'card', 'muted', 'muted-foreground', 'border', 'primary', 'primary-foreground']) {
    const token = '--color-' + color
    doc.documentElement.style.setProperty(token, theme.getPropertyValue(token))
  }

  const header = doc.createElement('header')
  const heading = doc.createElement('h1')
  heading.textContent = file.name
  const controls = doc.createElement('div')
  controls.className = 'controls'
  const download = doc.createElement('a')
  download.className = 'download'
  download.textContent = '다운로드'
  download.download = file.name
  const status = doc.createElement('p')
  status.setAttribute('role', 'status')
  status.textContent = '첨부파일을 불러오는 중…'
  const content = doc.createElement('main')
  header.append(heading, controls, status)
  doc.body.replaceChildren(header, content)

  const controller = new AbortController()
  let url: string | undefined
  const openerFocus = document.activeElement
  popup.addEventListener('pagehide', () => {
    controller.abort()
    if (url) URL.revokeObjectURL(url)
    if (openerFocus instanceof HTMLElement && openerFocus.isConnected) openerFocus.focus({ preventScroll: true })
  }, { once: true })
  popup.focus()

  function button(label: string, action: () => void) {
    const element = doc.createElement('button')
    element.type = 'button'
    element.textContent = label
    element.addEventListener('click', action)
    return element
  }

  try {
    const source = await load()
    if (controller.signal.aborted || popup.closed) return
    const declaredType = (file.type || source.type).split(';')[0].trim().toLowerCase()
    const type = (!declaredType || declaredType === 'application/octet-stream') && /\.pdf$/i.test(file.name)
      ? 'application/pdf' : declaredType
    const nativeMedia = imageTypes.has(type) || videoTypes.has(type) || audioTypes.has(type) || type === 'application/pdf'
    // Give only allowlisted native formats an active media type. Other files are downloaded as bytes.
    const blob = new Blob([source], { type: nativeMedia ? type : 'application/octet-stream' })
    url = URL.createObjectURL(blob)
    download.href = url
    controls.append(download)
    status.textContent = ''

    if (imageTypes.has(type)) {
      const image = doc.createElement('img')
      image.alt = file.name
      const viewport = doc.createElement('div')
      viewport.className = 'image-viewport'
      viewport.append(image)
      content.append(viewport)
      let zoom = 1
      const size = button('100%', () => {
        zoom = 1
        resize()
      })
      size.setAttribute('aria-label', '이미지 배율 초기화')
      function resize() {
        size.textContent = Math.round(zoom * 100) + '%'
        const fitWidth = Math.min(image.naturalWidth, Math.max(1, viewport.clientWidth - 32))
        if (fitWidth) image.style.width = Math.max(1, fitWidth * zoom) + 'px'
      }
      image.addEventListener('load', resize, { once: true })
      popup.addEventListener('resize', resize)
      const smaller = button('축소', () => { zoom = Math.max(0.25, zoom - 0.25); resize() })
      const larger = button('확대', () => { zoom = Math.min(4, zoom + 0.25); resize() })
      const recognized = doc.createElement('textarea')
      recognized.readOnly = true
      recognized.rows = 8
      recognized.hidden = true
      recognized.setAttribute('aria-label', '인식한 텍스트')
      content.append(recognized)
      const ocr = button('텍스트 인식', () => {
        ocr.disabled = true
        status.textContent = '한국어와 영어 텍스트 인식을 준비하는 중…'
        void import('./visual-attachment-ocr').then(({ recognizeVisualAttachment }) =>
          recognizeVisualAttachment(blob, controller.signal, progress => {
            if (!controller.signal.aborted) status.textContent = `텍스트 인식 중 ${Math.round(progress * 100)}%`
          }),
        ).then(value => {
          if (controller.signal.aborted) return
          recognized.value = value
          recognized.hidden = !value
          status.textContent = value ? '텍스트 인식 완료' : '인식한 텍스트가 없습니다.'
        }).catch(() => {
          if (!controller.signal.aborted) status.textContent = '텍스트를 인식하지 못했습니다. 다시 시도해 주세요.'
        }).finally(() => {
          if (!controller.signal.aborted) ocr.disabled = !image.naturalWidth
        })
      })
      ocr.disabled = !image.complete || !image.naturalWidth
      image.addEventListener('load', () => { ocr.disabled = false }, { once: true })
      image.addEventListener('error', () => {
        status.textContent = '이미지를 열 수 없습니다. 파일을 다운로드해 주세요.'
      }, { once: true })
      controls.prepend(smaller, size, larger, ocr)
      image.src = url
    } else if (type === 'application/pdf') {
      const signature = await source.slice(0, 5).text()
      if (controller.signal.aborted || popup.closed) return
      if (signature !== '%PDF-') {
        status.textContent = 'PDF 파일을 열 수 없습니다. 파일을 다운로드해 주세요.'
        return
      }
      const viewer = doc.createElement('iframe')
      viewer.src = url
      viewer.title = file.name
      content.append(viewer)
      status.textContent = '브라우저가 PDF를 지원하면 문서의 텍스트를 선택할 수 있습니다.'
    } else if (textTypes.has(type) && source.size <= maxPreviewTextBytes) {
      const value = await source.text()
      if (controller.signal.aborted || popup.closed) return
      const preview = doc.createElement('pre')
      preview.textContent = value
      content.append(preview)
    } else if (audioTypes.has(type) || videoTypes.has(type)) {
      const media = doc.createElement(audioTypes.has(type) ? 'audio' : 'video')
      media.controls = true
      media.addEventListener('error', () => {
        status.textContent = '이 형식을 재생할 수 없습니다. 파일을 다운로드해 주세요.'
      }, { once: true })
      media.src = url
      content.append(media)
    } else {
      status.textContent = '이 파일은 다운로드해 확인할 수 있습니다.'
    }
  } catch {
    if (!controller.signal.aborted && !popup.closed) {
      status.textContent = '첨부파일을 불러오지 못했습니다. 창을 닫고 다시 열어 주세요.'
    }
  }
}
