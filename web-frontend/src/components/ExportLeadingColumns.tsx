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
// List the workbook columns before the dates and edit one of them in the export rule form.
'use client';
import { ReactNode, useState } from 'react';
import { FiChevronDown, FiChevronUp, FiPlus } from 'react-icons/fi';
import { useI18n } from '@/i18n/I18nProvider';
import type { Translator } from '@/i18n/messages';
import { DEFAULT_LEADING_COLUMNS, defaultExportEntry, isShiftDisplayValue } from '@/hooks/schedulingExportConfig';
import { ExportDefaults, ExportLeadingColumn, ExportPeopleDisplayRule } from '@/types/scheduling';
import { CheckboxList } from './CheckboxList';
import { DraggableCardList } from './DraggableCardList';
import { ExportDefaultsCard } from './ExportDefaultsCard';

type ColumnType = ExportLeadingColumn['type'];

export interface LeadingColumnDraft {
  type: ColumnType;
  header: string;
  peopleDisplay: ExportPeopleDisplayRule[];
}

export interface LeadingColumnErrors {
  header?: string;
  // Keyed by rule index.
  rules?: Record<number, string>;
}

interface PeopleOption {
  id: string;
  description?: string;
}

const useTypeLabels = (): Record<ColumnType, string> => {
  const { t } = useI18n();
  return {
    'person id': t("Person ID"),
    'people display': t("People Display"),
    history: t("History"),
    freeze: t("Freeze"),
  };
};

const countPersonIdColumns = (columns: ExportLeadingColumn[]) =>
  columns.filter(column => column.type === 'person id').length;

// A layout has at most one freeze entry.
export const hasOtherFreezeEntry = (columns: ExportLeadingColumn[] | undefined, editingIndex: number | null) =>
  (columns ?? DEFAULT_LEADING_COLUMNS).some((column, index) => column.type === 'freeze' && index !== editingIndex);

// A layout needs a person ID column, so its last one keeps its type.
export const isOnlyPersonIdColumn = (columns: ExportLeadingColumn[] | undefined, index: number | null) => {
  const items = columns ?? DEFAULT_LEADING_COLUMNS;
  return index !== null && items[index]?.type === 'person id' && countPersonIdColumns(items) === 1;
};

export const createLeadingColumnDraft = (column?: ExportLeadingColumn): LeadingColumnDraft => column
  ? {
    type: column.type,
    header: column.type === 'freeze' ? '' : column.header ?? '',
    peopleDisplay: column.type === 'people display' ? column.peopleDisplay : [],
  }
  : { type: 'people display', header: '', peopleDisplay: [{ people: [], displayValue: '' }] };

export const validateLeadingColumnDraft = (draft: LeadingColumnDraft, t: Translator): LeadingColumnErrors => {
  const errors: LeadingColumnErrors = {};
  if (draft.header !== '' && !isShiftDisplayValue(draft.header)) {
    errors.header = t("Enter a single-line header.");
  }
  if (draft.type === 'people display') {
    const rules: Record<number, string> = {};
    draft.peopleDisplay.forEach((rule, index) => {
      if (rule.people.length === 0) {
        rules[index] = t("Select at least one person or group.");
      } else if (!isShiftDisplayValue(rule.displayValue)) {
        rules[index] = t("Enter a nonblank, single-line display value.");
      }
    });
    if (Object.keys(rules).length > 0) errors.rules = rules;
  }
  return errors;
};

const withDescription = (description: string | undefined) => {
  const text = description?.trim();
  return text ? { description: text } : {};
};

// Replace the column at index, or add a new column.
export const saveLeadingColumn = (
  columns: ExportLeadingColumn[] | undefined,
  draft: LeadingColumnDraft,
  index: number | null,
  description: string,
): ExportLeadingColumn[] => {
  const header = draft.header;
  const column: ExportLeadingColumn = draft.type === 'people display'
    ? {
      ...withDescription(description),
      type: 'people display',
      header,
      peopleDisplay: draft.peopleDisplay.map(rule => ({
        ...withDescription(rule.description),
        people: rule.people,
        displayValue: rule.displayValue,
      })),
    }
    : draft.type === 'freeze'
      ? { ...withDescription(description), type: 'freeze' }
      : { ...withDescription(description), type: draft.type, ...(header ? { header } : {}) };
  const next = columns ? [...columns] : DEFAULT_LEADING_COLUMNS.map(column => ({ ...column }));
  if (index !== null) {
    next[index] = column;
  } else {
    // Add History last. Add other columns before the freeze entry and History, beside the person IDs.
    const insertIndex = next.findIndex(item => item.type === 'freeze' || item.type === 'history');
    next.splice(insertIndex === -1 || column.type === 'history' ? next.length : insertIndex, 0, column);
  }
  return next;
};

interface ExportLeadingColumnListProps {
  // undefined uses the default columns.
  columns: ExportLeadingColumn[] | undefined;
  headerAction?: ReactNode;
  onEdit: (index: number) => void;
  onDuplicate: (index: number) => void;
  onChange: (columns: ExportLeadingColumn[]) => void;
}

function LeadingColumnSummary({ column }: { column: ExportLeadingColumn }) {
  const { t } = useI18n();
  const typeLabels = useTypeLabels();
  return (
    <div className="text-sm text-gray-700 space-y-1">
      {column.description && <h4 className="font-medium text-gray-900 mb-3">{column.description}</h4>}
      <div>
        <span className="font-medium">{typeLabels[column.type]}</span>
        {column.type !== 'freeze' && column.header ? <> · {column.header}</> : null}
      </div>
      {column.type === 'freeze' && <div className="text-gray-600">{t("Columns above stay visible while you scroll the dates.")}</div>}
      {column.type === 'people display' && column.peopleDisplay.map((rule, index) => (
        <div key={index} className="break-words">
          {rule.people.join(', ')} → <span className="font-medium whitespace-pre-wrap">{rule.displayValue}</span>
          {rule.description && <span className="text-gray-500"> · {rule.description}</span>}
        </div>
      ))}
    </div>
  );
}

export function ExportLeadingColumnList({ columns, headerAction, onEdit, onDuplicate, onChange }: ExportLeadingColumnListProps) {
  const { t } = useI18n();
  const saved = columns ?? [];
  // Without listed columns, one Defaults entry stands for the default columns.
  const items: (ExportLeadingColumn | ExportDefaults)[] = columns ?? [defaultExportEntry];
  return (
    <DraggableCardList
      title={t("Leading Columns")}
      headerAction={headerAction}
      items={items}
      emptyMessage={t("Person IDs stay visible while you scroll the dates. History follows when any person has history.")}
      isEditable={column => column.type !== 'defaults'}
      isDeletable={column => column.type === 'defaults'
        ? false
        : column.type !== 'person id' || countPersonIdColumns(saved) > 1}
      isDuplicable={column => column.type !== 'freeze'}
      onEdit={onEdit}
      onDuplicate={onDuplicate}
      onDelete={index => onChange(saved.filter((_, columnIndex) => columnIndex !== index))}
      // The Defaults entry stands alone, so it has nothing to reorder.
      onReorder={columns && (next => onChange(next.filter(column => column.type !== 'defaults')))}
      renderContent={column => column.type === 'defaults' ? (
        <ExportDefaultsCard
          summary={t("Person IDs stay visible while you scroll the dates. History follows when any person has history.")}
          entries={DEFAULT_LEADING_COLUMNS}
          renderEntry={entry => <LeadingColumnSummary column={entry} />}
          onExpand={() => onChange(DEFAULT_LEADING_COLUMNS.map(entry => ({ ...entry })))}
        />
      ) : <LeadingColumnSummary column={column} />}
    />
  );
}

interface LeadingColumnFieldsProps {
  draft: LeadingColumnDraft;
  // Another entry already freezes the columns.
  hasOtherFreeze: boolean;
  // The edited column is the last person ID column.
  isOnlyPersonId: boolean;
  errors?: LeadingColumnErrors;
  onChange: (draft: LeadingColumnDraft, changed: 'type' | 'header') => void;
}

// Column Type and Column Header fields for the export rule form row.
export function LeadingColumnFields({ draft, hasOtherFreeze, isOnlyPersonId, errors, onChange }: LeadingColumnFieldsProps) {
  const { t } = useI18n();
  const typeLabels = useTypeLabels();
  return (
    <>
      <div className="w-full min-w-0 sm:w-auto sm:min-w-[180px]">
        <label className="block text-sm font-medium text-gray-700 mb-2" htmlFor="leading-column-type">
          {t("Column Type")}
        </label>
        <select
          id="leading-column-type"
          value={draft.type}
          disabled={isOnlyPersonId}
          onChange={(e) => {
            const type = e.target.value as ColumnType;
            onChange({
              ...draft,
              type,
              header: type === 'freeze' ? '' : draft.header,
              peopleDisplay: type === 'people display' ? [{ people: [], displayValue: '' }] : [],
            }, 'type');
          }}
          className="px-3 py-2 border border-gray-300 rounded-md w-full disabled:bg-gray-100"
        >
          <option value="person id">{typeLabels['person id']}</option>
          <option value="people display">{typeLabels['people display']}</option>
          <option value="history">{typeLabels.history}</option>
          {(!hasOtherFreeze || draft.type === 'freeze') && <option value="freeze">{typeLabels.freeze}</option>}
        </select>
      </div>
      {draft.type !== 'freeze' && <div className="w-full min-w-0 sm:w-auto sm:min-w-[280px]">
        <label className="block text-sm font-medium text-gray-700 mb-2" htmlFor="leading-column-header">
          {t("Column Header")}
        </label>
        <input
          id="leading-column-header"
          type="text"
          value={draft.header}
          placeholder={draft.type === 'history' ? t("History") : ''}
          onChange={(e) => onChange({ ...draft, header: e.target.value }, 'header')}
          className={`px-3 py-2 border rounded-md w-full ${errors?.header ? 'border-red-500' : 'border-gray-300'}`}
        />
        {errors?.header && <p className="mt-1 text-sm text-red-600">{errors.header}</p>}
      </div>}
    </>
  );
}

interface PeopleDisplayRulesEditorProps {
  rules: ExportPeopleDisplayRule[];
  peopleOptions: PeopleOption[];
  errors?: Record<number, string>;
  onChange: (update: (rules: ExportPeopleDisplayRule[]) => ExportPeopleDisplayRule[]) => void;
}

// List each rule as description, then people, then display value. Open the people list of one rule at a time.
export function PeopleDisplayRulesEditor({ rules, peopleOptions, errors, onChange }: PeopleDisplayRulesEditorProps) {
  const { t } = useI18n();
  // Open the first rule without people, such as the empty rule of a new column.
  const [openIndex, setOpenIndex] = useState<number | null>(() => {
    const index = rules.findIndex(rule => rule.people.length === 0);
    return index === -1 ? null : index;
  });

  const updateRule = (ruleIndex: number, update: (rule: ExportPeopleDisplayRule) => ExportPeopleDisplayRule) => {
    onChange(previous => previous.map((rule, index) => index === ruleIndex ? update(rule) : rule));
  };

  return (
    <div className="space-y-3">
      <p className="text-sm text-gray-600">
        {t("Later rules override earlier rules. Put ALL first as the fallback. People without a matching rule show a blank cell.")}
      </p>
      <DraggableCardList
        title={t("People Display Rules")}
        headerAction={(
          <button
            type="button"
            onClick={() => {
              onChange(previous => [...previous, { people: [], displayValue: '' }]);
              setOpenIndex(rules.length);
            }}
            className="flex min-h-11 shrink-0 whitespace-nowrap items-center gap-1 text-sm font-medium text-blue-700 hover:text-blue-900 sm:min-h-0"
          >
            <FiPlus aria-hidden="true" />
            {t("Add Rule")}
          </button>
        )}
        items={rules}
        emptyMessage={t("No rules. Every cell in this column is blank.")}
        onDelete={ruleIndex => {
          onChange(previous => previous.filter((_, index) => index !== ruleIndex));
          if (openIndex === ruleIndex) setOpenIndex(null);
          else if (openIndex !== null && openIndex > ruleIndex) setOpenIndex(openIndex - 1);
        }}
        onReorder={next => {
          onChange(() => next);
          if (openIndex !== null) setOpenIndex(next.indexOf(rules[openIndex]));
        }}
        renderContent={(rule, ruleIndex) => {
          const isOpen = openIndex === ruleIndex;
          const peopleListId = `people-display-people-${ruleIndex}`;
          const labelClass = 'mt-1 block text-sm font-medium text-gray-700 first:mt-0 sm:mt-0';
          return (
            // Put labels beside the fields on wider screens to keep long rule lists short.
            <div className="grid gap-x-3 gap-y-1 py-1 sm:grid-cols-[8rem_minmax(0,1fr)] sm:items-center sm:gap-y-2">
              <label className={labelClass} htmlFor={`people-display-description-${ruleIndex}`}>
                {t("Description")}
              </label>
              <input
                id={`people-display-description-${ruleIndex}`}
                type="text"
                value={rule.description ?? ''}
                placeholder={t("Optional note for this rule")}
                onChange={(e) => updateRule(ruleIndex, prev => ({ ...prev, description: e.target.value }))}
                className="px-3 py-2 border border-gray-300 rounded-md w-full sm:max-w-md"
              />
              <span className={labelClass}>{t("People")}</span>
              <div className="flex flex-wrap items-center gap-x-3 text-sm">
                {rule.people.length > 0
                  ? <span className="min-w-0 break-words text-gray-700">{rule.people.join(', ')}</span>
                  : <span className="text-gray-500 italic">{t("No people selected")}</span>}
                <button
                  type="button"
                  aria-expanded={isOpen}
                  aria-controls={peopleListId}
                  onClick={() => setOpenIndex(isOpen ? null : ruleIndex)}
                  className="flex min-h-11 items-center gap-1 font-medium text-blue-700 hover:text-blue-900 sm:min-h-0"
                >
                  {isOpen ? <FiChevronUp aria-hidden="true" /> : <FiChevronDown aria-hidden="true" />}
                  {isOpen ? t("Hide People") : t("Choose People")}
                </button>
              </div>
              {isOpen && (
                <div id={peopleListId} data-card-no-drag className="cursor-default sm:col-start-2">
                  <CheckboxList
                    items={peopleOptions}
                    selectedIds={rule.people}
                    label=""
                    onToggle={id => updateRule(ruleIndex, prev => ({
                      ...prev,
                      people: prev.people.includes(id)
                        ? prev.people.filter(person => person !== id)
                        : [...prev.people, id],
                    }))}
                  />
                </div>
              )}
              <label className={labelClass} htmlFor={`people-display-value-${ruleIndex}`}>
                {t("Display Value")}
              </label>
              <input
                id={`people-display-value-${ruleIndex}`}
                type="text"
                value={rule.displayValue}
                onChange={(e) => updateRule(ruleIndex, prev => ({ ...prev, displayValue: e.target.value }))}
                className="px-3 py-2 border border-gray-300 rounded-md w-full sm:max-w-xs"
              />
              {errors?.[ruleIndex] && <p className="text-sm text-red-600 sm:col-start-2">{errors[ruleIndex]}</p>}
            </div>
          );
        }}
      />
    </div>
  );
}
