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
import { ReactNode, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { FiAlertCircle, FiChevronDown, FiChevronUp, FiPlus, FiRefreshCw } from 'react-icons/fi';
import { useScheduleSpec } from '@/hooks/useScheduleSpec';
import {
  DEFAULT_HISTORY_FORMAT, defaultExportEntry, expandColumnDefaults, getBlankShiftTypeIds, getDefaultRowBlocks, getDefaultShiftDisplay,
  getExportColumnChangeError, getMatchColumnError, getShiftDisplayValues, getTemplateLeadingColumns, isCountDisplayValue,
  isShiftDisplayRuleValue, isShiftDisplayValue, isStyleDisplayValue, peopleDisplayHeaders, usesExportSectionDefaults,
} from '@/hooks/schedulingExportConfig';
import { getCountTargets } from '@/compat/exportCounts';
import { getDefaultLeadingColumns, readExportColumns, readExportRows, withExportColumns, withExportRows } from '@/compat/exportLayout';
import { duplicateEntryWithCopiedDescription } from '@/hooks/schedulingEntryDuplication';
import {
  compactCountStyles, CountStyleWarning, findBrokenCountStyle, generateCurrentExportDefaults, getCountColumns, getCountRows, getCountStyleWarnings, getCountTargetIssue,
} from '@/hooks/exportDefaults';
import { ExportDefaultsCard } from '@/components/ExportDefaultsCard';
import {
  ExportExtraColumn,
  ExportColumn,
  ExportConfig,
  ExportDatesColumn,
  ExportDefaults,
  ExportExtraRow,
  ExportRow,
  ExportFormatting,
  ExportFormattingCondition,
  ExportCountCondition,
  ExportFormattingType,
  ExportLeadingColumn,
  ExportRequestShape,
  ExportShiftRequestStatus,
  ExportShiftDisplayRule,
  ExportTemplate,
  ExportWeekdayLabels,
  SHIFT_REQUEST,
} from '@/types/scheduling';
import { CHECKBOX_LIST_SCROLL_CLASS_NAME, CheckboxList } from '@/components/CheckboxList';
import ToggleButton from '@/components/ToggleButton';
import PageDocumentationLink from '@/components/PageDocumentationLink';
import { DOCUMENTATION_URLS } from '@/constants/urls';
import { DraggableCardList } from '@/components/DraggableCardList';
import {
  LeadingColumnSummary,
  buildLeadingColumn,
  LeadingColumnDraft,
  LeadingColumnErrors,
  LeadingColumnFields,
  PeopleDisplayRulesEditor,
  createLeadingColumnDraft,
  validateLeadingColumnDraft,
} from '@/components/ExportLeadingColumns';
import WeightInput from '@/components/WeightInput';
import { saveScrollPosition, restoreScrollPosition } from '@/utils/scrolling';
import { isValidWeightValue, parseWeightValue } from '@/utils/numberParsing';
import { useTabSwitchWarning } from '@/utils/unsavedEditingState';
import { isImeCompositionKeyEvent } from '@/utils/keyboardEvents';
import { getUniqueCopyLabel } from '@/utils/duplicateLabels';
type RuleKind = 'column' | 'row' | 'shift display' | 'style';
// Header and People are required, so the form adds only the other row types.
type RowFormType = 'count' | 'optimization results' | 'alert total' | 'legends' | 'empty' | 'freeze';
// An unexpanded Defaults entry stands for the entries that it generates.
const hasEntryType = (entries: { type: string }[], generated: { type: string }[], type: string) =>
  entries.some(entry => entry.type === type || (entry.type === 'defaults' && generated.some(item => item.type === type)));
const isPersonColumn = (column: ExportColumn): column is ExportLeadingColumn =>
  column.type === 'person id' || column.type === 'people display' || column.type === 'history' || column.type === 'freeze';
const canDuplicateColumn = (column: ExportColumn) => column.type === 'count' || column.type === 'people display';
// Person ID columns are optional because Original Assignments keeps the person IDs.
const canDeleteColumn = (column: ExportColumn) => canDuplicateColumn(column)
  || ['person id', 'history', 'default counts', 'empty'].includes(column.type);
type ColorField = 'backgroundColor' | 'bottomBorderColor' | 'rightBorderColor' | 'fontColor' | 'borderColor' | 'patternColor';
type DraftArrayField = 'people' | 'dates' | 'shiftTypes' | 'countDates' | 'countPeople';

// One item of a cell rule's `when` list. Each field edits the YAML key of the same name.
interface DraftRequestCondition {
  // A new condition has no presence, so that saving asks the user to choose one.
  presence: '' | NonNullable<ExportFormattingCondition['presence']>;
  labels: string[];
  requestShape: ExportRequestShape[];
  status: '' | ExportShiftRequestStatus;
  matchShift: '' | NonNullable<ExportFormattingCondition['matchShift']>;
  weightRangeMin: number | string;
  weightRangeMax: number | string;
}

type RequestConditionErrors = {
  presence?: string;
  weightRangeMin?: string;
  weightRangeMax?: string;
};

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
  borderColor: string;
  patternColor: string;
  bold?: boolean;
  underline?: boolean;
  header: string;
  countDisplayValuesText: string;
  countBlank: boolean;
  countWeights: Map<string, string | number>;
  countDates: string[];
  countPeople: string[];
  // A count row can count only people whose cell in a People Display column shows a value.
  countMatchHeader: string;
  countMatchValuesText: string;
  requestConditions: DraftRequestCondition[];
  matchHeader: string;
  countLabels: string[];
  countCompare: ExportCountCondition['compare'];
  countCompareTo: NonNullable<ExportCountCondition['compareTo']>;
  countReduction: '' | NonNullable<ExportCountCondition['reduction']>;
  alert: boolean;
  leadingColumn: LeadingColumnDraft;
  rowType: RowFormType;
  weekdayLabels: ExportWeekdayLabels;
}

type EditingTarget = { index: number } & (
  | { kind: 'dates'; rule: ExportDatesColumn }
  | { kind: RuleKind; rule: ExportLeadingColumn | ExportFormatting | ExportExtraColumn | ExportExtraRow | ExportShiftDisplayRule }
);

// A type alias, unlike an interface, lets Object.values infer the value types.
type ExportLayoutErrors = {
  header?: string;
  backgroundColor?: string;
  bottomBorderColor?: string;
  rightBorderColor?: string;
  fontColor?: string;
  borderColor?: string;
  patternColor?: string;
  people?: string;
  dates?: string;
  shiftTypes?: string;
  displayValue?: string;
  displayValues?: string;
  countDisplayValues?: string;
  countWeights?: string;
  countDates?: string;
  countPeople?: string;
  countMatchHeader?: string;
  countMatchValues?: string;
  when?: string;
  requestConditions?: Record<number, RequestConditionErrors>;
  styleFields?: string;
  leadingColumn?: LeadingColumnErrors;
};

type ExportLayoutErrorField = Exclude<keyof ExportLayoutErrors, 'leadingColumn' | 'requestConditions'>;

interface SelectOption {
  id: string;
  label?: string;
  description: string;
}

const HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;
// A fixed style can remove a fill that an earlier rule set.
const NO_FILL = 'none';
// Every other key starts empty, so the condition matches any request until the user narrows it.
const createRequestCondition = (): DraftRequestCondition => ({
  presence: '',
  labels: [],
  requestShape: [],
  status: '',
  matchShift: '',
  weightRangeMin: '',
  weightRangeMax: '',
});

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

const getContrastingTextColor = (hexColor: string) => {
  const [red, green, blue] = [1, 3, 5].map(offset => {
    const channel = parseInt(hexColor.slice(offset, offset + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  const contrastWithBlack = (luminance + 0.05) / 0.05;
  const contrastWithWhite = 1.05 / (luminance + 0.05);
  return contrastWithBlack >= contrastWithWhite ? '#000000' : '#ffffff';
};

const renderColorValue = (color: string) => {
  if (!HEX_COLOR_PATTERN.test(color)) return color;

  return (
    <span
      className="inline-block whitespace-nowrap rounded-sm border border-black/25 px-1.5 py-0.5 font-mono text-xs leading-none"
      style={{ backgroundColor: color, color: getContrastingTextColor(color) }}
    >
      {color}
    </span>
  );
};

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
  borderColor: '',
  patternColor: '',
  header: '',
  countDisplayValuesText: '',
  countBlank: false,
  countWeights: new Map(),
  countDates: [],
  countPeople: [],
  countMatchHeader: '',
  countMatchValuesText: '',
  requestConditions: [],
  matchHeader: '',
  countLabels: [],
  countCompare: 'below',
  countCompareTo: 'preferred',
  countReduction: '',
  alert: false,
  leadingColumn: createLeadingColumnDraft(),
  rowType: 'count',
  weekdayLabels: 'en',
});

const getPickerDisplay = (value: string, t: Translator = translator('en')) => {
  const isValidHexColor = HEX_COLOR_PATTERN.test(value);
  const hasColorInput = value.length > 0 && value !== NO_FILL;
  const pickerValue = isValidHexColor ? value : '#ffffff';
  const pickerText = value === NO_FILL ? t("No fill") : hasColorInput
    ? (isValidHexColor ? value : '(Invalid)')
    : t("Default");
  const pickerTextColor = (() => {
    if (hasColorInput && !isValidHexColor) return '#b91c1c';
    if (!isValidHexColor) return '#4b5563';
    return getContrastingTextColor(value);
  })();
  return { pickerValue, pickerText, pickerTextColor };
};

export default function ExportFormattingPage() {
  const { t } = useI18n();
  const {
    effectiveExportData,
    updateExportFormatting,
    updateExportConfig: storeExportConfig,
    duplicateExportFormatting,
    duplicateExportShiftDisplayRule,
    peopleData,
    dateData,
    shiftTypeData,
    preferences
  } = useScheduleSpec();
  // Style rules offer the labels that shift requests use.
  const requestLabels = [...new Set(preferences.flatMap(pref => pref.type === SHIFT_REQUEST ? pref.labels ?? [] : []))]
    .sort((a, b) => a.localeCompare(b, 'en'));
  const [isFormVisible, setIsFormVisible] = useState(false);
  const [editingTarget, setEditingTarget] = useState<EditingTarget | null>(null);
  // The form opened from a section header returns to that section when it closes, like Edit.
  const [isAddingFromSection, setIsAddingFromSection] = useState(false);
  const [errors, setErrors] = useState<ExportLayoutErrors>({});
  const [columnChangeError, setColumnChangeError] = useState<string>();
  const [draft, setDraft] = useState<DraftRule>(createEmptyDraft);
  // The checkbox list open in a `when` card. Only one list is open at a time.
  const [openConditionList, setOpenConditionList] = useState<{ index: number; key: 'labels' | 'requestShape' } | null>(null);
  useTabSwitchWarning(isFormVisible);

  const template = effectiveExportData.template ?? 'standard';
  // Keep generated entries from legacy column lists stable while a form is open.
  const leadingDefaults = useMemo(() => getTemplateLeadingColumns(template, peopleData.groups), [template, peopleData.groups]);
  const defaultShiftDisplay = getDefaultShiftDisplay(template, shiftTypeData);
  const formattingRules = effectiveExportData.formatting || [];
  const layoutEntries = {
    ...effectiveExportData,
    columns: readExportColumns(effectiveExportData, leadingDefaults),
    rows: readExportRows(effectiveExportData),
  };
  const { columns, rows } = layoutEntries;
  const expandedColumns = expandColumnDefaults(columns, leadingDefaults);
  const defaultColumns = expandColumnDefaults([defaultExportEntry], getDefaultLeadingColumns(columns, leadingDefaults));
  const defaultRows = getDefaultRowBlocks(rows, template);
  const shiftDisplayRules = effectiveExportData.shiftDisplay ?? [defaultExportEntry];
  const entriesByKind = {
    column: columns, row: rows, 'shift display': shiftDisplayRules, style: formattingRules,
  };
  // A count row can match only one People Display column, so its header must be unique.
  const getCurrentMatchColumnError = (header: string) =>
    getMatchColumnError(t, header, peopleDisplayHeaders(expandedColumns).filter(value => value === header).length);
  const updateExportConfig = (config: ExportConfig) => {
    const nextLeading = getTemplateLeadingColumns(config.template, peopleData.groups);
    const nextColumns = expandColumnDefaults(readExportColumns(config, nextLeading), nextLeading);
    const nextRows = readExportRows(config);
    const matchError = getExportColumnChangeError(t, expandedColumns, nextColumns, nextRows);
    const nextDefaults = generateCurrentExportDefaults(
      shiftTypeData, dateData, config.shiftDisplay, config.template, nextColumns,
    );
    const nextCountColumns = getCountColumns(nextColumns, nextDefaults.extraColumns);
    const nextCountColumnHeaders = nextCountColumns.map(column => column.header);
    const nextCountRows = getCountRows(nextRows, config.template ?? 'standard', nextDefaults.extraRows).map(row => row.header);
    const brokenStyle = findBrokenCountStyle(
      config.formatting, { column: countColumnHeaders, row: countRowHeaders }, { column: nextCountColumnHeaders, row: nextCountRows },
    );
    const previous = editingTarget?.kind === 'column' ? editingTarget.rule : undefined;
    const previousCountColumn = previous && 'countDates' in previous ? previous : undefined;
    const getDateScopeError = () => {
      const generated = config.template === 'nurse-ward-compact'
        ? compactCountStyles(nextCountColumnHeaders, nextCountRows, preferences)
        : [];
      const rules = (config.formatting ?? [defaultExportEntry]).flatMap(rule =>
        rule.type === 'defaults' ? generated : 'matchHeader' in rule ? [rule] : []);
      for (const rule of rules) {
        if (rule.type !== 'column') continue;
        const after = nextCountColumns.find(column => column.header === rule.matchHeader);
        // A new count header during a count column edit comes from a rename, so compare the earlier dates of that count.
        const before = countColumns.find(column => column.header === rule.matchHeader) ?? previousCountColumn;
        if (!after || before === after) continue;
        const { labels } = rule.when[0];
        for (const preference of preferences) {
          if (preference.type !== 'shift count' || !preference.labels?.some(label => labels.includes(label))) continue;
          const hasDifferentDates = (dates: string[]) =>
            getCountTargetIssue('column', labels, false, dates, [preference], dateData, peopleData) === 'different dates';
          if (hasDifferentDates(after.countDates) && !(before && hasDifferentDates(before.countDates))) {
            return t("The count column '{header}' must cover the same dates as the shift count '{target}' used by its style.", {
              header: rule.matchHeader, target: preference.description || preference.labels.filter(label => labels.includes(label)).join(', '),
            });
          }
        }
      }
    };
    const error = matchError ?? (brokenStyle
      ? t("Update the style that matches {header} before changing that count.", { header: brokenStyle.matchHeader })
      : getDateScopeError());
    setColumnChangeError(error);
    if (error) {
      return false;
    }
    storeExportConfig(config);
    return true;
  };
  const isEditingDates = editingTarget?.kind === 'dates';
  const editedColumn = isEditingDates ? columns[editingTarget.index] : undefined;
  const editingTargetChanged = editingTarget !== null && (editingTarget.kind === 'dates'
    // The Dates entry from Defaults can be regenerated on each render.
    ? editedColumn?.type !== 'dates' || editedColumn.weekdayLabels !== editingTarget.rule.weekdayLabels
    : entriesByKind[editingTarget.kind][editingTarget.index] !== editingTarget.rule);
  const weekdayLabelsName = (labels: ExportWeekdayLabels = 'en') => labels === 'zh-TW' ? t("繁體中文") : t("English (3 letters)");

  const dismissEditingDraft = () => {
    if (isFormVisible) {
      handleCancel();
    }
  };

  const deleteStyleRule = (index: number) => {
    dismissEditingDraft();
    updateExportFormatting(formattingRules.filter((_, i) => i !== index));
  };

  const updateColumns = (entries: ExportColumn[]) => {
    if (updateExportConfig(withExportColumns(effectiveExportData, entries))) dismissEditingDraft();
  };

  const deleteColumn = (index: number) => {
    if (canDeleteColumn(columns[index])) updateColumns(columns.filter((_, i) => i !== index));
  };

  const updateRows = (entries: ExportRow[]) => {
    if (updateExportConfig(withExportRows(effectiveExportData, entries))) dismissEditingDraft();
  };

  const canDeleteRow = (row: ExportRow) => !['header', 'people', 'defaults', 'freeze'].includes(row.type);

  const deleteRow = (index: number) => {
    if (canDeleteRow(rows[index])) updateRows(rows.filter((_, i) => i !== index));
  };

  const handleDuplicateStyleRule = (index: number) => {
    dismissEditingDraft();
    duplicateExportFormatting(index);
  };

  const duplicateColumn = (index: number) => {
    const column = columns[index];
    if (!canDuplicateColumn(column)) return;
    const next = duplicateEntryWithCopiedDescription(columns, index, 'export column');
    if (!next) return;
    const copy = next[index + 1];
    if (copy.type === 'people display' && rows.some(row => row.type === 'count' && row.countColumnValues?.header === copy.header)) {
      next[index + 1] = { ...copy, header: getUniqueCopyLabel(copy.header, peopleDisplayHeaders(expandedColumns)) };
    }
    updateColumns(next);
  };

  const handleDuplicateShiftDisplayRule = (index: number) => {
    dismissEditingDraft();
    duplicateExportShiftDisplayRule(index);
  };

  const duplicateRow = (index: number) => {
    if (rows[index].type !== 'count') return;
    const next = duplicateEntryWithCopiedDescription(rows, index, 'export extra row');
    if (next) updateRows(next);
  };

  const handleReorderStyleRules = (newItems: typeof formattingRules) => {
    dismissEditingDraft();
    updateExportFormatting(newItems);
  };

  const renderAddDefaults = (
    entries: object[],
    onAdd: () => void,
    type: 'defaults' | 'default counts' = 'defaults',
  ) => entries.some(entry => 'type' in entry && (entry.type === type || entry.type === 'defaults')) ? null : (
    <button
      type="button"
      className="flex min-h-11 items-center gap-1 text-sm font-medium text-blue-700 hover:text-blue-900 sm:min-h-0"
      onClick={onAdd}
    >
      <FiPlus aria-hidden="true" />
      {type === 'default counts' ? t("Add Default Counts") : t("Add Defaults")}
    </button>
  );

  const sectionDefaults = {
    columns: { columns: [defaultExportEntry] },
    shiftDisplay: { shiftDisplay: [defaultExportEntry] },
    formatting: { formatting: [defaultExportEntry] },
    rows: { rows: [defaultExportEntry] },
  } satisfies Partial<Record<keyof ExportConfig, Partial<ExportConfig>>>;

  const updateTemplate = (value: ExportTemplate) => {
    const config: ExportConfig = { ...effectiveExportData, template: value };
    // The standard template is the default, so the Schedule Spec leaves it out.
    if (value === 'standard') delete config.template;
    if (updateExportConfig(config)) dismissEditingDraft();
  };

  const resetSection = (section: keyof typeof sectionDefaults) => {
    if (section === 'columns') return updateColumns([defaultExportEntry]);
    if (section === 'rows') return updateRows([defaultExportEntry]);
    if (updateExportConfig({ ...effectiveExportData, ...sectionDefaults[section] })) dismissEditingDraft();
  };

  const renderReset = (title: string, section: keyof typeof sectionDefaults) => usesExportSectionDefaults(layoutEntries, section) ? null : (
    <button
      type="button"
      aria-label={t("Reset {value0}", { value0: title })}
      className="flex min-h-11 items-center gap-1 text-sm font-medium text-emerald-700 hover:text-emerald-900 sm:min-h-0"
      onClick={() => resetSection(section)}
    >
      <FiRefreshCw aria-hidden="true" />
      {t("Reset")}
    </button>
  );

  const renderAddEntry = (kind: RuleKind, kindLabel: string, showKind = false) => (
    <button
      type="button"
      aria-label={t("Add {value0}", { value0: kindLabel })}
      className="flex min-h-11 items-center gap-1 text-sm font-medium text-blue-700 hover:text-blue-900 sm:min-h-0"
      onClick={() => handleStartAddInSection(kind)}
    >
      <FiPlus aria-hidden="true" />
      {showKind ? t("Add {value0}", { value0: kindLabel }) : t("Add")}
    </button>
  );


  const renderSectionActions = (add: ReactNode, addDefaults: ReactNode, reset: ReactNode) => (
    <div className="flex flex-wrap items-center gap-3">{add}{addDefaults}{reset}</div>
  );

  // Show each item of a `when` list with its YAML keys, in the order of the list.
  const renderConditionSummaries = (conditions: (readonly [string, ReactNode] | false | undefined)[][]) => (
    <div className="md:col-span-2 mt-2 rounded-md bg-gray-50 border-l-2 border-blue-200 px-3 py-2">
      <div className="font-bold text-gray-800 mb-1">{t("When:")}</div>
      <div className="divide-y divide-gray-200">
        {conditions.map((fields, conditionIndex) => (
          <div key={conditionIndex} className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-1 py-1.5 first:pt-0 last:pb-0">
            {fields.filter(field => field !== false && field !== undefined).map(([label, value]) => (
              <div key={label}>
                <span className="font-medium">{label}</span> {value}
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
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
            {rule.displayValues.some(value => !possibleCountValues.has(value)) && (
              <p className="text-amber-800">{t("No shift currently displays these values: {values}.", {
                values: rule.displayValues.filter(value => !possibleCountValues.has(value)).join(', '),
              })}</p>
            )}
          </div>
        )}
        {rule.backgroundColor && (
          <div>
            <span className="font-medium">{t("Background:")}</span>{' '}
            {rule.backgroundColor === NO_FILL
              ? <span className="italic text-gray-500">{t("No fill")}</span>
              : renderColorValue(rule.backgroundColor)}
          </div>
        )}
        {rule.bottomBorderColor && (
          <div>
            <span className="font-medium">{t("Bottom Border:")}</span> {renderColorValue(rule.bottomBorderColor)}
          </div>
        )}
        {rule.rightBorderColor && (
          <div>
            <span className="font-medium">{t("Right Border:")}</span> {renderColorValue(rule.rightBorderColor)}
          </div>
        )}
        {rule.fontColor && (
          <div>
            <span className="font-medium">{t("Font:")}</span> {renderColorValue(rule.fontColor)}
          </div>
        )}
        {'borderColor' in rule && rule.borderColor && (
          <div>
            <span className="font-medium">{t("Border:")}</span> {renderColorValue(rule.borderColor)}
          </div>
        )}
        {'patternColor' in rule && rule.patternColor && (
          <div>
            <span className="font-medium">{t("Pattern Color:")}</span> {renderColorValue(rule.patternColor)}
          </div>
        )}
        {typeof rule.bold === 'boolean' && (
          <div>
            <span className="font-medium">{t("Bold")}</span> {rule.bold ? null : t("Off")}
          </div>
        )}
        {typeof rule.underline === 'boolean' && (
          <div>
            <span className="font-medium">{t("Underline")}</span> {rule.underline ? null : t("Off")}
          </div>
        )}
        {'matchHeader' in rule && (
          <div className="md:col-span-2">
            <span className="font-medium">{t("Match Header:")}</span> {rule.matchHeader}
          </div>
        )}
        {'alert' in rule && rule.alert && (
          <div>
            <span className="font-medium">{t("Alert")}</span>
          </div>
        )}
        {'matchHeader' in rule ? renderConditionSummaries(rule.when.map(condition => [
          [t("Type:"), condition.type],
          [t("Labels:"), condition.labels.join(', ')],
          [t("Compare:"), t(condition.compare)],
          condition.compareTo && [t("Compare To:"), t(condition.compareTo)],
          condition.reduction && [t("Reduction:"), t(condition.reduction)],
        ])) : 'when' in rule && rule.when && renderConditionSummaries(rule.when.map(condition => [
          [t("Type:"), condition.type],
          [t("Presence:"), t(condition.presence ?? 'present')],
          condition.labels && [t("Labels:"), (
            <>
              <span>{condition.labels.join(', ')}</span>
              {condition.labels.some(label => !requestLabels.includes(label)) && (
                <span className="block text-amber-700">
                  {t("No shift request has {value0}.", {
                    value0: condition.labels.filter(label => !requestLabels.includes(label)).join(', '),
                  })}
                </span>
              )}
            </>
          )],
          condition.requestShape && [t("Request Shape:"), condition.requestShape.join(', ')],
          condition.status && [t("Status:"), t(condition.status)],
          condition.weightRange && [t("Weight Range (inclusive):"), condition.weightRange.join(' to ')],
          condition.matchShift && [t("Match Shift:"), t(condition.matchShift)],
        ]))}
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
            <span className="font-medium">{t("Right Border:")}</span> {renderColorValue(rule.rightBorderColor)}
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
        {rule.countColumnValues && (
          <div className="md:col-span-2">
            <span className="font-medium">{t("Match Column:")}</span>{' '}
            {t("{header} shows {values}", {
              header: rule.countColumnValues.header, values: rule.countColumnValues.values.join(', '),
            })}
          </div>
        )}
        {rule.bottomBorderColor && (
          <div>
            <span className="font-medium">{t("Bottom Border:")}</span> {renderColorValue(rule.bottomBorderColor)}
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

  // Count columns and count rows share the count fields of the form.
  const countKind = draft.kind === 'column' && draft.leadingColumn.type === 'count' ? 'column'
    : draft.kind === 'row' && draft.rowType === 'count' ? 'row' : null;
  // Empty, Freeze, and the other row blocks have no description.
  const draftHasDescription = draft.kind === 'column' ? !['empty', 'freeze'].includes(draft.leadingColumn.type)
    : draft.kind !== 'row' || draft.rowType === 'count';
  // Offer a row block only when the layout lacks it.
  const rowFormTypes = ([
    ['count', t("Count")],
    ['optimization results', t("Optimization Results")],
    ['alert total', t("Alert Total")],
    ['legends', t("Legends")],
    ['empty', t("Empty")],
    ['freeze', t("Freeze")],
  ] as const).filter(([type]) => type === 'count' || type === 'empty' || !hasEntryType(rows, defaultRows, type));

  const isCompactHistory = (column: { type: string; displayFormat?: string }) => column.type === 'history'
    && (column.displayFormat ?? DEFAULT_HISTORY_FORMAT) === 'compact';
  // The draft replaces the column that it edits.
  const editsColumn = isFormVisible && !isEditingDates && draft.kind === 'column';
  const editedIndex = editsColumn && editingTarget?.kind === 'column' ? editingTarget.index : -1;
  const usesCompactHistory = expandColumnDefaults(columns.filter((_, index) => index !== editedIndex), leadingDefaults)
    .some(isCompactHistory)
    || (editsColumn && isCompactHistory(draft.leadingColumn));
  const blankShiftTypeIds = getBlankShiftTypeIds(effectiveExportData.shiftDisplay, shiftTypeData, template);
  const countMapping = getShiftDisplayValues(effectiveExportData.shiftDisplay, shiftTypeData, template);
  // History shows display values, so a count before a value that starts with a digit is ambiguous.
  const numericDisplayValues = usesCompactHistory
    ? [...new Set(countMapping.labels.values())].filter(value => /^\p{Decimal_Number}/u.test(value))
    : [];
  const possibleCountValues = new Set(countMapping.labels.values());
  const displayValueChoices = [...possibleCountValues].filter(value => value !== '' && isCountDisplayValue(value));
  const countWarnings = [...columns.filter(column => column.type === 'count'), ...rows].flatMap(rule => {
    if (rule.type !== 'count') return [];
    const matchError = 'countPeople' in rule && rule.countColumnValues && getCurrentMatchColumnError(rule.countColumnValues.header);
    if (matchError) {
      return [t("{header} cannot export. {error}", { header: rule.header, error: matchError })];
    }
    const { values, needsReview } = getCountTargets(rule, countMapping);
    if (needsReview) {
      return [t("{header} needs review because its original shift count cannot be expressed by the current display values.", { header: rule.header })];
    }
    return values.length && values.every(value => !possibleCountValues.has(value))
      ? [t("{header} will export as 0 because no shift displays these values: {values}.", {
        header: rule.header, values: values.map(displayLabel).join(', '),
      })]
      : [];
  });
  const generatedDefaults = generateCurrentExportDefaults(
    shiftTypeData, dateData, effectiveExportData.shiftDisplay, template, expandedColumns,
  );
  const countColumns = getCountColumns(expandedColumns, generatedDefaults.extraColumns);
  const countColumnHeaders = countColumns.map(column => column.header);
  const countRowHeaders = getCountRows(rows, template, generatedDefaults.extraRows).map(row => row.header);
  const compactStyles = template === 'nurse-ward-compact'
    ? compactCountStyles(countColumnHeaders, countRowHeaders, preferences)
    : [];
  const generatedStyleRules = [...generatedDefaults.formatting, ...compactStyles];
  const countStyleWarnings = getCountStyleWarnings(
    formattingRules, compactStyles, { row: countRowHeaders, column: countColumnHeaders }, preferences,
  );
  const describeCountStyleWarning = (warning: CountStyleWarning) => {
    const row = warning.type === 'row';
    const style = row
      ? t("Style rule for count row '{header}'", { header: warning.matchHeader })
      : t("Style rule for count column '{header}'", { header: warning.matchHeader });
    const lead = warning.generated ? t("{style} from the Nurse ward (compact) defaults", { style }) : style;
    const count = warning.headerMatches;
    const detail = count === undefined
      ? t(row ? "no shift type requirement has any of these labels: {labels}." : "no shift count has any of these labels: {labels}.", {
        labels: warning.missingLabels?.join(', ') ?? '',
      })
      : count === 0
        ? t(row ? "no count row has this header." : "no count column has this header.")
        : t(row ? "{count} count rows have this header." : "{count} count columns have this header.", { count });
    return <><span className="font-medium">{lead}</span>: {detail}</>;
  };

  // Replace the Defaults entry of a section with the entries that it generates now.
  const expandDefaults = <T extends object,>(
    entries: (T | ExportDefaults)[],
    generated: T[],
    update: (entries: (T | ExportDefaults)[]) => void,
  ) => {
    update(entries.flatMap(entry => 'type' in entry && entry.type === 'defaults' ? generated : [entry]));
  };

  const renderDefaults = <T,>(generated: T[], renderEntry: (entry: T) => ReactNode, onExpand: () => void, title?: string) => (
    <ExportDefaultsCard
      title={title}
      summary={t("Generated from the current Schedule Spec when you export.")}
      entries={generated}
      renderEntry={renderEntry}
      onExpand={onExpand}
    />
  );

  const renderColumnSummary = (column: ExportColumn) => {
    if (column.type === 'count') return renderExtraColumnContent(column);
    if (column.type === 'empty') return <div className="text-sm font-medium">{t("Empty Column")}</div>;
    if (column.type === 'default counts') return <div className="text-sm font-medium">{t("Default Counts")}</div>;
    if (isPersonColumn(column)) return <LeadingColumnSummary column={column} />;
    if (column.type === 'dates') return (
      <div className="text-sm text-gray-700">
        <div className="font-medium">{t("Dates")}</div>
        <div><span className="font-medium">{t("Weekday labels")}:</span> {weekdayLabelsName(column.weekdayLabels)}</div>
        <p className="mt-1 text-xs text-gray-600">{t("All dates stay together in one block.")}</p>
      </div>
    );
    return null;
  };

  const renderRowSummary = (row: Exclude<ExportRow, ExportDefaults>) => {
    if (row.type === 'count') return renderExtraRowContent(row);
    if (row.type === 'default counts') return <div className="text-sm font-medium">{t("Default Counts")}</div>;
    const labels = {
      header: [t("Header"), t("Date and weekday header rows.")],
      people: [t("People"), t("Assignment rows for all people.")],
      'optimization results': [t("Optimization Results"), t("Score and Status.")],
      'alert total': [t("Alert Total"), t("Number of alerts when the workbook was exported.")],
      legends: [t("Legends"), t("Explains shift request and count markings.")],
      empty: [t("Empty Row"), ""],
      freeze: [t("Freeze Rows"), t("Rows above stay visible while you scroll.")],
    } as const;
    const [label, description] = labels[row.type];
    return (
      <div className="text-sm text-gray-700">
        <div className="font-medium">{label}</div>
        {description && <p className="mt-1 text-xs text-gray-600">{description}</p>}
      </div>
    );
  };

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

  const fieldClassName = 'w-full min-w-0 sm:w-auto sm:min-w-[180px]';
  // A value that the form sets from other fields, shown like the editable fields beside it.
  const renderReadOnlyField = (id: string, label: string, value: string) => (
    <div className={fieldClassName}>
      <label className="block text-sm font-medium text-gray-700 mb-2" htmlFor={id}>{label}</label>
      <input id={id} type="text" readOnly value={value} className={`${inputClassName()} bg-gray-50 text-gray-700`} />
    </div>
  );
  const renderSelectField = <T extends string,>(
    id: string, label: string, value: T, options: [T, string][], onChange: (value: T) => void,
  ) => (
    <div className={fieldClassName}>
      <label className="block text-sm font-medium text-gray-700 mb-2" htmlFor={id}>{label}</label>
      <select id={id} value={value} onChange={event => onChange(event.target.value as T)} className={inputClassName()}>
        {options.map(([optionValue, optionLabel]) => <option value={optionValue} key={optionValue}>{optionLabel}</option>)}
      </select>
    </div>
  );

  const clearError = (field: ExportLayoutErrorField) => {
    setErrors(prev => ({ ...prev, [field]: '' }));
  };

  const resetForm = () => {
    setDraft(createEmptyDraft());
    setErrors({});
    setOpenConditionList(null);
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
    const requestWhen = rule.type === 'cell' && 'when' in rule ? rule.when ?? [] : [];
    const conditionErrors: Record<number, RequestConditionErrors> = {};
    const requestConditions = requestWhen.map((condition, conditionIndex): DraftRequestCondition => {
      const { weightRange } = condition;
      const hasValidWeightRange = Array.isArray(weightRange) && weightRange.length === 2;
      if (weightRange !== undefined && !hasValidWeightRange) {
        conditionErrors[conditionIndex] = { weightRangeMin: t("Weight Range must contain exactly two values") };
      }
      return {
        presence: condition.presence ?? 'present',
        labels: condition.labels ?? [],
        requestShape: condition.requestShape ?? [],
        status: condition.status ?? '',
        matchShift: condition.matchShift ?? '',
        weightRangeMin: hasValidWeightRange ? weightRange[0] ?? '' : '',
        weightRangeMax: hasValidWeightRange ? weightRange[1] ?? '' : '',
      };
    });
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
      borderColor: ('borderColor' in rule && rule.borderColor) || '',
      patternColor: ('patternColor' in rule && rule.patternColor) || '',
      bold: rule.bold ?? undefined,
      underline: rule.underline ?? undefined,
      requestConditions,
      matchHeader: 'matchHeader' in rule ? rule.matchHeader : '',
      countLabels: 'matchHeader' in rule ? rule.when[0].labels : [],
      countCompare: 'matchHeader' in rule ? rule.when[0].compare : 'below',
      countCompareTo: 'matchHeader' in rule ? rule.when[0].compareTo ?? 'preferred' : 'preferred',
      countReduction: 'matchHeader' in rule ? rule.when[0].reduction ?? '' : '',
      alert: 'alert' in rule && Boolean(rule.alert),
    });
    setErrors(Object.keys(conditionErrors).length ? { requestConditions: conditionErrors } : {});
    setOpenConditionList(null);
    setEditingTarget({ kind: 'style', index, rule });
    setIsFormVisible(true);
    saveScrollPosition();
    window.scrollTo({ top: 0, behavior: 'instant' });
  };

  const handleStartEditExtraColumn = (index: number) => {
    const rule = columns[index];
    if (rule.type !== 'count') return;
    const { values, weights } = getCountTargets(rule, countMapping);
    setDraft({
      ...createEmptyDraft(),
      description: rule.description || '',
      kind: 'column',
      header: rule.header,
      countDisplayValuesText: values.filter(value => value !== '').join('\n'),
      countBlank: values.includes(''),
      countWeights: new Map(weights),
      countDates: rule.countDates,
      rightBorderColor: rule.rightBorderColor || '',
    });
    setEditingTarget({ kind: 'column', index, rule });
    setIsFormVisible(true);
    setErrors({});
    saveScrollPosition();
    window.scrollTo({ top: 0, behavior: 'instant' });
  };

  const handleStartEditExtraRow = (index: number) => {
    const rule = rows[index];
    if (rule.type !== 'count') return;
    const { values, weights } = getCountTargets(rule, countMapping);
    setDraft({
      ...createEmptyDraft(),
      description: rule.description || '',
      kind: 'row',
      rowType: 'count',
      header: rule.header,
      countDisplayValuesText: values.filter(value => value !== '').join('\n'),
      countBlank: values.includes(''),
      countWeights: new Map(weights),
      countPeople: rule.countPeople,
      countMatchHeader: rule.countColumnValues?.header ?? '',
      countMatchValuesText: rule.countColumnValues?.values.join('\n') ?? '',
      bottomBorderColor: rule.bottomBorderColor || '',
    });
    setEditingTarget({ kind: 'row', index, rule });
    setIsFormVisible(true);
    setErrors({});
    saveScrollPosition();
    window.scrollTo({ top: 0, behavior: 'instant' });
  };

  const handleStartEditShiftDisplay = (index: number) => {
    const rule = shiftDisplayRules[index];
    if ('type' in rule) return;
    setDraft({ ...createEmptyDraft(), ...rule, kind: 'shift display' });
    setEditingTarget({ kind: 'shift display', index, rule });
    setIsFormVisible(true);
    setErrors({});
    saveScrollPosition();
    window.scrollTo({ top: 0, behavior: 'instant' });
  };

  const handleStartEditLeadingColumn = (index: number) => {
    const column = columns[index];
    if (!isPersonColumn(column)) return;
    setDraft({
      ...createEmptyDraft(),
      description: column.description || '',
      kind: 'column',
      leadingColumn: createLeadingColumnDraft(column),
    });
    setEditingTarget({ kind: 'column', index, rule: column });
    setIsFormVisible(true);
    setErrors({});
    saveScrollPosition();
    window.scrollTo({ top: 0, behavior: 'instant' });
  };

  const handleStartEditDates = (index: number) => {
    const rule = columns[index];
    if (rule.type !== 'dates') return;
    setDraft({ ...createEmptyDraft(), weekdayLabels: rule.weekdayLabels ?? 'en' });
    setEditingTarget({ kind: 'dates', index, rule });
    setErrors({});
    setIsFormVisible(true);
    saveScrollPosition();
    window.scrollTo({ top: 0, behavior: 'instant' });
  };

  const updateShiftDisplayRules = (rules: NonNullable<ExportConfig['shiftDisplay']>) => {
    if (updateExportConfig({ ...effectiveExportData, shiftDisplay: rules })) dismissEditingDraft();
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

  const canMatchCount = draft.kind === 'style' && (draft.type === 'row' || draft.type === 'column');
  const usesCountTarget = canMatchCount && draft.matchHeader !== '';
  const countHeaders = draft.type === 'row' ? countRowHeaders : countColumnHeaders;
  const countPreferenceType = draft.type === 'row' ? 'shift type requirement' : 'shift count';
  const countPreferenceLabels = [...new Set(preferences.flatMap(preference =>
    preference.type === countPreferenceType ? preference.labels ?? [] : []))];
  const usesDisplayValues = draft.kind === 'style' && draft.type === 'cell' && draft.cellMatch === 'display values';
  const usesRequestConditions = draft.kind === 'style' && draft.type === 'cell' && draft.cellMatch === 'shift types';
  const usesShiftRequests = usesRequestConditions && draft.requestConditions.length > 0;
  // The present condition selects the requests that the rule marks. Absent conditions are exceptions.
  const presentCondition = usesShiftRequests
    ? draft.requestConditions.find(condition => condition.presence === 'present')
    : undefined;
  const usesRequestStatus = Boolean(presentCondition?.status);
  // These rules become Excel conditional formats, which cannot remove a fixed fill.
  const usesConditionalFormat = usesCountTarget || usesDisplayValues || usesRequestStatus;
  // Count styles keep side borders. Display-value and request status styles support only fill and font.
  const supportsSideBorders = !usesDisplayValues && !usesRequestStatus;
  const canAlert = usesCountTarget || usesShiftRequests;
  const usesAlert = canAlert && draft.alert;

  const addStyleTargetErrors = (nextErrors: ExportLayoutErrors) => {
    if (usesCountTarget) {
      if (countHeaders.filter(header => header === draft.matchHeader).length !== 1) {
        nextErrors.header = t("Select a unique count header.");
      }
      if (!draft.countLabels.length) {
        nextErrors.styleFields = t("Select at least one scheduling preference label.");
      } else if (!nextErrors.header) {
        const axis = draft.type === 'row' ? 'row' : 'column';
        const countDates = countColumns.find(column => column.header === draft.matchHeader)?.countDates ?? [];
        const issue = getCountTargetIssue(axis, draft.countLabels, draft.countReduction === 'sum', countDates, preferences, dateData, peopleData);
        if (issue === 'missing target') nextErrors.styleFields = t("Select a label used by a scheduling preference of this type.");
        if (issue === 'empty target scope') nextErrors.styleFields = axis === 'column'
          ? t("The selected shift counts apply to no people.")
          : t("The selected staffing requirements apply to no dates.");
        if (issue === 'different dates') nextErrors.styleFields = t("Select a shift count that covers the same dates as this count column.");
        if (issue === 'multiple count targets') nextErrors.styleFields = t("Select shift counts that each have one target.");
        if (issue === 'several targets') nextErrors.styleFields = t("Several targets apply to the same cell. Set Reduction to sum or change the labels.");
        if (issue === 'several shift types') nextErrors.styleFields = t("Select staffing requirements that each name one shift type or one group.");
      }
      return;
    }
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
      } else if (values.some(value => !isStyleDisplayValue(value))) {
        nextErrors.displayValues = t("Enter single-line display values of at most 255 characters.");
      }
    } else if (styleUsesShiftTypes(draft.type)) {
      const error = getSelectedOptionsError(t("shift types"), draft.shiftTypes, shiftTypeOptions);
      if (error) nextErrors.shiftTypes = error;
    }
  };

  // When the Rule Kind changes, remove the edited entry from its old section before the save adds it to the new one.
  const exportDataWithoutEditedEntry = (): ExportConfig => {
    if (editingTarget === null || editingTarget.kind === 'dates' || editingTarget.kind === draft.kind) return effectiveExportData;
    const removeEdited = <T,>(entries: T[]) => entries.filter((_, index) => index !== editingTarget.index);
    if (editingTarget.kind === 'column') return withExportColumns(effectiveExportData, removeEdited(columns));
    if (editingTarget.kind === 'row') return withExportRows(effectiveExportData, removeEdited(rows));
    const sections = {
      'shift display': { shiftDisplay: removeEdited(shiftDisplayRules) },
      style: { formatting: removeEdited(formattingRules) },
    };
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
    const rules = exportData.shiftDisplay ?? [defaultExportEntry];
    return updateExportConfig({ ...exportData, shiftDisplay: withSavedEntry(rules, rule, 'shift display') });
  };

  const parseOptionalWeightRange = (
    condition: DraftRequestCondition, nextErrors: RequestConditionErrors,
  ): [number, number] | undefined | null => {
    const minInput = String(condition.weightRangeMin).trim();
    const maxInput = String(condition.weightRangeMax).trim();
    if (!minInput && !maxInput) {
      return undefined;
    }
    if (!minInput || !maxInput) {
      if (!minInput) nextErrors.weightRangeMin = t("Weight Range minimum is required when maximum is set");
      if (!maxInput) nextErrors.weightRangeMax = t("Weight Range maximum is required when minimum is set");
      return null;
    }
    // WeightInput stores parsed numbers. Keep them, so that a loaded fractional bound survives the save.
    const minWeight = typeof condition.weightRangeMin === 'number' ? condition.weightRangeMin : parseWeightValue(minInput);
    const maxWeight = typeof condition.weightRangeMax === 'number' ? condition.weightRangeMax : parseWeightValue(maxInput);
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
    const bottomBorderColor = supportsSideBorders ? draft.bottomBorderColor.trim().toLowerCase() : '';
    const rightBorderColor = supportsSideBorders ? draft.rightBorderColor.trim().toLowerCase() : '';
    const fontColor = draft.fontColor.trim().toLowerCase();
    // A request status makes the border conditional and enables patterns.
    const borderColor = usesShiftRequests || usesCountTarget ? draft.borderColor.trim().toLowerCase() : '';
    const patternColor = usesRequestStatus ? draft.patternColor.trim().toLowerCase() : '';
    const nextErrors: ExportLayoutErrors = {};

    addStyleTargetErrors(nextErrors);
    const conditionErrors: Record<number, RequestConditionErrors> = {};
    const weightRanges = (usesShiftRequests ? draft.requestConditions : []).map((condition, conditionIndex) => {
      const errors: RequestConditionErrors = {};
      const weightRange = parseOptionalWeightRange(condition, errors);
      if (!condition.presence) errors.presence = t("Select a Presence.");
      if (Object.keys(errors).length) conditionErrors[conditionIndex] = errors;
      return weightRange;
    });
    if (Object.keys(conditionErrors).length) nextErrors.requestConditions = conditionErrors;
    // A missing presence already shows its own error.
    if (usesShiftRequests && draft.requestConditions.every(condition => condition.presence)) {
      const presentIndex = draft.requestConditions.findIndex(condition => condition.presence === 'present');
      const presentWeightRange = weightRanges[presentIndex];
      const absentConditions = draft.requestConditions.filter(condition => condition.presence === 'absent');
      if (draft.requestConditions.length - absentConditions.length !== 1) {
        nextErrors.when = t("Keep exactly one condition with Presence present.");
      } else if (presentCondition?.matchShift) {
        nextErrors.when = t("Match Shift works only in a condition with Presence absent.");
      } else if (absentConditions.length && (
        absentConditions.some(condition => condition.matchShift !== 'assigned')
        // An invalid weight range already shows its own error.
        || presentCondition?.status !== 'unmet' || presentWeightRange === undefined
        || (presentWeightRange !== null && presentWeightRange[1] >= 0)
      )) {
        nextErrors.when = t("An absent condition needs Match Shift assigned. The present condition then needs Status unmet and a negative weight range.");
      }
    }
    if (draft.alert && usesShiftRequests && presentCondition?.status !== 'unmet') {
      nextErrors.styleFields = t("Alert needs Status unmet in the present condition.");
    }

    // Excel conditional formats can add a fill but cannot remove a fixed one.
    const backgroundColorError = backgroundColor === NO_FILL
      ? (usesConditionalFormat ? t("No fill works only in styles without display values or a request status.") : null)
      : validateColor(backgroundColor, t("Background Color"));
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
    const borderColorError = validateColor(borderColor, t("Border Color"));
    if (borderColorError) {
      nextErrors.borderColor = borderColorError;
    }
    const patternColorError = validateColor(patternColor, t("Pattern Color"));
    if (patternColorError) {
      nextErrors.patternColor = patternColorError;
    }
    const hasFontOverride = draft.bold !== undefined || draft.underline !== undefined;
    if (
      usesConditionalFormat && !backgroundColor && !fontColor && !borderColor && !patternColor && !hasFontOverride
      && !bottomBorderColor && !rightBorderColor && !usesAlert
    ) {
      nextErrors.styleFields ??= usesCountTarget
        ? t("At least one style field is required")
        : !usesRequestStatus
        ? t("Select a background color, a font color, bold or underline")
        : presentCondition?.status === 'unmet'
          ? t("Select a background color, a font color, a border color, a pattern color, bold, underline or Alert")
          : t("Select a background color, a font color, a border color, a pattern color, bold or underline");
    } else if (
      !backgroundColor && !bottomBorderColor && !rightBorderColor && !fontColor && !borderColor && !patternColor
      && !hasFontOverride && !usesAlert
    ) {
      nextErrors.styleFields ??= t("At least one style field is required");
    }

    if (hasErrors(nextErrors)) {
      setErrors(nextErrors);
      return false;
    }

    const styleFields = {
      ...(description ? { description } : {}),
      ...(backgroundColor ? { backgroundColor } : {}),
      ...(bottomBorderColor ? { bottomBorderColor } : {}),
      ...(rightBorderColor ? { rightBorderColor } : {}),
      ...(fontColor ? { fontColor } : {}),
      ...(draft.bold === undefined ? {} : { bold: draft.bold }),
      ...(draft.underline === undefined ? {} : { underline: draft.underline }),
    };
    let newRule: ExportFormatting;
    if (usesCountTarget) {
      const type = draft.type === 'row' ? 'row' : 'column';
      newRule = {
        ...styleFields,
        type,
        matchHeader: draft.matchHeader,
        when: [{
          type: type === 'row' ? 'shiftTypeRequirement' : 'shiftCount',
          labels: draft.countLabels,
          compare: draft.countCompare,
          ...(type === 'row' ? { compareTo: draft.countCompareTo } : {}),
          ...(draft.countReduction ? { reduction: draft.countReduction } : {}),
        }],
        ...(borderColor ? { borderColor } : {}),
        ...(usesAlert ? { alert: true } : {}),
      };
    } else if (usesDisplayValues) {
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
        people: draft.people,
        dates: draft.dates,
        shiftTypes: draft.shiftTypes,
        ...(usesShiftRequests ? {
          when: draft.requestConditions.map((condition, conditionIndex) => {
            const weightRange = weightRanges[conditionIndex];
            return {
              type: 'shiftRequest' as const,
              ...(condition.presence === 'absent' ? { presence: condition.presence } : {}),
              ...(condition.labels.length > 0 ? { labels: condition.labels } : {}),
              ...(condition.requestShape.length > 0 ? { requestShape: condition.requestShape } : {}),
              ...(condition.status ? { status: condition.status } : {}),
              ...(weightRange ? { weightRange } : {}),
              ...(condition.matchShift ? { matchShift: condition.matchShift } : {}),
            };
          }),
        } : {}),
        ...(borderColor ? { borderColor } : {}),
        ...(patternColor ? { patternColor } : {}),
        ...(usesAlert ? { alert: true } : {}),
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
    return updateExportConfig({ ...exportData, formatting: withSavedEntry(exportData.formatting, newRule, 'style') });
  };

  const draftCountValues = [...new Set([
    ...parseDisplayValues(draft.countDisplayValuesText),
    ...(draft.countBlank ? [''] : []),
  ])];

  const displayCountTarget = (nextErrors: ExportLayoutErrors) => {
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
    // A same-kind edit can keep legacy selectors and weights when the targets stay the same.
    const legacy = editingTarget?.rule;
    if (editingTarget?.kind === draft.kind && legacy && 'countShiftTypes' in legacy && legacy.countShiftTypes) {
      const original = getCountTargets(legacy, countMapping);
      const sameValues = original.values.length === draftCountValues.length &&
        original.values.every(value => draftCountValues.includes(value));
      const sameWeights = original.weights.length === weights.length &&
        original.weights.every(([value, weight]) => weights.some(entry => entry[0] === value && entry[1] === weight));
      if (sameValues && sameWeights) {
        return {
          countShiftTypes: legacy.countShiftTypes,
          ...('countShiftTypeCoefficients' in legacy && legacy.countShiftTypeCoefficients
            ? { countShiftTypeCoefficients: legacy.countShiftTypeCoefficients } : {}),
        };
      }
    }
    if (!draftCountValues.length) {
      nextErrors.countDisplayValues = t("Enter a display value or select Blank.");
    } else if (!draftCountValues.every(isCountDisplayValue)) {
      nextErrors.countDisplayValues = t("Enter a single-line display value, or leave it empty for a blank cell.");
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

    return saveColumnEntry(newRule);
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

    const matchValues = [...new Set(parseDisplayValues(draft.countMatchValuesText))];
    if (draft.countMatchHeader) {
      const matchError = getCurrentMatchColumnError(draft.countMatchHeader);
      if (matchError) nextErrors.countMatchHeader = matchError;
      if (!matchValues.length) {
        nextErrors.countMatchValues = t("Enter at least one value to match.");
      } else if (!matchValues.every(isShiftDisplayValue)) {
        nextErrors.countMatchValues = t("Enter single-line values to match.");
      }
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
      ...(draft.countMatchHeader ? { countColumnValues: { header: draft.countMatchHeader, values: matchValues } } : {}),
      ...(bottomBorderColor ? { bottomBorderColor } : {})
    };

    return saveRow(newRule);
  };

  // A style can match only a count header that exists, so it follows the count that the user renames.
  const withRenamedCountStyles = (config: ExportConfig, kind: 'column' | 'row', entry: ExportColumn | ExportRow) => {
    const previous = editingTarget?.kind === kind ? editingTarget.rule : undefined;
    if (!config.formatting || !previous || !('type' in previous) || previous.type !== 'count' || entry.type !== 'count') return config;
    const oldHeader = previous.header;
    const headers = kind === 'column' ? countColumnHeaders : countRowHeaders;
    // A rename onto another count's header keeps the style, so the duplicate check names that style.
    if (headers.includes(entry.header) || headers.filter(header => header === oldHeader).length !== 1) return config;
    return {
      ...config,
      formatting: config.formatting.map(rule => 'matchHeader' in rule && rule.type === kind && rule.matchHeader === oldHeader
        ? { ...rule, matchHeader: entry.header }
        : rule),
    };
  };

  const saveColumnEntry = (column: ExportColumn) => {
    const exportData = exportDataWithoutEditedEntry();
    const entries = [...columns];
    if (editingTarget?.kind === 'column') {
      entries[editingTarget.index] = column;
    } else if (isPersonColumn(column)) {
      // Person columns and Freeze go before Dates. Counts and Empty columns go to the end.
      const index = entries.findIndex(entry => entry.type === 'dates' || entry.type === 'defaults');
      entries.splice(index === -1 ? entries.length : index, 0, column);
    } else {
      entries.push(column);
    }
    let next = withExportColumns(exportData, entries);
    // Count rows that match a renamed People Display column follow the new header.
    // A blank header cannot replace a count's match.
    const previous = editingTarget?.kind === 'column' ? editingTarget.rule : undefined;
    const oldHeader = previous && 'type' in previous && previous.type === 'people display' ? previous.header : undefined;
    if (oldHeader !== undefined && column.type === 'people display' && column.header.trim() && column.header !== oldHeader
      && !peopleDisplayHeaders(expandColumnDefaults(entries, leadingDefaults)).includes(oldHeader)) {
      const renamed = rows.map(row => row.type === 'count' && row.countColumnValues?.header === oldHeader
        ? { ...row, countColumnValues: { ...row.countColumnValues, header: column.header } }
        : row);
      if (renamed.some((row, index) => row !== rows[index])) next = withExportRows(next, renamed);
    }
    return updateExportConfig(withRenamedCountStyles(next, 'column', column));
  };

  const saveRow = (row: ExportRow) => {
    const exportData = exportDataWithoutEditedEntry();
    const entries = [...rows];
    if (editingTarget?.kind === 'row') {
      entries[editingTarget.index] = row;
    } else if (row.type === 'freeze') {
      // Freeze Rows goes directly after Header. Other rows go to the end.
      entries.splice(entries.findIndex(entry => entry.type === 'header') + 1, 0, row);
    } else {
      entries.push(row);
    }
    return updateExportConfig(withRenamedCountStyles(withExportRows(exportData, entries), 'row', row));
  };

  const saveRowRule = () => {
    if (draft.rowType === 'count') return saveExtraRow();
    return saveRow({ type: draft.rowType });
  };

  const saveLeadingColumnEntry = () => {
    const leadingColumnErrors = validateLeadingColumnDraft(draft.leadingColumn, t);
    if (leadingColumnErrors.header || leadingColumnErrors.rules) {
      setErrors({ leadingColumn: leadingColumnErrors });
      return false;
    }
    return saveColumnEntry(buildLeadingColumn(draft.leadingColumn, draft.description));
  };

  const saveColumnRule = () => draft.leadingColumn.type === 'count' ? saveExtraColumn() : saveLeadingColumnEntry();

  const handleSave = () => {
    if (editingTargetChanged) return;
    if (editingTarget?.kind === 'dates') {
      if (draft.weekdayLabels !== (editingTarget.rule.weekdayLabels ?? 'en')) {
        const dates: ExportDatesColumn = draft.weekdayLabels === 'en'
          ? { type: 'dates' } : { type: 'dates', weekdayLabels: draft.weekdayLabels };
        updateColumns(columns.map((column, index) => index === editingTarget.index ? dates : column));
      } else {
        handleCancel();
      }
      return;
    }
    const returnsToSection = editingTarget !== null || isAddingFromSection;
    const saveByKind: Record<RuleKind, () => boolean> = {
      column: saveColumnRule,
      row: saveRowRule,
      'shift display': saveShiftDisplayRule,
      style: saveStyleRule,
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
      // Let the display pickers handle their own keys.
      if (e.target instanceof HTMLSelectElement && (isEditingDates || e.target.id === 'history-display-format')) return;
      // Buttons, links, and pickers run their own Enter action, and Enter adds a line in the text area.
      const handlesEnter = e.target instanceof Element && e.target.closest('button, a, select, textarea');
      if (e.key === 'Enter' && !isImeCompositionKeyEvent(e) && !handlesEnter) {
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

  const renderColorField = (field: ColorField, label: string, allowNoFill = false) => {
    const value = draft[field];
    const error = errors[field];
    const { pickerValue, pickerText, pickerTextColor } = getPickerDisplay(value, t);
    const noFill = value === NO_FILL;
    return (
      <div className="space-y-1">
        <label className="block text-sm font-medium text-gray-700">{label}</label>
        <div className="flex min-w-0 items-center gap-3">
          <div className="relative h-9 w-28">
            <input
              type="color"
              value={pickerValue}
              disabled={noFill}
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
            disabled={noFill}
            className={`w-28 px-2 py-1.5 text-sm border rounded-md font-mono ${
              error ? 'border-red-300 focus:border-red-500 focus:ring-red-200' : 'border-gray-300'
            }`}
            title={t("Enter {value0} in hex", { value0: label.toLowerCase() })}
          />
        </div>
        {(allowNoFill || noFill) && (
          <label className="flex items-center gap-2 text-sm text-gray-700">
            <input
              type="checkbox"
              checked={noFill}
              onChange={(e) => {
                clearError(field);
                clearError('styleFields');
                setDraft(prev => ({ ...prev, [field]: e.target.checked ? NO_FILL : '' }));
              }}
              className="h-4 w-4"
            />
            {t("No fill")}
          </label>
        )}
        {renderErrorMessages(error)}
      </div>
    );
  };

  const renderCheckboxContent = (
    options: SelectOption[],
    selectedIds: string[],
    onToggle: (id: string) => void,
    emptyText: string,
    href: string,
    hrefLabel: string,
  ) => options.length === 0 ? (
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
    const content = renderCheckboxContent(options, selectedIds, onToggle, emptyText, href, hrefLabel);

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
    label = t("Available display values"),
  ) => {
    const choices = blank ? [...values, ''] : values;
    if (!choices.length) return null;
    const lines = text.split(/\r?\n/);
    return (
      <div role="group" aria-label={label} className="mb-2 flex max-h-40 flex-wrap gap-2 overflow-y-auto">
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

  const renderMatchColumnFields = () => {
    const headers = [...new Set(peopleDisplayHeaders(expandedColumns))];
    // Keep a header that no column has, so that the form can show its error.
    if (draft.countMatchHeader && !headers.includes(draft.countMatchHeader)) headers.push(draft.countMatchHeader);
    const choices = [...new Set(expandedColumns.flatMap(column =>
      column.type === 'people display' && column.header === draft.countMatchHeader
        ? column.peopleDisplay.map(rule => rule.displayValue)
        : []))];
    return (
      <div className="space-y-4">
        <div className="w-full min-w-0 sm:max-w-xs">
          <label className="block text-sm font-medium text-gray-700 mb-2" htmlFor="export-count-match-column">
            {t("Match Column")}
          </label>
          <select
            id="export-count-match-column"
            value={draft.countMatchHeader}
            onChange={(e) => {
              clearError('countMatchHeader');
              clearError('countMatchValues');
              setDraft(prev => ({ ...prev, countMatchHeader: e.target.value }));
            }}
            className="px-3 py-2 border border-gray-300 rounded-md w-full"
          >
            <option value="">{t("None")}</option>
            {headers.map(header => <option value={header} key={header}>{header}</option>)}
          </select>
          <p className="mt-1 text-sm text-gray-600">
            {t("Count only the people whose cell in this People Display column shows one of the values.")}
          </p>
          {renderErrorMessages(errors.countMatchHeader)}
        </div>
        {draft.countMatchHeader && (
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2" htmlFor="export-count-match-values">
              {t("Match Values *")}
            </label>
            {renderDisplayValueButtons(
              choices,
              draft.countMatchValuesText,
              (text) => {
                clearError('countMatchValues');
                setDraft(prev => ({ ...prev, countMatchValuesText: text }));
              },
              undefined,
              t("Available column values"),
            )}
            <textarea
              id="export-count-match-values"
              rows={3}
              className={inputClassName(Boolean(errors.countMatchValues))}
              value={draft.countMatchValuesText}
              onChange={(e) => {
                clearError('countMatchValues');
                setDraft(prev => ({ ...prev, countMatchValuesText: e.target.value }));
              }}
            />
            <p className="mt-1 text-sm text-gray-600">{t("Enter one value per line.")}</p>
            {renderErrorMessages(errors.countMatchValues)}
          </div>
        )}
      </div>
    );
  };

  const renderStyleTargetRows = () => (
    <div className="space-y-6">
      {canMatchCount && (
        <div className="w-full min-w-0 sm:max-w-xs">
          <label className="block text-sm font-medium text-gray-700 mb-2" htmlFor="style-match-header">{t("Match Header")}</label>
          <select
            id="style-match-header"
            className={inputClassName(Boolean(errors.header))}
            value={draft.matchHeader}
            onChange={event => {
              const matchHeader = event.target.value;
              setErrors({});
              setDraft(prev => ({ ...prev, matchHeader }));
            }}
          >
            <option value="">{draft.type === 'row' ? t("Match people") : t("Match dates")}</option>
            {[...new Set([...countHeaders, ...(draft.matchHeader ? [draft.matchHeader] : [])])].map(header => (
              <option value={header} key={header}>{header}</option>
            ))}
          </select>
          {renderErrorMessages(errors.header)}
        </div>
      )}
      {usesCountTarget && (
        <DraggableCardList
          title={t("When")}
          items={[draft.type]}
          emptyMessage=""
          isDeletable={() => false}
          onDelete={() => undefined}
          renderContent={() => (
            <div className="space-y-4 py-2">
              <div className="flex flex-wrap items-start gap-4">
                {renderReadOnlyField('count-condition-type', t("Type"), draft.type === 'row' ? 'shiftTypeRequirement' : 'shiftCount')}
                {renderSelectField('count-compare', t("Compare"), draft.countCompare, [
                  ['below', t("below")],
                  ['above', t("above")],
                ], countCompare => setDraft(prev => ({ ...prev, countCompare })))}
                {draft.type === 'row' && renderSelectField('count-compare-to', t("Compare To"), draft.countCompareTo, [
                  ['preferred', t("preferred")],
                  ['required', t("required")],
                ], countCompareTo => setDraft(prev => ({ ...prev, countCompareTo })))}
                {renderSelectField('count-reduction', t("Reduction"), draft.countReduction, [
                  ['', t("None")],
                  ['sum', t("sum")],
                ], countReduction => {
                  clearError('styleFields');
                  setDraft(prev => ({ ...prev, countReduction }));
                })}
              </div>
              <p className="text-sm text-gray-600">
                {draft.type === 'row' && <>{t("Compare To preferred uses the required count when a requirement has no preferred count.")}{' '}</>}
                {t("Reduction sum compares each count with the sum of the targets that apply to it.")}
              </p>
              {renderCheckboxes(
                t("Labels"),
                [...new Set([...countPreferenceLabels, ...draft.countLabels])].map(id => ({ id, description: '' })),
                draft.countLabels,
                id => {
                  clearError('styleFields');
                  setDraft(prev => ({
                    ...prev, countLabels: prev.countLabels.includes(id)
                      ? prev.countLabels.filter(label => label !== id)
                      : [...prev.countLabels, id],
                  }));
                },
                t("Add labels to scheduling preferences."),
                draft.type === 'row' ? '/shift-type-requirements' : '/shift-counts',
                draft.type === 'row' ? t("Shift Type Requirements") : t("Shift Counts"),
              )}
            </div>
          )}
        />
      )}
      {!usesCountTarget && styleUsesPeople(draft.type) && renderCheckboxes(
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

      {!usesCountTarget && styleUsesDates(draft.type) && renderCheckboxes(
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
            displayValueChoices.filter(isStyleDisplayValue),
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

  const updateRequestCondition = (conditionIndex: number, update: Partial<DraftRequestCondition>) => {
    setErrors(prev => ({
      ...prev,
      when: '',
      styleFields: '',
      requestConditions: { ...prev.requestConditions, [conditionIndex]: {} },
    }));
    setDraft(prev => ({
      ...prev,
      requestConditions: prev.requestConditions.map((condition, index) =>
        index === conditionIndex ? { ...condition, ...update } : condition),
    }));
  };

  const toggleListValue = <T,>(values: T[], value: T) =>
    values.includes(value) ? values.filter(item => item !== value) : [...values, value];

  const renderRequestCondition = (condition: DraftRequestCondition, conditionIndex: number) => {
    const id = `request-condition-${conditionIndex}`;
    const conditionErrors = errors.requestConditions?.[conditionIndex];
    const labelClass = 'mt-1 block text-sm font-medium text-gray-700 first:mt-0 sm:mt-0';
    const controlClass = 'h-10 px-3 border rounded-md w-full sm:max-w-xs';
    const renderSelect = <T extends string,>(
      key: string, label: string, value: T, options: [T, string][], onChange: (value: T) => void, error?: string,
    ) => (
      <>
        <label className={labelClass} htmlFor={`${id}-${key}`}>{label}</label>
        <select
          id={`${id}-${key}`}
          value={value}
          onChange={event => onChange(event.target.value as T)}
          className={`${controlClass} bg-white ${error ? 'border-red-300' : 'border-gray-300'}`}
        >
          {options.map(([optionValue, optionLabel]) => <option value={optionValue} key={optionValue}>{optionLabel}</option>)}
        </select>
        {error && <p className="text-sm text-red-600 sm:col-start-2">{error}</p>}
      </>
    );
    // Show the selected YAML values, and open the checkboxes on request, as People Display Rules do.
    const renderList = (
      key: 'labels' | 'requestShape', label: string, chooseLabel: string, hideLabel: string, content: ReactNode,
    ) => {
      const isOpen = openConditionList?.index === conditionIndex && openConditionList.key === key;
      const listId = `${id}-${key}`;
      return (
        <>
          <span className={labelClass}>{label}</span>
          <div className="flex flex-wrap items-center gap-x-3 text-sm">
            {condition[key].length > 0
              ? <span className="min-w-0 break-words text-gray-700">{condition[key].join(', ')}</span>
              : <span className="text-gray-500 italic">{t("Any")}</span>}
            <button
              type="button"
              aria-expanded={isOpen}
              aria-controls={listId}
              onClick={() => setOpenConditionList(isOpen ? null : { index: conditionIndex, key })}
              className="flex min-h-11 items-center gap-1 font-medium text-blue-700 hover:text-blue-900 sm:min-h-0"
            >
              {isOpen ? <FiChevronUp aria-hidden="true" /> : <FiChevronDown aria-hidden="true" />}
              {isOpen ? hideLabel : chooseLabel}
            </button>
          </div>
          {isOpen && <div id={listId} data-card-no-drag className="cursor-default sm:col-start-2">{content}</div>}
        </>
      );
    };
    return (
      // Put labels beside the fields on wider screens, as People Display Rules do.
      <div className="grid gap-x-3 gap-y-1 py-1 sm:grid-cols-[8rem_minmax(0,1fr)] sm:items-center sm:gap-y-2">
        <label className={labelClass} htmlFor={`${id}-type`}>{t("Type")}</label>
        <input
          id={`${id}-type`}
          type="text"
          readOnly
          value="shiftRequest"
          className={`${controlClass} border-gray-300 bg-gray-50 text-gray-700`}
        />
        {renderSelect('presence', t("Presence *"), condition.presence, [
          ['', t("Choose {value0}", { value0: t("Presence") })],
          ['present', t("present")],
          ['absent', t("absent")],
        ], presence => updateRequestCondition(conditionIndex, { presence }), conditionErrors?.presence)}
        {renderSelect('status', t("Status"), condition.status, [
          ['', t("Any")],
          ['met', t("met")],
          ['unmet', t("unmet")],
        ], status => updateRequestCondition(conditionIndex, { status }))}
        {renderSelect('match-shift', t("Match Shift"), condition.matchShift, [
          ['', t("Any")],
          ['assigned', t("assigned")],
        ], matchShift => updateRequestCondition(conditionIndex, { matchShift }))}
        {renderList('labels', t("Labels"), t("Choose Labels"), t("Hide Labels"), renderCheckboxContent(
          [...new Set([...requestLabels, ...condition.labels])].map(label => ({ id: label, label, description: label })),
          condition.labels,
          label => updateRequestCondition(conditionIndex, { labels: toggleListValue(condition.labels, label) }),
          t("No request labels yet. Add labels to requests in the cell editor on the"),
          '/shift-requests',
          t("Shift Requests"),
        ))}
        {renderList('requestShape', t("Request Shape"), t("Choose Request Shape"), t("Hide Request Shape"), renderCheckboxContent(
          REQUEST_SHAPE_OPTIONS.map(option => ({
            ...option,
            label: t(option.description),
            description: t(option.description),
          })),
          condition.requestShape,
          shape => updateRequestCondition(conditionIndex, {
            requestShape: toggleListValue(condition.requestShape, shape as ExportRequestShape),
          }),
          t("No request shape options available."),
          '/shift-requests',
          t("Shift Requests"),
        ))}
        {/* The two inputs are the minimum and maximum of the inclusive `weightRange` list. */}
        <span className={labelClass}>{t("Weight Range")}</span>
        <div className="grid max-w-xl grid-cols-1 gap-3 sm:grid-cols-2">
          <WeightInput
            value={condition.weightRangeMin}
            onChange={weightRangeMin => updateRequestCondition(conditionIndex, { weightRangeMin })}
            error={conditionErrors?.weightRangeMin}
            label=""
            placeholder={t("-Infinity")}
          />
          <WeightInput
            value={condition.weightRangeMax}
            onChange={weightRangeMax => updateRequestCondition(conditionIndex, { weightRangeMax })}
            error={conditionErrors?.weightRangeMax}
            label=""
            placeholder={t("Infinity")}
          />
        </div>
      </div>
    );
  };

  const renderCellWhenFields = () => {
    if (!usesRequestConditions) {
      return null;
    }

    return (
      <div className="space-y-3">
        <p className="text-sm text-gray-600">
          {t("With conditions, the rule marks cells that have a matching shift request, and Shift Types selects the requested shift types. Status compares the cell text with the display values of the requested shift types, so it follows edits in the workbook. A condition with Presence absent and Match Shift assigned skips a cell when the person also requested the assigned shift.")}
        </p>
        <DraggableCardList
          title={t("When")}
          headerAction={(
            <button
              type="button"
              onClick={() => {
                setErrors(prev => ({ ...prev, when: '', styleFields: '' }));
                setDraft(prev => ({
                  ...prev,
                  requestConditions: [...prev.requestConditions, createRequestCondition()],
                }));
              }}
              className="flex min-h-11 shrink-0 whitespace-nowrap items-center gap-1 text-sm font-medium text-blue-700 hover:text-blue-900 sm:min-h-0"
            >
              <FiPlus aria-hidden="true" />
              {t("Add Condition")}
            </button>
          )}
          items={draft.requestConditions}
          emptyMessage={t("No conditions. The rule styles each selected cell whose assigned shift is a selected shift type.")}
          onDelete={conditionIndex => {
            setErrors(prev => ({ ...prev, when: '', styleFields: '', requestConditions: undefined }));
            setOpenConditionList(null);
            setDraft(prev => ({
              ...prev,
              requestConditions: prev.requestConditions.filter((_, index) => index !== conditionIndex),
            }));
          }}
          onReorder={next => {
            setErrors(prev => ({ ...prev, when: '', requestConditions: undefined }));
            setOpenConditionList(null);
            setDraft(prev => ({ ...prev, requestConditions: next }));
          }}
          renderContent={renderRequestCondition}
        />
        {renderErrorMessages(errors.when, 'mt-1')}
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

      <section aria-labelledby="export-layout-warning" className="mb-6 bg-amber-50 border border-amber-200 rounded-lg p-4">
        <h2 id="export-layout-warning" className="text-lg font-medium text-amber-800 mb-3 flex items-center gap-2">
          <FiAlertCircle className="h-5 w-5" aria-hidden="true" />
          {t("Warning")}
        </h2>
        <p className="text-sm text-amber-700">
          {t("Please note that most users only need to select a predefined ")}<strong>{t("Template")}</strong>{t(". Changing other export rules is not recommended unless you are 100% confident in what you are doing. Custom rules change how the workbook shows the schedule, and an incorrect rule can hide assignments or produce misleading counts.")}
        </p>
      </section>

      {numericDisplayValues.length > 0 && (
        <div role="alert" className="mb-6 rounded-md border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <h2 className="flex items-center gap-2 font-semibold">
            <FiAlertCircle className="h-4 w-4" aria-hidden="true" />{t("Compact history may be ambiguous")}
          </h2>
          <p className="mt-1">
            {t("These display values start with a digit: {value0}. For example, two days that show 2D appear as 22D.", {
              value0: numericDisplayValues.join(', '),
            })}{' '}
            {t("Choose Comma-separated or One column per day if you need clearer labels.")}
          </p>
        </div>
      )}

      {(columnChangeError || countWarnings.length > 0) && (
        <div role="alert" className="mb-6 rounded-md border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <h2 className="flex items-center gap-2 font-semibold">
            <FiAlertCircle className="h-4 w-4" />{t("Count warnings")}
          </h2>
          <ul className="mt-2 list-disc pl-5">
            {columnChangeError && <li>{columnChangeError}</li>}
            {countWarnings.map((message, index) => <li key={index}>{message}</li>)}
          </ul>
        </div>
      )}

      {countStyleWarnings.length > 0 && (
        <section
          aria-labelledby="count-style-warnings"
          className="mb-6 bg-amber-50 border border-amber-300 rounded-lg p-4 text-sm text-amber-900"
        >
          <h2 id="count-style-warnings" className="flex items-center gap-2 font-semibold text-amber-950">
            <FiAlertCircle className="h-5 w-5" aria-hidden="true" />
            {t("Count style warnings")}</h2>
          {[true, false].map(blocking => {
            const warnings = countStyleWarnings.filter(warning => warning.blocking === blocking);
            return warnings.length > 0 && (
              <div key={String(blocking)} className="mt-2">
                <p>{blocking
                  ? t("Optimization and export stop with an error until you fix these style rules:")
                  : t("These style rules compare each count with only some of its targets:")}</p>
                <ul className="mt-2 list-disc space-y-1 pl-5">
                  {warnings.map((warning, index) => <li key={index}>{describeCountStyleWarning(warning)}</li>)}
                </ul>
              </div>
            );
          })}
        </section>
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
              {isEditingDates ? t("Edit Dates") : editingTarget !== null ? t("Edit Export Rule") : t("Add Export Rule")}
            </h2>
            {editingTargetChanged && (
              <p role="alert" className="mb-4 text-sm text-red-700">
                {t("The export layout changed while you were editing. Cancel and reopen the rule to edit it.")}
              </p>
            )}
            <div className="space-y-6">
              {isEditingDates ? (
                <div className="w-full sm:max-w-xs">
                  <label htmlFor="weekday-labels" className="block mb-2 text-sm font-medium text-gray-700">{t("Weekday labels")}</label>
                  <select
                    id="weekday-labels"
                    value={draft.weekdayLabels}
                    onChange={e => {
                      const weekdayLabels = e.target.value === 'zh-TW' ? 'zh-TW' : 'en';
                      setDraft(prev => ({ ...prev, weekdayLabels }));
                    }}
                    className={inputClassName()}
                    aria-describedby="weekday-labels-preview"
                  >
                    <option value="en">{weekdayLabelsName('en')}</option>
                    <option value="zh-TW" lang="zh-Hant">{weekdayLabelsName('zh-TW')}</option>
                  </select>
                  <p id="weekday-labels-preview" className="mt-2 text-sm text-gray-600" lang={draft.weekdayLabels === 'zh-TW' ? 'zh-Hant' : 'en'}>
                    {draft.weekdayLabels === 'zh-TW' ? '一、二、三、四、五、六、日' : 'Mon, Tue, Wed, Thu, Fri, Sat, Sun'}
                  </p>
                </div>
              ) : draftHasDescription && <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">{t("Description")}</label>
                <input
                  type="text"
                  value={draft.description}
                  onChange={(e) => setDraft(prev => ({ ...prev, description: e.target.value }))}
                  placeholder={t("Optional note for this export rule")}
                  className="px-3 py-2 border border-gray-300 rounded-md w-full"
                />
              </div>}

              {!isEditingDates && <div className="flex flex-wrap items-start gap-4">
                <div className="w-full min-w-0 sm:w-auto sm:min-w-[180px]">
                  <label className="block text-sm font-medium text-gray-700 mb-2">{t("Rule Kind")}</label>
                  <select
                    value={draft.kind}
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
                        rowType: 'count',
                      }));
                    }}
                    className="px-3 py-2 border border-gray-300 rounded-md w-full"
                  >
                    <option value="column">{t("Column")}</option>
                    <option value="row">{t("Row")}</option>
                    <option value="shift display">{t("Shift Display")}</option>
                    <option value="style">{t("Style")}</option>
                  </select>
                </div>

                {draft.kind === 'column' ? (
                  <LeadingColumnFields
                    draft={draft.leadingColumn}
                    hasOtherFreeze={hasEntryType(columns, defaultColumns, 'freeze')}
                    errors={errors.leadingColumn}
                    onChange={(leadingColumn, changed) => {
                      setDraft(prev => ({ ...prev, leadingColumn }));
                      if (changed === 'type') {
                        setErrors({});
                      } else if (changed === 'header') {
                        setErrors(prev => ({ ...prev, leadingColumn: { ...prev.leadingColumn, header: undefined } }));
                      }
                    }}
                  />
                ) : draft.kind === 'style' ? (
                  <>
                    <div className="w-full min-w-0 sm:w-auto sm:min-w-[180px]">
                      <label className="block text-sm font-medium text-gray-700 mb-2" htmlFor="style-type">{t("Type")}</label>
                      <select
                        id="style-type"
                        value={draft.type}
                        onChange={(e) => {
                          setErrors({});
                          setDraft(prev => ({
                            ...prev,
                            type: e.target.value as ExportFormattingType,
                            people: [],
                            dates: [],
                            shiftTypes: [],
                            matchHeader: '',
                            countLabels: [],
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
                ) : draft.kind === 'row' ? (
                  <div className="w-full min-w-0 sm:w-auto sm:min-w-[180px]">
                    <label className="block text-sm font-medium text-gray-700 mb-2" htmlFor="row-type">{t("Row Type")}</label>
                    <select
                      id="row-type"
                      value={draft.rowType}
                      onChange={e => {
                        setErrors({});
                        setDraft(prev => ({ ...prev, rowType: e.target.value as RowFormType }));
                      }}
                      className="px-3 py-2 border border-gray-300 rounded-md w-full"
                    >
                      {rowFormTypes.map(([type, label]) => <option value={type} key={type}>{label}</option>)}
                    </select>
                  </div>
                ) : null}
                {countKind && (
                  <>
                    <div className="w-full min-w-0 sm:w-auto sm:min-w-[280px]">
                      <label className="block text-sm font-medium text-gray-700 mb-2">
                        {countKind === 'column' ? t("Column Header") : t("Row Header")}
                      </label>
                      <input
                        type="text"
                        value={draft.header}
                        onChange={(e) => {
                          clearError('header');
                          setDraft(prev => ({ ...prev, header: e.target.value }));
                        }}
                        placeholder={countKind === 'column' ? t("OFF (Weekend)") : t("Day Count")}
                        className={inputClassName(Boolean(errors.header))}
                      />
                      {renderErrorMessages(errors.header)}
                    </div>
                    <div className="w-full min-w-0 sm:w-auto sm:min-w-[260px]">
                      {countKind === 'column'
                        ? renderColorField('rightBorderColor', t("Right Border Color"))
                        : renderColorField('bottomBorderColor', t("Bottom Border Color"))}
                    </div>
                  </>
                )}
              </div>}

              {isEditingDates ? null : draft.kind === 'column' && !countKind ? (
                draft.leadingColumn.type === 'people display' ? (
                  <PeopleDisplayRulesEditor
                    key={editingTarget === null ? 'new' : editingTarget.index}
                    rules={draft.leadingColumn.peopleDisplay}
                    peopleOptions={peopleOptions}
                    errors={errors.leadingColumn?.rules}
                    onChange={(updatePeopleDisplay) => {
                      setDraft(prev => ({
                        ...prev,
                        leadingColumn: {
                          ...prev.leadingColumn,
                          peopleDisplay: updatePeopleDisplay(prev.leadingColumn.peopleDisplay),
                        },
                      }));
                      setErrors(prev => ({ ...prev, leadingColumn: { ...prev.leadingColumn, rules: undefined } }));
                    }}
                  />
                ) : draft.leadingColumn.type === 'freeze' ? (
                  <p className="text-sm text-gray-600">{t("Columns above this entry stay visible while you scroll the dates. A layout has at most one freeze entry.")}</p>
                ) : null
              ) : draft.kind === 'row' && !countKind ? (
                draft.rowType === 'freeze'
                  ? <p className="text-sm text-gray-600">{t("Rows above this entry stay visible while you scroll. A layout has at most one freeze entry.")}</p>
                  : null
              ) : draft.kind === 'style' ? (
                <>
                  {renderStyleTargetRows()}
                  {renderCellWhenFields()}
                  <div className="space-y-4 border-t border-gray-200 pt-6">
                    <div className="flex flex-wrap items-start gap-4">
                      <div className="w-full min-w-0 sm:w-auto sm:min-w-[260px]">
                        {renderColorField('backgroundColor', t("Background Color"), !usesConditionalFormat)}
                      </div>
                      {supportsSideBorders && (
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
                      {(usesShiftRequests || usesCountTarget) && (
                        <div className="w-full min-w-0 sm:w-auto sm:min-w-[260px]">
                          {renderColorField('borderColor', t("Border Color"))}
                        </div>
                      )}
                      {usesRequestStatus && (
                        <div className="w-full min-w-0 sm:w-auto sm:min-w-[260px]">
                          {renderColorField('patternColor', t("Pattern Color"))}
                        </div>
                      )}
                      {(['bold', 'underline'] as const).map(field => (
                        <div key={field} className="space-y-1">
                          <label className="block text-sm font-medium text-gray-700" htmlFor={`style-${field}`}>
                            {field === 'bold' ? t("Bold") : t("Underline")}
                          </label>
                          <select
                            id={`style-${field}`}
                            className="h-9 w-28 rounded-md border border-gray-300 bg-white px-2 text-sm"
                            value={draft[field]?.toString() ?? ''}
                            onChange={event => {
                              const value = event.target.value;
                              clearError('styleFields');
                              setDraft(prev => ({ ...prev, [field]: value === '' ? undefined : value === 'true' }));
                            }}
                          >
                            <option value="">{t("Inherit")}</option>
                            <option value="true">{t("On")}</option>
                            <option value="false">{t("Off")}</option>
                          </select>
                        </div>
                      ))}
                    </div>
                    {canAlert && (
                      <div>
                        <label className="flex items-center gap-2 text-sm text-gray-700">
                          <input
                            type="checkbox"
                            checked={draft.alert}
                            onChange={(e) => {
                              clearError('styleFields');
                              setDraft(prev => ({ ...prev, alert: e.target.checked }));
                            }}
                            className="h-4 w-4"
                          />
                          {t("Alert")}
                        </label>
                        <p className="mt-1 text-sm text-gray-600">
                          {usesCountTarget
                            ? t("Optimization progress counts each count that this rule marks.")
                            : t("Optimization progress counts each unmet request that this rule matches in the assigned shifts.")}
                        </p>
                      </div>
                    )}
                    {renderErrorMessages(errors.styleFields)}
                    <p className="text-sm text-gray-600">{t("Later rules override earlier rules.")}</p>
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
                  {countKind === 'column'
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
                  {countKind === 'row' && renderMatchColumnFields()}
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

      <div className="space-y-6">
        <div className="bg-white shadow-md rounded-lg px-4 py-3">
          <label htmlFor="export-template" className="block text-lg font-semibold text-gray-800">{t("Template")}</label>
          <p id="export-template-hint" className="mt-1 text-sm text-gray-600">
            {template === 'nurse-ward-compact'
              ? t("Defaults entries follow a compact nurse ward roster. Each shift display value gets its own fill, and History uses the compact format. Role and Shift columns read ward people groups, such as Senior Nurses and Day People.")
              : t("Defaults entries follow the standard roster. Days off show a blank cell, History shows one column per day, and weekend columns are shaded.")}
          </p>
          <select
            id="export-template"
            value={template}
            onChange={e => updateTemplate(e.target.value === 'nurse-ward-compact' ? 'nurse-ward-compact' : 'standard')}
            className={`${inputClassName()} mt-2 sm:max-w-xs`}
            aria-describedby="export-template-hint"
          >
            <option value="standard">{t("Standard")}</option>
            <option value="nurse-ward-compact">{t("Nurse ward (compact)")}</option>
          </select>
        </div>
        <DraggableCardList
          title={t("Columns")}
          items={columns}
          headerAction={(
            <div className="flex flex-wrap items-center gap-3">
              {renderAddEntry('column', t("Column"), true)}
              {renderAddDefaults(columns, () => updateColumns([...columns, { type: 'default counts' }]), 'default counts')}
              {renderReset(t("Columns"), 'columns')}
            </div>
          )}
          emptyMessage={t("All dates stay together in one block.")}
          isEditable={column => column.type === 'dates' || column.type === 'count' || (isPersonColumn(column) && column.type !== 'freeze')}
          isDuplicable={canDuplicateColumn}
          isDeletable={canDeleteColumn}
          onEdit={index => {
            const column = columns[index];
            if (column.type === 'dates') handleStartEditDates(index);
            else if (column.type === 'count') handleStartEditExtraColumn(index);
            else handleStartEditLeadingColumn(index);
          }}
          onDelete={deleteColumn}
          onDuplicate={duplicateColumn}
          onReorder={updateColumns}
          renderContent={column => {
            if (column.type === 'defaults') {
              return renderDefaults(defaultColumns, renderColumnSummary, () => updateColumns(expandColumnDefaults(columns, leadingDefaults)));
            }
            if (column.type === 'default counts') {
              return renderDefaults(generatedDefaults.extraColumns, renderExtraColumnContent, () => updateColumns(
                columns.flatMap(entry => entry.type === 'default counts' ? generatedDefaults.extraColumns : [entry]),
              ), t("Default Counts"));
            }
            return renderColumnSummary(column);
          }}
        />
        <DraggableCardList
          title={t("Rows")}
          items={rows}
          emptyMessage={t("The workbook includes the People block.")}
          headerAction={(
            <div className="flex flex-wrap items-center gap-3">
              {renderAddEntry('row', t("Row"), true)}
              {renderAddDefaults(rows, () => updateRows([...rows, { type: 'default counts' }]), 'default counts')}
              {renderReset(t("Rows"), 'rows')}
            </div>
          )}
          isEditable={row => row.type === 'count'}
          isDuplicable={row => row.type === 'count'}
          isDeletable={canDeleteRow}
          onEdit={handleStartEditExtraRow}
          onDuplicate={duplicateRow}
          onDelete={deleteRow}
          onReorder={updateRows}
          renderContent={row => {
            if (row.type === 'defaults') {
              return renderDefaults(defaultRows, renderRowSummary, () => updateRows(
                rows.flatMap(entry => entry.type === 'defaults' ? defaultRows : [entry]),
              ));
            }
            if (row.type === 'default counts') {
              return renderDefaults(generatedDefaults.extraRows, renderRowSummary, () => updateRows(
                rows.flatMap(entry => entry.type === 'default counts' ? generatedDefaults.extraRows : [entry]),
              ), t("Default Counts"));
            }
            return renderRowSummary(row);
          }}
        />
        <DraggableCardList
          title={t("Shift Display Rules")}
          headerAction={renderSectionActions(
            renderAddEntry('shift display', t("Shift Display")),
            renderAddDefaults(shiftDisplayRules, () => updateShiftDisplayRules([defaultExportEntry, ...shiftDisplayRules])),
            renderReset(t("Shift Display Rules"), 'shiftDisplay'),
          )}
          items={shiftDisplayRules}
          emptyMessage={t("Without a matching rule, each shift shows its shift ID, and a day off shows OFF.")}
          isEditable={rule => !('type' in rule)}
          onEdit={handleStartEditShiftDisplay}
          onDuplicate={handleDuplicateShiftDisplayRule}
          onDelete={index => updateShiftDisplayRules(shiftDisplayRules.filter((_, ruleIndex) => ruleIndex !== index))}
          onReorder={updateShiftDisplayRules}
          renderContent={(rule) => 'type' in rule
            ? (
              <ExportDefaultsCard
                summary={template === 'nurse-ward-compact'
                  ? t("The Day, Evening, and Night groups show D, E, and N. Days off show {value0}. Other shifts show their shift IDs.", {
                    value0: defaultShiftDisplay.at(-1)!.displayValue,
                  })
                  : t("Days off show a blank cell. Other shifts show their shift IDs.")}
                entries={defaultShiftDisplay}
                renderEntry={renderShiftDisplayRuleContent}
                onExpand={() => expandDefaults(shiftDisplayRules, defaultShiftDisplay, updateShiftDisplayRules)}
              />
            )
            : renderShiftDisplayRuleContent(rule)}
        />
        <DraggableCardList
          title={t("Style Rules")}
          items={formattingRules}
          headerAction={renderSectionActions(
            renderAddEntry('style', t("Style")),
            renderAddDefaults(formattingRules, () => handleReorderStyleRules([defaultExportEntry, ...formattingRules])),
            renderReset(t("Style Rules"), 'formatting'),
          )}
          isEditable={rule => rule.type !== 'defaults'}
          emptyMessage={t("Cells use the base workbook style when no style rule applies.")}
          onEdit={handleStartEditStyle}
          onDuplicate={handleDuplicateStyleRule}
          onDelete={deleteStyleRule}
          onReorder={handleReorderStyleRules}
          renderContent={(rule) => rule.type === 'defaults'
            ? renderDefaults(generatedStyleRules, renderStyleRuleContent, () => expandDefaults(formattingRules, generatedStyleRules, handleReorderStyleRules))
            : renderStyleRuleContent(rule)}
        />


      </div>
    </div>
  );
}
