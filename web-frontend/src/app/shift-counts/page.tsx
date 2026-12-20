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

// The shift counts management page for Tab "7. Shift Counts"
'use client';

import { useI18n } from '@/i18n/I18nProvider';
import { useState, useEffect } from 'react';
import Link from 'next/link';
import { FiAlertCircle } from 'react-icons/fi';
import { useScheduleSpec } from '@/hooks/useScheduleSpec';
import {
  ShiftCountPreference,
  SHIFT_COUNT,
  SUPPORTED_EXPRESSIONS
} from '@/types/scheduling';
import { CHECKBOX_LIST_SCROLL_CLASS_NAME, CheckboxList } from '@/components/CheckboxList';
import { CountShiftTypeCoefficientFields } from '@/components/CountShiftTypeCoefficientFields';
import { DraggableCardList } from '@/components/DraggableCardList';
import ToggleButton from '@/components/ToggleButton';
import PageDocumentationLink from '@/components/PageDocumentationLink';
import { DOCUMENTATION_URLS } from '@/constants/urls';
import NumberInput from '@/components/NumberInput';
import { isValidWeightValue, getWeightWithPositivePrefix, isWeightNonPositive } from '@/utils/numberParsing';
import WeightInput from '@/components/WeightInput';
import { saveScrollPosition, restoreScrollPosition } from '@/utils/scrolling';
import { useTabSwitchWarning } from '@/utils/unsavedEditingState';
import { isImeCompositionKeyEvent } from '@/utils/keyboardEvents';
import { sortIdsByEntryOrder } from '@/utils/entityOrdering';
import {
  DraftShiftCountTypeCoefficient,
  syncCoefficientPairs,
  validateCoefficientPairs,
} from '@/utils/countShiftTypeCoefficients';

import { formatShiftRequestLabels, parseShiftRequestLabels } from '@/utils/shiftRequestLabels';

interface ShiftCountForm {
  description: string;
  labels: string;
  person: string[];
  count_dates: string[];
  count_shift_types: string[];
  count_shift_type_coefficients: DraftShiftCountTypeCoefficient[];
  expression: typeof SUPPORTED_EXPRESSIONS[number];
  target: number | string;
  weight: number | string;
}

interface ShiftCountErrors {
  person?: string;
  count_dates?: string;
  count_shift_types?: string;
  count_shift_type_coefficients?: string;
  count_shift_type_coefficients_by_id?: Record<string, string>;
  expression?: string;
  target?: string;
  weight?: string;
}

export default function ShiftCountsPage() {
  const { t } = useI18n();
  const {
    getPreferencesByType,
    updatePreferencesByType,
    duplicatePreferenceByType,
    shiftTypeData,
    peopleData,
    dateData
  } = useScheduleSpec();

  // Get shift counts from the flattened preferences
  const shiftCounts = getPreferencesByType<ShiftCountPreference>(SHIFT_COUNT);
  const updateShiftCounts = (newPrefs: ShiftCountPreference[]) =>
    updatePreferencesByType(SHIFT_COUNT, newPrefs);

  const [isFormVisible, setIsFormVisible] = useState(false);
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [formData, setFormData] = useState<ShiftCountForm>({
    description: '',
    labels: '',
    person: [],
    count_dates: [],
    count_shift_types: [],
    count_shift_type_coefficients: [],
    expression: 'x >= T',
    target: 0,
    weight: -1
  });
  const [errors, setErrors] = useState<ShiftCountErrors>({});
  useTabSwitchWarning(isFormVisible);
  const shiftTypeEntries = [...shiftTypeData.items, ...shiftTypeData.groups];

  const resetForm = () => {
    setFormData({
      description: '',
      labels: '',
      person: [],
      count_dates: [],
      count_shift_types: [],
      count_shift_type_coefficients: [],
      expression: 'x >= T',
      target: 0,
      weight: -1
    });
    setErrors({});
    setEditingIndex(null);
  };

  const handleStartAdd = () => {
    resetForm();
    setIsFormVisible(true);
  };

  const handleStartEdit = (index: number) => {
    const shiftCount = shiftCounts[index];
    setFormData({
      description: shiftCount.description ?? '',
      labels: formatShiftRequestLabels(shiftCount.labels),
      person: shiftCount.person,
      count_dates: shiftCount.countDates,
      count_shift_types: shiftCount.countShiftTypes,
      count_shift_type_coefficients: syncCoefficientPairs(
        shiftCount.countShiftTypes,
        shiftCount.countShiftTypeCoefficients ?? [],
        shiftTypeData
      ),
      expression: shiftCount.expression,
      target: shiftCount.target,
      weight: shiftCount.weight
    });
    setEditingIndex(index);
    setIsFormVisible(true);
    setErrors({});
    // Save current scroll position and scroll to top
    saveScrollPosition();
    window.scrollTo({ top: 0, behavior: 'instant' });
  };

  function handleCancel() {
    const wasEditing = editingIndex !== null;
    setIsFormVisible(false);
    resetForm();
    // Restore scroll position if we were editing
    if (wasEditing) {
      restoreScrollPosition();
    }
  }

  const validateForm = (): boolean => {
    const newErrors: ShiftCountErrors = {};
    const newCoefficientErrors: {[shiftTypeId: string]: string} = {};

    if (formData.person.length === 0) {
      newErrors.person = t("At least one person must be selected");
    }

    if (formData.count_dates.length === 0) {
      newErrors.count_dates = t("At least one date must be selected");
    }

    if (formData.count_shift_types.length === 0) {
      newErrors.count_shift_types = t("At least one shift type must be selected");
    }

    const coefficientValidation = validateCoefficientPairs(
      formData.count_shift_types,
      formData.count_shift_type_coefficients,
      shiftTypeData
    );
    Object.assign(newCoefficientErrors, coefficientValidation.errorsById);
    if (Object.keys(newCoefficientErrors).length > 0) {
      newErrors.count_shift_type_coefficients = Object.values(newCoefficientErrors).join('\n');
      newErrors.count_shift_type_coefficients_by_id = newCoefficientErrors;
    } else if (coefficientValidation.overlapError) {
      newErrors.count_shift_type_coefficients = coefficientValidation.overlapError;
    }

    if (!SUPPORTED_EXPRESSIONS.includes(formData.expression)) {
      newErrors.expression = t("Please select a valid expression");
    }

    if (typeof formData.target !== 'number' || !Number.isInteger(formData.target) || formData.target < 0) {
      newErrors.target = t("Target must be a non-negative integer");
    }

    if (!isValidWeightValue(formData.weight)) {
      newErrors.weight = t("Weight must be a valid number, Infinity, or -Infinity");
    } else {
      // Additional check for |x - T|^2 expression: weight must be non-positive
      if (formData.expression === '|x - T|^2' && !isWeightNonPositive(formData.weight)) {
        newErrors.weight = t("Weight must be non-positive for shift count with \"|x - T|^2\"");
      }
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const buildShiftCountFromForm = (): ShiftCountPreference => {
    const sortedCountShiftTypes = sortIdsByEntryOrder(formData.count_shift_types, shiftTypeEntries);
    const { coefficients: countShiftTypeCoefficients } = validateCoefficientPairs(
      sortedCountShiftTypes,
      formData.count_shift_type_coefficients,
      shiftTypeData
    );

    const labels = parseShiftRequestLabels(formData.labels);
    return {
      type: SHIFT_COUNT,
      description: formData.description,
      ...(labels.length ? { labels } : {}),
      person: formData.person,
      countDates: formData.count_dates,
      // updatePreferencesByType normalizes this and countShiftTypeCoefficients to the stored entry order.
      countShiftTypes: formData.count_shift_types,
      ...(countShiftTypeCoefficients.length > 0 ? { countShiftTypeCoefficients } : {}),
      expression: formData.expression,
      target: formData.target as number,
      weight: formData.weight as number
    };
  };

  function saveDraft() {
    if (!validateForm()) return;

    const newShiftCount = buildShiftCountFromForm();

    const wasEditing = editingIndex !== null;
    if (wasEditing) {
      // Edit existing shift count
      const newShiftCounts = [...shiftCounts];
      newShiftCounts[editingIndex] = newShiftCount;
      updateShiftCounts(newShiftCounts);
    } else {
      // Add new shift count
      updateShiftCounts([...shiftCounts, newShiftCount]);
    }

    setIsFormVisible(false);
    resetForm();
    // Restore scroll position if we were editing
    if (wasEditing) {
      restoreScrollPosition();
    }
  }

  function handleSave() {
    saveDraft();
  }

  // Handle global keydown for Enter/Escape when form is visible
  useEffect(() => {
    if (!isFormVisible) return;

    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Enter' && !isImeCompositionKeyEvent(e)) {
        e.preventDefault();
        handleSave();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        handleCancel();
      }
    };

    document.addEventListener('keydown', handleGlobalKeyDown);
    return () => {
      document.removeEventListener('keydown', handleGlobalKeyDown);
    };
  });

  const dismissEditingDraft = () => {
    if (isFormVisible) {
      handleCancel();
    }
  };

  const handleDuplicate = (index: number) => {
    dismissEditingDraft();
    duplicatePreferenceByType(SHIFT_COUNT, index);
  };

  const handleDelete = (index: number) => {
    dismissEditingDraft();
    const newShiftCounts = shiftCounts.filter((_, i) => i !== index);
    updateShiftCounts(newShiftCounts);
  };

  const handleReorder = (newShiftCounts: ShiftCountPreference[]) => {
    dismissEditingDraft();
    updateShiftCounts(newShiftCounts);
  };

  const handleArrayFieldToggle = (field: 'person' | 'count_dates' | 'count_shift_types', id: string) => {
    setErrors(prev => ({
      ...prev,
      [field]: '',
      ...(field === 'count_shift_types' ? {
        count_shift_type_coefficients: '',
        count_shift_type_coefficients_by_id: {},
      } : {})
    }));
    setFormData(prev => ({
      ...prev,
      [field]: prev[field].includes(id)
        ? prev[field].filter(v => v !== id)
        : [...prev[field], id],
      ...(field === 'count_shift_types' ? {
        count_shift_type_coefficients: syncCoefficientPairs(
          prev.count_shift_types.includes(id)
            ? prev.count_shift_types.filter(v => v !== id)
            : [...prev.count_shift_types, id],
          prev.count_shift_type_coefficients,
          shiftTypeData
        )
      } : {})
    }));
  };

  const clearCoefficientError = (shiftTypeId: string) => {
    setErrors(prev => {
      const nextCoefficientErrors = { ...prev.count_shift_type_coefficients_by_id };
      delete nextCoefficientErrors[shiftTypeId];

      return {
        ...prev,
        count_shift_type_coefficients: Object.values(nextCoefficientErrors).join('\n'),
        count_shift_type_coefficients_by_id: nextCoefficientErrors
      };
    });
  };

  return (
    <div className="container mx-auto px-4 py-8">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-6 gap-4">
        <div className="flex min-w-0 items-center gap-3">
          <h1 className="text-3xl font-bold text-gray-800">{t("Shift Counts")}</h1>
          <PageDocumentationLink href={DOCUMENTATION_URLS.shiftCounts} label={t("Shift Counts")} />
        </div>
        <div className="flex flex-wrap gap-3 sm:gap-4">
          <ToggleButton
            label={t("Add Shift Count")}
            isToggled={isFormVisible}
            onToggle={() => {
              if (isFormVisible) {
                handleCancel();
              } else {
                handleStartAdd();
              }
            }}
          />
        </div>
      </div>

      {/* Add/Edit Form */}
      {isFormVisible && (
        <div className="mb-6 bg-white shadow-md rounded-lg overflow-hidden">
          <div className="px-6 py-4">
            <h2 className="text-lg font-semibold mb-4 text-gray-800">
              {editingIndex !== null ? t("Edit Shift Count") : t("Add New Shift Count")}
            </h2>

            <div className="space-y-6">
              {/* Description */}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  {t("Description (optional)")}</label>
                <input
                  type="text"
                  value={formData.description}
                  onChange={(e) => setFormData(prev => ({ ...prev, description: e.target.value }))}
                  className="block w-full px-4 py-2 text-sm text-gray-900 bg-white border border-gray-300 rounded-lg shadow-sm transition-colors duration-200 ease-in-out focus:border-blue-500 focus:ring-blue-200 placeholder-gray-400 focus:outline-none focus:ring-2 hover:border-gray-400"
                  placeholder={t("e.g., Working shifts should be close to the average")}
                />
              </div>

              <label className="block text-sm font-medium text-gray-700">
                <span className="block mb-2">{t("Labels (comma-separated)")}</span>
                <input
                  type="text"
                  value={formData.labels}
                  onChange={event => {
                    const labels = event.target.value;
                    setFormData(prev => ({ ...prev, labels }));
                  }}
                  className="block w-full rounded-lg border border-gray-300 px-4 py-2"
                />
              </label>

              {/* People */}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  {t("People *")}</label>
                {peopleData.items.length === 0 && peopleData.groups.length === 0 ? (
                  <div className="text-sm text-gray-500 italic p-4 text-center border border-gray-200 rounded-lg bg-gray-50">
                    {t("No people available. Please set up people in the")}{' '}
                    <Link href="/people" className="text-blue-600 hover:text-blue-800 underline">
                      {t("People")}</Link>{' '}
                    {t("tab first.")}</div>
                ) : (
                  <CheckboxList
                    items={[
                      ...peopleData.items.map(person => ({
                        id: person.id,
                        description: person.description
                      })),
                      ...peopleData.groups.map(group => ({
                        id: group.id,
                        description: group.description
                      }))
                    ]}
                    selectedIds={formData.person}
                    onToggle={(id) => handleArrayFieldToggle('person', id)}
                    label=""
                  />
                )}
                {errors.person && (
                  <p className="mt-1 text-sm text-red-600 flex items-center gap-1">
                    <FiAlertCircle className="h-4 w-4" />
                    {errors.person}
                  </p>
                )}
              </div>

              {/* Count Dates */}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  {t("Count Dates *")}</label>
                <div className={CHECKBOX_LIST_SCROLL_CLASS_NAME}>
                  {dateData.items.length === 0 && dateData.groups.length === 0 ? (
                    <div className="text-sm text-gray-500 italic p-4 text-center border border-gray-200 rounded-lg bg-gray-50">
                      {t("No dates available. Please set up dates in the")}{' '}
                      <Link href="/dates" className="text-blue-600 hover:text-blue-800 underline">
                        {t("Dates")}</Link>{' '}
                      {t("tab first.")}</div>
                  ) : (
                    <CheckboxList
                      items={[
                        ...dateData.items.map(date => ({
                          id: date.id,
                          description: date.description
                        })),
                        ...dateData.groups.map(group => ({
                          id: group.id,
                          description: group.description
                        }))
                      ]}
                      selectedIds={formData.count_dates}
                      onToggle={(id) => handleArrayFieldToggle('count_dates', id)}
                      label=""
                    />
                  )}
                </div>
                {errors.count_dates && (
                  <p className="mt-1 text-sm text-red-600 flex items-center gap-1">
                    <FiAlertCircle className="h-4 w-4" />
                    {errors.count_dates}
                  </p>
                )}
              </div>

              {/* Count Shift Types */}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  {t("Count Shift Types *")}</label>
                {shiftTypeData.items.length === 0 && shiftTypeData.groups.length === 0 ? (
                  <div className="text-sm text-gray-500 italic p-4 text-center border border-gray-200 rounded-lg bg-gray-50">
                    {t("No shift types available. Please set up shift types in the")}{' '}
                    <Link href="/shift-types" className="text-blue-600 hover:text-blue-800 underline">
                      {t("Shift Types")}</Link>{' '}
                    {t("tab first.")}</div>
                ) : (
                  <CheckboxList
                    items={[
                      ...shiftTypeData.items.map(shiftType => ({
                        id: shiftType.id,
                        description: shiftType.description
                      })),
                      ...shiftTypeData.groups.map(group => ({
                        id: group.id,
                        description: group.description
                      }))
                    ]}
                    selectedIds={formData.count_shift_types}
                    onToggle={(id) => handleArrayFieldToggle('count_shift_types', id)}
                    label=""
                                      />
                )}
                {errors.count_shift_types && (
                  <p className="mt-1 text-sm text-red-600 flex items-center gap-1">
                    <FiAlertCircle className="h-4 w-4" />
                    {errors.count_shift_types}
                  </p>
                )}
              </div>

              <div>
                <CountShiftTypeCoefficientFields
                  selectedShiftTypeIds={formData.count_shift_types}
                  coefficients={formData.count_shift_type_coefficients}
                  shiftTypeEntries={shiftTypeEntries}
                  shiftTypeData={shiftTypeData}
                  errorsById={errors.count_shift_type_coefficients_by_id}
                  onChange={(coefficients, changedShiftTypeId) => {
                    clearCoefficientError(changedShiftTypeId);
                    setFormData(prev => ({
                      ...prev,
                      count_shift_type_coefficients: coefficients,
                    }));
                  }}
                />
                {errors.count_shift_type_coefficients && (
                  <div className="mt-2 space-y-1">
                    {errors.count_shift_type_coefficients.split('\n').map(error => (
                      <p key={error} className="text-sm text-red-600 flex items-center gap-1">
                        <FiAlertCircle className="h-4 w-4" />
                        {error}
                      </p>
                    ))}
                  </div>
                )}
              </div>

              {/* Expression and Target */}
              <div className="flex flex-col gap-4 sm:flex-row">
                <div className="min-w-0 flex-1">
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    {t("Expression *")}</label>
                  <select
                    value={formData.expression}
                    onChange={(e) => {
                      setErrors(prev => ({ ...prev, expression: '' }));
                      setFormData(prev => ({ ...prev, expression: e.target.value as typeof SUPPORTED_EXPRESSIONS[number] }));
                    }}
                    className={`block w-full px-4 py-2 text-sm text-gray-900 bg-white border rounded-lg shadow-sm transition-colors duration-200 ease-in-out focus:outline-none focus:ring-2 hover:border-gray-400 ${
                      errors.expression
                        ? 'border-red-300 focus:border-red-500 focus:ring-red-200'
                        : 'border-gray-300 focus:border-blue-500 focus:ring-blue-200'
                    }`}
                  >
                    {SUPPORTED_EXPRESSIONS.map(expr => (
                      <option key={expr} value={expr}>{expr}</option>
                    ))}
                  </select>
                  {errors.expression && (
                    <p className="mt-2 text-sm text-red-600 flex items-center gap-1">
                      <FiAlertCircle className="h-4 w-4" />
                      {errors.expression}
                    </p>
                  )}
                </div>

                <div className="flex-1">
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    {t("Target Value *")}</label>
                  <NumberInput
                    min="0"
                    step="1"
                    value={formData.target}
                    onChange={(e) => {
                      const value = e.target.value;
                      setErrors(prev => ({ ...prev, target: '' }));
                      if (value === '') {
                        setFormData(prev => ({ ...prev, target: value }));
                      } else {
                        const numValue = Number(value);
                        if (Number.isInteger(numValue)) {
                          setFormData(prev => ({ ...prev, target: numValue }));
                        } else {
                          setFormData(prev => ({ ...prev, target: value }));
                        }
                      }
                    }}
                    className={`block w-full px-4 py-2 text-sm text-gray-900 bg-white border rounded-lg shadow-sm transition-colors duration-200 ease-in-out focus:outline-none focus:ring-2 hover:border-gray-400 ${
                      errors.target
                        ? 'border-red-300 focus:border-red-500 focus:ring-red-200'
                        : 'border-gray-300 focus:border-blue-500 focus:ring-blue-200'
                    }`}
                    placeholder={t("e.g., 5")}
                  />
                  {errors.target && (
                    <p className="mt-2 text-sm text-red-600 flex items-center gap-1">
                      <FiAlertCircle className="h-4 w-4" />
                      {errors.target}
                    </p>
                  )}
                </div>
              </div>

              {/* Weight */}
              <WeightInput
                value={formData.weight}
                onChange={(value) => {
                  setErrors(prev => ({ ...prev, weight: '' }));
                  setFormData(prev => ({ ...prev, weight: value }));
                }}
                error={errors.weight}
                placeholder={t("e.g., -1, -10, ∞")}
              />

              {/* Action Buttons */}
              <div className="flex flex-col gap-3 pt-4 sm:flex-row sm:items-center sm:justify-between">
                <div />
                <div className="flex flex-wrap justify-end gap-3">
                  <button
                    onClick={handleCancel}
                    className="px-4 py-2 text-gray-600 border border-gray-300 rounded-md hover:bg-gray-50 transition-colors"
                  >
                    {t("Cancel")}</button>
                  <button
                    onClick={handleSave}
                    className="px-6 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700 transition-colors"
                  >
                    {editingIndex !== null ? t("Update") : t("Add")}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Shift Counts List */}
      <DraggableCardList
        title={t("Current Shift Counts")}
        items={shiftCounts}
        emptyMessage={t("No shift counts defined yet. Click \"Add Shift Count\" to get started.")}
        onEdit={handleStartEdit}
        onDuplicate={handleDuplicate}
        onDelete={handleDelete}
        onReorder={handleReorder}
        renderContent={(shiftCount) => (
          <>
            {shiftCount.description && (
              <h4 className="font-medium text-gray-900 mb-3">{shiftCount.description}</h4>
            )}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-3 text-sm text-gray-600">
              <div>
                <span className="font-medium">{t("People:")}</span>{' '}
                {shiftCount.person.join(', ')}
              </div>
              <div>
                <span className="font-medium">{t("Expression:")}</span> <code className="px-1.5 py-0.5 bg-gray-100 rounded text-sm font-mono">{shiftCount.expression.replace('T', shiftCount.target.toString())}</code>
              </div>
              <div>
                <span className="font-medium">{t("Weight:")}</span> {getWeightWithPositivePrefix(shiftCount.weight)}
              </div>
              <div className="md:col-span-2 lg:col-span-3">
                <span className="font-medium">{t("Count Dates:")}</span>{' '}
                {shiftCount.countDates.join(', ')}
              </div>
              <div className="md:col-span-2 lg:col-span-3">
                <span className="font-medium">{t("Count Shift Types:")}</span>{' '}
                {shiftCount.countShiftTypes.join(', ')}
              </div>
              {shiftCount.countShiftTypeCoefficients && (
                <div className="md:col-span-2 lg:col-span-3">
                  <span className="font-medium">{t("Coefficients:")}</span>{' '}
                  {shiftCount.countShiftTypeCoefficients.map(([id, coefficient]) => `[${id}, ${coefficient}]`).join(', ')}
                </div>
              )}
            </div>
          </>
        )}
      />
    </div>
  );
}
