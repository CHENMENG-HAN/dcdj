const TILE = 128
const COUNT = 4

let tiles: HTMLCanvasElement[] | null = null

/**
 * Four tiles of random gray noise, made once. (Drawn onto a canvas, not used as CSS background images: the page's
 * Content-Security-Policy does not allow `data:` images.) Empty when there is no 2D context.
 */
export function grainTiles(): HTMLCanvasElement[] {
  if (tiles) return tiles
  const made: HTMLCanvasElement[] = []
  for (let n = 0; n < COUNT; n++) {
    const c = document.createElement('canvas')
    c.width = TILE
    c.height = TILE
    const x = c.getContext('2d')
    if (!x) continue
    const img = x.createImageData(TILE, TILE)
    for (let i = 0; i < img.data.length; i += 4) {
      const v = Math.random() * 255
      img.data[i] = img.data[i + 1] = img.data[i + 2] = v
      img.data[i + 3] = 255
    }
    x.putImageData(img, 0, 0)
    made.push(c)
  }
  tiles = made
  return made
}

/** Test seam. */
export function resetGrainTiles(): void {
  tiles = null
}

/** Fill a grain canvas with one of the tiles, repeated. */
export function paintGrain(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D, index: number): void {
  const all = grainTiles()
  const tile = all[index % Math.max(1, all.length)]
  if (!tile) return
  const pattern = ctx.createPattern(tile, 'repeat')
  if (!pattern) return
  ctx.fillStyle = pattern
  ctx.fillRect(0, 0, canvas.width, canvas.height)
}
