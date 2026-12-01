import { createWorker, OEM } from 'tesseract.js'

const workerScript = () => new URL('tesseract.js/dist/worker.min.js', import.meta.url).href
const coreScript = () => new URL('tesseract.js-core/tesseract-core-lstm.wasm.js', import.meta.url).href
const koreanModel = () => new URL('@tesseract.js-data/kor/4.0.0_best_int/kor.traineddata.gz', import.meta.url).href
const englishModel = () => new URL('@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz', import.meta.url).href

export async function recognizeVisualAttachment(
  image: Blob, signal: AbortSignal, onProgress: (progress: number) => void,
) {
  signal.throwIfAborted()
  const sameOrigin = (asset: string) => {
    const url = new URL(asset, window.location.href)
    if (url.origin !== window.location.origin) throw new Error('OCR asset origin mismatch')
    return url.href
  }
  const workerAsset = sameOrigin(workerScript())
  const langPath = new URL('./', workerAsset).href.replace(/\/$/, '')
  const models = {
    [langPath + '/kor.traineddata.gz']: sameOrigin(koreanModel()),
    [langPath + '/eng.traineddata.gz']: sameOrigin(englishModel()),
  }
  // Vite fingerprints each model. Resolve Tesseract's expected filenames inside its classic worker.
  const bootstrap = URL.createObjectURL(new Blob([`
    const models = new Map(Object.entries(${JSON.stringify(models)}));
    const fetchModel = self.fetch.bind(self);
    self.fetch = (resource, options) => {
      const model = models.get(String(resource));
      return model ? fetchModel(model, options) : Promise.reject(new Error('Unexpected OCR asset'));
    };
    importScripts(${JSON.stringify(workerAsset)});
  `], { type: 'application/javascript' }))

  const bitmap = await createImageBitmap(image).catch(error => {
    URL.revokeObjectURL(bootstrap)
    throw error
  })
  let worker: Awaited<ReturnType<typeof createWorker>> | undefined
  let cancelled = false
  let cancel = () => {}
  let timer: number | undefined
  try {
    signal.throwIfAborted()
    const canvas = document.createElement('canvas')
    const scale = Math.min(1, 4096 / Math.max(bitmap.width, bitmap.height))
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const context = canvas.getContext('2d')
    if (!context) throw new Error('OCR image conversion failed')
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    const png = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(value => value ? resolve(value) : reject(new Error('OCR image conversion failed')), 'image/png'))
    signal.throwIfAborted()
    const interrupted = new Promise<never>((_, reject) => {
      cancel = () => reject(new DOMException('OCR cancelled', 'AbortError'))
      signal.addEventListener('abort', cancel, { once: true })
      timer = window.setTimeout(() => reject(new Error('OCR timeout')), 120_000)
    })
    let handleError = (_error: unknown) => {}
    const workerError = new Promise<never>((_, reject) => { handleError = reject })
    const recognition = createWorker('kor+eng', OEM.LSTM_ONLY, {
      workerPath: bootstrap,
      workerBlobURL: false,
      corePath: sameOrigin(coreScript()),
      langPath,
      cacheMethod: 'none',
      errorHandler: handleError,
      logger: entry => {
        if (entry.status === 'recognizing text') onProgress(entry.progress)
      },
    }).then(async value => {
      if (cancelled) {
        await value.terminate()
        throw new DOMException('OCR cancelled', 'AbortError')
      }
      worker = value
      return value.recognize(png)
    })
    const result = await Promise.race([recognition, interrupted, workerError])
    return result.data.text.trim()
  } finally {
    cancelled = true
    signal.removeEventListener('abort', cancel)
    window.clearTimeout(timer)
    bitmap.close()
    URL.revokeObjectURL(bootstrap)
    await worker?.terminate()
  }
}
