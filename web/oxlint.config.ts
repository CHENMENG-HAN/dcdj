import { defineConfig } from 'oxlint'
import { withBaseline } from 'outtrue'
import recommended from 'outtrue/configs/recommended.json' with { type: 'json' }
import baseline from './lint/design-system-baseline.json' with { type: 'json' }

export default defineConfig(
  withBaseline(
    {
      jsPlugins: recommended.jsPlugins,
      plugins: ['react', 'typescript', 'oxc', 'jsx-a11y'],
      categories: { correctness: 'error' },
      settings: {
        'design-system': {
          primitives: 'src/ui',
        },
      },
      rules: {
        ...recommended.rules,
        'react/rules-of-hooks': 'error',
        'react/only-export-components': ['warn', { allowConstantExport: true }],
        'react/incompatible-library': 'off',
        // role="status" / "group" / "radio" are the documented ARIA patterns for live regions, button
        // groups and custom radio buttons; the suggested native tags (<output>, <fieldset>, <input>)
        // have different semantics and styling, so this stylistic rule is off. axe tests cover real issues.
        'jsx-a11y/prefer-tag-over-role': 'off',
        'design-system/known-tokens': ['error', { theme: ['src/styles/tokens.css'] }],
        'design-system/one-way-imports': ['error', { layers: ['src/ui', 'src/features', 'src/app'] }],
        'design-system/no-inline-style': 'error',
        'design-system/semantic-tokens-only': 'error',
        'design-system/no-theme-overrides': 'error',
        'design-system/no-boolean-variants': 'error',
      },
      overrides: [
        {
          // The search input takes focus when its palette or page opens: that is the whole point of it,
          // and the palette is a modal dialog that returns focus when it closes.
          files: ['src/features/search/**'],
          rules: { 'jsx-a11y/no-autofocus': 'off' },
        },
        {
          files: ['src/ui/**', 'src/dev/**'],
          rules: { 'react/only-export-components': 'off' },
        },
        {
          // Test fixtures legitimately render raw HTML elements to test wrappers and hooks.
          files: ['**/*.test.ts', '**/*.test.tsx', 'src/test/**'],
          rules: { 'design-system/no-rebuilt-primitives': 'off' },
        },
      ],
      ignorePatterns: ['dist', 'lint'],
    },
    baseline,
  ),
)
