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

// Utility functions for anonymizing exported scheduling state.
import {
  SHIFT_AFFINITY,
  SHIFT_COUNT,
  SHIFT_REQUEST,
  SHIFT_TYPE_REQUIREMENT,
  SHIFT_TYPE_SUCCESSIONS
} from '@/types/scheduling';
import type { Preference } from '@/types/scheduling';
import type { ScheduleSpecState } from '@/hooks/useScheduleSpec';
import { mapReferenceIdTree } from '@/utils/referenceIds';
import { expandColumnDefaults, getTemplateLeadingColumns, mapPeopleDisplayRules } from '@/hooks/schedulingExportConfig';
import { readExportColumns, withExportColumns } from '@/compat/exportLayout';

export interface SchedulingAnonymizationOptions {
  anonymizePeopleItems: boolean;
  anonymizePeopleGroups: boolean;
  removeDescriptions?: boolean;
  // Replace the descriptions that the workbook shows with placeholders that the browser restores.
  useWorkbookDescriptionPlaceholders?: boolean;
}

export interface SchedulingAnonymizationResult {
  state: ScheduleSpecState;
  originalIdByAnonymizedId: Map<string, string>;
  originalDescriptionByPlaceholder: Map<string, string>;
}

function buildIdMap(ids: string[], prefix: string, usedIds: Set<string>): Map<string, string> {
  const idMap = new Map<string, string>();
  let nextIndex = 1;

  ids.forEach(id => {
    let anonymizedId = `${prefix}${nextIndex}`;
    while (usedIds.has(anonymizedId)) {
      nextIndex += 1;
      anonymizedId = `${prefix}${nextIndex}`;
    }
    idMap.set(id, anonymizedId);
    usedIds.add(anonymizedId);
    nextIndex += 1;
  });

  return idMap;
}

function anonymizePreference(pref: Preference, anonymizeIds: (ids: string[]) => string[], anonymizeId: (id: string) => string): Preference {
  if (pref.type === SHIFT_TYPE_REQUIREMENT) {
    return { ...pref, qualifiedPeople: anonymizeIds(pref.qualifiedPeople) };
  }
  if (pref.type === SHIFT_REQUEST || pref.type === SHIFT_TYPE_SUCCESSIONS || pref.type === SHIFT_COUNT) {
    return { ...pref, person: anonymizeIds(pref.person) };
  }
  if (pref.type === SHIFT_AFFINITY) {
    return {
      ...pref,
      people1: mapReferenceIdTree(pref.people1, anonymizeId) as typeof pref.people1,
      people2: mapReferenceIdTree(pref.people2, anonymizeId) as typeof pref.people2
    };
  }
  return pref;
}

export function removeDescriptionFields<T>(value: T): T {
  if (Array.isArray(value)) {
    return (value as unknown[]).map(item => removeDescriptionFields(item)) as T;
  }
  if (value instanceof Date || value === null || typeof value !== 'object') {
    return value;
  }

  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => key !== 'description')
      .map(([key, item]) => [key, removeDescriptionFields(item)])
  ) as T;
}

// Style rule descriptions label the workbook legend, and preference descriptions appear in the review sheets.
// The same text gets the same placeholder, so the legend still merges equal labels.
function withWorkbookDescriptionPlaceholders(
  source: ScheduleSpecState,
  target: ScheduleSpecState,
  originalDescriptionByPlaceholder: Map<string, string>,
): ScheduleSpecState {
  const placeholderByDescription = new Map<string, string>();
  const placeholderOf = (entry: object | undefined) => {
    const description = entry && 'description' in entry ? entry.description : undefined;
    if (typeof description !== 'string' || !description) return {};
    let placeholder = placeholderByDescription.get(description);
    if (placeholder === undefined) {
      placeholder = `\u2063${placeholderByDescription.size + 1}\u2063`;
      placeholderByDescription.set(description, placeholder);
      originalDescriptionByPlaceholder.set(placeholder, description);
    }
    return { description: placeholder };
  };
  return {
    ...target,
    preferences: target.preferences.map((pref, index) =>
      pref.type === SHIFT_REQUEST || pref.type === SHIFT_COUNT || pref.type === SHIFT_TYPE_REQUIREMENT
        ? { ...pref, ...placeholderOf(source.preferences[index]) } : pref),
    ...(target.export && {
      export: {
        ...target.export,
        formatting: target.export.formatting?.map((rule, index) =>
          rule.type === 'defaults' ? rule : { ...rule, ...placeholderOf(source.export?.formatting?.[index]) }),
      },
    }),
  };
}

export function anonymizeScheduleSpecStateWithMapping(
  state: ScheduleSpecState,
  options: SchedulingAnonymizationOptions
): SchedulingAnonymizationResult {
  const retainedIds = new Set<string>();
  if (!options.anonymizePeopleItems) {
    state.people.items.forEach(item => retainedIds.add(item.id));
  }
  if (!options.anonymizePeopleGroups) {
    state.people.groups.forEach(group => retainedIds.add(group.id));
  }

  const itemIdMap = options.anonymizePeopleItems
    ? buildIdMap(state.people.items.map(item => item.id), 'P', retainedIds)
    : new Map<string, string>();
  const groupIdMap = options.anonymizePeopleGroups
    ? buildIdMap(state.people.groups.map(group => group.id), 'G', retainedIds)
    : new Map<string, string>();
  const idMap = new Map([...itemIdMap, ...groupIdMap]);
  const anonymizeId = (id: string) => idMap.get(id) ?? id;
  const anonymizeIds = (ids: string[]) => ids.map(anonymizeId);
  // A template finds people groups by ID, so its columns name them before the IDs change.
  let exportConfig = state.export;
  if (exportConfig?.template && options.anonymizePeopleGroups) {
    const leadingDefaults = getTemplateLeadingColumns(exportConfig.template, state.people.groups);
    exportConfig = withExportColumns(
      exportConfig, expandColumnDefaults(readExportColumns(exportConfig, leadingDefaults), leadingDefaults),
    );
  }

  const anonymizedState = {
    ...state,
    people: {
      ...state.people,
      items: state.people.items.map(item => ({ ...item, id: anonymizeId(item.id) })),
      groups: state.people.groups.map(group => ({
        ...group,
        id: anonymizeId(group.id),
        members: anonymizeIds(group.members)
      }))
    },
    preferences: state.preferences.map(pref => anonymizePreference(pref, anonymizeIds, anonymizeId)),
    ...(exportConfig
      ? {
          export: {
            ...exportConfig,
            formatting: exportConfig.formatting?.map(rule =>
              'people' in rule ? { ...rule, people: anonymizeIds(rule.people) } : rule
            ),
            ...(exportConfig.columns && { columns: mapPeopleDisplayRules(exportConfig.columns, rule => ({
              ...rule, people: anonymizeIds(rule.people),
            })) }),
            ...(exportConfig.rows && { rows: exportConfig.rows.map(rule => rule.type === 'count'
              ? { ...rule, countPeople: anonymizeIds(rule.countPeople) } : rule) }),
            extraRows: exportConfig.extraRows?.map(rule => rule.type === 'defaults' ? rule : ({
              ...rule,
              countPeople: anonymizeIds(rule.countPeople)
            }))
          }
        }
      : {})
  };

  const originalDescriptionByPlaceholder = new Map<string, string>();
  const strippedState = options.removeDescriptions ? removeDescriptionFields(anonymizedState) : anonymizedState;
  return {
    state: options.removeDescriptions && options.useWorkbookDescriptionPlaceholders
      ? withWorkbookDescriptionPlaceholders(anonymizedState, strippedState, originalDescriptionByPlaceholder)
      : strippedState,
    originalIdByAnonymizedId: new Map(
      [...idMap].map(([originalId, anonymizedId]) => [anonymizedId, originalId])
    ),
    originalDescriptionByPlaceholder,
  };
}

export function anonymizeScheduleSpecState(
  state: ScheduleSpecState,
  options: SchedulingAnonymizationOptions
): ScheduleSpecState {
  return anonymizeScheduleSpecStateWithMapping(state, options).state;
}
