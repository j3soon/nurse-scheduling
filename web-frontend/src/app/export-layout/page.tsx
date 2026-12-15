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

// The export layout page for Tab "9. Export Layout"
'use client';

import { translator, type Translator } from '@/i18n/messages';
import { useI18n } from '@/i18n/I18nProvider';
import { ReactNode, useEffect, useState } from 'react';
import Link from 'next/link';
import { FiAlertCircle, FiPlus, FiRefreshCw } from 'react-icons/fi';
import { useScheduleSpec } from '@/hooks/useScheduleSpec';
import {
  DEFAULT_SHIFT_DISPLAY, defaultExportEntry, getBlankShiftTypeIds, getShiftDisplayValues, isCountDisplayValue, isShiftDisplayRuleValue, isShiftDisplayValue,
} from '@/hooks/schedulingExportConfig';
import { getCountTargets } from '@/compat/exportCounts';
import { generateCurrentExportDefaults } from '@/hooks/exportDefaults';
import { ExportDefaultsCard } from '@/components/ExportDefaultsCard';
import {
  ExportExtraColumn,
  ExportConfig,
  ExportDefaults,
  ExportExtraRow,
  ExportFormatting,
  ExportFormattingType,
  ExportLeadingColumn,
  ExportRequestShape,
  ExportShiftDisplayRule
} from '@/types/scheduling';
import { CHECKBOX_LIST_SCROLL_CLASS_NAME, CheckboxList } from '@/components/CheckboxList';
import ToggleButton from '@/components/ToggleButton';
import PageDocumentationLink from '@/components/PageDocumentationLink';
import { DOCUMENTATION_URLS } from '@/constants/urls';
import { DraggableCardList } from '@/components/DraggableCardList';
import {
  ExportLeadingColumnList,
  LeadingColumnDraft,
  LeadingColumnErrors,
  LeadingColumnFields,
  PeopleDisplayRulesEditor,
  createLeadingColumnDraft,
  hasOtherFreezeEntry,
  isOnlyPersonIdColumn,
  saveLeadingColumn,
  validateLeadingColumnDraft,
} from '@/components/ExportLeadingColumns';
import WeightInput from '@/components/WeightInput';
import { saveScrollPosition, restoreScrollPosition } from '@/utils/scrolling';
import { isValidWeightValue, parseWeightValue } from '@/utils/numberParsing';
import { useTabSwitchWarning } from '@/utils/unsavedEditingState';
import { isImeCompositionKeyEvent } from '@/utils/keyboardEvents';
type RuleKind = 'leading column' | 'style' | 'extra column' | 'extra row' | 'shift display';
type ColorField = 'backgroundColor' | 'bottomBorderColor' | 'rightBorderColor' | 'fontColor';
type DraftArrayField = 'people' | 'dates' | 'shiftTypes' | 'countDates' | 'countPeople' | 'requestShape';

interface DraftRule {
  description: string;
  kind: RuleKind;
  type: ExportFormattingType;
  people: string[];
  dates: string[];
  shiftTypes: string[];
  displayValue: string;
  // A cell rule matches original shift types or the displayed text.
  cellMatch: 'shift types' | 'display values';
  // One display value per line.
  displayValuesText: string;
  backgroundColor: string;
  bottomBorderColor: string;
  rightBorderColor: string;
  fontColor: string;
  header: string;
  countDisplayValuesText: string;
  countBlank: boolean;
  countWeights: Map<string, string | number>;
  countDates: string[];
  countPeople: string[];
  requestShape: string[];
  satisfied: '' | 'true' | 'false';
  weightRangeMin: number | string;
  weightRangeMax: number | string;
  appendText: string;
  noteText: string;
  leadingColumn: LeadingColumnDraft;
}

interface EditingTarget {
  kind: RuleKind;
  index: number;
  rule: ExportLeadingColumn | ExportFormatting | ExportExtraColumn | ExportExtraRow | ExportShiftDisplayRule;
}

// A type alias, unlike an interface, lets Object.values infer the value types.
type ExportLayoutErrors = {
  header?: string;
  backgroundColor?: string;
  bottomBorderColor?: string;
  rightBorderColor?: string;
  fontColor?: string;
  people?: string;
  dates?: string;
  shiftTypes?: string;
  displayValue?: string;
  displayValues?: string;
  countDisplayValues?: string;
  countWeights?: string;
  countDates?: string;
  countPeople?: string;
  requestShape?: string;
  weightRangeMin?: string;
  weightRangeMax?: string;
  styleFields?: string;
  leadingColumn?: LeadingColumnErrors;
};

type ExportLayoutErrorField = Exclude<keyof ExportLayoutErrors, 'leadingColumn'>;

interface SelectOption {
  id: string;
  label?: string;
  description: string;
}

const HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;
const REQUEST_SHAPE_OPTIONS: SelectOption[] = [
  { id: 'ALL', description: 'All request shapes' },
  { id: 'person-item-to-date-item', description: 'Person item to date item' },
  { id: 'people-group-to-date-item', description: 'People group to date item' },
  { id: 'person-item-to-date-group', description: 'Person item to date group' },
  { id: 'people-group-to-date-group', description: 'People group to date group' },
];

const styleUsesPeople = (type: ExportFormattingType) =>
  type === 'row' || type === 'people header' || type === 'history' || type === 'cell';

const styleUsesDates = (type: ExportFormattingType) =>
  type === 'column' || type === 'date header' || type === 'cell';

const styleUsesShiftTypes = (type: ExportFormattingType) => type === 'cell';

const parseDisplayValues = (text: string) => text.split(/\r?\n/).filter(value => value.trim() !== '');

const createEmptyDraft = (): DraftRule => ({
  description: '',
  kind: 'style',
  type: 'cell',
  people: [],
  dates: [],
  shiftTypes: [],
  displayValue: '',
  cellMatch: 'shift types',
  displayValuesText: '',
  backgroundColor: '',
  bottomBorderColor: '',
  rightBorderColor: '',
  fontColor: '',
  header: '',
  countDisplayValuesText: '',
  countBlank: false,
  countWeights: new Map(),
  countDates: [],
  countPeople: [],
  requestShape: [],
  satisfied: '',
  weightRangeMin: '',
  weightRangeMax: '',
  appendText: '',
  noteText: '',
  leadingColumn: createLeadingColumnDraft(),
});

const getPickerDisplay = (value: string, t: Translator = translator('en')) => {
  const isValidHexColor = HEX_COLOR_PATTERN.test(value);
  const hasColorInput = value.length > 0;
  const pickerValue = isValidHexColor ? value : '#ffffff';
  const pickerText = hasColorInput
    ? (isValidHexColor ? value : '(Invalid)')
    : t("Default");
  const pickerTextColor = (() => {
    if (hasColorInput && !isValidHexColor) return '#b91c1c';
    if (!isValidHexColor) return '#4b5563';
    const hex = value.slice(1);
    const r = parseInt(hex.slice(0, 2), 16);
    const g = parseInt(hex.slice(2, 4), 16);
    const b = parseInt(hex.slice(4, 6), 16);
    const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    return luminance > 0.6 ? '#111827' : '#f9fafb';
  })();
  return { pickerValue, pickerText, pickerTextColor };
};

export default function ExportFormattingPage() {
  const { t } = useI18n();
  const {
    effectiveExportData,
    updateExportFormatting,
    updateExportExtraColumns,
    updateExportExtraRows,
    updateExportConfig,
    duplicateExportFormatting,
    duplicateExportExtraColumn,
    duplicateExportExtraRow,
    duplicateExportShiftDisplayRule,
    duplicateExportLeadingColumn,
    peopleData,
    dateData,
    shiftTypeData
  } = useScheduleSpec();
  const [isFormVisible, setIsFormVisible] = useState(false);
  const [editingTarget, setEditingTarget] = useState<EditingTarget | null>(null);
  // The form opened from a section header returns to that section when it closes, like Edit.
  const [isAddingFromSection, setIsAddingFromSection] = useState(false);
  const [errors, setErrors] = useState<ExportLayoutErrors>({});
  const [draft, setDraft] = useState<DraftRule>(createEmptyDraft);
  useTabSwitchWarning(isFormVisible);

  const formattingRules = effectiveExportData.formatting || [];
  const extraColumns = effectiveExportData.extraColumns || [];
  const extraRows = effectiveExportData.extraRows || [];
  const shiftDisplayRules = effectiveExportData.shiftDisplay || [];
  const leadingColumns = effectiveExportData.leadingColumns || [];
  const entriesByKind = {
    'leading column': leadingColumns,
    style: formattingRules, 'extra column': extraColumns, 'extra row': extraRows, 'shift display': shiftDisplayRules,
  };
  const editingTargetChanged = editingTarget !== null
    && entriesByKind[editingTarget.kind][editingTarget.index] !== editingTarget.rule;

  const resetExportLayout = () => {
    dismissEditingDraft();
    updateExportConfig(undefined);
  };

  const dismissEditingDraft = () => {
    if (isFormVisible) {
      handleCancel();
    }
  };

  const deleteStyleRule = (index: number) => {
    dismissEditingDraft();
    updateExportFormatting(formattingRules.filter((_, i) => i !== index));
  };

  const deleteExtraColumn = (index: number) => {
    dismissEditingDraft();
    updateExportExtraColumns(extraColumns.filter((_, i) => i !== index));
  };

  const deleteExtraRow = (index: number) => {
    dismissEditingDraft();
    updateExportExtraRows(extraRows.filter((_, i) => i !== index));
  };

  const handleDuplicateStyleRule = (index: number) => {
    dismissEditingDraft();
    duplicateExportFormatting(index);
  };

  const handleDuplicateExtraColumn = (index: number) => {
    dismissEditingDraft();
    duplicateExportExtraColumn(index);
  };

  const handleDuplicateShiftDisplayRule = (index: number) => {
    dismissEditingDraft();
    duplicateExportShiftDisplayRule(index);
  };

  const handleDuplicateLeadingColumn = (index: number) => {
    dismissEditingDraft();
    duplicateExportLeadingColumn(index);
  };

  const handleDuplicateExtraRow = (index: number) => {
    dismissEditingDraft();
    duplicateExportExtraRow(index);
  };

  const handleReorderStyleRules = (newItems: typeof formattingRules) => {
    dismissEditingDraft();
    updateExportFormatting(newItems);
  };

  const handleReorderExtraColumns = (newItems: typeof extraColumns) => {
    dismissEditingDraft();
    updateExportExtraColumns(newItems);
  };

  const handleReorderExtraRows = (newItems: typeof extraRows) => {
    dismissEditingDraft();
    updateExportExtraRows(newItems);
  };

  const renderAddDefaults = (
    entries: { type: string }[],
    onAdd: () => void
  ) => entries.some(entry => entry.type === 'defaults') ? null : (
    <button
      type="button"
      className="flex min-h-11 items-center gap-1 text-sm font-medium text-blue-700 hover:text-blue-900 sm:min-h-0"
      onClick={() => {
        dismissEditingDraft();
        onAdd();
      }}
    >
      <FiPlus aria-hidden="true" />
      {t("Add Defaults")}
    </button>
  );

  // Replace one section with its defaults, such as one Defaults entry or the default leading columns.
  const resetSection = (defaults: Partial<ExportConfig>) => {
    dismissEditingDraft();
    updateExportConfig({ ...effectiveExportData, ...defaults });
  };

  const sectionDefaults = {
    leadingColumns: { leadingColumns: undefined },
    shiftDisplay: { shiftDisplay: undefined },
    formatting: { formatting: [defaultExportEntry] },
    extraColumns: { extraColumns: [defaultExportEntry] },
    extraRows: { extraRows: [defaultExportEntry] },
  } satisfies Record<string, Partial<ExportConfig>>;

  const renderReset = (title: string, defaults: Partial<ExportConfig>) => (
    <button
      type="button"
      aria-label={t("Reset {value0}", { value0: title })}
      className="flex min-h-11 items-center gap-1 text-sm font-medium text-emerald-700 hover:text-emerald-900 sm:min-h-0"
      onClick={() => resetSection(defaults)}
    >
      <FiRefreshCw aria-hidden="true" />
      {t("Reset")}
    </button>
  );

  const renderAddEntry = (kind: RuleKind, kindLabel: string) => (
    <button
      type="button"
      aria-label={t("Add {value0}", { value0: kindLabel })}
      className="flex min-h-11 items-center gap-1 text-sm font-medium text-blue-700 hover:text-blue-900 sm:min-h-0"
      onClick={() => handleStartAddInSection(kind)}
    >
      <FiPlus aria-hidden="true" />
      {t("Add")}
    </button>
  );

  const renderSectionActions = (add: ReactNode, addDefaults: ReactNode, reset: ReactNode) => (
    <div className="flex flex-wrap items-center gap-3">{add}{addDefaults}{reset}</div>
  );

  const renderStyleRuleContent = (rule: ExportFormatting) => (
    <>
      {rule.description && (
        <h4 className="font-medium text-gray-900 mb-3">{rule.description}</h4>
      )}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-2 text-sm text-gray-600">
        <div>
          <span className="font-medium">{t("Type:")}</span> {t(rule.type)}
        </div>
        {'people' in rule && rule.people.length > 0 && (
          <div>
            <span className="font-medium">{t("People:")}</span> {rule.people.join(', ')}
          </div>
        )}
        {'dates' in rule && rule.dates.length > 0 && (
          <div>
            <span className="font-medium">{t("Dates:")}</span> {rule.dates.join(', ')}
          </div>
        )}
        {'shiftTypes' in rule && rule.shiftTypes.length > 0 && (
          <div>
            <span className="font-medium">{t("Shift Types:")}</span> {rule.shiftTypes.join(', ')}
          </div>
        )}
        {'displayValues' in rule && (
          <div>
            <span className="font-medium">{t("Display Values:")}</span>{' '}
            <span className="whitespace-pre-wrap">{rule.displayValues.join(', ')}</span>
          </div>
        )}
        {rule.backgroundColor && (
          <div>
            <span className="font-medium">{t("Background:")}</span> {rule.backgroundColor}
          </div>
        )}
        {rule.bottomBorderColor && (
          <div>
            <span className="font-medium">{t("Bottom Border:")}</span> {rule.bottomBorderColor}
          </div>
        )}
        {rule.rightBorderColor && (
          <div>
            <span className="font-medium">{t("Right Border:")}</span> {rule.rightBorderColor}
          </div>
        )}
        {rule.fontColor && (
          <div>
            <span className="font-medium">{t("Font:")}</span> {rule.fontColor}
          </div>
        )}
        {'appendText' in rule && rule.appendText && (
          <div>
            <span className="font-medium">{t("Append Text:")}</span> {rule.appendText}
          </div>
        )}
        {'note' in rule && rule.note && (
          <div>
            <span className="font-medium">{t("Note:")}</span> {rule.note.text}
          </div>
        )}
        {'when' in rule && rule.when && (
          <div className="md:col-span-2 mt-2 rounded-md bg-gray-50 border-l-2 border-blue-200 px-3 py-2">
            <div className="font-bold text-gray-800 mb-1">{t("When:")}</div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-1">
              <div>
                <span className="font-medium">{t("Preference:")}</span>{t(" shift request")}</div>
              {rule.when.preference.requestShape && (
                <div>
                  <span className="font-medium">{t("Request Shape:")}</span>{' '}
                  {rule.when.preference.requestShape.join(', ')}
                </div>
              )}
              {rule.when.preference.satisfied !== undefined && (
                <div>
                  <span className="font-medium">{t("Satisfied:")}</span>{' '}
                  {String(rule.when.preference.satisfied)}
                </div>
              )}
              {rule.when.preference.weightRange && (
                <div>
                  <span className="font-medium">{t("Weight Range (inclusive):")}</span>{' '}
                  {rule.when.preference.weightRange.join(' to ')}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </>
  );

  const displayLabel = (value: string) => value === '' ? t("Blank cell") : value;
  const renderCountTargetSummary = (rule: ExportExtraColumn | ExportExtraRow) => {
    const { values, weights } = getCountTargets(rule, countMapping);
    return (
      <>
        <div>
          <span className="font-medium">{t("Display Values:")}</span>{' '}
          <span className="whitespace-pre-wrap">{values.map(displayLabel).join(', ')}</span>
        </div>
        {weights.length > 0 && (
          <div>
            <span className="font-medium">{t("Coefficients:")}</span>{' '}
            {weights.map(([value, weight]) => `${displayLabel(value)} × ${weight}`).join(', ')}
          </div>
        )}
      </>
    );
  };

  const renderExtraColumnContent = (rule: ExportExtraColumn) => (
    <>
      {rule.description && (
        <h4 className="font-medium text-gray-900 mb-3">{rule.description}</h4>
      )}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-2 text-sm text-gray-600">
        <div>
          <span className="font-medium">{t("Header:")}</span> {rule.header}
        </div>
        <div>
          <span className="font-medium">{t("Type:")}</span> {t(rule.type)}
        </div>
        {renderCountTargetSummary(rule)}
        <div>
          <span className="font-medium">{t("Count Dates:")}</span> {rule.countDates.join(', ')}
        </div>
        {rule.rightBorderColor && (
          <div>
            <span className="font-medium">{t("Right Border:")}</span> {rule.rightBorderColor}
          </div>
        )}
      </div>
    </>
  );

  const renderExtraRowContent = (rule: ExportExtraRow) => (
    <>
      {rule.description && (
        <h4 className="font-medium text-gray-900 mb-3">{rule.description}</h4>
      )}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-2 text-sm text-gray-600">
        <div>
          <span className="font-medium">{t("Header:")}</span> {rule.header}
        </div>
        <div>
          <span className="font-medium">{t("Type:")}</span> {t(rule.type)}
        </div>
        {renderCountTargetSummary(rule)}
        <div>
          <span className="font-medium">{t("Count People:")}</span> {rule.countPeople.join(', ')}
        </div>
        {rule.bottomBorderColor && (
          <div>
            <span className="font-medium">{t("Bottom Border:")}</span> {rule.bottomBorderColor}
          </div>
        )}
      </div>
    </>
  );

  const renderShiftDisplayRuleContent = (rule: ExportShiftDisplayRule) => (
    <div className="break-words text-sm text-gray-700">
      {rule.description && <h4 className="font-medium text-gray-900 mb-3">{rule.description}</h4>}
      {rule.shiftTypes.join(', ')} → {rule.displayValue
        ? <span className="font-medium whitespace-pre-wrap">{rule.displayValue}</span>
        : <span className="italic text-gray-500">{t("Blank cell")}</span>}
    </div>
  );

  const blankShiftTypeIds = getBlankShiftTypeIds(effectiveExportData.shiftDisplay, shiftTypeData);
  // Without listed rules, one Defaults entry stands for the default rules.
  const shiftDisplayItems: (ExportShiftDisplayRule | ExportDefaults)[] = effectiveExportData.shiftDisplay ?? [defaultExportEntry];

  const countMapping = getShiftDisplayValues(effectiveExportData.shiftDisplay, shiftTypeData);
  const possibleCountValues = new Set(countMapping.labels.values());
  const displayValueChoices = [...possibleCountValues].filter(value => value !== '' && isCountDisplayValue(value));
  const countWarnings = [...extraColumns, ...extraRows].flatMap(rule => {
    if (rule.type === 'defaults') return [];
    const { values, needsReview } = getCountTargets(rule, countMapping);
    if (values.length && values.every(value => !possibleCountValues.has(value))) {
      return [t("{header} will export as 0 because no shift displays these values: {values}.", {
        header: rule.header, values: values.map(displayLabel).join(', '),
      })];
    }
    return needsReview
      ? [t("{header} needs review because its original shift count cannot be expressed by the current display values.", { header: rule.header })]
      : [];
  });
  const generatedDefaults = generateCurrentExportDefaults(shiftTypeData, dateData, formattingRules, effectiveExportData.shiftDisplay);

  // Replace the Defaults entry of a section with the entries that it generates now.
  const expandDefaults = <T extends { type: string },>(
    entries: (T | ExportDefaults)[],
    generated: T[],
    update: (entries: (T | ExportDefaults)[]) => void,
  ) => {
    dismissEditingDraft();
    update(entries.flatMap(entry => entry.type === 'defaults' ? generated : [entry]));
  };

  const renderDefaults = <T,>(generated: T[], renderEntry: (entry: T) => ReactNode, onExpand: () => void) => (
    <ExportDefaultsCard
      summary={t("Generated from the current Schedule Spec when you export.")}
      entries={generated}
      renderEntry={renderEntry}
      onExpand={onExpand}
    />
  );

  const peopleOptions = [
    ...peopleData.items.map(person => ({ id: person.id, description: person.description })),
    ...peopleData.groups.map(group => ({ id: group.id, description: group.description })),
  ];
  const dateOptions = [
    ...dateData.items.map(date => ({ id: date.id, description: date.description })),
    ...dateData.groups.map(group => ({ id: group.id, description: group.description })),
  ];
  const shiftTypeOptions = [
    // OFF is already included as autogenerated item, so no need to include it again here.
    ...shiftTypeData.items.map(shiftType => ({ id: shiftType.id, description: shiftType.description })),
    ...shiftTypeData.groups.map(group => ({ id: group.id, description: group.description })),
  ];

  const validateColor = (value: string, fieldLabel: string): string | null => {
    if (!value) return null;
    if (!HEX_COLOR_PATTERN.test(value)) {
      return t("{value0} must be a valid hex color in #RRGGBB format", { value0: fieldLabel });
    }
    return null;
  };

  const renderErrorMessages = (error?: string, className = 'mt-2') => {
    if (!error) return null;

    return (
      <div className={`${className} space-y-1`}>
        {error.split('\n').map(message => (
          <p key={message} className="text-sm text-red-600 flex items-center gap-1">
            <FiAlertCircle className="h-4 w-4" />
            {message}
          </p>
        ))}
      </div>
    );
  };

  const inputClassName = (hasError?: boolean) =>
    `px-3 py-2 border rounded-md w-full ${
      hasError
        ? 'border-red-300 focus:border-red-500 focus:ring-red-200'
        : 'border-gray-300'
    }`;

  const clearError = (field: ExportLayoutErrorField) => {
    setErrors(prev => ({ ...prev, [field]: '' }));
  };

  const resetForm = () => {
    setDraft(createEmptyDraft());
    setErrors({});
    setEditingTarget(null);
    setIsAddingFromSection(false);
  };

  const handleStartAdd = () => {
    resetForm();
    setIsFormVisible(true);
  };

  const handleStartAddInSection = (kind: RuleKind) => {
    resetForm();
    setDraft({ ...createEmptyDraft(), kind });
    setIsAddingFromSection(true);
    setIsFormVisible(true);
    saveScrollPosition();
    window.scrollTo({ top: 0, behavior: 'instant' });
  };

  const handleStartEditStyle = (index: number) => {
    const rule = formattingRules[index];
    if (rule.type === 'defaults') return;
    const weightRange = 'when' in rule ? rule.when?.preference.weightRange : undefined;
    const hasValidWeightRange = Array.isArray(weightRange) && weightRange.length === 2;
    setDraft({
      ...createEmptyDraft(),
      description: rule.description || '',
      kind: 'style',
      type: rule.type,
      people: 'people' in rule ? rule.people : [],
      dates: 'dates' in rule ? rule.dates : [],
      shiftTypes: 'shiftTypes' in rule ? rule.shiftTypes : [],
      cellMatch: 'displayValues' in rule ? 'display values' : 'shift types',
      displayValuesText: 'displayValues' in rule ? rule.displayValues.join('\n') : '',
      backgroundColor: rule.backgroundColor || '',
      bottomBorderColor: rule.bottomBorderColor || '',
      rightBorderColor: rule.rightBorderColor || '',
      fontColor: rule.fontColor || '',
      requestShape: 'when' in rule && rule.when?.preference.requestShape ? rule.when.preference.requestShape : [],
      satisfied: 'when' in rule && rule.when?.preference.satisfied !== undefined
        ? String(rule.when.preference.satisfied) as 'true' | 'false'
        : '',
      weightRangeMin: hasValidWeightRange ? weightRange[0] ?? '' : '',
      weightRangeMax: hasValidWeightRange ? weightRange[1] ?? '' : '',
      appendText: 'appendText' in rule ? rule.appendText || '' : '',
      noteText: 'note' in rule ? rule.note?.text || '' : '',
    });
    setErrors(weightRange !== undefined && !hasValidWeightRange
      ? { weightRangeMin: t("Weight Range must contain exactly two values") }
      : {});
    setEditingTarget({ kind: 'style', index, rule });
    setIsFormVisible(true);
    saveScrollPosition();
    window.scrollTo({ top: 0, behavior: 'instant' });
  };

  const handleStartEditExtraColumn = (index: number) => {
    const rule = extraColumns[index];
    if (rule.type === 'defaults') return;
    const { values, weights } = getCountTargets(rule, countMapping);
    setDraft({
      ...createEmptyDraft(),
      description: rule.description || '',
      kind: 'extra column',
      header: rule.header,
      countDisplayValuesText: values.filter(value => value !== '').join('\n'),
      countBlank: values.includes(''),
      countWeights: new Map(weights),
      countDates: rule.countDates,
      rightBorderColor: rule.rightBorderColor || '',
    });
    setEditingTarget({ kind: 'extra column', index, rule });
    setIsFormVisible(true);
    setErrors({});
    saveScrollPosition();
    window.scrollTo({ top: 0, behavior: 'instant' });
  };

  const handleStartEditExtraRow = (index: number) => {
    const rule = extraRows[index];
    if (rule.type === 'defaults') return;
    const { values, weights } = getCountTargets(rule, countMapping);
    setDraft({
      ...createEmptyDraft(),
      description: rule.description || '',
      kind: 'extra row',
      header: rule.header,
      countDisplayValuesText: values.filter(value => value !== '').join('\n'),
      countBlank: values.includes(''),
      countWeights: new Map(weights),
      countPeople: rule.countPeople,
      bottomBorderColor: rule.bottomBorderColor || '',
    });
    setEditingTarget({ kind: 'extra row', index, rule });
    setIsFormVisible(true);
    setErrors({});
    saveScrollPosition();
    window.scrollTo({ top: 0, behavior: 'instant' });
  };

  const handleStartEditShiftDisplay = (index: number) => {
    const rule = shiftDisplayRules[index];
    setDraft({ ...createEmptyDraft(), ...rule, kind: 'shift display' });
    setEditingTarget({ kind: 'shift display', index, rule });
    setIsFormVisible(true);
    setErrors({});
    saveScrollPosition();
    window.scrollTo({ top: 0, behavior: 'instant' });
  };

  const handleStartEditLeadingColumn = (index: number) => {
    const column = leadingColumns[index];
    setDraft({
      ...createEmptyDraft(),
      description: column.description || '',
      kind: 'leading column',
      leadingColumn: createLeadingColumnDraft(column),
    });
    setEditingTarget({ kind: 'leading column', index, rule: column });
    setIsFormVisible(true);
    setErrors({});
    saveScrollPosition();
    window.scrollTo({ top: 0, behavior: 'instant' });
  };

  const updateLeadingColumns = (columns: ExportLeadingColumn[]) => {
    dismissEditingDraft();
    updateExportConfig({ ...effectiveExportData, leadingColumns: columns });
  };

  const handleCancel = () => {
    const returnsToSection = editingTarget !== null || isAddingFromSection;
    setIsFormVisible(false);
    resetForm();
    if (returnsToSection) {
      restoreScrollPosition();
    }
  };

  const hasErrors = (nextErrors: ExportLayoutErrors) =>
    Object.values(nextErrors).some(value => {
      if (typeof value === 'string') return value.length > 0;
      if (value && typeof value === 'object') return Object.keys(value).length > 0;
      return false;
    });

  const getSelectedOptionsError = (
    label: string,
    selectedIds: string[],
    options: SelectOption[],
    invalidMessage = t("Selected {value0} are invalid for this rule type", { value0: label.toLowerCase() })
  ) => {
    if (selectedIds.length === 0) {
      return t("Select at least one {value0}", { value0: label.toLowerCase() });
    }

    const validIds = new Set(options.map(option => option.id));
    if (selectedIds.some(id => !validIds.has(id))) {
      return invalidMessage;
    }

    return undefined;
  };

  const usesDisplayValues = draft.kind === 'style' && draft.type === 'cell' && draft.cellMatch === 'display values';

  const addStyleTargetErrors = (nextErrors: ExportLayoutErrors) => {
    if (styleUsesPeople(draft.type)) {
      const error = getSelectedOptionsError('people', draft.people, peopleOptions);
      if (error) nextErrors.people = error;
    }
    if (styleUsesDates(draft.type)) {
      const error = getSelectedOptionsError('dates', draft.dates, dateOptions);
      if (error) nextErrors.dates = error;
    }
    if (usesDisplayValues) {
      const values = parseDisplayValues(draft.displayValuesText);
      if (values.length === 0) {
        nextErrors.displayValues = t("Enter at least one display value.");
      } else if (values.some(value => !isShiftDisplayValue(value) || [...value].length > 255)) {
        nextErrors.displayValues = t("Enter single-line display values of at most 255 characters.");
      }
    } else if (styleUsesShiftTypes(draft.type)) {
      const error = getSelectedOptionsError(t("shift types"), draft.shiftTypes, shiftTypeOptions);
      if (error) nextErrors.shiftTypes = error;
    }
  };

  // When the Rule Kind changes, remove the edited entry from its old section before the save adds it to the new one.
  const exportDataWithoutEditedEntry = (): ExportConfig => {
    if (editingTarget === null || editingTarget.kind === draft.kind) return effectiveExportData;
    const removeEdited = <T,>(entries: T[]) => entries.filter((_, index) => index !== editingTarget.index);
    const sections = {
      'leading column': { leadingColumns: removeEdited(leadingColumns) },
      'shift display': { shiftDisplay: removeEdited(shiftDisplayRules) },
      style: { formatting: removeEdited(formattingRules) },
      'extra column': { extraColumns: removeEdited(extraColumns) },
      'extra row': { extraRows: removeEdited(extraRows) },
    } satisfies Record<RuleKind, Partial<ExportConfig>>;
    return { ...effectiveExportData, ...sections[editingTarget.kind] };
  };

  // Replace the edited entry of this kind, or add the entry at the end of its section.
  const withSavedEntry = <T,>(entries: T[] | undefined, entry: T, kind: RuleKind) => {
    const next = [...(entries ?? [])];
    if (editingTarget?.kind === kind) {
      next[editingTarget.index] = entry;
    } else {
      next.push(entry);
    }
    return next;
  };

  const saveShiftDisplayRule = () => {
    const nextErrors: ExportLayoutErrors = {
      shiftTypes: getSelectedOptionsError(t("shift types"), draft.shiftTypes, shiftTypeOptions),
    };
    if (!isShiftDisplayRuleValue(draft.displayValue)) {
      nextErrors.displayValue = t("Enter a single-line display value, or leave it empty for a blank cell.");
    }
    if (hasErrors(nextErrors)) {
      setErrors(nextErrors);
      return false;
    }
    const description = draft.description.trim();
    const rule = {
      ...(description ? { description } : {}),
      shiftTypes: draft.shiftTypes,
      displayValue: draft.displayValue,
    };
    const exportData = exportDataWithoutEditedEntry();
    // The first listed rule replaces the default rules, so keep them before it.
    const rules = exportData.shiftDisplay ?? DEFAULT_SHIFT_DISPLAY.map(defaultRule => ({ ...defaultRule }));
    updateExportConfig({ ...exportData, shiftDisplay: withSavedEntry(rules, rule, 'shift display') });
    return true;
  };

  const parseOptionalWeightRange = (nextErrors: ExportLayoutErrors): [number, number] | undefined | null => {
    const minInput = String(draft.weightRangeMin).trim();
    const maxInput = String(draft.weightRangeMax).trim();
    if (!minInput && !maxInput) {
      return undefined;
    }
    if (!minInput || !maxInput) {
      if (!minInput) nextErrors.weightRangeMin = t("Weight Range minimum is required when maximum is set");
      if (!maxInput) nextErrors.weightRangeMax = t("Weight Range maximum is required when minimum is set");
      return null;
    }
    const minWeight = parseWeightValue(minInput);
    const maxWeight = parseWeightValue(maxInput);
    if (!isValidWeightValue(minWeight) || !isValidWeightValue(maxWeight)) {
      if (!isValidWeightValue(minWeight)) {
        nextErrors.weightRangeMin = t("Minimum Weight must be a valid number, Infinity, or -Infinity");
      }
      if (!isValidWeightValue(maxWeight)) {
        nextErrors.weightRangeMax = t("Maximum Weight must be a valid number, Infinity, or -Infinity");
      }
      return null;
    }
    if (minWeight > maxWeight) {
      nextErrors.weightRangeMin = t("Weight Range minimum must be less than or equal to maximum");
      nextErrors.weightRangeMax = t("Weight Range minimum must be less than or equal to maximum");
      return null;
    }
    return [minWeight as number, maxWeight as number];
  };

  const saveStyleRule = () => {
    const description = draft.description.trim();
    const backgroundColor = draft.backgroundColor.trim().toLowerCase();
    // Display value rules become Excel conditional formats, which support only fill and font here.
    const bottomBorderColor = usesDisplayValues ? '' : draft.bottomBorderColor.trim().toLowerCase();
    const rightBorderColor = usesDisplayValues ? '' : draft.rightBorderColor.trim().toLowerCase();
    const fontColor = draft.fontColor.trim().toLowerCase();
    const appendText = usesDisplayValues ? '' : draft.appendText;
    const noteText = usesDisplayValues ? '' : draft.noteText.trim();
    const hasCondition = !usesDisplayValues && (draft.requestShape.length > 0 || draft.satisfied !== '' || Boolean(String(draft.weightRangeMin).trim() || String(draft.weightRangeMax).trim()));
    const nextErrors: ExportLayoutErrors = {};

    addStyleTargetErrors(nextErrors);
    const weightRange = usesDisplayValues ? undefined : parseOptionalWeightRange(nextErrors);

    const backgroundColorError = validateColor(backgroundColor, t("Background Color"));
    if (backgroundColorError) {
      nextErrors.backgroundColor = backgroundColorError;
    }
    const bottomBorderColorError = validateColor(bottomBorderColor, t("Bottom Border Color"));
    if (bottomBorderColorError) {
      nextErrors.bottomBorderColor = bottomBorderColorError;
    }
    const rightBorderColorError = validateColor(rightBorderColor, t("Right Border Color"));
    if (rightBorderColorError) {
      nextErrors.rightBorderColor = rightBorderColorError;
    }
    const fontColorError = validateColor(fontColor, t("Font Color"));
    if (fontColorError) {
      nextErrors.fontColor = fontColorError;
    }
    if (usesDisplayValues && !backgroundColor && !fontColor) {
      nextErrors.styleFields = t("Select a background or font color");
    } else if (!backgroundColor && !bottomBorderColor && !rightBorderColor && !fontColor && !appendText && !noteText) {
      nextErrors.styleFields = t("At least one style or annotation field is required");
    }

    if (weightRange === null || hasErrors(nextErrors)) {
      setErrors(nextErrors);
      return false;
    }

    const styleFields = {
      ...(description ? { description } : {}),
      ...(backgroundColor ? { backgroundColor } : {}),
      ...(bottomBorderColor ? { bottomBorderColor } : {}),
      ...(rightBorderColor ? { rightBorderColor } : {}),
      ...(fontColor ? { fontColor } : {}),
    };
    let newRule: ExportFormatting;
    if (usesDisplayValues) {
      newRule = {
        ...styleFields,
        type: 'cell',
        people: draft.people,
        dates: draft.dates,
        displayValues: parseDisplayValues(draft.displayValuesText),
      };
    } else if (draft.type === 'cell') {
      newRule = {
        ...styleFields,
        type: draft.type,
        ...(appendText ? { appendText } : {}),
        ...(noteText ? { note: { text: noteText } } : {}),
        people: draft.people,
        dates: draft.dates,
        shiftTypes: draft.shiftTypes,
        ...(hasCondition ? {
          when: {
            preference: {
              types: ['shift request'],
              ...(draft.requestShape.length > 0 ? { requestShape: draft.requestShape as ExportRequestShape[] } : {}),
              ...(draft.satisfied ? { satisfied: draft.satisfied === 'true' } : {}),
              ...(weightRange ? { weightRange } : {})
            }
          }
        } : {}),
      };
    } else if (draft.type === 'column' || draft.type === 'date header') {
      newRule = {
        ...styleFields,
        type: draft.type,
        dates: draft.dates
      };
    } else if (draft.type === 'history header') {
      newRule = {
        ...styleFields,
        type: draft.type
      };
    } else {
      newRule = {
        ...styleFields,
        type: draft.type,
        people: draft.people
      };
    }

    const exportData = exportDataWithoutEditedEntry();
    updateExportConfig({ ...exportData, formatting: withSavedEntry(exportData.formatting, newRule, 'style') });
    return true;
  };

  const draftCountValues = [...new Set([
    ...parseDisplayValues(draft.countDisplayValuesText),
    ...(draft.countBlank ? [''] : []),
  ])];

  const displayCountTarget = (nextErrors: ExportLayoutErrors) => {
    if (!draftCountValues.length) {
      nextErrors.countDisplayValues = t("Enter a display value or select Blank.");
    } else if (!draftCountValues.every(isCountDisplayValue)) {
      nextErrors.countDisplayValues = t("Enter a single-line display value, or leave it empty for a blank cell.");
    }
    const weights: [string, number][] = [];
    for (const value of draftCountValues) {
      const input = draft.countWeights.get(value);
      if (input === '' || input === undefined) continue;
      const weight = Number(input);
      if (!Number.isSafeInteger(weight) || weight < 1) {
        nextErrors.countWeights = t("Enter positive whole-number weights.");
      } else if (weight !== 1) {
        weights.push([value, weight]);
      }
    }
    return { countDisplayValues: draftCountValues, ...(weights.length ? { countDisplayValueCoefficients: weights } : {}) };
  };

  const saveExtraColumn = () => {
    const header = draft.header.trim();
    const description = draft.description.trim();
    const rightBorderColor = draft.rightBorderColor.trim().toLowerCase();
    const nextErrors: ExportLayoutErrors = {};
    if (!header) {
      nextErrors.header = t("Column header is required");
    }
    const rightBorderColorError = validateColor(rightBorderColor, t("Right Border Color"));
    if (rightBorderColorError) {
      nextErrors.rightBorderColor = rightBorderColorError;
    }
    if (draft.countDates.length === 0) {
      nextErrors.countDates = t("Select at least one date target to count over");
    } else {
      const countDatesError = getSelectedOptionsError(
        t("date target"),
        draft.countDates,
        dateOptions,
        t("Selected dates are invalid for this extra column")
      );
      if (countDatesError) nextErrors.countDates = countDatesError;
    }

    const displayTarget = displayCountTarget(nextErrors);
    if (hasErrors(nextErrors)) {
      setErrors(nextErrors);
      return false;
    }

    const newRule: ExportExtraColumn = {
      ...(description ? { description } : {}),
      type: 'count',
      header,
      ...displayTarget,
      countDates: draft.countDates,
      ...(rightBorderColor ? { rightBorderColor } : {})
    };

    const exportData = exportDataWithoutEditedEntry();
    updateExportConfig({ ...exportData, extraColumns: withSavedEntry(exportData.extraColumns, newRule, 'extra column') });
    return true;
  };

  const saveExtraRow = () => {
    const header = draft.header.trim();
    const description = draft.description.trim();
    const bottomBorderColor = draft.bottomBorderColor.trim().toLowerCase();
    const nextErrors: ExportLayoutErrors = {};
    if (!header) {
      nextErrors.header = t("Row header is required");
    }
    const bottomBorderColorError = validateColor(bottomBorderColor, t("Bottom Border Color"));
    if (bottomBorderColorError) {
      nextErrors.bottomBorderColor = bottomBorderColorError;
    }
    if (draft.countPeople.length === 0) {
      nextErrors.countPeople = t("Select at least one people target to count over");
    } else {
      const countPeopleError = getSelectedOptionsError(
        t("people target"),
        draft.countPeople,
        peopleOptions,
        t("Selected people are invalid for this extra row")
      );
      if (countPeopleError) nextErrors.countPeople = countPeopleError;
    }

    const displayTarget = displayCountTarget(nextErrors);
    if (hasErrors(nextErrors)) {
      setErrors(nextErrors);
      return false;
    }

    const newRule: ExportExtraRow = {
      ...(description ? { description } : {}),
      type: 'count',
      header,
      ...displayTarget,
      countPeople: draft.countPeople,
      ...(bottomBorderColor ? { bottomBorderColor } : {})
    };

    const exportData = exportDataWithoutEditedEntry();
    updateExportConfig({ ...exportData, extraRows: withSavedEntry(exportData.extraRows, newRule, 'extra row') });
    return true;
  };

  const saveLeadingColumnEntry = () => {
    const leadingColumnErrors = validateLeadingColumnDraft(draft.leadingColumn, t);
    if (leadingColumnErrors.header || leadingColumnErrors.rules) {
      setErrors({ leadingColumn: leadingColumnErrors });
      return false;
    }
    const exportData = exportDataWithoutEditedEntry();
    updateExportConfig({
      ...exportData,
      leadingColumns: saveLeadingColumn(
        exportData.leadingColumns,
        draft.leadingColumn,
        editingTarget?.kind === 'leading column' ? editingTarget.index : null,
        draft.description,
      ),
    });
    return true;
  };

  const handleSave = () => {
    if (editingTargetChanged) return;
    const returnsToSection = editingTarget !== null || isAddingFromSection;
    const saveByKind: Record<RuleKind, () => boolean> = {
      'leading column': saveLeadingColumnEntry,
      style: saveStyleRule,
      'extra column': saveExtraColumn,
      'extra row': saveExtraRow,
      'shift display': saveShiftDisplayRule,
    };
    const didSave = saveByKind[draft.kind]();
    if (!didSave) return;

    setIsFormVisible(false);
    resetForm();
    if (returnsToSection) {
      restoreScrollPosition();
    }
  };

  useEffect(() => {
    if (!isFormVisible) return;

    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      // Enter adds a line in the display values text area.
      if (e.key === 'Enter' && !isImeCompositionKeyEvent(e) && !(e.target instanceof HTMLTextAreaElement)) {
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

  const renderColorField = (field: ColorField, label: string) => {
    const value = draft[field];
    const error = errors[field];
    const { pickerValue, pickerText, pickerTextColor } = getPickerDisplay(value, t);
    return (
      <div className="space-y-1">
        <label className="block text-sm font-medium text-gray-700">{label}</label>
        <div className="flex min-w-0 items-center gap-3">
          <div className="relative h-9 w-28">
            <input
              type="color"
              value={pickerValue}
              onChange={(e) => {
                clearError(field);
                clearError('styleFields');
                setDraft(prev => ({ ...prev, [field]: e.target.value }));
              }}
              className={`h-9 w-28 rounded border bg-white cursor-pointer ${
                error ? 'border-red-300' : 'border-gray-300'
              }`}
              title={t("Choose {value0}", { value0: label.toLowerCase() })}
            />
            <span
              className="pointer-events-none absolute inset-0 flex items-center justify-center font-mono text-[11px]"
              style={{ color: pickerTextColor }}
            >
              {pickerText}
            </span>
          </div>
          <input
            type="text"
            value={value}
            onChange={(e) => {
              clearError(field);
              clearError('styleFields');
              setDraft(prev => ({ ...prev, [field]: e.target.value }));
            }}
            placeholder="#RRGGBB"
            className={`w-28 px-2 py-1.5 text-sm border rounded-md font-mono ${
              error ? 'border-red-300 focus:border-red-500 focus:ring-red-200' : 'border-gray-300'
            }`}
            title={t("Enter {value0} in hex", { value0: label.toLowerCase() })}
          />
        </div>
        {renderErrorMessages(error)}
      </div>
    );
  };

  const renderCheckboxes = (
    label: string,
    options: SelectOption[],
    selectedIds: string[],
    onToggle: (id: string) => void,
    emptyText: string,
    href: string,
    hrefLabel: string,
    scrollable = false,
    error?: string
  ) => {
    const content = options.length === 0 ? (
        <div className="text-sm text-gray-500 italic p-4 text-center border border-gray-200 rounded-lg bg-gray-50">
          {emptyText}{' '}
          <Link href={href} className="text-blue-600 hover:text-blue-800 underline">
            {hrefLabel}
          </Link>{' '}
          {t("tab first.")}</div>
      ) : (
        <CheckboxList
          items={options}
          selectedIds={selectedIds}
          onToggle={onToggle}
          label=""
        />
      );

    return (
      <div>
        <label className="block text-sm font-medium text-gray-700 mb-2">{label}</label>
        {scrollable && options.length > 0 ? (
          <div className={CHECKBOX_LIST_SCROLL_CLASS_NAME}>{content}</div>
        ) : content}
        {renderErrorMessages(error, 'mt-1')}
      </div>
    );
  };

  const toggleDraftArrayField = (field: DraftArrayField, id: string) => {
    clearError(field);
    setDraft(prev => ({
      ...prev,
      [field]: prev[field].includes(id)
        ? prev[field].filter(targetId => targetId !== id)
        : [...prev[field], id],
    }));
  };

  const renderDisplayValueButtons = (
    values: string[],
    text: string,
    onChange: (text: string) => void,
    blank?: { selected: boolean; onToggle: () => void },
  ) => {
    const choices = blank ? [...values, ''] : values;
    if (!choices.length) return null;
    const lines = text.split(/\r?\n/);
    return (
      <div role="group" aria-label={t("Available display values")} className="mb-2 flex max-h-40 flex-wrap gap-2 overflow-y-auto">
        {choices.map(value => {
          const isBlank = value === '';
          const selected = isBlank ? blank?.selected : lines.includes(value);
          return (
            <button
              key={value}
              type="button"
              aria-pressed={selected}
              title={isBlank ? t("Blank cell") : value}
              onClick={isBlank ? blank?.onToggle : () => onChange(selected
                ? lines.filter(line => line !== value).join('\n')
                : `${text}${text && !text.endsWith('\n') ? '\n' : ''}${value}`)}
              className="min-h-11 max-w-full truncate whitespace-pre rounded-md border border-gray-300 px-3 py-1 text-sm text-gray-700 hover:bg-gray-100 aria-pressed:border-blue-600 aria-pressed:bg-blue-50 aria-pressed:text-blue-800 sm:min-h-8"
            >
              {isBlank ? t("Blank") : value}
            </button>
          );
        })}
      </div>
    );
  };

  const renderStyleTargetRows = () => (
    <div className="space-y-6">
      {styleUsesPeople(draft.type) && renderCheckboxes(
        t("People *"),
        peopleOptions,
        draft.people,
        (id) => toggleDraftArrayField('people', id),
        t("No people available. Please set up people in the"),
        '/people',
        t("People"),
        false,
        errors.people
      )}

      {styleUsesDates(draft.type) && renderCheckboxes(
        t("Dates *"),
        dateOptions,
        draft.dates,
        (id) => toggleDraftArrayField('dates', id),
        t("No dates available. Please set up dates in the"),
        '/dates',
        t("Dates"),
        true,
        errors.dates
      )}

      {draft.type === 'cell' && (
        <div className="w-full min-w-0 sm:w-auto sm:max-w-xs">
          <label className="block text-sm font-medium text-gray-700 mb-2" htmlFor="cell-rule-match">{t("Match")}</label>
          <select
            id="cell-rule-match"
            value={draft.cellMatch}
            onChange={(e) => {
              setErrors({});
              setDraft(prev => ({ ...prev, cellMatch: e.target.value as DraftRule['cellMatch'] }));
            }}
            className="px-3 py-2 border border-gray-300 rounded-md w-full"
          >
            <option value="shift types">{t("Shift types")}</option>
            <option value="display values">{t("Display values")}</option>
          </select>
        </div>
      )}

      {usesDisplayValues ? (
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-2" htmlFor="cell-rule-display-values">
            {t("Display Values *")}
          </label>
          {renderDisplayValueButtons(
            displayValueChoices.filter(value => [...value].length <= 255),
            draft.displayValuesText,
            (text) => {
              clearError('displayValues');
              setDraft(prev => ({ ...prev, displayValuesText: text }));
            }
          )}
          <textarea
            id="cell-rule-display-values"
            rows={3}
            value={draft.displayValuesText}
            onChange={(e) => {
              clearError('displayValues');
              setDraft(prev => ({ ...prev, displayValuesText: e.target.value }));
            }}
            className={inputClassName(Boolean(errors.displayValues))}
          />
          {renderErrorMessages(errors.displayValues)}
          <p className="mt-1 text-sm text-gray-600">
            {t("Enter one value per line. The color follows edits in the prettified workbook.")}
          </p>
        </div>
      ) : styleUsesShiftTypes(draft.type) && renderCheckboxes(
        t("Shift Types *"),
        shiftTypeOptions,
        draft.shiftTypes,
        (id) => toggleDraftArrayField('shiftTypes', id),
        t("No shift types available. Please set up shift types in the"),
        '/shift-types',
        t("Shift Types"),
        false,
        errors.shiftTypes
      )}
    </div>
  );

  const renderCellAnnotationActionFields = () => {
    if (draft.kind !== 'style' || draft.type !== 'cell' || usesDisplayValues) {
      return null;
    }

    return (
      <div className="space-y-4">
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-2">{t("Append Text")}</label>
          <input
            type="text"
            value={draft.appendText}
            onChange={(e) => {
              clearError('styleFields');
              setDraft(prev => ({ ...prev, appendText: e.target.value }));
            }}
            placeholder=" [{shiftType}]"
            className="px-3 py-2 border border-gray-300 rounded-md w-full"
          />
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 mb-2">{t("Note Text")}</label>
          <input
            type="text"
            value={draft.noteText}
            onChange={(e) => {
              clearError('styleFields');
              setDraft(prev => ({ ...prev, noteText: e.target.value }));
            }}
            placeholder="Weight of unmet single-style request: {totalAbsWeight}"
            className="px-3 py-2 border border-gray-300 rounded-md w-full"
          />
        </div>
      </div>
    );
  };

  const renderCellWhenFields = () => {
    if (draft.kind !== 'style' || draft.type !== 'cell' || usesDisplayValues) {
      return null;
    }

    return (
      <div className="space-y-4 border-t border-gray-200 pt-6">
        <div>
          <h3 className="text-sm font-medium text-gray-700">{t("When (optional)")}</h3>
          <p className="text-xs text-gray-500 mt-1">
            {t("Limits this cell rule to matching shift request preferences. Leave empty to match all selected cells.")}</p>
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 mb-2">{t("Satisfied")}</label>
          <select
            value={draft.satisfied}
            onChange={(e) => setDraft(prev => ({ ...prev, satisfied: e.target.value as DraftRule['satisfied'] }))}
            className="px-3 py-2 border border-gray-300 rounded-md w-full"
          >
            <option value="">{t("Any")}</option>
            <option value="true">{t("true")}</option>
            <option value="false">{t("false")}</option>
          </select>
        </div>

        {renderCheckboxes(
          t("Request Shape"),
          REQUEST_SHAPE_OPTIONS.map(option => ({
            ...option,
            label: t(option.description),
            description: t(option.description),
          })),
          draft.requestShape,
          (id) => toggleDraftArrayField('requestShape', id),
          t("No request shape options available."),
          '/shift-requests',
          t("Shift Requests"),
          false,
          errors.requestShape
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <WeightInput
            value={draft.weightRangeMin}
            onChange={(value) => {
              clearError('weightRangeMin');
              setDraft(prev => ({ ...prev, weightRangeMin: value }));
            }}
            error={errors.weightRangeMin}
            label={t("Minimum Weight (inclusive)")}
            placeholder={t("-Infinity")}
          />
          <WeightInput
            value={draft.weightRangeMax}
            onChange={(value) => {
              clearError('weightRangeMax');
              setDraft(prev => ({ ...prev, weightRangeMax: value }));
            }}
            error={errors.weightRangeMax}
            label={t("Maximum Weight (inclusive)")}
            placeholder={t("Infinity")}
          />
        </div>
      </div>
    );
  };

  return (
    <div className="container mx-auto px-4 py-8">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-6 gap-4">
        <div className="flex min-w-0 items-center gap-3">
          <h1 className="text-3xl font-bold text-gray-800">{t("Export Layout")}</h1>
          <PageDocumentationLink href={DOCUMENTATION_URLS.exportLayout} label={t("Export Layout")} />
        </div>
        <ToggleButton
          label={t("Add Export Rule")}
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

      {countWarnings.length > 0 && (
        <div role="alert" className="mb-6 rounded-md border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <h2 className="flex items-center gap-2 font-semibold">
            <FiAlertCircle className="h-4 w-4" />{t("Count warnings")}
          </h2>
          <ul className="mt-2 list-disc pl-5">
            {countWarnings.map((message, index) => <li key={index}>{message}</li>)}
          </ul>
        </div>
      )}

      {blankShiftTypeIds.length > 0 && (
        <div className="mb-6 bg-amber-50 border border-amber-300 rounded-lg p-4 text-sm text-amber-900">
          <div className="flex items-center gap-2 font-semibold text-amber-950">
            <FiAlertCircle className="h-5 w-5" />
            {t("Shift display warnings")}</div>
          <p className="mt-2">
            {t("Blank shift display: these shift types show a blank cell, so their assignments look like days off.")}</p>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            {blankShiftTypeIds.map(shiftTypeId => (
              <li key={shiftTypeId} className="font-medium">{shiftTypeId}</li>
            ))}
          </ul>
        </div>
      )}

      {isFormVisible && (
        <div className="mb-6 bg-white shadow-md rounded-lg overflow-hidden">
          <div className="px-6 py-4">
            <h2 className="text-lg font-semibold mb-4 text-gray-800">
              {editingTarget !== null ? t("Edit Export Rule") : t("Add Export Rule")}
            </h2>
            {editingTargetChanged && (
              <p role="alert" className="mb-4 text-sm text-red-700">
                {t("The export layout changed while you were editing. Cancel and reopen the rule to edit it.")}
              </p>
            )}
            <div className="space-y-6">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">{t("Description")}</label>
                <input
                  type="text"
                  value={draft.description}
                  onChange={(e) => setDraft(prev => ({ ...prev, description: e.target.value }))}
                  placeholder={t("Optional note for this export rule")}
                  className="px-3 py-2 border border-gray-300 rounded-md w-full"
                />
              </div>

              <div className="flex flex-wrap items-start gap-4">
                <div className="w-full min-w-0 sm:w-auto sm:min-w-[180px]">
                  <label className="block text-sm font-medium text-gray-700 mb-2">{t("Rule Kind")}</label>
                  <select
                    value={draft.kind}
                    // The last person ID column cannot be deleted, so it cannot become another entry kind.
                    disabled={editingTarget?.kind === 'leading column'
                      && isOnlyPersonIdColumn(effectiveExportData.leadingColumns, editingTarget.index)}
                    onChange={(e) => {
                      setErrors({});
                      setDraft(prev => ({
                        ...prev,
                        kind: e.target.value as RuleKind,
                        people: [],
                        dates: [],
                        shiftTypes: [],
                        countDisplayValuesText: '',
                        countBlank: false,
                        countWeights: new Map(),
                        countDates: [],
                        countPeople: [],
                        leadingColumn: createLeadingColumnDraft(),
                      }));
                    }}
                    className="px-3 py-2 border border-gray-300 rounded-md w-full disabled:bg-gray-100"
                  >
                    <option value="leading column">{t("Leading Column")}</option>
                    <option value="shift display">{t("Shift Display")}</option>
                    <option value="style">{t("Style")}</option>
                    <option value="extra column">{t("Extra Column")}</option>
                    <option value="extra row">{t("Extra Row")}</option>
                  </select>
                </div>

                {draft.kind === 'leading column' ? (
                  <LeadingColumnFields
                    draft={draft.leadingColumn}
                    hasOtherFreeze={hasOtherFreezeEntry(
                      effectiveExportData.leadingColumns,
                      editingTarget?.kind === 'leading column' ? editingTarget.index : null,
                    )}
                    isOnlyPersonId={editingTarget?.kind === 'leading column'
                      && isOnlyPersonIdColumn(effectiveExportData.leadingColumns, editingTarget.index)}
                    errors={errors.leadingColumn}
                    onChange={(leadingColumn, changed) => {
                      setDraft(prev => ({ ...prev, leadingColumn }));
                      setErrors(prev => ({
                        ...prev,
                        leadingColumn: changed === 'type' ? undefined : { ...prev.leadingColumn, header: undefined },
                      }));
                    }}
                  />
                ) : draft.kind === 'style' ? (
                  <>
                    <div className="w-full min-w-0 sm:w-auto sm:min-w-[180px]">
                      <label className="block text-sm font-medium text-gray-700 mb-2">{t("Type")}</label>
                      <select
                        value={draft.type}
                        onChange={(e) => {
                          setErrors({});
                          setDraft(prev => ({
                            ...prev,
                            type: e.target.value as ExportFormattingType,
                            people: [],
                            dates: [],
                            shiftTypes: []
                          }));
                        }}
                        className="px-3 py-2 border border-gray-300 rounded-md w-full"
                      >
                        <option value="people header">{t("people header")}</option>
                        <option value="row">{t("row")}</option>
                        <option value="date header">{t("date header")}</option>
                        <option value="column">{t("column")}</option>
                        <option value="history header">{t("history header")}</option>
                        <option value="history">{t("history")}</option>
                        <option value="cell">{t("cell")}</option>
                      </select>
                    </div>
                  </>
                ) : draft.kind === 'shift display' ? null : (
                  <>
                    <div className="w-full min-w-0 sm:w-auto sm:min-w-[280px]">
                      <label className="block text-sm font-medium text-gray-700 mb-2">
                        {draft.kind === 'extra column' ? t("Column Header") : t("Row Header")}
                      </label>
                      <input
                        type="text"
                        value={draft.header}
                        onChange={(e) => {
                          clearError('header');
                          setDraft(prev => ({ ...prev, header: e.target.value }));
                        }}
                        placeholder={draft.kind === 'extra column' ? t("OFF (Weekend)") : t("Day Count")}
                        className={inputClassName(Boolean(errors.header))}
                      />
                      {renderErrorMessages(errors.header)}
                    </div>
                    <div className="w-full min-w-0 sm:w-auto sm:min-w-[260px]">
                      {draft.kind === 'extra column'
                        ? renderColorField('rightBorderColor', t("Right Border Color"))
                        : renderColorField('bottomBorderColor', t("Bottom Border Color"))}
                    </div>
                  </>
                )}
              </div>

              {draft.kind === 'leading column' ? (
                draft.leadingColumn.type === 'people display' ? (
                  <PeopleDisplayRulesEditor
                    key={editingTarget === null ? 'new' : editingTarget.index}
                    rules={draft.leadingColumn.peopleDisplay}
                    peopleOptions={peopleOptions}
                    errors={errors.leadingColumn?.rules}
                    onChange={(peopleDisplay) => {
                      setDraft(prev => ({ ...prev, leadingColumn: { ...prev.leadingColumn, peopleDisplay } }));
                      setErrors(prev => ({ ...prev, leadingColumn: { ...prev.leadingColumn, rules: undefined } }));
                    }}
                  />
                ) : draft.leadingColumn.type === 'history' ? (
                  <p className="text-sm text-gray-600">{t("The History column appears only when a person has history.")}</p>
                ) : draft.leadingColumn.type === 'freeze' ? (
                  <p className="text-sm text-gray-600">{t("Columns above this entry stay visible while you scroll the dates. A layout has at most one freeze entry.")}</p>
                ) : null
              ) : draft.kind === 'style' ? (
                <>
                  {renderStyleTargetRows()}
                  {renderCellWhenFields()}
                  <div className="space-y-4 border-t border-gray-200 pt-6">
                    <div className="flex flex-wrap items-start gap-4">
                      <div className="w-full min-w-0 sm:w-auto sm:min-w-[260px]">
                        {renderColorField('backgroundColor', t("Background Color"))}
                      </div>
                      {!usesDisplayValues && (
                        <>
                          <div className="w-full min-w-0 sm:w-auto sm:min-w-[260px]">
                            {renderColorField('bottomBorderColor', t("Bottom Border Color"))}
                          </div>
                          <div className="w-full min-w-0 sm:w-auto sm:min-w-[260px]">
                            {renderColorField('rightBorderColor', t("Right Border Color"))}
                          </div>
                        </>
                      )}
                      <div className="w-full min-w-0 sm:w-auto sm:min-w-[260px]">
                        {renderColorField('fontColor', t("Font Color"))}
                      </div>
                    </div>
                    {renderErrorMessages(errors.styleFields)}
                    <p className="text-sm text-gray-600">{t("Later rules override earlier rules.")}</p>
                    {renderCellAnnotationActionFields()}
                  </div>
                </>
              ) : draft.kind === 'shift display' ? (
                <>
                  {renderCheckboxes(
                    t("Shift Types *"),
                    shiftTypeOptions,
                    draft.shiftTypes,
                    (id) => toggleDraftArrayField('shiftTypes', id),
                    t("No shift types available. Please set up shift types in the"),
                    '/shift-types', t("Shift Types"), false, errors.shiftTypes
                  )}
                  <div className="w-full min-w-0 sm:max-w-xs">
                    <label className="block text-sm font-medium text-gray-700 mb-2" htmlFor="shift-display-value">
                      {t("Display Value")}
                    </label>
                    <input
                      id="shift-display-value"
                      type="text"
                      value={draft.displayValue}
                      onChange={(e) => {
                        clearError('displayValue');
                        setDraft(prev => ({ ...prev, displayValue: e.target.value }));
                      }}
                      placeholder={t("Blank cell")}
                      className={inputClassName(Boolean(errors.displayValue))}
                    />
                    {renderErrorMessages(errors.displayValue)}
                    <p className="mt-1 text-sm text-gray-600">{t("Later rules override earlier rules.")}</p>
                  </div>
                </>
              ) : (
                <div className="space-y-6">
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2" htmlFor="export-count-display-values">
                      {t("Display Values *")}
                    </label>
                    {renderDisplayValueButtons(
                      displayValueChoices,
                      draft.countDisplayValuesText,
                      (text) => {
                        clearError('countDisplayValues');
                        setDraft(prev => ({ ...prev, countDisplayValuesText: text }));
                      },
                      {
                        selected: draft.countBlank,
                        onToggle: () => {
                          clearError('countDisplayValues');
                          setDraft(prev => ({ ...prev, countBlank: !prev.countBlank }));
                        },
                      },
                    )}
                    <textarea
                      id="export-count-display-values"
                      rows={3}
                      className={inputClassName(Boolean(errors.countDisplayValues))}
                      value={draft.countDisplayValuesText}
                      onChange={(e) => {
                        clearError('countDisplayValues');
                        setDraft(prev => ({ ...prev, countDisplayValuesText: e.target.value }));
                      }}
                    />
                    <p className="mt-1 text-sm text-gray-600">{t("Enter one workbook label per line.")}</p>
                    {renderErrorMessages(errors.countDisplayValues)}
                  </div>
                  {draftCountValues.length > 0 && (
                    <fieldset className="min-w-0">
                      <legend className="mb-2 text-sm font-medium text-gray-700">{t("Count weights")}</legend>
                      <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
                        {draftCountValues.map(value => (
                          <label key={value} className="block w-24 max-w-full">
                            <span className="mb-1 block truncate whitespace-pre text-xs font-medium text-gray-600" title={displayLabel(value)}>
                              {displayLabel(value)}
                            </span>
                            <input
                              type="number"
                              min={1}
                              step={1}
                              placeholder="1"
                              className="block w-full rounded-md border border-gray-300 px-2 py-1 text-sm"
                              value={draft.countWeights.get(value) ?? ''}
                              onChange={(e) => {
                                clearError('countWeights');
                                setDraft(prev => ({
                                  ...prev, countWeights: new Map(prev.countWeights).set(value, e.target.value),
                                }));
                              }}
                            />
                          </label>
                        ))}
                      </div>
                      {renderErrorMessages(errors.countWeights)}
                    </fieldset>
                  )}
                  {draft.kind === 'extra column'
                    ? renderCheckboxes(
                        t("Count Dates *"),
                        dateOptions,
                        draft.countDates,
                        (id) => toggleDraftArrayField('countDates', id),
                        t("No dates available. Please set up dates in the"),
                        '/dates',
                        t("Dates"),
                        false,
                        errors.countDates
                      )
                    : renderCheckboxes(
                        t("Count People *"),
                        peopleOptions,
                        draft.countPeople,
                        (id) => toggleDraftArrayField('countPeople', id),
                        t("No people available. Please set up people in the"),
                        '/people',
                        t("People"),
                        false,
                        errors.countPeople
                      )}
                </div>
              )}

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
                    disabled={editingTargetChanged}
                    className="px-6 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700 transition-colors disabled:opacity-50"
                  >
                    {editingTarget !== null ? t("Update") : t("Add")}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      <div className="mb-6 bg-white shadow-md rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-gray-200">
          <h3 className="text-lg font-semibold text-gray-800">{t("Reset Data")}</h3>
        </div>
        <div className="px-4 py-3">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            <button
              onClick={resetExportLayout}
              className="px-4 py-2 text-sm font-medium text-emerald-700 bg-emerald-50 hover:bg-emerald-100 rounded-md transition-colors flex items-center gap-2"
              title={t("Replace all export layout entries with Defaults")}
            >
              <FiRefreshCw className="h-4 w-4" />
              {t("Reset to Defaults")}</button>
            {([
              [t("Leading Columns"), sectionDefaults.leadingColumns, 'text-amber-700 bg-amber-50 hover:bg-amber-100'],
              [t("Shift Display Rules"), sectionDefaults.shiftDisplay, 'text-sky-700 bg-sky-50 hover:bg-sky-100'],
              [t("Style Rules"), sectionDefaults.formatting, 'text-rose-700 bg-rose-50 hover:bg-rose-100'],
              [t("Extra Columns"), sectionDefaults.extraColumns, 'text-indigo-700 bg-indigo-50 hover:bg-indigo-100'],
              [t("Extra Rows"), sectionDefaults.extraRows, 'text-purple-700 bg-purple-50 hover:bg-purple-100'],
            ] as const).map(([title, defaults, colorClassName]) => (
              <button
                key={title}
                onClick={() => resetSection(defaults)}
                className={`px-4 py-2 text-sm font-medium ${colorClassName} rounded-md transition-colors flex items-center gap-2`}
              >
                <FiRefreshCw className="h-4 w-4" />
                {t("Reset {value0}", { value0: title })}</button>
            ))}
          </div>
        </div>
      </div>

      <div className="space-y-6">
        <ExportLeadingColumnList
          columns={effectiveExportData.leadingColumns}
          headerAction={renderSectionActions(
            renderAddEntry('leading column', t("Leading Column")),
            null,
            renderReset(t("Leading Columns"), sectionDefaults.leadingColumns),
          )}
          onEdit={handleStartEditLeadingColumn}
          onDuplicate={handleDuplicateLeadingColumn}
          onChange={updateLeadingColumns}
        />
        <DraggableCardList
          title={t("Shift Display Rules")}
          headerAction={renderSectionActions(
            renderAddEntry('shift display', t("Shift Display")),
            null,
            renderReset(t("Shift Display Rules"), sectionDefaults.shiftDisplay),
          )}
          items={shiftDisplayItems}
          emptyMessage={t("Without a matching rule, each shift shows its shift ID, and a day off shows OFF.")}
          isEditable={rule => !('type' in rule)}
          isDeletable={rule => !('type' in rule)}
          onEdit={handleStartEditShiftDisplay}
          onDuplicate={handleDuplicateShiftDisplayRule}
          onDelete={(index) => {
            dismissEditingDraft();
            updateExportConfig({
              ...effectiveExportData,
              shiftDisplay: shiftDisplayRules.filter((_, ruleIndex) => ruleIndex !== index),
            });
          }}
          onReorder={effectiveExportData.shiftDisplay && ((rules) => {
            dismissEditingDraft();
            updateExportConfig({ ...effectiveExportData, shiftDisplay: rules.filter((rule): rule is ExportShiftDisplayRule => !('type' in rule)) });
          })}
          renderContent={(rule) => 'type' in rule
            ? (
              <ExportDefaultsCard
                summary={t("Days off show a blank cell. Other shifts show their shift IDs.")}
                entries={DEFAULT_SHIFT_DISPLAY}
                renderEntry={renderShiftDisplayRuleContent}
                onExpand={() => {
                  dismissEditingDraft();
                  updateExportConfig({
                    ...effectiveExportData,
                    shiftDisplay: DEFAULT_SHIFT_DISPLAY.map(defaultRule => ({ ...defaultRule })),
                  });
                }}
              />
            )
            : renderShiftDisplayRuleContent(rule)}
        />
        <DraggableCardList
          title={t("Style Rules")}
          items={formattingRules}
          headerAction={renderSectionActions(
            renderAddEntry('style', t("Style")),
            renderAddDefaults(formattingRules, () => updateExportFormatting([defaultExportEntry, ...formattingRules])),
            renderReset(t("Style Rules"), sectionDefaults.formatting),
          )}
          isEditable={rule => rule.type !== 'defaults'}
          emptyMessage={t("Cells use the base workbook style when no style rule applies.")}
          onEdit={handleStartEditStyle}
          onDuplicate={handleDuplicateStyleRule}
          onDelete={deleteStyleRule}
          onReorder={handleReorderStyleRules}
          renderContent={(rule) => rule.type === 'defaults'
            ? renderDefaults(generatedDefaults.formatting, renderStyleRuleContent, () => expandDefaults(formattingRules, generatedDefaults.formatting, updateExportFormatting))
            : renderStyleRuleContent(rule)}
        />

        <DraggableCardList
          title={t("Extra Columns")}
          items={extraColumns}
          headerAction={renderSectionActions(
            renderAddEntry('extra column', t("Extra Column")),
            renderAddDefaults(extraColumns, () => updateExportExtraColumns([defaultExportEntry, ...extraColumns])),
            renderReset(t("Extra Columns"), sectionDefaults.extraColumns),
          )}
          isEditable={rule => rule.type !== 'defaults'}
          emptyMessage={t("The workbook shows no extra columns after the dates.")}
          onEdit={handleStartEditExtraColumn}
          onDuplicate={handleDuplicateExtraColumn}
          onDelete={deleteExtraColumn}
          onReorder={handleReorderExtraColumns}
          renderContent={(rule) => rule.type === 'defaults'
            ? renderDefaults(generatedDefaults.extraColumns, renderExtraColumnContent, () => expandDefaults(extraColumns, generatedDefaults.extraColumns, updateExportExtraColumns))
            : renderExtraColumnContent(rule)}
        />

        <DraggableCardList
          title={t("Extra Rows")}
          items={extraRows}
          headerAction={renderSectionActions(
            renderAddEntry('extra row', t("Extra Row")),
            renderAddDefaults(extraRows, () => updateExportExtraRows([defaultExportEntry, ...extraRows])),
            renderReset(t("Extra Rows"), sectionDefaults.extraRows),
          )}
          isEditable={rule => rule.type !== 'defaults'}
          emptyMessage={t("The workbook shows no extra rows below the Score and Status rows.")}
          onEdit={handleStartEditExtraRow}
          onDuplicate={handleDuplicateExtraRow}
          onDelete={deleteExtraRow}
          onReorder={handleReorderExtraRows}
          renderContent={(rule) => rule.type === 'defaults'
            ? renderDefaults(generatedDefaults.extraRows, renderExtraRowContent, () => expandDefaults(extraRows, generatedDefaults.extraRows, updateExportExtraRows))
            : renderExtraRowContent(rule)}
        />
      </div>
    </div>
  );
}
