async function waitForPrintImages(root: HTMLElement) {
  const deadline = performance.now() + 15_000
  let readyChecks = 0
  while (root.isConnected && performance.now() < deadline && readyChecks < 2) {
    const loading = root.querySelector('.photo-thumb[aria-busy="true"]') ||
      Array.from(root.querySelectorAll<HTMLImageElement>('td.photo img')).some((image) => !image.complete)
    // A failed image can render a fallback source on the next pass.
    readyChecks = loading ? 0 : readyChecks + 1
    if (readyChecks < 2) await new Promise<void>((resolve) => window.setTimeout(resolve, 80))
  }
}

export async function printLogisticsDocument(root: HTMLElement, applyPrintMode: () => void) {
  await waitForPrintImages(root)
  if (!root.isConnected) return
  applyPrintMode()
  await new Promise<void>((resolve) => {
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve()))
  })
  if (root.isConnected) window.print()
}
