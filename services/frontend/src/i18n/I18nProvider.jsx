import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  DEFAULT_LANGUAGE,
  LANGUAGE_OPTIONS,
  LANGUAGE_STORAGE_KEY,
  SUPPORTED_LANGUAGES,
  translations,
} from './translations';

const SUPPORTED_LANGUAGE_MAP = new Map(SUPPORTED_LANGUAGES.map((language) => [language.toLowerCase(), language]));
const RTL_LANGUAGES = new Set(['ar']);

function normalizeLanguage(value) {
  const code = String(value || '').trim().toLowerCase();
  const base = code.split('-')[0];
  if (base === 'zh') return 'zh-CN';
  return SUPPORTED_LANGUAGE_MAP.get(code) || SUPPORTED_LANGUAGE_MAP.get(base) || '';
}

function readLanguagePreference() {
  try {
    return normalizeLanguage(window.localStorage.getItem(LANGUAGE_STORAGE_KEY));
  } catch {
    return '';
  }
}

function resolveBrowserLanguage() {
  const browserLanguages = typeof navigator !== 'undefined'
    ? (Array.isArray(navigator.languages) && navigator.languages.length ? navigator.languages : [navigator.language])
    : [];
  for (const language of browserLanguages) {
    const normalized = normalizeLanguage(language);
    if (normalized) return normalized;
  }

  return DEFAULT_LANGUAGE;
}

function readPath(source, path) {
  return String(path || '').split('.').reduce((current, part) => {
    if (!current || typeof current !== 'object') return undefined;
    return current[part];
  }, source);
}

function interpolate(template, params = {}) {
  return String(template).replace(/\{\{\s*(\w+)\s*\}\}/g, (_, key) => (
    Object.prototype.hasOwnProperty.call(params, key) ? String(params[key]) : ''
  ));
}

export const I18nContext = createContext({
  language: DEFAULT_LANGUAGE,
  locale: 'en-US',
  direction: 'ltr',
  isRtl: false,
  preferredLanguage: '',
  languageOptions: LANGUAGE_OPTIONS,
  formatDate: () => '',
  formatDateTime: () => '',
  formatDuration: () => '',
  formatNumber: (value, options) => new Intl.NumberFormat('en-US', options).format(Number(value) || 0),
  formatViews: () => '',
  setLanguage: () => {},
  t: (key, params) => interpolate(readPath(translations[DEFAULT_LANGUAGE], key) || key, params),
});

const LOCALES = {
  ar: 'ar',
  de: 'de-DE',
  en: 'en-US',
  es: 'es-ES',
  fr: 'fr-FR',
  it: 'it-IT',
  ja: 'ja-JP',
  ko: 'ko-KR',
  pt: 'pt-PT',
  ru: 'ru-RU',
  tr: 'tr-TR',
  'zh-CN': 'zh-CN',
};

function parseDate(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function I18nProvider({ children }) {
  const [preferredLanguage, setPreferredLanguage] = useState(readLanguagePreference);
  const [browserLanguage, setBrowserLanguage] = useState(resolveBrowserLanguage);
  const language = preferredLanguage || browserLanguage;

  const setLanguage = useCallback((nextLanguage) => {
    const preference = normalizeLanguage(nextLanguage);
    setPreferredLanguage(preference);
    try {
      if (preference) window.localStorage.setItem(LANGUAGE_STORAGE_KEY, preference);
      else window.localStorage.removeItem(LANGUAGE_STORAGE_KEY);
    } catch {
      // The current session still uses the selected language if storage is blocked.
    }
  }, []);

  useEffect(() => {
    const updateBrowserLanguage = () => setBrowserLanguage(resolveBrowserLanguage());
    window.addEventListener('languagechange', updateBrowserLanguage);
    return () => window.removeEventListener('languagechange', updateBrowserLanguage);
  }, []);

  useEffect(() => {
    const direction = RTL_LANGUAGES.has(language) ? 'rtl' : 'ltr';
    document.documentElement.lang = language;
    document.documentElement.setAttribute('dir', direction);
    document.documentElement.classList.toggle('rtl', direction === 'rtl');
  }, [language]);

  const value = useMemo(() => {
    const locale = LOCALES[language] || LOCALES[DEFAULT_LANGUAGE];
    const direction = RTL_LANGUAGES.has(language) ? 'rtl' : 'ltr';
    const isRtl = direction === 'rtl';

    const t = (key, params = {}) => {
      const localized = readPath(translations[language], key);
      const fallback = readPath(translations[DEFAULT_LANGUAGE], key);
      return interpolate(localized ?? fallback ?? key, params);
    };

    const formatNumber = (value, options = {}) => {
      const numeric = Number(value);
      return new Intl.NumberFormat(locale, options).format(Number.isFinite(numeric) ? numeric : 0);
    };

    const formatDate = (value, options = {}) => {
      const date = parseDate(value);
      if (!date) return '';
      return new Intl.DateTimeFormat(locale, {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        ...options,
      }).format(date);
    };

    const formatDateTime = (value, options = {}) => {
      const date = parseDate(value);
      if (!date) return '';
      return new Intl.DateTimeFormat(locale, {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        ...options,
      }).format(date);
    };

    const formatDuration = (minutes) => {
      const totalMinutes = Math.max(1, Number(minutes || 0));
      if (totalMinutes >= 60) {
        const hours = totalMinutes / 60;
        return t('common.durationHours', {
          value: formatNumber(hours, {
            maximumFractionDigits: hours % 1 === 0 ? 0 : 1,
          }),
        });
      }
      return t('common.durationMinutes', {
        value: formatNumber(Math.round(totalMinutes), { maximumFractionDigits: 0 }),
      });
    };

    const formatViews = (value) => {
      const count = Math.max(0, Number(value || 0));
      return t(language === 'en' && count === 1 ? 'common.singleView' : 'common.viewsCount', { count: formatNumber(count) });
    };

    return {
      language,
      preferredLanguage,
      locale,
      direction,
      isRtl,
      languageOptions: LANGUAGE_OPTIONS,
      formatDate,
      formatDateTime,
      formatDuration,
      formatNumber,
      formatViews,
      setLanguage,
      t,
    };
  }, [language, preferredLanguage, setLanguage]);

  return (
    <I18nContext.Provider value={value}>
      {children}
    </I18nContext.Provider>
  );
}

export function useI18n() {
  return useContext(I18nContext);
}
