/*
 * This file is part of Nurse Scheduling Project, see <https://github.com/j3soon/nurse-scheduling>.
 *
 * Copyright (C) 2023-2026 Johnson Sun
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU Affero General Public License as
 * published by the Free Software Foundation, either version 3 of the
 * License, or (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU Affero General Public License for more details.
 *
 * You should have received a copy of the GNU Affero General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
 */
// This code is mostly AI generated.

import { en } from './en';
import { ru } from './ru';
import { zhTW } from './zh-TW';

export type Locale = 'en' | 'ru' | 'zh-TW';
export type MessageKey = keyof typeof en;
export type Catalog = Record<MessageKey, string>;
export type MessageValues = Record<string, string | number | undefined>;
export type MessageDescriptor = { key: string; values?: MessageValues };
export type Translator = (message: string, values?: MessageValues) => string;
export const catalogs: Record<Locale, Catalog> = { en, ru, 'zh-TW': zhTW };
export const LOCALE_STORAGE_KEY = 'nurse-scheduling-language';
export const localeNames: Record<Locale, string> = { en: 'English', ru: 'Русский', 'zh-TW': '繁體中文' };

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && Object.hasOwn(catalogs, value);
}

export function detectLocale(languages: readonly string[]): Locale {
  for (const language of languages) {
    const normalized = language.toLowerCase();
    if (/^zh(?:$|-hant(?:-|$)|-(?:tw|hk|mo)(?:-|$))/.test(normalized)) return 'zh-TW';
    const base = normalized.split('-')[0];
    if (isLocale(base)) return base;
  }
  return 'en';
}

/** Russian uses three count forms. Other languages use the first form for 1 and the last form otherwise. */
export function countNoun(locale: Locale, count: number, forms: readonly [string, string, string]): string {
  if (locale !== 'ru') return count === 1 ? forms[0] : forms[2];
  const abs = Math.abs(count);
  const lastTwo = abs % 100;
  const last = abs % 10;
  if (last === 1 && lastTwo !== 11) return forms[0];
  if (last >= 2 && last <= 4 && (lastTwo < 12 || lastTwo > 14)) return forms[1];
  return forms[2];
}

export function translator(locale: Locale): Translator {
  return (message, values) => {
    const catalog = catalogs[locale];
    const template = Object.hasOwn(catalog, message) ? catalog[message as MessageKey] : message;
    // Replace once so braces and dollar signs in user values stay literal.
    return template.replace(/\{(\w+)\}/g, (match, key: string) => (
      values && Object.hasOwn(values, key) ? String(values[key]) : match
    ));
  };
}
