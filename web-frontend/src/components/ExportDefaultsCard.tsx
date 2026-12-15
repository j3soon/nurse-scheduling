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
// Show the entries that one Defaults entry stands for, and replace it with them on Expand.
'use client';
import { ReactNode, useState } from 'react';
import { FiChevronDown, FiChevronUp, FiMaximize2 } from 'react-icons/fi';
import { useI18n } from '@/i18n/I18nProvider';

interface ExportDefaultsCardProps<T> {
  title?: string;
  summary: string;
  entries: T[];
  renderEntry: (entry: T) => ReactNode;
  onExpand: () => void;
}

export function ExportDefaultsCard<T>({ title, summary, entries, renderEntry, onExpand }: ExportDefaultsCardProps<T>) {
  const { t } = useI18n();
  const [isOpen, setIsOpen] = useState(false);
  return (
    <div className="space-y-2">
      <h4 className="font-medium text-gray-900">{title ?? t("Defaults")}</h4>
      <p className="text-sm text-gray-600">{summary}</p>
      <div className="flex flex-wrap items-center gap-x-4 text-sm font-medium">
        <button
          type="button"
          aria-expanded={isOpen}
          onClick={() => setIsOpen(!isOpen)}
          className="flex min-h-11 items-center gap-1 text-blue-700 hover:text-blue-900 sm:min-h-0"
        >
          {isOpen ? <FiChevronUp aria-hidden="true" /> : <FiChevronDown aria-hidden="true" />}
          {isOpen ? t("Hide Entries") : t("Show Entries ({value0})", { value0: entries.length })}
        </button>
        <button
          type="button"
          title={t("Replace this card with the entries it generates so you can edit them.")}
          onClick={onExpand}
          className="flex min-h-11 items-center gap-1 text-blue-700 hover:text-blue-900 sm:min-h-0"
        >
          <FiMaximize2 aria-hidden="true" />
          {t("Expand")}
        </button>
      </div>
      {isOpen && (
        <ol className="space-y-2">
          {entries.map((entry, index) => (
            <li key={index} className="rounded-md border border-gray-200 bg-gray-50 px-3 py-2">
              {renderEntry(entry)}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
