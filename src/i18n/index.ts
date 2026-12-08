import { de } from './de';
import { en } from './en';
import type { Locale, TranslationDictionary, TranslationKey, TranslationParams } from './types';

export const SUPPORTED_LOCALES: readonly Locale[] = ['de', 'en'];

const dictionaries: Record<Locale, TranslationDictionary> = {
  de,
  en,
};

let currentLocale: Locale = 'de';
const listeners = new Set<(locale: Locale) => void>();

export function isLocale(value: string): value is Locale {
  return value === 'de' || value === 'en';
}

export function formatTemplate(template: string, params?: TranslationParams): string {
  if (!params) {
    return template;
  }
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, name: string) => {
    if (Object.prototype.hasOwnProperty.call(params, name)) {
      const value = params[name];
      if (value !== undefined) {
        return String(value);
      }
    }
    return match;
  });
}

export function t(key: TranslationKey, params?: TranslationParams): string {
  return formatTemplate(dictionaries[currentLocale][key], params);
}

export function getLocale(): Locale {
  return currentLocale;
}

export function setLocale(locale: Locale): void {
  if (!isLocale(locale) || locale === currentLocale) {
    return;
  }
  currentLocale = locale;
  const snapshot = [...listeners];
  for (const listener of snapshot) {
    if (listeners.has(listener)) {
      listener(locale);
    }
  }
}

export function onLocaleChange(cb: (locale: Locale) => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export { de, en };
export type { Locale, TranslationDictionary, TranslationKey, TranslationParams };
