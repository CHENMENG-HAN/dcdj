// Cuts the clips that readme.media.ts recorded (test-results/media/clips.json) and joins them into
// docs/assets/demo.gif, 720 px wide. Needs ffmpeg on PATH. Usage: node e2e/media/encode.mjs
import { execFileSync } from 'node:child_process'
import { readFileSync, statSync } from 'node:fs'
import path from 'node:path'

const here = import.meta.dirname
const clips = Object.entries(JSON.parse(readFileSync(path.resolve(here, '../../test-results/media/clips.json'), 'utf8')))
  .sort(([a], [b]) => a.localeCompare(b))
  .map(([, clip]) => clip)
const out = path.resolve(here, '../../../docs/assets/demo.gif')

const FPS = 12
const WIDTH = 720
const inputs = clips.flatMap((c) => ['-ss', c.from.toFixed(2), '-to', c.to.toFixed(2), '-i', c.file])
const cut = clips.map((_, i) => `[${i}:v]fps=${FPS},scale=${WIDTH}:-1:flags=lanczos,setpts=PTS-STARTPTS[v${i}]`)
const join = `${clips.map((_, i) => `[v${i}]`).join('')}concat=n=${clips.length}:v=1:a=0[all]`
const palette = '[all]split[a][b];[a]palettegen=max_colors=160:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle'

execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...inputs, '-filter_complex', [...cut, join, palette].join(';'), '-loop', '0', out], {
  stdio: 'inherit',
})
console.log(`${out}: ${(statSync(out).size / 1024 / 1024).toFixed(1)} MB`)
