import { usePrefs } from '@/hooks/usePrefs.ts'
import { msg } from '@/i18n/index.ts'
import { parseLocalePreference } from '@/lib/locale.ts'
import { parsePreference } from '@/lib/theme.ts'
import { SegmentedControl, Switch } from '@/ui/index.ts'
import { FxSection } from './FxSection.tsx'
import { SettingRow } from './SettingRow.tsx'

/**
 * The viewer's own preferences. A change applies at once (optimistic) and is saved to the server; if that fails the
 * previous value comes back with a toast (usePrefs / lib/prefsSync).
 */
export function PersonalTab() {
  const prefs = usePrefs()
  const t = msg.settings.personal
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-text-muted">{t.description}</p>
      <div className="divide-y divide-border rounded-lg border border-border bg-surface-1 px-4">
        <SettingRow label={t.theme.label} description={t.theme.description}>
          {(ids) => (
            <SegmentedControl
              {...ids}
              options={[
                { id: 'system', label: msg.sidebar.themeSystem },
                { id: 'light', label: msg.sidebar.themeLight },
                { id: 'dark', label: msg.sidebar.themeDark },
              ]}
              value={prefs.theme}
              onChange={(id) => prefs.setTheme(parsePreference(id))}
            />
          )}
        </SettingRow>
        <SettingRow label={t.language.label} description={t.language.description}>
          {(ids) => (
            <SegmentedControl
              {...ids}
              options={[
                { id: 'system', label: msg.sidebar.languageSystem },
                { id: 'en', label: msg.sidebar.languageEnglish },
                { id: 'zh-TW', label: msg.sidebar.languageChinese },
              ]}
              value={prefs.locale}
              onChange={(id) => prefs.setLocale(parseLocalePreference(id))}
            />
          )}
        </SettingRow>
        <SettingRow label={t.upNext.label} description={t.upNext.description}>
          {(ids) => (
            <SegmentedControl
              {...ids}
              options={[
                { id: 'open', label: t.upNext.open },
                { id: 'collapsed', label: t.upNext.collapsed },
              ]}
              value={prefs.upNextOpen ? 'open' : 'collapsed'}
              onChange={(id) => prefs.setUpNextOpen(id === 'open')}
            />
          )}
        </SettingRow>
        <SettingRow label={t.shareLikeActivity.label} description={t.shareLikeActivity.description}>
          {(ids) => <Switch {...ids} isSelected={prefs.shareLikeActivity} onChange={prefs.setShareLikeActivity} />}
        </SettingRow>
      </div>
      <FxSection />
    </div>
  )
}
