import { Check, Monitor, MoonStar, Sun } from 'lucide-react';
import { useI18n } from '../i18n/I18nProvider';
import { ACCENT_OPTIONS, useTheme } from '../components/ui/ThemeProvider';

const MODE_OPTIONS = [
  { key: 'light', label: 'settings.light', Icon: Sun },
  { key: 'dark', label: 'settings.dark', Icon: MoonStar },
  { key: 'system', label: 'ux5.systemMode', description: 'ux5.systemModeDescription', Icon: Monitor },
];

export default function AppearancePreferences() {
  const { t } = useI18n();
  const { mode, setMode, accent, setAccent } = useTheme();

  return (
    <div className="grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
      <fieldset className="min-w-0 rounded-control border border-[var(--border-subtle)] px-3 pb-3 pt-1 sm:px-4 sm:pb-4">
        <legend className="title-lg px-2">{t('settings.themeTitle')}</legend>
        <div className="mt-2 grid gap-2.5 sm:grid-cols-3">
          {MODE_OPTIONS.map(({ key, label, description, Icon }) => (
            <label key={key} className="relative flex min-w-0 cursor-pointer flex-col">
              <input
                className="peer sr-only"
                type="radio"
                name="theme-mode"
                value={key}
                checked={mode === key}
                onChange={() => setMode(key)}
              />
              <span className="focus-ring motion-interactive relative flex flex-1 items-start gap-2.5 rounded-control border border-[var(--border-subtle)] bg-[var(--surface-container-low)] p-3 peer-checked:border-[var(--accent-primary)] peer-checked:bg-[var(--hover-accent-soft)] peer-focus-visible:ring-2 peer-focus-visible:ring-offset-2 sm:flex-col 2xl:flex-row">
                <Icon size={19} className="shrink-0 text-[var(--accent-primary)]" aria-hidden="true" />
                <span className="min-w-0 pe-4 [overflow-wrap:anywhere]">
                  <span className="block text-sm font-bold">{t(label)}</span>
                  {description && <span className="mt-1 block text-xs leading-relaxed text-[var(--text-secondary)]">{t(description)}</span>}
                </span>
              </span>
              <Check size={16} className="pointer-events-none absolute end-2.5 top-3 hidden text-[var(--accent-primary)] peer-checked:block" aria-hidden="true" />
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className="min-w-0 rounded-control border border-[var(--border-subtle)] px-3 pb-3 pt-1 sm:px-4 sm:pb-4">
        <legend className="title-lg px-2">{t('ux5.accentColor')}</legend>
        <div className="mt-2 grid grid-cols-3 gap-2.5 md:grid-cols-6 xl:grid-cols-3 2xl:grid-cols-6">
          {ACCENT_OPTIONS.map((value) => (
            <label key={value} className="min-w-0 cursor-pointer">
              <input
                className="peer sr-only"
                type="radio"
                name="accent-color"
                value={value}
                checked={accent === value}
                onChange={() => setAccent(value)}
              />
              <span className="focus-ring motion-interactive relative flex h-full min-h-20 min-w-0 flex-col items-center justify-center gap-2 rounded-control border border-[var(--border-subtle)] p-2 text-center text-xs font-semibold peer-checked:border-[var(--accent-primary)] peer-checked:bg-[var(--hover-accent-soft)] peer-focus-visible:ring-2 peer-focus-visible:ring-offset-2 [overflow-wrap:anywhere]">
                <span data-accent={value} className="accent-swatch size-8 rounded-[0.65rem]" aria-hidden="true">
                  {accent === value && <Check size={18} />}
                </span>
                {t(`ux5.accent.${value}`)}
              </span>
            </label>
          ))}
        </div>
      </fieldset>
    </div>
  );
}
