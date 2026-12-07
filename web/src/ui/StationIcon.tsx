import { CoffeeIcon, FlowerIcon, GlobeIcon, MicrophoneStageIcon, MoonStarsIcon, RadioIcon, StarIcon, TelevisionIcon, type Icon } from '@phosphor-icons/react'

/**
 * The icons a station may name (the built-in stations use these). Kept to a short list so the bundle does not carry the
 * whole Phosphor set; any other name gets the radio icon.
 */
const ICONS: Record<string, Icon> = {
  Coffee: CoffeeIcon,
  Flower: FlowerIcon,
  Globe: GlobeIcon,
  MicrophoneStage: MicrophoneStageIcon,
  MoonStars: MoonStarsIcon,
  Radio: RadioIcon,
  Star: StarIcon,
  Television: TelevisionIcon,
}

/** A radio station's icon (decorative: the station's name is always shown beside it). */
export function StationIcon({ name, className }: { name: string; className?: string }) {
  const Glyph = ICONS[name] ?? RadioIcon
  return <Glyph aria-hidden weight="fill" className={className} />
}
