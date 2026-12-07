/**
 * Where the browser should load a track's artwork from. Remote (https) covers go through the
 * bot's same-origin `/api/cover` proxy: that keeps the Content-Security-Policy strict and lets the
 * page read the pixels to pick an accent color. `size: 'large'` is for covers drawn big
 * (full-screen player, hover preview): the proxy then serves a higher-resolution variant when the
 * source has one and the original otherwise; small thumbnails stay cheap. Inline (`data:`) and
 * relative URLs, which is what stories and mocks use, are used as they are.
 */
export function coverSrc(src: string | undefined, options: { size?: 'large' } = {}): string | undefined {
  if (!src) return undefined
  if (!/^https:\/\//i.test(src)) return src
  const url = `/api/cover?u=${encodeURIComponent(src)}`
  return options.size === 'large' ? `${url}&size=large` : url
}
