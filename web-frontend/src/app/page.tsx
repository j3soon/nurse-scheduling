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

// The home page for Tab "0. Home"
'use client';

import { useI18n } from '@/i18n/I18nProvider';
import { isLocale, localeNames } from '@/i18n/messages';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useRouter } from 'next/navigation';
import { FiChevronDown, FiCheck } from 'react-icons/fi';
import yaml from 'js-yaml';
import PageDocumentationLink from '@/components/PageDocumentationLink';
import { useScheduleSpec } from '@/hooks/useScheduleSpec';
import { DOCUMENTATION_URLS, STATIC_BUILD_URLS } from '@/constants/urls';
import {
  areBuildOriginsEquivalent,
  BuildEntry,
  CURRENT_APP_VERSION,
  fetchReleaseBranches,
  isStableReleaseVersion,
} from '@/utils/version';

export default function Home() {
  const { t, locale, setLocale } = useI18n();
  const router = useRouter();
  const { createNewState, loadFromYaml } = useScheduleSpec();
  const [showConfirmDialog, setShowConfirmDialog] = useState(false);
  const [newScheduleSpecKind, setNewScheduleSpecKind] = useState<'empty' | 'example'>('empty');
  const [isNewScheduleSpecMenuOpen, setIsNewScheduleSpecMenuOpen] = useState(false);
  const [isCreatingScheduleSpec, setIsCreatingScheduleSpec] = useState(false);
  const [newScheduleSpecError, setNewScheduleSpecError] = useState<string | null>(null);
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const currentOrigin = useSyncExternalStore(
    () => () => {},
    () => window.location.origin,
    () => ''
  );
  const [releaseBranches, setReleaseBranches] = useState<BuildEntry[]>([]);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const newScheduleSpecDropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const loadReleaseBranches = async () => {
      const releases = await fetchReleaseBranches();
      setReleaseBranches(releases);
    };
    void loadReleaseBranches();
  }, []);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsDropdownOpen(false);
      }
      if (newScheduleSpecDropdownRef.current && !newScheduleSpecDropdownRef.current.contains(event.target as Node)) {
        setIsNewScheduleSpecMenuOpen(false);
      }
    };
    if (isDropdownOpen || isNewScheduleSpecMenuOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isDropdownOpen, isNewScheduleSpecMenuOpen]);

  const buildUrls = useMemo(() => [...STATIC_BUILD_URLS, ...releaseBranches], [releaseBranches]);

  const currentBuild = useMemo<BuildEntry | null>(() => {
    if (!currentOrigin) return null;
    const found = buildUrls.find((build) => areBuildOriginsEquivalent(build.url, currentOrigin));
    if (found) return found;
    return { label: 'unknown', url: currentOrigin };
  }, [currentOrigin, buildUrls]);

  const handleBuildSelect = (url: string) => {
    setIsDropdownOpen(false);
    if (!areBuildOriginsEquivalent(url, currentOrigin)) {
      window.location.assign(url);
    }
  };

  const handleStartNew = (kind: 'empty' | 'example') => {
    setNewScheduleSpecKind(kind);
    setNewScheduleSpecError(null);
    setIsNewScheduleSpecMenuOpen(false);
    setShowConfirmDialog(true);
  };

  const confirmStartNew = async () => {
    setIsCreatingScheduleSpec(true);
    setNewScheduleSpecError(null);
    try {
      if (newScheduleSpecKind === 'empty') {
        createNewState();
      } else {
        const response = await fetch('/examples/large-ward-with-87-people-2025-11.yaml');
        if (!response.ok) throw new Error("The example Schedule Spec could not be loaded.");
        loadFromYaml(yaml.load(await response.text()));
      }
      setShowConfirmDialog(false);
    } catch (error) {
      setNewScheduleSpecError(error instanceof Error ? error.message : "The Schedule Spec could not be created.");
    } finally {
      setIsCreatingScheduleSpec(false);
    }
  };

  const getBuildLabelColor = (label: string) => {
    if (label === 'unknown') return 'text-orange-600';
    if (label === 'local') return 'text-yellow-600';
    if (label === 'dev') return 'text-blue-600';
    if (label === 'main') return 'text-green-600';
    if (label.startsWith('v')) return 'text-purple-600';
    return 'text-gray-400';
  };

  return (
    // Phones align the content to the top because the banner and tabs are taller than 4rem there.
    <div className="min-h-[calc(100vh-4rem)] flex flex-col items-center justify-start px-4 pt-8 sm:justify-center sm:px-6 sm:pt-0 lg:px-8">
      <div className="w-full max-w-3xl text-center">
        {/* Phones scale the title with the screen width. It stays on one line from 340px wide, */}
        {/* even with wide system fonts such as DejaVu Sans on Linux. */}
        <div className="mb-8 flex items-center justify-center gap-2 sm:gap-3">
          <h1 className="text-[length:min(1.5rem,5.3vw)] font-bold text-gray-800 sm:text-4xl">{t("Nurse Scheduling System")}</h1>
          <PageDocumentationLink href={DOCUMENTATION_URLS.home} label={t("Home")} />
        </div>
        <p className="text-lg text-gray-600 mb-8">
          {t("Welcome to the Nurse Scheduling System. Use the tabs above to navigate.")}</p>
        <div className="mb-8 flex flex-wrap items-center justify-center gap-3">
          <label htmlFor="interface-language" className="text-sm font-medium text-gray-700">
            {t('Language')}
          </label>
          <select
            id="interface-language"
            value={locale}
            onChange={event => {
              if (isLocale(event.target.value)) setLocale(event.target.value);
            }}
            className="min-h-11 rounded-md border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            {Object.entries(localeNames).map(([value, name]) => (
              <option key={value} value={value} lang={value}>{name}</option>
            ))}
          </select>
        </div>
        {!isStableReleaseVersion(CURRENT_APP_VERSION) && (
          <div className="mb-8 p-4 bg-blue-50 border border-blue-200 rounded-lg">
            <p className="text-sm text-blue-800">
              {t("This is a development build. For best compatibility with saved YAML, use a versioned release.")}</p>
          </div>
        )}
        <div className="flex flex-col sm:flex-row gap-4 justify-center">
          <div ref={newScheduleSpecDropdownRef} className="relative flex sm:inline-flex">
            <button
              onClick={() => handleStartNew('empty')}
              className="flex-1 rounded-l-lg bg-blue-600 px-6 py-3 text-white transition-colors hover:bg-blue-700"
            >
              {t("New Schedule Spec")}</button>
            <button
              type="button"
              onClick={() => setIsNewScheduleSpecMenuOpen(previous => !previous)}
              aria-label={t("Choose new Schedule Spec type")}
              aria-expanded={isNewScheduleSpecMenuOpen}
              className="rounded-r-lg border-l border-blue-500 bg-blue-600 px-3 py-3 text-white transition-colors hover:bg-blue-700"
            >
              <FiChevronDown className={`h-5 w-5 transition-transform ${isNewScheduleSpecMenuOpen ? 'rotate-180' : ''}`} />
            </button>
            {isNewScheduleSpecMenuOpen && (
              <div className="absolute left-0 top-full z-20 mt-2 w-64 overflow-hidden rounded-lg border border-gray-200 bg-white text-left shadow-lg">
                <button
                  type="button"
                  onClick={() => handleStartNew('empty')}
                  className="block w-full px-4 py-3 text-sm text-gray-700 hover:bg-gray-50"
                >
                  <span className="block font-medium">{t("Empty Schedule Spec")}</span>
                  <span className="block text-xs text-gray-500">{t("Start without people or shift types.")}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleStartNew('example')}
                  className="block w-full border-t border-gray-100 px-4 py-3 text-sm text-gray-700 hover:bg-gray-50"
                >
                  <span className="block font-medium">{t("87-person example")}</span>
                  <span className="block text-xs text-gray-500">{t("Load the realistic November 2025 testcase.")}</span>
                </button>
              </div>
            )}
          </div>
          <button
            onClick={() => router.push('/dates')}
            className="px-6 py-3 bg-green-600 text-white rounded-lg hover:bg-green-700 transition-colors"
          >
            {t("Continue")}</button>
        </div>
      </div>

      {/* Build Selector Dropdown */}
      {/* Phones show the build selector below the buttons instead of over the page. */}
      <div ref={dropdownRef} className="relative z-10 mt-8 sm:fixed sm:bottom-20 sm:right-8 sm:z-20 sm:mt-0">
        <button
          onClick={() => setIsDropdownOpen(!isDropdownOpen)}
          className="flex items-center gap-1.5 px-3 py-1.5 text-xs bg-white border border-gray-200 rounded-full shadow-sm hover:shadow"
        >
          <span className="text-gray-400">{t("Build:")}</span>
          <span className={`font-semibold ${getBuildLabelColor(currentBuild?.label || '')}`}>
            {currentBuild?.label || 'loading...'}
          </span>
          <FiChevronDown className={`w-3 h-3 transition-transform ${isDropdownOpen ? 'rotate-180' : ''}`} />
        </button>

        {isDropdownOpen && (
          <div className="absolute bottom-full mb-2 left-1/2 -translate-x-1/2 sm:left-auto sm:right-0 sm:translate-x-0 w-64 max-h-64 overflow-y-auto bg-white rounded-lg shadow-lg border border-gray-200">
            {buildUrls.map((build) => (
              <button
                key={build.label}
                onClick={() => handleBuildSelect(build.url)}
                className={`w-full px-3 py-2 text-sm flex items-center gap-2 hover:bg-gray-50 first:rounded-t-lg last:rounded-b-lg ${
                  currentBuild?.label === build.label ? 'bg-blue-50' : ''
                }`}
              >
                <span className={`font-medium w-14 text-left ${getBuildLabelColor(build.label)}`}>{build.label}</span>
                <span className="text-gray-400 text-xs truncate flex-1 text-left">{build.url}</span>
                {currentBuild?.label === build.label && <FiCheck className="w-4 h-4 text-blue-600" />}
              </button>
            ))}
            {currentBuild?.label === 'unknown' && (
              <div className="px-3 py-2 text-sm flex items-center gap-2 bg-orange-50 border-t border-gray-100 rounded-b-lg">
                <span className={`font-medium w-14 text-left ${getBuildLabelColor('unknown')}`}>{t("unknown")}</span>
                <span className="text-gray-400 text-xs truncate flex-1 text-left">{currentOrigin}</span>
                <FiCheck className="w-4 h-4 text-orange-600" />
              </div>
            )}
          </div>
        )}
      </div>

      {/* Confirmation Dialog */}
      {showConfirmDialog && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-lg p-6 max-w-md w-full">
            <h2 className="text-xl font-bold mb-4 text-gray-800">{t("Confirm Reset")}</h2>
            <p className="text-gray-600 mb-6">
              {newScheduleSpecKind === 'empty'
                ? t("Start an empty Schedule Spec? This will reset all your current data.")
                : t("Load the 87-person example? This will reset all your current data.")}
            </p>
            {newScheduleSpecError && <p className="mb-4 text-sm text-red-700" role="alert">{t(newScheduleSpecError)}</p>}
            <div className="flex justify-end gap-4">
              <button
                onClick={() => setShowConfirmDialog(false)}
                disabled={isCreatingScheduleSpec}
                className="px-4 py-2 text-gray-600 hover:text-gray-800 disabled:opacity-50"
              >
                {t("Cancel")}</button>
              <button
                onClick={() => void confirmStartNew()}
                disabled={isCreatingScheduleSpec}
                className="px-4 py-2 bg-red-600 text-white rounded hover:bg-red-700 disabled:cursor-wait disabled:opacity-50"
              >
                {isCreatingScheduleSpec ? t("Loading…") : newScheduleSpecKind === 'empty' ? t("Create empty Schedule Spec") : t("Load example")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
