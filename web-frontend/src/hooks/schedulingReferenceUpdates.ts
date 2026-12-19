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

import { DataType, type ExportColumn, type ExportDefaults, type ExportExtraColumn, type ExportRow, ShiftAffinityPreference, ShiftCountPreference, ShiftRequestPreference, ShiftTypeRequirementsPreference, ShiftTypeSuccessionsPreference, SHIFT_AFFINITY, SHIFT_COUNT, SHIFT_REQUEST, SHIFT_TYPE_REQUIREMENT, SHIFT_TYPE_SUCCESSIONS } from '@/types/scheduling';
import { truncateHistoryAfterUnusable } from '@/utils/personHistory';
import { filterReferenceIdTree, mapReferenceIdTree, ReferenceIdTree } from '@/utils/referenceIds';
import { ScheduleSpecState } from './scheduleSpecState';
import { getShiftDisplayValues, isStyleDisplayValue, mapPeopleDisplayRules, omitDefaultOnlyExportLists, usesOnlyExportDefaults } from './schedulingExportConfig';

const renameReferenceIds = (ids: ReferenceIdTree, oldId: string, newId: string): ReferenceIdTree =>
  mapReferenceIdTree(ids, id => id === oldId ? newId : id);

const filterReferenceIds = (ids: ReferenceIdTree, deletedIdsSet: Set<string>): ReferenceIdTree =>
  filterReferenceIdTree(ids, id => !deletedIdsSet.has(id));

export const applyPeopleHistoryForIdChange = (
  state: ScheduleSpecState,
  dataType: DataType,
  oldId: string,
  newId: string
): ScheduleSpecState => {
  if (dataType !== DataType.SHIFT_TYPES) return state;
  return {
    ...state,
    people: {
      ...state.people,
      items: state.people.items.map(person => ({
        ...person,
        history: person.history?.map(h => h === oldId ? newId : h) || []
      }))
    }
  };
};

export const applyPeopleHistoryForIdDeletion = (
  state: ScheduleSpecState,
  dataType: DataType,
  deletedIds: string[]
): ScheduleSpecState => {
  if (dataType !== DataType.SHIFT_TYPES || deletedIds.length === 0) return state;

  const deletedIdSet = new Set(deletedIds);
  return {
    ...state,
    people: {
      ...state.people,
      items: state.people.items.map(person => ({
        ...person,
        history: truncateHistoryAfterUnusable(person.history || [], id => deletedIdSet.has(id))
      }))
    }
  };
};

export const applyPreferencesForIdChange = (
  state: ScheduleSpecState,
  dataType: DataType,
  oldId: string,
  newId: string
): ScheduleSpecState => {
  const shiftTypeReqFieldMap = {
    [DataType.DATES]: 'date',
    [DataType.PEOPLE]: 'qualifiedPeople',
    [DataType.SHIFT_TYPES]: 'shiftType'
  };

  const shiftRequestFieldMap = {
    [DataType.DATES]: 'date',
    [DataType.PEOPLE]: 'person',
    [DataType.SHIFT_TYPES]: 'shiftType'
  };

  const shiftTypeSuccessionsFieldMap = {
    [DataType.DATES]: 'date',
    [DataType.PEOPLE]: 'person',
    [DataType.SHIFT_TYPES]: 'pattern'
  };

  const shiftCountFieldMap = {
    [DataType.DATES]: 'countDates',
    [DataType.PEOPLE]: 'person',
    [DataType.SHIFT_TYPES]: 'countShiftTypes'
  };

  const shiftAffinityFieldMap = {
    [DataType.DATES]: ['date'],
    [DataType.PEOPLE]: ['people1', 'people2'],
    [DataType.SHIFT_TYPES]: ['shiftTypes']
  };

  return {
    ...state,
    preferences: state.preferences.map(pref => {
      if (pref.type === SHIFT_TYPE_REQUIREMENT) {
        const fieldName = shiftTypeReqFieldMap[dataType] as keyof ShiftTypeRequirementsPreference;
        const updatedPref: ShiftTypeRequirementsPreference = {
          ...pref,
          [fieldName]: renameReferenceIds(pref[fieldName] as ReferenceIdTree, oldId, newId)
        };
        if (dataType === DataType.SHIFT_TYPES && updatedPref.shiftTypeCoefficients) {
          updatedPref.shiftTypeCoefficients = updatedPref.shiftTypeCoefficients.map(([id, coefficient]) => [
            id === oldId ? newId : id,
            coefficient
          ]);
        }
        return updatedPref;
      } else if (pref.type === SHIFT_REQUEST) {
        const fieldName = shiftRequestFieldMap[dataType] as keyof ShiftRequestPreference;
        return {
          ...pref,
          [fieldName]: renameReferenceIds(pref[fieldName] as ReferenceIdTree, oldId, newId)
        };
      } else if (pref.type === SHIFT_TYPE_SUCCESSIONS) {
        const fieldName = shiftTypeSuccessionsFieldMap[dataType] as keyof ShiftTypeSuccessionsPreference;
        return {
          ...pref,
          [fieldName]: renameReferenceIds(pref[fieldName] as ReferenceIdTree, oldId, newId)
        };
      } else if (pref.type === SHIFT_COUNT) {
        const fieldName = shiftCountFieldMap[dataType] as keyof ShiftCountPreference;
        const updatedPref: ShiftCountPreference = {
          ...pref,
          [fieldName]: renameReferenceIds(pref[fieldName] as ReferenceIdTree, oldId, newId)
        };
        if (dataType === DataType.SHIFT_TYPES && updatedPref.countShiftTypeCoefficients) {
          updatedPref.countShiftTypeCoefficients = updatedPref.countShiftTypeCoefficients.map(([id, coefficient]) => [
            id === oldId ? newId : id,
            coefficient
          ]);
        }
        return updatedPref;
      } else if (pref.type === SHIFT_AFFINITY) {
        const fieldNames = shiftAffinityFieldMap[dataType];
        const updatedPref = { ...pref } as ShiftAffinityPreference;
        fieldNames.forEach(fieldName => {
          const key = fieldName as keyof ShiftAffinityPreference;
          const value = pref[key];
          if (Array.isArray(value)) {
            (updatedPref[key] as ReferenceIdTree) = renameReferenceIds(value, oldId, newId);
          }
        });
        return updatedPref;
      }
      return pref;
    })
  };
};

export const applyPreferencesForIdDeletion = (
  state: ScheduleSpecState,
  dataType: DataType,
  deletedIds: string[]
): ScheduleSpecState => {
  // Return early if no IDs to delete
  if (deletedIds.length === 0) {
    return state;
  }

  const deletedIdsSet = new Set(deletedIds);

  const shiftTypeReqFieldMap = {
    [DataType.DATES]: 'date',
    [DataType.PEOPLE]: 'qualifiedPeople',
    [DataType.SHIFT_TYPES]: 'shiftType'
  };

  const shiftRequestFieldMap = {
    [DataType.DATES]: 'date',
    [DataType.PEOPLE]: 'person',
    [DataType.SHIFT_TYPES]: 'shiftType'
  };

  const shiftTypeSuccessionsFieldMap = {
    [DataType.DATES]: 'date',
    [DataType.PEOPLE]: 'person',
    [DataType.SHIFT_TYPES]: 'pattern'
  };

  const shiftCountFieldMap = {
    [DataType.DATES]: 'countDates',
    [DataType.PEOPLE]: 'person',
    [DataType.SHIFT_TYPES]: 'countShiftTypes'
  };

  const shiftAffinityFieldMap = {
    [DataType.DATES]: ['date'],
    [DataType.PEOPLE]: ['people1', 'people2'],
    [DataType.SHIFT_TYPES]: ['shiftTypes']
  };

  const preferences = state.preferences
    // First, filter out the deleted IDs from array fields and remove matching single-value preferences
    .map(pref => {
      if (pref.type === SHIFT_TYPE_REQUIREMENT) {
        const fieldName = shiftTypeReqFieldMap[dataType] as keyof ShiftTypeRequirementsPreference;
        const updatedPref: ShiftTypeRequirementsPreference = {
          ...pref,
          [fieldName]: filterReferenceIds(pref[fieldName] as ReferenceIdTree, deletedIdsSet)
        };
        if (dataType === DataType.SHIFT_TYPES && updatedPref.shiftTypeCoefficients) {
          const remaining = updatedPref.shiftTypeCoefficients.filter(
            ([id]) => !deletedIdsSet.has(id)
          );
          if (remaining.length > 0) {
            updatedPref.shiftTypeCoefficients = remaining;
          } else {
            delete updatedPref.shiftTypeCoefficients;
          }
        }
        return updatedPref;
      } else if (pref.type === SHIFT_REQUEST) {
        const fieldName = shiftRequestFieldMap[dataType] as keyof ShiftRequestPreference;
        return {
          ...pref,
          [fieldName]: filterReferenceIds(pref[fieldName] as ReferenceIdTree, deletedIdsSet)
        };
      } else if (pref.type === SHIFT_TYPE_SUCCESSIONS) {
        const fieldName = shiftTypeSuccessionsFieldMap[dataType] as keyof ShiftTypeSuccessionsPreference;
        return {
          ...pref,
          [fieldName]: filterReferenceIds(pref[fieldName] as ReferenceIdTree, deletedIdsSet)
        };
      } else if (pref.type === SHIFT_COUNT) {
        const fieldName = shiftCountFieldMap[dataType] as keyof ShiftCountPreference;
        const updatedPref: ShiftCountPreference = {
          ...pref,
          [fieldName]: filterReferenceIds(pref[fieldName] as ReferenceIdTree, deletedIdsSet)
        };
        if (dataType === DataType.SHIFT_TYPES && updatedPref.countShiftTypeCoefficients) {
          const remaining = updatedPref.countShiftTypeCoefficients.filter(
            ([id]) => !deletedIdsSet.has(id)
          );
          if (remaining.length > 0) {
            updatedPref.countShiftTypeCoefficients = remaining;
          } else {
            delete updatedPref.countShiftTypeCoefficients;
          }
        }
        return updatedPref;
      } else if (pref.type === SHIFT_AFFINITY) {
        const fieldNames = shiftAffinityFieldMap[dataType];
        const updatedPref = { ...pref } as ShiftAffinityPreference;
        fieldNames.forEach(fieldName => {
          const key = fieldName as keyof ShiftAffinityPreference;
          const value = pref[key];
          if (Array.isArray(value)) {
            (updatedPref[key] as ReferenceIdTree) = filterReferenceIds(value, deletedIdsSet);
          }
        });
        return updatedPref;
      }
      return pref;
    })
    // Second, remove preferences with empty required fields
    .filter(pref => {
      if (pref.type === SHIFT_TYPE_REQUIREMENT) {
        return pref.date.length > 0 &&
          pref.qualifiedPeople.length > 0 &&
          pref.shiftType.length > 0;
      } else if (pref.type === SHIFT_REQUEST) {
        return pref.person.length > 0 &&
          pref.date.length > 0 &&
          pref.shiftType.length > 0;
      } else if (pref.type === SHIFT_TYPE_SUCCESSIONS) {
        return pref.person.length > 0 &&
          pref.date.length > 0 &&
          pref.pattern.length > 0;
      } else if (pref.type === SHIFT_COUNT) {
        return pref.person.length > 0 &&
          pref.countDates.length > 0 &&
          pref.countShiftTypes.length > 0;
      } else if (pref.type === SHIFT_AFFINITY) {
        return pref.date.length > 0 &&
          pref.people1.length > 0 &&
          pref.people2.length > 0 &&
          pref.shiftTypes.length > 0;
      }
      return true;
    });

  return {
    ...state,
    preferences
  };
};

export const applyExportLayoutForIdDeletion = (
  state: ScheduleSpecState,
  dataType: DataType,
  deletedIds: string[]
): ScheduleSpecState => {
  if (deletedIds.length === 0) {
    return state;
  }

  const deletedIdsSet = new Set(deletedIds);
  const filterIds = (ids: string[]) => ids.filter(id => !deletedIdsSet.has(id));

  if (!state.export || usesOnlyExportDefaults(state.export)) {
    return state;
  }

  const deleteCountTargets = (rule: ExportExtraColumn): ExportExtraColumn | undefined => {
    if (dataType === DataType.DATES) {
      const countDates = filterIds(rule.countDates);
      return countDates.length ? { ...rule, countDates } : undefined;
    }
    if (dataType === DataType.SHIFT_TYPES && rule.countShiftTypes !== undefined) {
      const { countShiftTypeCoefficients, ...countRule } = rule;
      const countShiftTypes = filterIds(rule.countShiftTypes);
      const remaining = countShiftTypeCoefficients?.filter(([id]) => !deletedIdsSet.has(id));
      return countShiftTypes.length ? {
        ...countRule, countShiftTypes, ...(remaining?.length ? { countShiftTypeCoefficients: remaining } : {}),
      } : undefined;
    }
    return rule;
  };
  const deletePeopleTargets = <T extends ExportColumn>(columns: T[] | undefined) =>
    dataType === DataType.PEOPLE ? mapPeopleDisplayRules(columns, rule => {
      const people = filterIds(rule.people);
      return people.length > 0 ? { ...rule, people } : undefined;
    }) : columns;
  const deleteRowTargets = <T extends ExportRow>(rows?: T[]) => rows?.flatMap<T>(row => {
    if (row.type !== 'count') return [row];
    const countPeople = dataType === DataType.PEOPLE ? filterIds(row.countPeople) : row.countPeople;
    const countShiftTypes = dataType === DataType.SHIFT_TYPES && row.countShiftTypes !== undefined
      ? filterIds(row.countShiftTypes) : row.countShiftTypes;
    if (countPeople.length === 0 || countShiftTypes?.length === 0) return [];
    return [{ ...row, countPeople, ...(countShiftTypes && { countShiftTypes }) }];
  });
  const updatedState = {
    ...state,
    export: {
      ...state.export,
      ...(state.export.columns && { columns: deletePeopleTargets(state.export.columns)
        ?.flatMap<ExportColumn>(rule => rule.type === 'count' ? deleteCountTargets(rule) ?? [] : [rule]) }),
      shiftDisplay: dataType === DataType.SHIFT_TYPES
        ? state.export.shiftDisplay
          ?.map(rule => 'type' in rule ? rule : { ...rule, shiftTypes: filterIds(rule.shiftTypes) })
          .filter(rule => 'type' in rule || rule.shiftTypes.length > 0)
        : state.export.shiftDisplay,
      leadingColumns: deletePeopleTargets(state.export.leadingColumns),
      formatting: state.export.formatting
        ?.map(rule => {
          if (dataType === DataType.PEOPLE && 'people' in rule) {
            return { ...rule, people: filterIds(rule.people) };
          }
          if (dataType === DataType.DATES && 'dates' in rule) {
            return { ...rule, dates: filterIds(rule.dates) };
          }
          if (dataType === DataType.SHIFT_TYPES && 'shiftTypes' in rule) {
            return { ...rule, shiftTypes: filterIds(rule.shiftTypes) };
          }
          return rule;
        })
        .filter(rule => {
          if ('people' in rule && rule.people.length === 0) return false;
          if ('dates' in rule && rule.dates.length === 0) return false;
          if ('shiftTypes' in rule && rule.shiftTypes.length === 0) return false;
          return true;
        }),
      extraColumns: state.export.extraColumns?.flatMap<ExportDefaults | ExportExtraColumn>(rule => rule.type === 'count' ? deleteCountTargets(rule) ?? [] : [rule]),
      ...(state.export.rows && { rows: deleteRowTargets(state.export.rows) }),
      extraRows: deleteRowTargets(state.export.extraRows)
    }
  };
  return {
    ...updatedState,
    export: usesOnlyExportDefaults(updatedState.export) ? undefined : omitDefaultOnlyExportLists(updatedState.export),
  };
};

export const applyExportLayoutForIdChange = (
  state: ScheduleSpecState,
  dataType: DataType,
  oldId: string,
  newId: string
): ScheduleSpecState => {
  const renameId = (id: string) => id === oldId ? newId : id;
  const renameIds = (ids: string[]) => ids.map(renameId);

  if (!state.export) {
    return state;
  }

  const renameCountTargets = (rule: ExportExtraColumn): ExportExtraColumn => {
    if (dataType === DataType.DATES) return { ...rule, countDates: renameIds(rule.countDates) };
    if (dataType === DataType.SHIFT_TYPES && rule.countShiftTypes !== undefined) {
      return {
        ...rule,
        countShiftTypes: renameIds(rule.countShiftTypes),
        countShiftTypeCoefficients: rule.countShiftTypeCoefficients?.map(([id, coefficient]) => [renameId(id), coefficient]),
      };
    }
    return rule;
  };
  const renameRowTargets = <T extends ExportRow>(row: T): T => {
    if (row.type !== 'count') return row;
    if (dataType === DataType.PEOPLE) return { ...row, countPeople: renameIds(row.countPeople) };
    if (dataType === DataType.SHIFT_TYPES && row.countShiftTypes !== undefined) {
      return { ...row, countShiftTypes: renameIds(row.countShiftTypes) };
    }
    return row;
  };
  const columns = dataType === DataType.PEOPLE
    ? mapPeopleDisplayRules(state.export.columns, rule => ({ ...rule, people: renameIds(rule.people) }))
    : state.export.columns?.map(rule => rule.type === 'count' ? renameCountTargets(rule) : rule);
  return {
    ...state,
    export: {
      ...state.export,
      ...(columns && { columns }),
      shiftDisplay: dataType === DataType.SHIFT_TYPES
        ? state.export.shiftDisplay?.map(rule => 'type' in rule ? rule : { ...rule, shiftTypes: renameIds(rule.shiftTypes) })
        : state.export.shiftDisplay,
      leadingColumns: dataType === DataType.PEOPLE
        ? mapPeopleDisplayRules(state.export.leadingColumns, rule => ({ ...rule, people: renameIds(rule.people) }))
        : state.export.leadingColumns,
      formatting: state.export.formatting?.map(rule => {
        if (dataType === DataType.PEOPLE && 'people' in rule) {
          return { ...rule, people: renameIds(rule.people) };
        }
        if (dataType === DataType.DATES && 'dates' in rule) {
          return { ...rule, dates: renameIds(rule.dates) };
        }
        if (dataType === DataType.SHIFT_TYPES && 'shiftTypes' in rule) {
          return { ...rule, shiftTypes: renameIds(rule.shiftTypes) };
        }
        return rule;
      }),
      extraColumns: state.export.extraColumns?.map(rule => rule.type === 'count' ? renameCountTargets(rule) : rule),
      ...(state.export.rows && { rows: state.export.rows.map(renameRowTargets) }),
      extraRows: state.export.extraRows?.map(renameRowTargets)
    }
  };
};

export const applyReferencesForIdChange = (
  state: ScheduleSpecState,
  dataType: DataType,
  oldId: string,
  newId: string
): ScheduleSpecState => {
  let nextState = applyPeopleHistoryForIdChange(state, dataType, oldId, newId);
  nextState = applyPreferencesForIdChange(nextState, dataType, oldId, newId);
  nextState = applyExportLayoutForIdChange(nextState, dataType, oldId, newId);
  if (dataType === DataType.DATES && oldId !== newId) {
    // A legacy group ID can equal a date. A group resolves only earlier groups, so the
    // renamed group and the groups before it use that ID for the date, not the group.
    const renamedGroupIndex = nextState.dates.groups.findIndex(group => group.id === newId);
    nextState = {
      ...nextState,
      dates: {
        ...nextState.dates,
        groups: nextState.dates.groups.map((group, index) => (
          renamedGroupIndex !== -1 && index <= renamedGroupIndex
            ? group
            : {
              ...group,
              members: renameReferenceIds(group.members, oldId, newId) as string[],
            }
        )),
      },
    };
  }
  return nextState;
};

const shiftDisplayLabels = (state: ScheduleSpecState) =>
  getShiftDisplayValues(state.export?.shiftDisplay, state.shiftTypes, state.export?.template).labels;

/**
 * Keep counts and style rules on the same cells when shift types change the text they show.
 * `previousId` maps each current shift type ID to its ID before the change, and `follow` selects the
 * shift types whose new text the rules follow. A value that a shift type still shows stays next to the
 * new one. A rule stays unchanged when the update would make it match another shift type or count a
 * shift type with a different weight, and no rule follows a change to a blank cell.
 */
const applyShiftDisplayValueChanges = (
  next: ScheduleSpecState,
  before: Map<string, string>,
  after: Map<string, string>,
  previousId: (id: string) => string,
  follow: (id: string) => boolean
): ScheduleSpecState => {
  if (!next.export) return next;
  const shiftTypes = [...after].flatMap(([id, to]) => {
    const from = before.get(previousId(id));
    return from === undefined ? [] : [{ id, from, to }];
  });
  const changes = new Map<string, string[]>();
  for (const { id, from, to } of shiftTypes) {
    if (from === to || to === '' || !follow(id)) continue;
    changes.set(from, [...new Set([...(changes.get(from) ?? []), to])]);
  }
  if (!changes.size) return next;
  const shownBefore = new Set(before.values());
  const shownAfter = new Set(after.values());

  // Return the values and weights that follow the changes, or nothing when the rule would change its cells.
  const update = (values: string[], weights: Map<string, number>) => {
    if (!values.some(value => changes.has(value))) return undefined;
    const weightOf = (value: string) => weights.get(value) ?? 1;
    const nextWeights = new Map<string, number>();
    for (const value of values) {
      const added = changes.get(value) ?? [];
      if (!added.length || shownAfter.has(value)) nextWeights.set(value, nextWeights.get(value) ?? weightOf(value));
      for (const target of added) {
        // A selected value that no cell showed had no effect, so the moved cells keep their weight.
        const kept = values.includes(target) && shownBefore.has(target);
        if (!nextWeights.has(target) || !kept) nextWeights.set(target, kept ? weightOf(target) : weightOf(value));
      }
    }
    const unchangedCells = shiftTypes.every(({ from, to }) => {
      const weight = nextWeights.get(to);
      return weight === undefined || (values.includes(from) && weight === weightOf(from));
    });
    return unchangedCells ? nextWeights : undefined;
  };

  type DisplayValueCount = { countDisplayValues?: string[]; countDisplayValueCoefficients?: [string, number][] };
  const updateCount = <T extends DisplayValueCount>(rule: T): T => {
    const nextWeights = rule.countDisplayValues && update(rule.countDisplayValues, new Map(rule.countDisplayValueCoefficients));
    if (!nextWeights) return rule;
    const coefficients = [...nextWeights].filter(([, weight]) => weight !== 1);
    const updated: T = { ...rule, countDisplayValues: [...nextWeights.keys()], countDisplayValueCoefficients: coefficients };
    if (!coefficients.length) delete updated.countDisplayValueCoefficients;
    return updated;
  };
  const updateColumn = <T extends ExportColumn>(column: T): T => (column.type === 'count' ? updateCount(column) as T : column);
  const updateRow = <T extends ExportRow>(row: T): T => (row.type === 'count' ? updateCount(row) as T : row);
  return {
    ...next,
    export: {
      ...next.export,
      ...(next.export.columns && { columns: next.export.columns.map(updateColumn) }),
      ...(next.export.extraColumns && { extraColumns: next.export.extraColumns.map(updateColumn) }),
      ...(next.export.rows && { rows: next.export.rows.map(updateRow) }),
      ...(next.export.extraRows && { extraRows: next.export.extraRows.map(updateRow) }),
      ...(next.export.formatting && {
        formatting: next.export.formatting.map(rule => {
          if (!('displayValues' in rule)) return rule;
          const nextWeights = update(rule.displayValues, new Map());
          const displayValues = nextWeights ? [...nextWeights.keys()] : undefined;
          return displayValues?.every(isStyleDisplayValue) ? { ...rule, displayValues } : rule;
        }),
      }),
    },
  };
};

/** Follow a renamed shift type that showed its own ID, because its cells then show the new ID. */
export const applyDisplayValuesForShiftTypeRename = (
  previous: ScheduleSpecState,
  next: ScheduleSpecState,
  oldId: string,
  newId: string
): ScheduleSpecState => {
  const before = shiftDisplayLabels(previous);
  if (oldId === newId || before.get(oldId) !== oldId) return next;
  return applyShiftDisplayValueChanges(
    next, before, shiftDisplayLabels(next), id => (id === newId ? oldId : id), id => id === newId,
  );
};

/** Follow the text changes that Shift Display rules or the template make. */
export const applyDisplayValuesForShiftDisplayChange = (
  previous: ScheduleSpecState,
  next: ScheduleSpecState
): ScheduleSpecState => applyShiftDisplayValueChanges(
  next, shiftDisplayLabels(previous), shiftDisplayLabels(next), id => id, () => true,
);

export const applyReferencesForIdDeletion = (
  state: ScheduleSpecState,
  dataType: DataType,
  deletedIds: string[]
): ScheduleSpecState => {
  let nextState = applyPeopleHistoryForIdDeletion(state, dataType, deletedIds);
  nextState = applyPreferencesForIdDeletion(nextState, dataType, deletedIds);
  nextState = applyExportLayoutForIdDeletion(nextState, dataType, deletedIds);
  return nextState;
};
