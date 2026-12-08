import { useState } from 'react'
import { CheckCircleIcon } from '@phosphor-icons/react'
import { useReducedMotion } from 'motion/react'
import { Radio, RadioGroup } from 'react-aria-components'
import { useColorScheme } from '@/hooks/useColorScheme.ts'
import { useCoverPalette } from '@/hooks/useCoverPalette.ts'
import { usePrefs } from '@/hooks/usePrefs.ts'
import { msg } from '@/i18n/index.ts'
import { useLastCover } from '@/lib/fx/lastCover.ts'
import { FX_META, isCanvasStyle } from '@/lib/fx/meta.ts'
import { DEMO_COLORS } from '@/lib/fx/palette.ts'
import { FX_STYLE_IDS, isFxStyle, type FxStyle, type Rgb } from '@/lib/fx/types.ts'
import { cn } from '@/lib/utils.ts'
import { FxCanvas } from '@/ui/FxCanvas.tsx'
import { Slider } from '@/ui/index.ts'
import { focusRing } from '@/ui/styles.ts'
import { CoverWash } from '../player/CoverWash.tsx'
import { SettingRow, SettingsSection } from './SettingRow.tsx'

const DEMO_TINT = { h: 175, c: 0.12 }

/**
 * "Full-screen background" (DESIGN.md "Full-screen background effects"): six style cards with live previews, plus intensity and
 * speed. Previews use the last cover that played (or demo colors) and only move while on screen.
 */
export function FxSection() {
  const t = msg.settings.personal.fx
  const { fx, setFx } = usePrefs()
  const scheme = useColorScheme()
  const reduced = useReducedMotion() === true
  const palette = useCoverPalette(useLastCover())
  const colors: readonly Rgb[] = palette.colors ?? DEMO_COLORS
  const [intensityDraft, setIntensityDraft] = useState<number | null>(null)
  const [speedDraft, setSpeedDraft] = useState<number | null>(null)
  const intensity = intensityDraft ?? fx.intensity
  const speed = speedDraft ?? fx.speed
  const still = fx.style === 'classic'

  return (
    <SettingsSection title={t.title} description={t.description}>
      <div className="py-4">
        <RadioGroup aria-label={t.stylesLabel} value={fx.style} onChange={(v) => isFxStyle(v) && setFx({ style: v })} className="grid grid-cols-2 gap-3 lg:grid-cols-3">
          {FX_STYLE_IDS.map((id) => (
            <StyleCard key={id} id={id} colors={colors} tint={palette.tint ?? DEMO_TINT} scheme={scheme} reduced={reduced} intensity={fx.intensity / 100} speed={fx.speed / 100} />
          ))}
        </RadioGroup>
      </div>
      <SettingRow label={t.intensity.label} description={t.intensity.description}>
        {() => (
          <>
            <Slider
              aria-label={t.intensity.label}
              aria-valuetext={t.intensity.valueText(intensity)}
              className="w-40 max-sm:flex-1"
              isDisabled={still}
              minValue={0}
              maxValue={100}
              step={1}
              value={intensity}
              onChange={setIntensityDraft}
              onChangeEnd={(v) => {
                setIntensityDraft(null)
                setFx({ intensity: v })
              }}
            />
            <span aria-hidden className="w-12 text-right text-sm text-text-muted tabular-nums">
              {t.intensity.valueText(intensity)}
            </span>
          </>
        )}
      </SettingRow>
      <SettingRow label={t.speed.label} description={t.speed.description}>
        {() => (
          <>
            <Slider
              aria-label={t.speed.label}
              aria-valuetext={t.speed.valueText((speed / 100).toFixed(1))}
              className="w-40 max-sm:flex-1"
              isDisabled={still}
              minValue={0}
              maxValue={300}
              step={5}
              value={speed}
              onChange={setSpeedDraft}
              onChangeEnd={(v) => {
                setSpeedDraft(null)
                setFx({ speed: v })
              }}
            />
            <span aria-hidden className="w-12 text-right text-sm text-text-muted tabular-nums">
              {t.speed.valueText((speed / 100).toFixed(1))}
            </span>
          </>
        )}
      </SettingRow>
    </SettingsSection>
  )
}

interface StyleCardProps {
  id: FxStyle
  colors: readonly Rgb[]
  tint: { h: number; c: number }
  scheme: 'dark' | 'light'
  reduced: boolean
  intensity: number
  speed: number
}

function StyleCard({ id, colors, tint, scheme, reduced, intensity, speed }: StyleCardProps) {
  const t = msg.settings.personal.fx
  const text = t.styles[id]
  const darkOnly = isCanvasStyle(id) && FX_META[id].forceDark === true
  return (
    <Radio
      value={id}
      className={cn(
        'group flex min-w-0 cursor-default flex-col gap-2 rounded-lg border border-border bg-surface-2 p-2 transition-colors',
        'data-hovered:border-border-strong data-selected:border-accent data-selected:ring-2 data-selected:ring-accent',
        focusRing,
      )}
    >
      <div data-scheme={darkOnly ? 'dark' : undefined} className="relative aspect-16/10 w-full overflow-hidden rounded-md bg-bg" data-fx-preview={id}>
        {isCanvasStyle(id) ? (
          <FxCanvas style={id} colors={colors} scheme={scheme} intensity={intensity} speed={speed} reduced={reduced} pauseOffscreen mini />
        ) : (
          <CoverWash tint={tint} scheme={scheme} />
        )}
      </div>
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-2 text-md font-medium text-text">
            {text.name}
            {darkOnly ? <span className="rounded-xs border border-border-strong px-1.5 text-xs font-normal text-text-muted">{t.darkOnly}</span> : null}
          </span>
          <span className="block text-sm text-text-muted">{text.description}</span>
        </div>
        <CheckCircleIcon aria-hidden weight="fill" className="size-5 shrink-0 text-accent opacity-0 group-data-selected:opacity-100" />
      </div>
    </Radio>
  )
}
