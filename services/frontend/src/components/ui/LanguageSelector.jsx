import { useI18n } from '../../i18n/I18nProvider';

export default function LanguageSelector() {
  const { language, languageOptions, preferredLanguage, setLanguage, t } = useI18n();
  const deviceLanguage = languageOptions.find((option) => option.code === language);

  return (
    <label className="block min-w-0">
      <span className="sr-only">{t('common.languageSelector')}</span>
      <select
        value={preferredLanguage}
        onChange={(event) => setLanguage(event.target.value)}
        className="focus-ring h-11 w-full rounded-control border border-[var(--border-subtle)] bg-[var(--surface-container-low)] px-3 text-sm font-medium text-[var(--text-primary)]"
      >
        <option value="">
          {t('settings.deviceLanguage')}{!preferredLanguage && deviceLanguage ? ` · ${deviceLanguage.nativeLabel}` : ''}
        </option>
        {languageOptions.map((option) => (
          <option key={option.code} value={option.code} lang={option.code} dir="auto">
            {option.nativeLabel}
          </option>
        ))}
      </select>
    </label>
  );
}
