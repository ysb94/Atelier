const defaultColor = '#1A1A1A'
const svgStart = '<svg xmlns="http://www.w3.org/2000/svg" data-atelier-brand-logo="v1"'
const svgDataUrl = 'data:image/svg+xml;charset=utf-8,'
const defaultLogoPrefix = svgDataUrl + encodeURIComponent(svgStart)
const initialsSegmenter = typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter('en', { granularity: 'grapheme' })
  : undefined

export function isDefaultBrandLogo(value: string | null | undefined): boolean {
  return value?.trim().startsWith(defaultLogoPrefix) ?? false
}

export function createDefaultBrandLogo(name: string, color: string): string {
  const normalized = name.trimStart().slice(0, 96)
    .replace(/[\p{Cc}\p{Cs}\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069\uFFFE\uFFFF]/gu, '')
    .normalize('NFC').trim().toUpperCase()
  const characters = initialsSegmenter
    ? Array.from(initialsSegmenter.segment(normalized), part => part.segment)
    : Array.from(normalized)
  const initials = characters.slice(0, 2).join('') || 'BR'
  const text = initials.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  const swatch = color.trim().toUpperCase()
  const fill = /^#[0-9A-F]{6}$/.test(swatch) ? swatch : defaultColor
  const svg = svgStart + ' width="64" height="64" viewBox="0 0 64 64">'
    + '<rect width="64" height="64" rx="14" fill="' + fill + '"/>'
    + '<text x="32" y="32" dominant-baseline="central" text-anchor="middle" fill="#FFFFFF"'
    + ' font-family="Arial,sans-serif" font-weight="700" font-size="25">' + text + '</text></svg>'
  return svgDataUrl + encodeURIComponent(svg)
}
