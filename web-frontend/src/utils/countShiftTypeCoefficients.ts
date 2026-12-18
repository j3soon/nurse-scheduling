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

import { Group, Item, ShiftCountTypeCoefficient } from '@/types/scheduling';
import { ALL, OFF } from '@/utils/keywords';

export type DraftShiftCountTypeCoefficient = [string, number | string];

export interface ShiftCountTypeCoefficientValidation {
  coefficients: ShiftCountTypeCoefficient[];
  errorsById: Record<string, string>;
  overlapError?: string;
}

export function getCoefficientForShiftType(
  coefficients: DraftShiftCountTypeCoefficient[],
  shiftTypeId: string
): number | string {
  return coefficients.find(([id]) => id === shiftTypeId)?.[1] ?? '';
}

export function getExpandedShiftTypeIdsById(shiftTypeData: { items: Item[]; groups: Group[] }): Map<string, readonly string[]> {
  const expanded = new Map<string, readonly string[]>(
    shiftTypeData.items.map(shiftType => [shiftType.id, [shiftType.id]])
  );
  // Saved Schedule Specs omit the generated selectors that groups can reference.
  expanded.set(ALL, shiftTypeData.items.map(shiftType => shiftType.id).filter(id => id !== OFF));
  expanded.set(OFF, [OFF]);
  const groupsById = new Map(shiftTypeData.groups.map(group => [group.id, group]));
  const visiting = new Set<string>();

  function expand(id: string): readonly string[] {
    const cached = expanded.get(id);
    if (cached) return cached;
    const group = groupsById.get(id);
    if (!group || visiting.has(id)) return [];

    visiting.add(id);
    const members = [...new Set(group.members.flatMap(member => expand(member)))];
    visiting.delete(id);
    expanded.set(id, members);
    return members;
  }

  shiftTypeData.groups.forEach(group => expand(group.id));
  return expanded;
}

export function getCoefficientShiftTypeIds(
  selectedShiftTypeIds: string[],
  shiftTypeData: { items: Item[]; groups: Group[] }
): string[] {
  const expandedShiftTypeIdsById = getExpandedShiftTypeIdsById(shiftTypeData);
  const selectedExpandedShiftTypeIds = new Set(
    selectedShiftTypeIds.flatMap(shiftTypeId => expandedShiftTypeIdsById.get(shiftTypeId) ?? [])
  );

  return [
    ...shiftTypeData.items
      .filter(shiftType => selectedExpandedShiftTypeIds.has(shiftType.id))
      .map(shiftType => shiftType.id),
    ...shiftTypeData.groups
      .filter(group => {
        const members = expandedShiftTypeIdsById.get(group.id) ?? [];
        return members.length > 0 && members.every(member => selectedExpandedShiftTypeIds.has(member));
      })
      .map(group => group.id),
  ];
}

export function syncCoefficientPairs(
  selectedShiftTypeIds: string[],
  coefficients: DraftShiftCountTypeCoefficient[],
  shiftTypeData: { items: Item[]; groups: Group[] }
): DraftShiftCountTypeCoefficient[] {
  const coefficientShiftTypeIds = getCoefficientShiftTypeIds(selectedShiftTypeIds, shiftTypeData);
  if (coefficientShiftTypeIds.length < 1) {
    return [];
  }

  return coefficientShiftTypeIds.map(id => [id, getCoefficientForShiftType(coefficients, id)]);
}

export function updateCoefficientPair(
  coefficientShiftTypeIds: string[],
  coefficients: DraftShiftCountTypeCoefficient[],
  shiftTypeId: string,
  coefficient: number | string
): DraftShiftCountTypeCoefficient[] {
  return coefficientShiftTypeIds.map((id): DraftShiftCountTypeCoefficient => [
    id,
    id === shiftTypeId ? coefficient : getCoefficientForShiftType(coefficients, id),
  ]);
}

function getCoefficientOverlapError(
  coefficientPairs: ShiftCountTypeCoefficient[],
  shiftTypeData: { items: Item[]; groups: Group[] }
): string | undefined {
  const expandedShiftTypeIdsById = getExpandedShiftTypeIdsById(shiftTypeData);

  const sourceShiftTypeIdByExpandedId = new Map<string, string>();
  for (const [shiftTypeId] of coefficientPairs) {
    for (const expandedShiftTypeId of expandedShiftTypeIdsById.get(shiftTypeId) ?? []) {
      const existingSourceShiftTypeId = sourceShiftTypeIdByExpandedId.get(expandedShiftTypeId);
      if (existingSourceShiftTypeId !== undefined) {
        return `Shift type coefficients overlap: ${existingSourceShiftTypeId}, ${shiftTypeId} include ${expandedShiftTypeId}`;
      }
      sourceShiftTypeIdByExpandedId.set(expandedShiftTypeId, shiftTypeId);
    }
  }

  return undefined;
}

export function validateCoefficientPairs(
  selectedShiftTypeIds: string[],
  coefficients: DraftShiftCountTypeCoefficient[],
  shiftTypeData: { items: Item[]; groups: Group[] }
): ShiftCountTypeCoefficientValidation {
  const syncedCoefficients = syncCoefficientPairs(selectedShiftTypeIds, coefficients, shiftTypeData);
  const errorsById: Record<string, string> = {};

  for (const [shiftTypeId, coefficient] of syncedCoefficients) {
    if (coefficient === '') {
      continue;
    }

    if (typeof coefficient !== 'number' || !Number.isInteger(coefficient) || coefficient < 1) {
      errorsById[shiftTypeId] = `Coefficient for ${shiftTypeId} must be an integer of at least 1`;
    }
  }

  if (Object.keys(errorsById).length > 0) {
    return { coefficients: [], errorsById };
  }

  const normalizedCoefficients = syncedCoefficients.filter(
    ([, coefficient]) => coefficient !== ''
  ) as ShiftCountTypeCoefficient[];

  return {
    coefficients: normalizedCoefficients,
    errorsById,
    overlapError: getCoefficientOverlapError(normalizedCoefficients, shiftTypeData),
  };
}
