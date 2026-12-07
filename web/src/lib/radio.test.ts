import { beforeEach, describe, expect, it } from 'vitest'
import { localeStore } from '@/lib/locale.ts'
import { vi } from 'vitest'
import { api } from '@/api/client.ts'
import { loadRadioStations, resetRadioStations } from './radioStations.ts'
import { canManageTrack, queueRequestedBy, requesterName } from './requester.ts'
import { hexToRgb, stationGradient, stationName, stationPalette } from './radio.ts'

const station = { id: 'jazz', name: { en: 'Chill & Jazz', 'zh-TW': 'Chill／爵士' }, colors: ['#b7791f', '#1e3a5f'], icon: 'MoonStars', available: true }

beforeEach(() => localeStore.set('zh-TW'))

describe('radio helpers', () => {
  it("names the station in the viewer's language", () => {
    expect(stationName(station)).toBe('Chill／爵士')
    localeStore.set('en')
    expect(stationName(station)).toBe('Chill & Jazz')
  })

  it('reads colours and builds the gradient', () => {
    expect(hexToRgb('#B7791F')).toEqual([183, 121, 31])
    expect(hexToRgb('red')).toEqual([128, 128, 128])
    expect(stationGradient(station)).toBe('linear-gradient(135deg, #b7791f, #1e3a5f)')
  })

  it('turns the colours into a five-colour palette with a tint for the classic wash', () => {
    const p = stationPalette(station)
    expect(p.colors).toEqual([[183, 121, 31], [30, 58, 95], [183, 121, 31], [30, 58, 95], [183, 121, 31]])
    expect(p.tint.c).toBeGreaterThan(0)
  })
})

describe('radio as a requester', () => {
  const radio = { id: 'radio', name: 'Lo-fi' }

  it('is named after its station, and anyone may skip its tracks', () => {
    expect(requesterName(radio)).toBe('Lo-fi')
    expect(queueRequestedBy(radio)).toBe('由電台「Lo-fi」播出')
    expect(canManageTrack({ requestedBy: radio }, { dj: false, userId: 'u1' })).toBe(true)
    expect(canManageTrack({ requestedBy: { id: 'radio:lofi', name: 'Lo-fi' } }, { dj: false, userId: 'u1' })).toBe(true)
    expect(canManageTrack({ requestedBy: { id: 'u2', name: 'X' } }, { dj: false, userId: 'u1' })).toBe(false)
  })
})

describe('station names follow the viewer', () => {
  it("names a station requester in the viewer's language once the stations are loaded, the server's name until then", async () => {
    resetRadioStations()
    const mandopop = { id: 'mandopop', name: { en: 'Mandopop', 'zh-TW': '華語流行' }, colors: ['#000000', '#ffffff'], icon: 'MicrophoneStage', available: true }
    const member = { id: 'radio:mandopop', name: 'Mandopop' } // what a server whose Discord language is English sends
    expect(requesterName(member)).toBe('Mandopop')
    vi.spyOn(api, 'radioStations').mockResolvedValue({ stations: [mandopop] })
    await loadRadioStations()
    expect(requesterName(member)).toBe('華語流行')
    expect(queueRequestedBy(member)).toBe('由電台「華語流行」播出')
    resetRadioStations()
    vi.restoreAllMocks()
  })
})
