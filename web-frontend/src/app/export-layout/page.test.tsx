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

// This test is mostly AI generated.

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ExportLayoutPage from '@/app/export-layout/page';
import { defaultExportConfig, getEffectiveExportConfig } from '@/hooks/schedulingExportConfig';
import { I18nProvider } from '@/i18n/I18nProvider';
import { LOCALE_STORAGE_KEY } from '@/i18n/messages';
import { ExportConfig, Group, Preference } from '@/types/scheduling';
import { UnsavedEditingStateProvider } from '@/utils/unsavedEditingState';

const mockUseScheduleSpec = vi.hoisted(() => vi.fn());

vi.mock('@/hooks/useScheduleSpec', () => ({
  useScheduleSpec: mockUseScheduleSpec,
}));

const updateExportConfig = vi.fn();
const updateExportFormatting = vi.fn();
const duplicateExportFormatting = vi.fn();
const duplicateExportShiftDisplayRule = vi.fn();

const expandedColumns: NonNullable<ExportConfig['columns']> = [
  { type: 'person id' }, { type: 'freeze' }, { type: 'history' }, { type: 'dates' }, { type: 'empty' }, { type: 'default counts' },
];
const expandedRows: NonNullable<ExportConfig['rows']> = [
  { type: 'header' }, { type: 'freeze' }, { type: 'people' }, { type: 'alert total' }, { type: 'optimization results' }, { type: 'empty' },
  { type: 'default counts' }, { type: 'empty' }, { type: 'legends' },
];

function renderExportLayoutPage(
  exportData: ExportConfig = { formatting: [], extraColumns: [], extraRows: [] },
  additionalShiftIds: string[] = [],
  peopleGroups: Group[] = [],
  preferences: Preference[] = [],
  extraDates: string[] = [],
) {
  mockUseScheduleSpec.mockReturnValue({
    preferences,
    effectiveExportData: getEffectiveExportConfig(exportData),
    updateExportFormatting,
    updateExportConfig,
    duplicateExportFormatting,
    duplicateExportShiftDisplayRule,
    peopleData: {
      items: [{ id: 'P1', description: 'Person 1', history: [] }],
      groups: peopleGroups,
    },
    dateData: {
      range: {
        startDate: new Date('2026-01-01T12:00:00.000Z'),
        endDate: new Date('2026-01-01T12:00:00.000Z'),
      },
      items: [{ id: '2026-01-01', description: 'Jan 1' }, ...extraDates.map(id => ({ id, description: '' }))],
      groups: [],
    },
    shiftTypeData: {
      items: [
        { id: 'D', description: 'Day' },
        { id: 'N', description: 'Night' },
        ...additionalShiftIds.map(id => ({ id, description: '' })),
      ],
      groups: [{ id: 'WORK', members: ['D', 'N'], description: 'Working shifts' }],
    },
  });

  return render(
    <I18nProvider><UnsavedEditingStateProvider>
      <ExportLayoutPage />
    </UnsavedEditingStateProvider></I18nProvider>
  );
}

async function startExtraColumn(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Add Column' }));
  await user.type(screen.getByPlaceholderText('OFF (Weekend)'), 'Score');
  await user.click(screen.getByRole('checkbox', { name: '2026-01-01' }));
}

describe('ExportLayoutPage extra column coefficients', () => {
  beforeEach(() => {
    updateExportConfig.mockReset();
    updateExportFormatting.mockReset();
    duplicateExportFormatting.mockReset();
    duplicateExportShiftDisplayRule.mockReset();
  });

  it.each<{ mode: string; config: ExportConfig; showReset: boolean }>([
    { mode: 'omitted', config: {}, showReset: false },
    { mode: 'defaults marker', config: {
      columns: [{ type: 'defaults' }], rows: [{ type: 'defaults' }],
    }, showReset: false },
    { mode: 'explicit settings', config: { columns: expandedColumns, rows: expandedRows }, showReset: true },
  ])('renders Defaults as a card until expanded ($mode)', async ({ config, showReset }) => {
    const user = userEvent.setup();
    renderExportLayoutPage(config);

    for (const [title, key, entries, firstLabel] of [
      ['Columns', 'columns', expandedColumns, 'Person ID'],
      ['Rows', 'rows', expandedRows, 'People'],
    ] as const) {
      const heading = screen.getByRole('heading', { name: title, exact: true });
      const section = within(heading.parentElement!.parentElement!);
      const reset = section.queryByRole('button', { name: `Reset ${title}` });
      const defaults = section.queryByRole('heading', { name: 'Defaults', exact: true });
      if (showReset) {
        expect(defaults).not.toBeInTheDocument();
        expect(section.getByText(firstLabel, { exact: true })).toBeVisible();
        expect(reset).toBeVisible();
        await user.click(reset!);
        expect(updateExportConfig.mock.lastCall![0][key]).toEqual([{ type: 'defaults' }]);
      } else {
        const card = within(defaults!.closest<HTMLElement>('[draggable]')!);
        expect(reset).not.toBeInTheDocument();
        expect(section.queryByText(firstLabel, { exact: true })).not.toBeInTheDocument();
        expect(card.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
        await user.click(card.getByRole('button', { name: `Show Entries (${entries.length})` }));
        expect(card.getByText(firstLabel, { exact: true })).toBeVisible();
        expect(card.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
        await user.click(card.getByRole('button', { name: 'Expand', exact: true }));
        expect(updateExportConfig.mock.lastCall![0][key]).toEqual(entries);
      }
    }
  });

  it('expands Defaults in place alongside a custom count', async () => {
    const user = userEvent.setup();
    const count = { type: 'count' as const, header: 'Night staffing', countDisplayValues: ['N'], countPeople: ['ALL'] };
    renderExportLayoutPage({ rows: [count, { type: 'defaults' }] });
    const section = within(screen.getByRole('heading', { name: 'Rows', exact: true }).parentElement!.parentElement!);
    expect(section.getByRole('button', { name: 'Reset Rows' })).toBeVisible();
    expect(section.queryByRole('button', { name: 'Add Default Counts' })).not.toBeInTheDocument();
    await user.click(section.getByRole('button', { name: 'Expand', exact: true }));
    expect(updateExportConfig.mock.lastCall![0].rows).toEqual([count, ...expandedRows]);
  });

  it('shows style and count colors as filled hex chips with contrasting text', () => {
    renderExportLayoutPage({
      formatting: [{
        type: 'row', people: ['P1'], backgroundColor: '#ff0000', fontColor: '#c00000',
        bottomBorderColor: '#ffffff', rightBorderColor: '#000000',
      }],
      extraColumns: [{
        type: 'count', header: 'Days', countDisplayValues: ['D'], countDates: ['ALL'], rightBorderColor: '#9ca3af',
      }],
      extraRows: [{
        type: 'count', header: 'People', countDisplayValues: ['D'], countPeople: ['ALL'], bottomBorderColor: '#374151',
      }],
    });

    for (const [hex, backgroundColor, color] of [
      ['#ff0000', 'rgb(255, 0, 0)', 'rgb(0, 0, 0)'],
      ['#c00000', 'rgb(192, 0, 0)', 'rgb(255, 255, 255)'],
      ['#ffffff', 'rgb(255, 255, 255)', 'rgb(0, 0, 0)'],
      ['#000000', 'rgb(0, 0, 0)', 'rgb(255, 255, 255)'],
      ['#9ca3af', 'rgb(156, 163, 175)', 'rgb(0, 0, 0)'],
      ['#374151', 'rgb(55, 65, 81)', 'rgb(255, 255, 255)'],
    ]) {
      expect(screen.getByText(hex)).toHaveStyle({ backgroundColor, color });
    }
  });

  it('previews and expands Default Counts and rule defaults', async () => {
    const user = userEvent.setup();
    const colorRule = { type: 'cell' as const, people: ['ALL'], dates: ['ALL'], displayValues: ['D'], backgroundColor: '#fef9c3' };
    const exportData: ExportConfig = {
      formatting: [colorRule, { type: 'defaults' }],
      columns: expandedColumns,
      rows: expandedRows,
    };
    renderExportLayoutPage(exportData);
    const section = (title: string) => within(screen.getByRole('heading', { name: title }).parentElement!.parentElement!);

    // The test Schedule Spec has shift types D and N and the group WORK.
    await user.click(section('Columns').getByRole('button', { name: /^Show Entries/ }));
    expect(section('Columns').getByText('WORK Count')).toBeVisible();
    expect(section('Shift Display Rules').getByRole('button', { name: 'Show Entries (1)' })).toBeInTheDocument();
    expect(section('Rows').getByRole('button', { name: 'Show Entries (3)' })).toBeInTheDocument();
    await user.click(section('Rows').getByRole('button', { name: 'Show Entries (3)' }));
    expect(section('Rows').getByText('WORK Count')).toBeVisible();
    expect(section('Rows').getByRole('button', { name: 'Hide Entries' })).toHaveAttribute('aria-expanded', 'true');

    await user.click(section('Style Rules').getByRole('button', { name: 'Expand' }));
    const expanded = updateExportFormatting.mock.lastCall![0];
    expect(expanded[0]).toBe(colorRule);
    expect(expanded).toHaveLength(8);
    expect(expanded).toContainEqual({ type: 'history header', backgroundColor: '#fefce8' });
    expect(expanded).toContainEqual({ type: 'column', dates: ['SATURDAY', 'SUNDAY'], backgroundColor: '#dbeafe' });
    expect(expanded).toContainEqual({ type: 'column', dates: ['SATURDAY'], rightBorderColor: '#9ca3af' });

    await user.click(section('Columns').getByRole('button', { name: 'Expand' }));
    const expandedCounts = updateExportConfig.mock.lastCall![0].columns;
    expect(expandedCounts.slice(0, 5)).toEqual(expandedColumns.slice(0, -1));
    expect(expandedCounts.slice(5)).toContainEqual(expect.objectContaining({ type: 'count', header: 'WORK Count' }));
    expect(expandedCounts).not.toContainEqual({ type: 'default counts' });
    await user.click(section('Shift Display Rules').getByRole('button', { name: 'Show Entries (1)' }));
    expect(section('Shift Display Rules').getByText('Blank cell')).toBeVisible();
    await user.click(section('Shift Display Rules').getByRole('button', { name: 'Expand' }));
    expect(updateExportConfig).toHaveBeenLastCalledWith({
      ...exportData,
      shiftDisplay: [{ shiftTypes: ['OFF'], displayValue: '' }],
    });
  });

  it('saves exact display values, a blank target and a non-default weight', async () => {
    const user = userEvent.setup();
    renderExportLayoutPage({ shiftDisplay: [{ shiftTypes: ['WORK', 'OFF'], displayValue: '' }] });
    await startExtraColumn(user);
    await user.click(screen.getByRole('button', { name: 'Add', exact: true }));
    expect(screen.getByText('Enter a display value or select Blank.')).toBeVisible();
    const choices = within(screen.getByRole('group', { name: 'Available display values' }));
    expect(choices.getAllByRole('button')).toHaveLength(1);
    await user.type(screen.getByRole('textbox', { name: 'Display Values *' }), '01\n D \n01');
    await user.click(choices.getByRole('button', { name: 'Blank' }));
    await user.type(screen.getByRole('spinbutton', { name: '01' }), '3');
    await user.click(screen.getByRole('button', { name: 'Add', exact: true }));
    expect(updateExportConfig.mock.lastCall![0].columns.at(-1)).toEqual({
      type: 'count', header: 'Score', countDisplayValues: ['01', ' D ', ''],
      countDisplayValueCoefficients: [['01', 3]], countDates: ['2026-01-01'],
    });
  });

  it('keeps count buttons in sync with exact label lines and deduplicates mapped shifts', async () => {
    const user = userEvent.setup();
    renderExportLayoutPage({
      shiftDisplay: [
        { shiftTypes: ['WORK'], displayValue: 'Day' },
        { shiftTypes: ['OFF'], displayValue: 'O' },
      ],
    });
    await startExtraColumn(user);
    const choices = within(screen.getByRole('group', { name: 'Available display values' }));
    expect(choices.getAllByRole('button')).toHaveLength(3);
    const day = choices.getByRole('button', { name: 'Day' });
    const off = choices.getByRole('button', { name: 'O' });
    const blank = choices.getByRole('button', { name: 'Blank' });
    const input = screen.getByRole('textbox', { name: 'Display Values *' });

    await user.click(day);
    await user.click(off);
    expect(input).toHaveValue('Day\nO');
    expect(day).toHaveAttribute('aria-pressed', 'true');
    expect(off).toHaveAttribute('aria-pressed', 'true');

    fireEvent.change(input, { target: { value: 'O\nDay\n Day \nDay' } });
    await user.click(day);
    expect(input).toHaveValue('O\n Day ');
    expect(day).toHaveAttribute('aria-pressed', 'false');
    expect(off).toHaveAttribute('aria-pressed', 'true');
    fireEvent.change(input, { target: { value: 'O\n Day \nDay' } });
    expect(day).toHaveAttribute('aria-pressed', 'true');

    await user.click(blank);
    expect(blank).toHaveAttribute('aria-pressed', 'true');
    expect(input).toHaveValue('O\n Day \nDay');
    await user.click(blank);
    expect(blank).toHaveAttribute('aria-pressed', 'false');
    expect(input).toHaveValue('O\n Day \nDay');
    await user.click(blank);
    await user.click(screen.getByRole('button', { name: 'Add', exact: true }));
    expect(updateExportConfig.mock.lastCall![0].columns.at(-1)).toEqual({
      type: 'count', header: 'Score', countDisplayValues: ['O', ' Day ', 'Day', ''],
      countDates: ['2026-01-01'],
    });
  });

  it('warns for a count with no possible label and accepts a count with a possible blank', () => {
    renderExportLayoutPage({
      shiftDisplay: [{ shiftTypes: ['D'], displayValue: 'Day' }, { shiftTypes: ['OFF'], displayValue: '' }],
      extraRows: [
        { type: 'count', header: 'Old day label', countDisplayValues: ['D'], countPeople: ['P1'] },
        { type: 'count', header: 'Days off', countDisplayValues: ['OFF', ''], countPeople: ['P1'] },
      ],
    });
    const warning = screen.getByRole('alert');
    expect(warning).toHaveTextContent('Old day label will export as 0');
    expect(warning).not.toHaveTextContent('Days off');
  });

  it('edits a legacy count using display labels and carries its weight', async () => {
    const user = userEvent.setup();
    renderExportLayoutPage({
      shiftDisplay: [{ shiftTypes: ['D'], displayValue: 'Day' }],
      extraColumns: [{ type: 'count', header: 'Day score', countShiftTypes: ['D'],
        countShiftTypeCoefficients: [['D', 2]], countDates: ['2026-01-01'] }],
    });
    const count = within(screen.getByText('Day score').closest<HTMLElement>('[draggable]')!);
    await user.click(count.getByRole('button', { name: 'Edit' }));
    expect(screen.getByRole('textbox', { name: 'Display Values *' })).toHaveValue('Day');
    const weight = screen.getByRole('spinbutton', { name: 'Day' });
    expect(weight).toHaveValue(2);
    await user.clear(weight);
    await user.type(weight, '0');
    await user.click(screen.getByRole('button', { name: 'Update' }));
    expect(screen.getByText('Enter positive whole-number weights.')).toBeVisible();
    await user.clear(weight);
    await user.type(weight, '5');
    await user.click(screen.getByRole('button', { name: 'Update' }));
    expect(updateExportConfig.mock.lastCall![0].columns).toEqual([
      { type: 'person id' }, { type: 'freeze' }, { type: 'history' }, { type: 'dates' }, { type: 'empty' }, {
      type: 'count', header: 'Day score', countDisplayValues: ['Day'],
      countDisplayValueCoefficients: [['Day', 5]], countDates: ['2026-01-01'],
    }]);
  });

  it('keeps the shift types of a legacy count when an edit leaves its targets unchanged', async () => {
    const user = userEvent.setup();
    renderExportLayoutPage({
      shiftDisplay: [{ shiftTypes: ['D', 'N'], displayValue: 'W' }],
      extraColumns: [{ type: 'count', header: 'Day count', countShiftTypes: ['D'], countDates: ['2026-01-01'] }],
      extraRows: [{ type: 'count', header: 'Day total', countShiftTypes: ['D'], countPeople: ['P1'] }],
    });
    expect(screen.getByRole('alert')).toHaveTextContent('Day count needs review');
    for (const header of ['Day count', 'Day total']) {
      const count = within(screen.getByText(header).closest<HTMLElement>('[draggable]')!);
      await user.click(count.getByRole('button', { name: 'Edit' }));
      await user.type(screen.getByPlaceholderText('Optional note for this export rule'), 'Note');
      await user.click(screen.getByRole('button', { name: 'Update' }));
    }
    const [{ columns }, { rows }] = updateExportConfig.mock.calls.map(([config]) => config);
    expect(columns.at(-1)).toEqual({
      description: 'Note', type: 'count', header: 'Day count', countShiftTypes: ['D'], countDates: ['2026-01-01'],
    });
    expect(rows.find((row: { header?: string }) => row.header === 'Day total')).toEqual({
      description: 'Note', type: 'count', header: 'Day total', countShiftTypes: ['D'], countPeople: ['P1'],
    });
  });

  it('saves supported display weights when moving a legacy count column to Rows', async () => {
    const user = userEvent.setup();
    renderExportLayoutPage({
      shiftDisplay: [{ shiftTypes: ['D'], displayValue: 'Day' }],
      extraColumns: [{ type: 'count', header: 'Day score', countShiftTypes: ['D'],
        countShiftTypeCoefficients: [['D', 2]], countDates: ['2026-01-01'] }],
      extraRows: [],
    });
    const column = within(screen.getByText('Day score').closest<HTMLElement>('[draggable]')!);
    await user.click(column.getByRole('button', { name: 'Edit' }));
    const form = within(screen.getByRole('heading', { name: 'Edit Export Rule' }).parentElement!);
    await user.selectOptions(form.getAllByRole('combobox')[0], 'row');
    await user.click(form.getByRole('checkbox', { name: 'P1' }));
    await user.type(form.getByRole('textbox', { name: 'Display Values *' }), 'Day');
    await user.type(form.getByRole('spinbutton', { name: 'Day' }), '2');
    await user.click(form.getByRole('button', { name: 'Update' }));

    const { columns, rows } = updateExportConfig.mock.lastCall![0];
    expect(columns).not.toContainEqual(expect.objectContaining({ type: 'count' }));
    expect(rows.at(-1)).toEqual({
      type: 'count', header: 'Day score', countPeople: ['P1'],
      countDisplayValues: ['Day'], countDisplayValueCoefficients: [['Day', 2]],
    });
  });

  it('adds a display value cell rule with only fill and font fields', async () => {
    const user = userEvent.setup();
    renderExportLayoutPage();
    await user.click(screen.getByRole('button', { name: 'Add Export Rule' }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Match' }), 'display values');
    expect(screen.queryByText('Bottom Border Color')).not.toBeInTheDocument();
    expect(screen.queryByText('Shift Request')).not.toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: 'P1' }));
    await user.click(screen.getByRole('checkbox', { name: '2026-01-01' }));
    await user.click(screen.getByRole('button', { name: 'Add', exact: true }));
    expect(screen.getByText('Enter at least one display value.')).toBeVisible();
    expect(screen.getByText('Select a background color, a font color, bold or underline')).toBeVisible();
    await user.click(within(screen.getByRole('group', { name: 'Available display values' })).getByRole('button', { name: 'D' }));
    const input = screen.getByRole('textbox', { name: 'Display Values *' });
    expect(input).toHaveValue('D');
    await user.type(input, '{Enter}{Enter}O');
    await user.type(screen.getAllByPlaceholderText('#RRGGBB')[0], '#FEF9C3');
    await user.click(screen.getByRole('button', { name: 'Add', exact: true }));
    expect(updateExportConfig).toHaveBeenLastCalledWith({
      formatting: [{
        type: 'cell', people: ['P1'], dates: ['2026-01-01'], displayValues: ['D', 'O'], backgroundColor: '#fef9c3',
      }],
      extraColumns: [], extraRows: [], shiftDisplay: undefined,
    });
  });

  it('preserves imported font overrides and saves an explicit off value', async () => {
    const user = userEvent.setup();
    const target = { type: 'cell' as const, people: ['P1'], dates: ['2026-01-01'], displayValues: ['D'] };
    renderExportLayoutPage({ formatting: [{ ...target, bold: false }] });
    const styles = within(screen.getByRole('heading', { name: 'Style Rules' }).parentElement!.parentElement!);
    await user.click(styles.getByRole('button', { name: 'Edit' }));
    const bold = screen.getByRole('combobox', { name: 'Bold' });
    const underline = screen.getByRole('combobox', { name: 'Underline' });
    expect(bold).toHaveValue('false');
    expect(underline).toHaveValue('');
    await user.selectOptions(bold, '');
    await user.selectOptions(underline, 'false');
    await user.click(screen.getByRole('button', { name: 'Update', exact: true }));

    expect(updateExportConfig.mock.lastCall![0].formatting).toEqual([{ ...target, underline: false }]);
  });

  it('adds a fixed request outline and a status rule without a border', async () => {
    const user = userEvent.setup();
    renderExportLayoutPage();
    await user.click(screen.getByRole('button', { name: 'Add Export Rule' }));
    await user.click(screen.getByRole('button', { name: 'Add Condition' }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Presence *' }), 'present');
    await user.click(screen.getByRole('checkbox', { name: 'P1' }));
    await user.click(screen.getByRole('checkbox', { name: '2026-01-01' }));
    await user.click(screen.getByRole('checkbox', { name: 'D' }));
    await user.type(screen.getByTitle('Enter border color in hex'), '#2563EB');
    await user.click(screen.getByRole('button', { name: 'Add', exact: true }));
    expect(updateExportConfig).toHaveBeenLastCalledWith(expect.objectContaining({
      formatting: [{
        type: 'cell', borderColor: '#2563eb',
        people: ['P1'], dates: ['2026-01-01'], shiftTypes: ['D'], when: [{ type: 'shiftRequest' }],
      }],
    }));

    await user.click(screen.getByRole('button', { name: 'Add Export Rule' }));
    await user.click(screen.getByRole('button', { name: 'Add Condition' }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Presence *' }), 'present');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Status' }), 'unmet');
    expect(screen.queryByText('Bottom Border Color')).not.toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: 'P1' }));
    await user.click(screen.getByRole('checkbox', { name: '2026-01-01' }));
    await user.click(screen.getByRole('checkbox', { name: 'D' }));
    await user.click(screen.getByRole('button', { name: 'Add', exact: true }));
    expect(screen.getByText('Select a background color, a font color, a border color, a pattern color, bold, underline or Alert')).toBeVisible();
    await user.type(screen.getByTitle('Enter font color in hex'), '#C00000');
    await user.click(screen.getByRole('button', { name: 'Add', exact: true }));
    expect(updateExportConfig).toHaveBeenLastCalledWith(expect.objectContaining({
      formatting: [{
        type: 'cell', fontColor: '#c00000', people: ['P1'], dates: ['2026-01-01'], shiftTypes: ['D'],
        when: [{ type: 'shiftRequest', status: 'unmet' }],
      }],
    }));
  });

  it('adds an alert rule without styles when the status is unmet', async () => {
    const user = userEvent.setup();
    renderExportLayoutPage();

    await user.click(screen.getByRole('button', { name: 'Add Export Rule' }));
    expect(screen.queryByRole('checkbox', { name: 'Alert' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add Condition' }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Presence *' }), 'present');
    await user.click(screen.getByRole('checkbox', { name: 'P1' }));
    await user.click(screen.getByRole('checkbox', { name: '2026-01-01' }));
    await user.click(screen.getByRole('checkbox', { name: 'D' }));
    await user.click(screen.getByRole('checkbox', { name: 'Alert' }));
    await user.click(screen.getByRole('button', { name: 'Add', exact: true }));
    expect(screen.getByText('Alert needs Status unmet in the present condition.')).toBeVisible();
    expect(updateExportConfig).not.toHaveBeenCalled();
    await user.selectOptions(screen.getByRole('combobox', { name: 'Status' }), 'unmet');
    await user.click(screen.getByRole('button', { name: 'Add', exact: true }));
    expect(updateExportConfig).toHaveBeenLastCalledWith(expect.objectContaining({
      formatting: [{
        type: 'cell', people: ['P1'], dates: ['2026-01-01'], shiftTypes: ['D'],
        when: [{ type: 'shiftRequest', status: 'unmet' }], alert: true,
      }],
    }));
  });

  it('shows each condition of a when list and saves the list unchanged', async () => {
    const user = userEvent.setup();
    const values = (elements: HTMLElement[]) => elements.map(element => (element as HTMLInputElement).value);
    const rule: NonNullable<ExportConfig['formatting']>[number] = {
      type: 'cell', people: ['P1'], dates: ['2026-01-01'], shiftTypes: ['D'], underline: true, alert: true,
      when: [
        { type: 'shiftRequest', labels: ['primary shift'], status: 'unmet', weightRange: [-Infinity, -1] },
        {
          type: 'shiftRequest', presence: 'absent', labels: ['vacation'], requestShape: ['person-item-to-date-item'],
          // WeightInput parses typed text to integers, so the page must keep a loaded fractional bound as is.
          weightRange: [1.5, 5], matchShift: 'assigned',
        },
      ],
    };
    const request = { type: 'shift request', person: ['P1'], date: ['2026-01-01'], shiftType: ['D'], weight: 1 } as const;
    renderExportLayoutPage({ formatting: [rule] }, [], [], [
      { ...request, labels: ['primary shift'] }, { ...request, labels: ['vacation'] },
    ]);
    const style = within(screen.getByRole('heading', { name: 'Style Rules' }).parentElement!.parentElement!);
    expect(style.getByText('Match Shift:')).toBeInTheDocument();
    await user.click(style.getByRole('button', { name: 'Edit' }));

    expect(screen.getAllByRole('textbox', { name: 'Type' }).map(input => (input as HTMLInputElement).value))
      .toEqual(['shiftRequest', 'shiftRequest']);
    expect(values(screen.getAllByRole('combobox', { name: 'Presence *' }))).toEqual(['present', 'absent']);
    expect(values(screen.getAllByRole('combobox', { name: 'Status' }))).toEqual(['unmet', '']);
    expect(values(screen.getAllByRole('combobox', { name: 'Match Shift' }))).toEqual(['', 'assigned']);
    const selected = (name: string) => screen.getAllByRole('button', { name })
      .map(button => button.parentElement!.firstChild!.textContent);
    expect(selected('Choose Labels')).toEqual(['primary shift', 'vacation']);
    expect(selected('Choose Request Shape')).toEqual(['Any', 'person-item-to-date-item']);
    await user.click(screen.getAllByRole('button', { name: 'Choose Labels' })[1]);
    expect(screen.getByRole('checkbox', { name: 'vacation' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'primary shift' })).not.toBeChecked();
    expect(values(screen.getAllByPlaceholderText('Infinity'))).toEqual(['-1', '5']);
    await user.click(screen.getByRole('button', { name: 'Update', exact: true }));
    expect(updateExportConfig.mock.lastCall![0].formatting).toEqual([rule]);

    await user.click(style.getByRole('button', { name: 'Edit' }));
    await user.selectOptions(screen.getAllByRole('combobox', { name: 'Match Shift' })[1], '');
    await user.click(screen.getByRole('button', { name: 'Update', exact: true }));
    expect(screen.getByText('An absent condition needs Match Shift assigned. The present condition then needs Status unmet and a negative weight range.')).toBeVisible();
    expect(updateExportConfig).toHaveBeenCalledOnce();
  });

  describe('Edit then Update without changes', () => {
    // An unchanged form must save every key again, including keys that the form does not show.
    const request = {
      type: 'shift request', person: ['P1'], date: ['2026-01-01'], shiftType: ['D'], weight: 1, labels: ['vip'],
    } as const;
    const requirement = {
      type: 'shift type requirement', shiftType: ['D'], requiredNumPeople: 1, date: ['ALL'], weight: -1,
      labels: ['day staffing'],
    } as const;
    const exportData: ExportConfig = {
      columns: [
        { type: 'person id', header: 'ID', description: 'IDs' },
        { type: 'history', header: 'Past' },
        { type: 'people display', header: 'Role', description: 'Roles', peopleDisplay: [
          { people: ['P1'], displayValue: 'RN', description: 'Nurse' },
        ] },
        { type: 'dates', weekdayLabels: 'zh-TW' },
        { type: 'count', header: 'D days', countDisplayValues: ['D'], countDates: ['2026-01-01'], rightBorderColor: '#000000' },
      ],
      rows: [
        { type: 'header' }, { type: 'people' },
        {
          type: 'count', header: 'Day total', countPeople: ['P1'], countDisplayValues: ['D'],
          countColumnValues: { header: 'Role', values: ['RN'] }, bottomBorderColor: '#111111',
        },
      ],
      formatting: [
        { type: 'cell', people: ['P1'], dates: ['2026-01-01'], shiftTypes: ['D'], bold: true, when: [{ type: 'shiftRequest', labels: ['vip'] }] },
        {
          type: 'cell', people: ['P1'], dates: ['2026-01-01'], shiftTypes: ['D'], bottomBorderColor: '#123456',
          borderColor: '#654321', when: [{ type: 'shiftRequest' }],
        },
        {
          type: 'cell', people: ['P1'], dates: ['2026-01-01'], shiftTypes: ['D'], underline: true, alert: true, when: [
            { type: 'shiftRequest', status: 'unmet', weightRange: [-Infinity, -1] },
            { type: 'shiftRequest', presence: 'absent', matchShift: 'assigned', weightRange: [1, Infinity] },
          ],
        },
        {
          type: 'cell', people: ['P1'], dates: ['2026-01-01'], shiftTypes: ['D'], patternColor: '#ffffff',
          backgroundColor: '#abcdef', when: [{ type: 'shiftRequest', status: 'met', requestShape: ['ALL'] }],
        },
        { type: 'cell', people: ['P1'], dates: ['2026-01-01'], displayValues: ['D'], fontColor: '#ff0000' },
        {
          type: 'row', matchHeader: 'Day total', bold: true, bottomBorderColor: '#00cc00', rightBorderColor: '#0000cc',
          when: [{ type: 'shiftTypeRequirement', labels: ['day staffing'], compare: 'below', compareTo: 'preferred' }],
        },
        { type: 'row', people: ['P1'], rightBorderColor: '#00ff00', bold: false },
        { type: 'history', people: ['P1'], backgroundColor: 'none' },
        { type: 'people header', people: ['P1'], fontColor: '#0000ff' },
        { type: 'column', dates: ['2026-01-01'], backgroundColor: '#eeeeee', bottomBorderColor: '#111111' },
        { type: 'date header', dates: ['2026-01-01'], underline: false },
        { type: 'history header', backgroundColor: '#fefce8' },
      ],
    };

    it.each([
      ['Columns', 'columns'], ['Rows', 'rows'], ['Style Rules', 'formatting'],
    ] as const)('keeps every %s entry', async (heading, key) => {
      const user = userEvent.setup();
      renderExportLayoutPage(exportData, [], [], [request, requirement]);
      const section = () => within(screen.getByRole('heading', { name: heading }).parentElement!.parentElement!);
      const editCount = section().getAllByRole('button', { name: 'Edit', exact: true }).length;
      for (let index = 0; index < editCount; index++) {
        updateExportConfig.mockClear();
        await user.click(section().getAllByRole('button', { name: 'Edit', exact: true })[index]);
        await user.click(screen.getByRole('button', { name: 'Update', exact: true }));
        // The editor closes. A form that has nothing to change may skip the write.
        expect(screen.queryByRole('button', { name: 'Update', exact: true }), `${heading} entry ${index}`).toBeNull();
        for (const [saved] of updateExportConfig.mock.calls) {
          expect(saved[key], `${heading} entry ${index}`).toEqual(exportData[key]);
        }
      }
    }, 30000);
  });

  it('blocks a new condition until its Presence is chosen and leaves the other keys empty', async () => {
    const user = userEvent.setup();
    renderExportLayoutPage();
    await user.click(screen.getByRole('button', { name: 'Add Export Rule' }));
    await user.click(screen.getByRole('button', { name: 'Add Condition' }));
    expect(screen.getByRole('combobox', { name: 'Presence *' })).toHaveValue('');
    expect(screen.getByRole('option', { name: 'Choose Presence' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Status' })).toHaveValue('');
    expect(screen.getByRole('combobox', { name: 'Match Shift' })).toHaveValue('');
    expect(screen.getByPlaceholderText('-Infinity')).toHaveValue('');
    expect(screen.getByPlaceholderText('Infinity')).toHaveValue('');
    await user.click(screen.getByRole('checkbox', { name: 'P1' }));
    await user.click(screen.getByRole('checkbox', { name: '2026-01-01' }));
    await user.click(screen.getByRole('checkbox', { name: 'D' }));
    await user.type(screen.getByTitle('Enter font color in hex'), '#C00000');
    await user.click(screen.getByRole('button', { name: 'Add', exact: true }));
    expect(screen.getByText('Select a Presence.')).toBeVisible();
    expect(updateExportConfig).not.toHaveBeenCalled();

    await user.selectOptions(screen.getByRole('combobox', { name: 'Presence *' }), 'present');
    expect(screen.queryByText('Select a Presence.')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add', exact: true }));
    expect(updateExportConfig.mock.lastCall![0].formatting).toEqual([{
      type: 'cell', fontColor: '#c00000', people: ['P1'], dates: ['2026-01-01'], shiftTypes: ['D'],
      when: [{ type: 'shiftRequest' }],
    }]);
  });

  it('reorders the conditions of a when list', async () => {
    const user = userEvent.setup();
    const present = { type: 'shiftRequest', status: 'unmet', weightRange: [-Infinity, -1] } as const;
    const absent = { type: 'shiftRequest', presence: 'absent', matchShift: 'assigned' } as const;
    renderExportLayoutPage({ formatting: [{
      type: 'cell', people: ['P1'], dates: ['2026-01-01'], shiftTypes: ['D'], fontColor: '#c00000', when: [present, absent],
    }] });
    await user.click(screen.getByRole('button', { name: 'Edit' }));
    await user.click(screen.getByRole('button', { name: 'Move When item 2 up' }));
    expect(screen.getAllByRole('combobox', { name: 'Presence *' }).map(select => (select as HTMLSelectElement).value))
      .toEqual(['absent', 'present']);
    await user.click(screen.getByRole('button', { name: 'Update', exact: true }));
    expect(updateExportConfig.mock.lastCall![0].formatting[0].when).toEqual([absent, present]);
  });

  it.each([{ target: 1 }, { target: [1] }])('adds a Style Rule to an existing count column with target $target', async ({ target }) => {
    const user = userEvent.setup();
    const columns: NonNullable<ExportConfig['columns']> = [
      { type: 'dates' },
      { type: 'count', header: 'Days off', countDates: ['ALL'], countDisplayValues: [''] },
    ];
    renderExportLayoutPage({ columns, formatting: [] }, [], [], [{
      type: 'shift count', labels: ['off minimum'], person: ['P1'],
      countDates: ['ALL'], countShiftTypes: ['OFF'], expression: 'x >= T', target: target as number, weight: 1,
    }]);
    await user.click(screen.getByRole('button', { name: 'Add Export Rule' }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Type', exact: true }), 'column');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Match Header' }), 'Days off');
    await user.click(screen.getByRole('checkbox', { name: 'off minimum' }));
    await user.click(screen.getByRole('checkbox', { name: 'Alert' }));
    await user.click(screen.getByRole('button', { name: 'Add', exact: true }));
    expect(updateExportConfig).toHaveBeenLastCalledWith(expect.objectContaining({
      columns,
      formatting: [{
        type: 'column', matchHeader: 'Days off', alert: true,
        when: [{ type: 'shiftCount', labels: ['off minimum'], compare: 'below' }],
      }],
    }));
  });

  it.each([
    { countDates: ['2026-01-01'], target: 1, message: 'Select a shift count that covers the same dates as this count column.' },
    { countDates: ['ALL'], target: [1, 3], message: 'Select shift counts that each have one target.' },
    { countDates: ['ALL'], target: 1, person: ['Empty team'], message: 'The selected shift counts apply to no people.' },
  ])('keeps the style draft open when its shift count is incompatible: $message', async ({ countDates, target, person = ['P1'], message }) => {
    const user = userEvent.setup();
    renderExportLayoutPage({
      formatting: [],
      columns: [{ type: 'dates' }, { type: 'count', header: 'Days off', countDates: ['ALL'], countDisplayValues: [''] }],
    }, [], [{ id: 'Empty team', description: '', members: [] }], [{
      type: 'shift count', labels: ['off minimum'], person, countDates,
      countShiftTypes: ['OFF'], expression: 'x >= T', target: target as number, weight: 1,
    }], ['2026-01-02']);
    await user.click(screen.getByRole('button', { name: 'Add Export Rule' }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Type', exact: true }), 'column');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Match Header' }), 'Days off');
    await user.click(screen.getByRole('checkbox', { name: 'off minimum' }));
    await user.click(screen.getByRole('checkbox', { name: 'Alert' }));
    await user.click(screen.getByRole('button', { name: 'Add', exact: true }));
    expect(screen.getByText(message)).toBeVisible();
    expect(updateExportConfig).not.toHaveBeenCalled();
  });

  it.each([
    { compact: false, rename: '' },
    { compact: true, rename: '' },
    { compact: false, rename: 'Leave' },
  ])('keeps a count edit open when its style target covers different dates (Compact: $compact, rename: $rename)', async ({ compact, rename }) => {
    const user = userEvent.setup();
    const header = compact ? 'OFF (Total)' : 'Days off';
    const label = compact ? 'total off target' : 'off minimum';
    const first = '2026-01-01';
    const second = '2026-01-02';
    renderExportLayoutPage({
      ...(compact ? { template: 'nurse-ward-compact' } : {
        formatting: [{ type: 'column', matchHeader: header, alert: true, when: [{ type: 'shiftCount', labels: [label], compare: 'below' }] }],
      }),
      columns: [{ type: 'dates' }, { type: 'count', header, countDates: [first, second], countDisplayValues: [''] }],
    }, [], [], [{
      type: 'shift count', description: 'Monthly minimum', labels: [label], person: ['P1'],
      countDates: ['ALL'], countShiftTypes: ['OFF'], expression: 'x >= T', target: 1, weight: 1,
    }], [second]);
    const count = within(screen.getAllByText(header).find(element => element.closest('[draggable]'))!.closest<HTMLElement>('[draggable]')!);
    await user.click(count.getByRole('button', { name: 'Edit' }));
    if (rename) {
      await user.clear(screen.getByPlaceholderText('OFF (Weekend)'));
      await user.type(screen.getByPlaceholderText('OFF (Weekend)'), rename);
    }
    await user.click(screen.getByRole('checkbox', { name: second }));
    await user.click(screen.getByRole('button', { name: 'Update' }));

    expect(screen.getByRole('heading', { name: 'Edit Export Rule' })).toBeVisible();
    expect(screen.getByText(`The count column '${rename || header}' must cover the same dates as the shift count 'Monthly minimum' used by its style.`)).toBeVisible();
    expect(updateExportConfig).not.toHaveBeenCalled();

    await user.click(screen.getByRole('checkbox', { name: second }));
    await user.click(screen.getByRole('button', { name: 'Update' }));
    expect(updateExportConfig).toHaveBeenCalledOnce();
  });

  it('renames a styled count whose dates already differ from its style target', async () => {
    const user = userEvent.setup();
    renderExportLayoutPage({
      formatting: [{ type: 'column', matchHeader: 'Days off', alert: true, when: [{ type: 'shiftCount', labels: ['off minimum'], compare: 'below' }] }],
      columns: [{ type: 'dates' }, { type: 'count', header: 'Days off', countDates: ['2026-01-01'], countDisplayValues: [''] }],
    }, [], [], [{
      type: 'shift count', labels: ['off minimum'], person: ['P1'],
      countDates: ['ALL'], countShiftTypes: ['OFF'], expression: 'x >= T', target: 1, weight: 1,
    }], ['2026-01-02']);
    const count = within(screen.getAllByText('Days off').find(element => element.closest('[draggable]'))!.closest<HTMLElement>('[draggable]')!);
    await user.click(count.getByRole('button', { name: 'Edit' }));
    await user.clear(screen.getByPlaceholderText('OFF (Weekend)'));
    await user.type(screen.getByPlaceholderText('OFF (Weekend)'), 'Leave');
    await user.click(screen.getByRole('button', { name: 'Update' }));
    expect(updateExportConfig).toHaveBeenLastCalledWith(expect.objectContaining({
      formatting: [expect.objectContaining({ matchHeader: 'Leave' })],
    }));
  });

  it('adds a Style Rule that sums the staffing targets of an existing count row', async () => {
    const user = userEvent.setup();
    const rows: NonNullable<ExportConfig['rows']> = [
      { type: 'header' }, { type: 'people' },
      { type: 'count', header: 'Day total', countPeople: ['ALL'], countDisplayValues: ['D'] },
    ];
    const requirement = { type: 'shift type requirement', shiftType: ['D'], requiredNumPeople: 1, date: ['ALL'], weight: -1 } as const;
    renderExportLayoutPage({ rows, formatting: [] }, [], [], [
      { ...requirement, labels: ['day regular staffing'] },
      { ...requirement, labels: ['day senior staffing'] },
    ]);
    await user.click(screen.getByRole('button', { name: 'Add Export Rule' }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Type', exact: true }), 'row');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Match Header' }), 'Day total');
    expect(screen.getByRole('textbox', { name: 'Type' })).toHaveValue('shiftTypeRequirement');
    expect(screen.getByRole('combobox', { name: 'Compare To' })).toHaveValue('preferred');
    await user.click(screen.getByRole('checkbox', { name: 'day regular staffing' }));
    await user.click(screen.getByRole('checkbox', { name: 'day senior staffing' }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Bold' }), 'true');
    await user.click(screen.getByRole('button', { name: 'Add', exact: true }));
    expect(screen.getByText('Several targets apply to the same cell. Set Reduction to sum or change the labels.')).toBeVisible();
    expect(updateExportConfig).not.toHaveBeenCalled();
    await user.selectOptions(screen.getByRole('combobox', { name: 'Reduction' }), 'sum');
    await user.click(screen.getByRole('button', { name: 'Add', exact: true }));
    expect(updateExportConfig).toHaveBeenLastCalledWith(expect.objectContaining({
      formatting: [{
        type: 'row', matchHeader: 'Day total', bold: true,
        when: [{
          type: 'shiftTypeRequirement', labels: ['day regular staffing', 'day senior staffing'],
          compare: 'below', compareTo: 'preferred', reduction: 'sum',
        }],
      }],
    }));
  });

  it('adds a people display column before Defaults using keyboard selection', async () => {
    const user = userEvent.setup();
    renderExportLayoutPage({});
    expect(screen.getByRole('heading', { name: 'Columns' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Add Column' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add Export Rule' }));
    await user.selectOptions(screen.getAllByRole('combobox')[0], 'column');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Column Type' }), 'people display');
    expect(screen.getByPlaceholderText('Optional note for this export rule')).toBeVisible();
    await user.type(screen.getByRole('textbox', { name: 'Column Header' }), 'Role');
    await user.click(screen.getByRole('button', { name: 'Add', exact: true }));
    expect(screen.getByText('Select at least one person or group.')).toBeVisible();
    const person = screen.getByRole('checkbox', { name: 'P1' });
    person.focus();
    await user.keyboard(' ');
    expect(person).toBeChecked();
    await user.click(screen.getByRole('button', { name: 'Add', exact: true }));
    expect(screen.getByText('Enter a nonblank, single-line display value.')).toBeVisible();
    await user.type(screen.getByRole('textbox', { name: 'Display Value' }), 'Lead');
    await user.click(screen.getByRole('button', { name: 'Add', exact: true }));
    expect(updateExportConfig).toHaveBeenLastCalledWith({
      formatting: [{ type: 'defaults' }], rows: [{ type: 'defaults' }],
      columns: [
        { type: 'people display', header: 'Role', peopleDisplay: [{ people: ['P1'], displayValue: 'Lead' }] },
        { type: 'defaults' },
      ],
    });
  });

  it('keeps repeated Person ID columns and lets them move, edit, and delete', async () => {
    const user = userEvent.setup();
    const exportData: ExportConfig = {
      columns: [
        { type: 'history' }, { type: 'person id', header: 'A' }, { type: 'freeze' }, { type: 'person id', header: 'B' },
        { type: 'dates' },
      ],
      formatting: [], extraRows: [],
    };
    renderExportLayoutPage(exportData);
    const section = within(screen.getByRole('heading', { name: 'Columns' }).parentElement!.parentElement!);
    expect(screen.getByText('Columns above stay visible while you scroll the dates.')).toBeVisible();
    // Person ID and History can be deleted. Freeze and Dates cannot.
    expect(section.getAllByRole('button', { name: 'Delete' })).toHaveLength(3);
    expect(section.queryByRole('button', { name: 'Duplicate' })).not.toBeInTheDocument();

    // The person ID column moves without returning to the top.
    await user.click(section.getByRole('button', { name: 'Move Columns item 2 down' }));
    expect(updateExportConfig).toHaveBeenLastCalledWith({
      formatting: [], extraRows: [],
      columns: [{ type: 'history' }, { type: 'freeze' }, { type: 'person id', header: 'A' }, { type: 'person id', header: 'B' }, { type: 'dates' }],
    });

    // With another person ID column, this one can change its type. Another entry already freezes the columns.
    await user.click(section.getAllByRole('button', { name: 'Edit', exact: true })[1]);
    const columnType = screen.getByRole('combobox', { name: 'Column Type' });
    expect(columnType).toBeEnabled();
    expect(within(columnType).getAllByRole('option').map(option => option.textContent))
      .toEqual(['Person ID', 'People Display', 'History', 'Count', 'Empty']);
    await user.selectOptions(columnType, 'history');
    await user.click(screen.getByRole('button', { name: 'Update' }));
    expect(updateExportConfig).toHaveBeenLastCalledWith({
      formatting: [], extraRows: [],
      columns: [{ type: 'history' }, { type: 'history', header: 'A' }, { type: 'freeze' }, { type: 'person id', header: 'B' }, { type: 'dates' }],
    });

    await user.click(section.getAllByRole('button', { name: 'Delete', exact: true })[2]);
    expect(updateExportConfig).toHaveBeenLastCalledWith({
      formatting: [], extraRows: [],
      columns: [{ type: 'history' }, { type: 'person id', header: 'A' }, { type: 'freeze' }, { type: 'dates' }],
    });
  });

  it('saves No fill only for fixed styles', async () => {
    const user = userEvent.setup();
    renderExportLayoutPage({ formatting: [{ type: 'row', people: ['P1'], backgroundColor: '#ffffff' }], extraColumns: [], extraRows: [] });
    const style = within(screen.getByRole('heading', { name: 'Style Rules' }).parentElement!.parentElement!);
    await user.click(style.getByRole('button', { name: 'Edit', exact: true }));
    await user.click(screen.getByRole('checkbox', { name: 'No fill' }));
    expect(screen.getByTitle('Enter background color in hex')).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Update', exact: true }));
    expect(updateExportConfig.mock.lastCall![0].formatting).toEqual([{ type: 'row', people: ['P1'], backgroundColor: 'none' }]);

    // Excel conditional formats cannot remove a fill, so display value rules do not offer No fill.
    await user.click(screen.getByRole('button', { name: 'Add Export Rule' }));
    expect(screen.getByRole('checkbox', { name: 'No fill' })).toBeInTheDocument();
    await user.selectOptions(screen.getByRole('combobox', { name: 'Match' }), 'display values');
    expect(screen.queryByRole('checkbox', { name: 'No fill' })).not.toBeInTheDocument();
  });

  it('edits a leading column in the shared form and opens one people list at a time', async () => {
    const user = userEvent.setup();
    const styleRule = { type: 'row' as const, people: ['P1'], backgroundColor: '#ffffff' };
    renderExportLayoutPage({
      formatting: [styleRule], extraRows: [],
      columns: [
        { type: 'person id' },
        {
          type: 'people display',
          header: 'Role',
          peopleDisplay: [{ people: ['P1'], displayValue: 'Nurse' }, { people: ['P1'], displayValue: 'Lead' }],
        },
        { type: 'history' },
        { type: 'dates' },
      ],
    });
    const style = within(screen.getByRole('heading', { name: 'Style Rules' }).parentElement!.parentElement!);
    await user.click(style.getByRole('button', { name: 'Edit', exact: true }));
    expect(screen.getByRole('heading', { name: 'Edit Export Rule' })).toBeVisible();
    const peopleDisplay = within(screen.getByText('People Display', { exact: true }).closest<HTMLElement>('[draggable]')!);
    await user.click(peopleDisplay.getByRole('button', { name: 'Edit', exact: true }));
    // The leading column replaces the style rule in the one export rule form.
    expect(screen.getAllByRole('button', { name: 'Cancel' })).toHaveLength(1);
    expect(screen.getAllByRole('combobox')[0]).toHaveValue('column');
    expect(screen.getAllByRole('combobox')[0]).toBeEnabled();
    expect(screen.getByRole('combobox', { name: 'Column Type' })).toBeEnabled();
    expect(screen.queryByRole('checkbox', { name: 'P1' })).not.toBeInTheDocument();

    const chooseButtons = screen.getAllByRole('button', { name: 'Choose People' });
    expect(chooseButtons).toHaveLength(2);
    await user.click(chooseButtons[1]);
    expect(screen.getAllByRole('checkbox', { name: 'P1' })).toHaveLength(1);
    await user.click(screen.getAllByRole('button', { name: 'Choose People' })[0]);
    expect(screen.getAllByRole('checkbox', { name: 'P1' })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'Hide People' })).toHaveLength(1);

    const valueInputs = screen.getAllByRole('textbox', { name: 'Display Value' });
    await user.clear(valueInputs[1]);
    await user.type(valueInputs[1], 'Charge');
    // Rules move by drag and drop like the other export lists. Touch screens show move buttons.
    expect(screen.getByRole('button', { name: 'Move People Display Rules item 2 up' }).parentElement)
      .toHaveClass('hidden');
    const dataTransfer = { setData: vi.fn(), getData: vi.fn() };
    fireEvent.pointerDown(valueInputs[1].closest('[draggable]')!);
    fireEvent.dragStart(valueInputs[1].closest('[draggable]')!, { dataTransfer });
    fireEvent.drop(valueInputs[0].closest('[draggable]')!, { dataTransfer, clientY: 0 });
    const rows = screen.getAllByRole('textbox', { name: 'Display Value' }).map(input => input.closest('[draggable]') as HTMLElement);
    expect(rows.map(row => within(row).getByRole('textbox', { name: 'Display Value' }))).toEqual([
      expect.objectContaining({ value: 'Charge' }), expect.objectContaining({ value: 'Nurse' }),
    ]);
    // The open people list follows its rule.
    expect(within(rows[1]).getByRole('button', { name: 'Hide People' })).toBeVisible();
    await user.click(within(rows[1]).getByRole('button', { name: 'Delete' }));
    expect(screen.getAllByRole('textbox', { name: 'Display Value' })).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Add Rule' }));
    await user.click(screen.getAllByRole('checkbox', { name: 'P1' })[0]);
    await user.type(screen.getAllByRole('textbox', { name: 'Display Value' })[1], 'Nurse');
    await user.click(screen.getByRole('button', { name: 'Update' }));
    expect(updateExportConfig).toHaveBeenLastCalledWith({
      formatting: [styleRule], extraRows: [],
      columns: [
        { type: 'person id' },
        {
          type: 'people display',
          header: 'Role',
          peopleDisplay: [{ people: ['P1'], displayValue: 'Charge' }, { people: ['P1'], displayValue: 'Nurse' }],
        },
        { type: 'history' }, { type: 'dates' },
      ],
    });
  });

  it('lets Enter run a focused editor button instead of saving the draft', async () => {
    const user = userEvent.setup();
    renderExportLayoutPage({
      columns: [
        { type: 'person id' },
        { type: 'people display', header: 'Role', peopleDisplay: [{ people: ['P1'], displayValue: 'Lead' }] },
        { type: 'history' },
        { type: 'dates' },
      ],
      formatting: [], extraRows: [],
    });
    const peopleDisplay = within(screen.getByText('People Display', { exact: true }).closest<HTMLElement>('[draggable]')!);
    await user.click(peopleDisplay.getByRole('button', { name: 'Edit', exact: true }));
    screen.getByRole('button', { name: 'Add Rule' }).focus();
    await user.keyboard('{Enter}');
    expect(screen.getAllByRole('textbox', { name: 'Display Value' })).toHaveLength(2);
    screen.getAllByRole('button', { name: 'Choose People' })[0].focus();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('button', { name: 'Hide People' })).toBeVisible();
    expect(updateExportConfig).not.toHaveBeenCalled();
    const added = screen.getAllByRole('textbox', { name: 'Display Value' })[1];
    await user.click(within(added.closest<HTMLElement>('[draggable]')!).getByRole('button', { name: 'Delete' }));
    // Enter in a text field still saves the draft.
    await user.type(screen.getByRole('textbox', { name: 'Display Value' }), '{Enter}');
    expect(updateExportConfig).toHaveBeenCalledOnce();
  });

  it('moves entries between leading columns and other rule kinds', async () => {
    const user = userEvent.setup();
    const roleColumn = {
      type: 'people display' as const, header: 'Role', peopleDisplay: [{ people: ['P1'], displayValue: 'Lead' }],
    };
    const shiftDisplayRule = { shiftTypes: ['D'], displayValue: 'D' };
    const exportData: ExportConfig = {
      columns: [{ type: 'person id', header: 'Name' }, roleColumn, { type: 'history' }, { type: 'dates' }],
      shiftDisplay: [shiftDisplayRule],
      formatting: [], extraRows: [],
    };
    renderExportLayoutPage(exportData);
    const editButtons = () => screen.getAllByRole('button', { name: 'Edit', exact: true });

    await user.click(editButtons()[0]);
    expect(screen.getAllByRole('combobox')[0]).toBeEnabled();
    expect(screen.getByRole('combobox', { name: 'Column Type' })).toBeEnabled();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    // A people display column becomes a shift display rule.
    await user.click(editButtons()[1]);
    await user.selectOptions(screen.getAllByRole('combobox')[0], 'shift display');
    await user.click(screen.getByRole('checkbox', { name: 'D' }));
    await user.type(screen.getByRole('textbox', { name: 'Display Value' }), 'X');
    await user.click(screen.getByRole('button', { name: 'Update' }));
    expect(updateExportConfig).toHaveBeenLastCalledWith({
      formatting: [], extraRows: [],
      columns: [{ type: 'person id', header: 'Name' }, { type: 'history' }, { type: 'dates' }],
      shiftDisplay: [shiftDisplayRule, { shiftTypes: ['D'], displayValue: 'X' }],
    });

    // A shift display rule becomes a leading column before Dates.
    const shiftDisplay = within(screen.getByRole('heading', { name: 'Shift Display Rules' }).parentElement!.parentElement!);
    await user.click(shiftDisplay.getByRole('button', { name: 'Edit', exact: true }));
    await user.selectOptions(screen.getAllByRole('combobox')[0], 'column');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Column Type' }), 'people display');
    await user.type(screen.getByRole('textbox', { name: 'Column Header' }), 'Team');
    await user.click(screen.getByRole('checkbox', { name: 'P1' }));
    await user.type(screen.getByRole('textbox', { name: 'Display Value' }), 'A');
    await user.click(screen.getByRole('button', { name: 'Update' }));
    expect(updateExportConfig).toHaveBeenLastCalledWith({
      formatting: [], extraRows: [],
      columns: [
        { type: 'person id', header: 'Name' },
        roleColumn,
        { type: 'history' },
        { type: 'people display', header: 'Team', peopleDisplay: [{ people: ['P1'], displayValue: 'A' }] },
        { type: 'dates' },
      ],
      shiftDisplay: [],
    });
  });

  it('resets each section from its header without a confirm box', async () => {
    const user = userEvent.setup();
    const confirmSpy = vi.spyOn(window, 'confirm');
    const exportData: ExportConfig = {
      columns: [{ type: 'person id', header: 'Name' }, { type: 'history' }, { type: 'dates' }],
      shiftDisplay: [{ shiftTypes: ['D'], displayValue: 'D' }],
      formatting: [], rows: [{ type: 'people' }],
    };
    renderExportLayoutPage(exportData);
    // Undo restores the replaced entries, so the buttons apply at once.
    for (const [section, defaults] of [
      ['Columns', { columns: [{ type: 'defaults' }] }],
      ['Shift Display Rules', { shiftDisplay: [{ type: 'defaults' }] }],
      ['Style Rules', { formatting: [{ type: 'defaults' }] }],
      ['Rows', { rows: [{ type: 'defaults' }] }],
    ] as const) {
      const header = within(screen.getByRole('heading', { name: section, exact: true }).parentElement!);
      await user.click(header.getByRole('button', { name: `Reset ${section}`, exact: true }));
      expect(updateExportConfig).toHaveBeenLastCalledWith({ ...exportData, ...defaults });
    }
    expect(confirmSpy).not.toHaveBeenCalled();
    confirmSpy.mockRestore();
  });

  it('switches the template and shows the Defaults entries that it generates', async () => {
    const user = userEvent.setup();
    const seniors = [{ id: 'Senior Nurses', members: ['P1'] }];
    const { unmount } = renderExportLayoutPage({}, [], seniors);
    await user.selectOptions(screen.getByRole('combobox', { name: 'Template' }), 'nurse-ward-compact');
    expect(updateExportConfig).toHaveBeenLastCalledWith(expect.objectContaining({ template: 'nurse-ward-compact' }));
    unmount();

    renderExportLayoutPage({ template: 'nurse-ward-compact' }, [], seniors);
    expect(screen.getByRole('combobox', { name: 'Template' })).toHaveValue('nurse-ward-compact');
    expect(screen.getByText(/Days off show O\./)).toBeVisible();
    const columns = within(screen.getByRole('heading', { name: 'Columns' }).parentElement!.parentElement!);
    await user.click(columns.getByRole('button', { name: /^Show Entries/ }));
    expect(columns.getByText('Senior')).toBeVisible();
    expect(columns.queryByRole('button', { name: 'Reset Columns' })).not.toBeInTheDocument();
    expect(columns.queryByRole('button', { name: 'Edit', exact: true })).not.toBeInTheDocument();
    await user.click(columns.getByRole('button', { name: 'Expand', exact: true }));
    expect(updateExportConfig.mock.lastCall![0].columns).toContainEqual(expect.objectContaining({
      type: 'people display', header: 'Role',
    }));

    await user.selectOptions(screen.getByRole('combobox', { name: 'Template' }), 'standard');
    expect(updateExportConfig.mock.lastCall![0]).not.toHaveProperty('template');
  });

  it('previews and expands the compact Rows without optimization results', async () => {
    const user = userEvent.setup();
    renderExportLayoutPage({ template: 'nurse-ward-compact' });
    const section = within(screen.getByRole('heading', { name: 'Rows', exact: true }).parentElement!.parentElement!);
    await user.click(section.getByRole('button', { name: 'Show Entries (8)' }));
    const previews = section.getAllByRole('listitem');
    expect(previews[0]).toHaveTextContent('Header');
    expect(previews[1]).toHaveTextContent('Freeze Rows');
    expect(previews[2]).toHaveTextContent('People');
    expect(previews[4]).toHaveTextContent('Default Counts');
    expect(previews[5]).toHaveTextContent('Alert Total');
    expect(previews[7]).toHaveTextContent('Legends');
    await user.click(section.getByRole('button', { name: 'Expand', exact: true }));
    expect(updateExportConfig.mock.lastCall![0].rows).toEqual([
      { type: 'header' }, { type: 'freeze' }, { type: 'people' }, { type: 'empty' }, { type: 'default counts' },
      { type: 'alert total' }, { type: 'empty' }, { type: 'legends' },
    ]);
  });

  it('adds every column and row type from the rule form at its position', async () => {
    const user = userEvent.setup();
    const rows = [{ type: 'header' }, { type: 'people' }] as const;
    renderExportLayoutPage({ columns: [{ type: 'person id' }, { type: 'dates' }], rows: [...rows] });
    const description = () => screen.queryByPlaceholderText('Optional note for this export rule');
    for (const label of ['Add Empty Column', 'Add Empty Row', 'Add Freeze Rows', 'Add Count Column', 'Add Count Row']) {
      expect(screen.queryByRole('button', { name: label })).not.toBeInTheDocument();
    }

    await user.click(screen.getByRole('button', { name: 'Add Column' }));
    const columnType = screen.getByRole('combobox', { name: 'Column Type' });
    expect(columnType).toHaveValue('count');
    expect(within(columnType).getAllByRole('option').map(option => option.textContent)).toEqual([
      'Person ID', 'People Display', 'History', 'Count', 'Empty', 'Freeze',
    ]);
    expect(screen.getByPlaceholderText('OFF (Weekend)')).toBeVisible();
    await user.selectOptions(columnType, 'freeze');
    expect(description()).not.toBeInTheDocument();
    await user.selectOptions(columnType, 'empty');
    expect(screen.queryByRole('textbox', { name: 'Column Header' })).not.toBeInTheDocument();
    expect(description()).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add', exact: true }));
    // Like counts, Empty columns go to the end.
    expect(updateExportConfig.mock.lastCall![0].columns).toEqual([{ type: 'person id' }, { type: 'dates' }, { type: 'empty' }]);

    await user.click(screen.getByRole('button', { name: 'Add Row' }));
    const rowType = screen.getByRole('combobox', { name: 'Row Type' });
    expect(rowType).toHaveValue('count');
    expect(within(rowType).getAllByRole('option').map(option => option.textContent)).toEqual([
      'Count', 'Optimization Results', 'Alert Total', 'Legends', 'Empty', 'Freeze',
    ]);
    expect(screen.getByPlaceholderText('Day Count')).toBeVisible();
    expect(description()).toBeVisible();
    await user.selectOptions(rowType, 'empty');
    expect(description()).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add', exact: true }));
    expect(updateExportConfig.mock.lastCall![0].rows).toEqual([...rows, { type: 'empty' }]);

    await user.click(screen.getByRole('button', { name: 'Add Row' }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Row Type' }), 'freeze');
    expect(screen.getByText('Rows above this entry stay visible while you scroll. A layout has at most one freeze entry.')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Add', exact: true }));
    expect(updateExportConfig.mock.lastCall![0].rows).toEqual([rows[0], { type: 'freeze' }, rows[1]]);

    await user.click(screen.getByRole('button', { name: 'Add Row' }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Row Type' }), 'legends');
    await user.click(screen.getByRole('button', { name: 'Add', exact: true }));
    expect(updateExportConfig.mock.lastCall![0].rows).toEqual([...rows, { type: 'legends' }]);

    await user.click(screen.getByRole('button', { name: 'Add Row' }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Row Type' }), 'alert total');
    await user.click(screen.getByRole('button', { name: 'Add', exact: true }));
    expect(updateExportConfig.mock.lastCall![0].rows).toEqual([...rows, { type: 'alert total' }]);
  });

  it('adds a Freeze column without a description', async () => {
    const user = userEvent.setup();
    renderExportLayoutPage({ columns: [{ type: 'person id' }, { type: 'dates' }] });
    await user.click(screen.getByRole('button', { name: 'Add Column' }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Column Type' }), 'freeze');
    expect(screen.queryByPlaceholderText('Optional note for this export rule')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add', exact: true }));
    expect(updateExportConfig.mock.lastCall![0].columns).toEqual([{ type: 'person id' }, { type: 'freeze' }, { type: 'dates' }]);
  });

  it('does not offer a second Freeze column beside a Defaults entry that generates one', async () => {
    const user = userEvent.setup();
    renderExportLayoutPage({ columns: [{ type: 'defaults' }] });
    await user.click(screen.getByRole('button', { name: 'Add Column' }));
    expect(within(screen.getByRole('combobox', { name: 'Column Type' })).getAllByRole('option').map(option => option.textContent))
      .toEqual(['Person ID', 'People Display', 'History', 'Count', 'Empty']);
  });

  it('offers only Count and Empty rows beside Defaults and changes an edited count row in place', async () => {
    const user = userEvent.setup();
    const count = { type: 'count' as const, header: 'Day Count', countDisplayValues: ['D'], countPeople: ['ALL'] };
    renderExportLayoutPage({ rows: [{ type: 'defaults' }, count, { type: 'empty' }] });
    const section = within(screen.getByRole('heading', { name: 'Rows' }).parentElement!.parentElement!);
    await user.click(section.getByRole('button', { name: 'Edit', exact: true }));
    expect(screen.getAllByRole('combobox')[0]).toHaveValue('row');
    const rowType = screen.getByRole('combobox', { name: 'Row Type' });
    expect(rowType).toHaveValue('count');
    expect(within(rowType).getAllByRole('option').map(option => option.textContent)).toEqual(['Count', 'Empty']);
    await user.selectOptions(rowType, 'empty');
    await user.click(screen.getByRole('button', { name: 'Update' }));
    expect(updateExportConfig.mock.lastCall![0].rows).toEqual([{ type: 'defaults' }, { type: 'empty' }, { type: 'empty' }]);
  });

  describe('count rows that match a People Display column', () => {
    const role = {
      type: 'people display' as const, header: 'Role',
      peopleDisplay: [{ people: ['ALL'], displayValue: 'Nurse' }, { people: ['P1'], displayValue: 'Senior' }],
    };
    const senior = {
      type: 'count' as const, header: 'Senior D', countDisplayValues: ['D'], countPeople: ['P1'],
      countColumnValues: { header: 'Role', values: ['Senior'] },
    };
    const layout = (rows: ExportConfig['rows']): ExportConfig => ({
      columns: [{ type: 'person id' }, role, { type: 'dates' }], rows,
    });

    it('adds a count row that matches the values of a column', async () => {
      const user = userEvent.setup();
      renderExportLayoutPage(layout([{ type: 'header' }, { type: 'people' }]));
      await user.click(screen.getByRole('button', { name: 'Add Row' }));
      await user.type(screen.getByPlaceholderText('Day Count'), 'Senior D');
      await user.click(within(screen.getByRole('group', { name: 'Available display values' })).getByRole('button', { name: 'D' }));
      await user.click(screen.getByRole('checkbox', { name: 'P1' }));
      await user.selectOptions(screen.getByRole('combobox', { name: 'Match Column' }), 'Role');
      await user.click(screen.getByRole('button', { name: 'Add', exact: true }));
      expect(screen.getByText('Enter at least one value to match.')).toBeVisible();
      await user.click(within(screen.getByRole('group', { name: 'Available column values' })).getByRole('button', { name: 'Senior' }));
      await user.click(screen.getByRole('button', { name: 'Add', exact: true }));
      expect(updateExportConfig.mock.lastCall![0].rows).toEqual([{ type: 'header' }, { type: 'people' }, senior]);
    });

    it.each(['clear the header', 'change the column type'])('keeps the draft open when trying to %s of a matched column', async (change) => {
      const user = userEvent.setup();
      renderExportLayoutPage(layout([{ type: 'header' }, { type: 'people' }, senior]));
      const columns = within(screen.getByRole('heading', { name: 'Columns' }).parentElement!.parentElement!);
      await user.click(within(columns.getByText('Senior').closest<HTMLElement>('[draggable]')!).getByRole('button', { name: 'Edit' }));
      if (change === 'clear the header') {
        await user.clear(screen.getByRole('textbox', { name: 'Column Header' }));
      } else {
        await user.selectOptions(screen.getByRole('combobox', { name: 'Column Type' }), 'person id');
      }
      await user.click(screen.getByRole('button', { name: 'Update' }));
      expect(updateExportConfig).not.toHaveBeenCalled();
      expect(screen.getByRole('heading', { name: 'Edit Export Rule' })).toBeVisible();
      expect(screen.getByRole('alert')).toHaveTextContent('This change would prevent Senior D from exporting.');
    });

    it.each(['Delete', 'Reset Columns'])('keeps a matched column when using %s', async (action) => {
      const user = userEvent.setup();
      renderExportLayoutPage(layout([{ type: 'header' }, { type: 'people' }, senior]));
      const columns = within(screen.getByRole('heading', { name: 'Columns' }).parentElement!.parentElement!);
      const controls = action === 'Delete' ? within(columns.getByText('Senior').closest<HTMLElement>('[draggable]')!) : columns;
      await user.click(controls.getByRole('button', { name: action, exact: true }));
      expect(updateExportConfig).not.toHaveBeenCalled();
      expect(screen.getByRole('alert')).toHaveTextContent('No People Display column has the header Role.');
    });

    it('keeps the current template when switching would remove a matched column', async () => {
      const user = userEvent.setup();
      renderExportLayoutPage({ template: 'nurse-ward-compact', rows: [{ type: 'defaults' }, senior] },
        [], [{ id: 'Senior Nurses', members: ['P1'] }]);
      const template = screen.getByRole('combobox', { name: 'Template' });
      await user.selectOptions(template, 'standard');
      expect(template).toHaveValue('nurse-ward-compact');
      expect(updateExportConfig).not.toHaveBeenCalled();
      expect(screen.getByRole('alert')).toHaveTextContent('No People Display column has the header Role.');
    });

    it('gives the copy of a matched column a unique header', async () => {
      const user = userEvent.setup();
      const rows = [{ type: 'defaults' } as const, senior];
      renderExportLayoutPage({ columns: [{ type: 'dates' }, role, { ...role, header: 'Role copy', peopleDisplay: [] }], rows });
      const original = within(screen.getByText('Senior', { exact: true }).closest<HTMLElement>('[draggable]')!);
      await user.click(original.getByRole('button', { name: 'Duplicate' }));
      const saved = updateExportConfig.mock.lastCall![0];
      expect(saved.columns[2]).toEqual({ ...role, header: 'Role copy 2', description: 'Copy' });
      expect(saved.rows).toEqual(rows);
    });

    it('keeps the draft open when a rename would make a count match ambiguous', async () => {
      const user = userEvent.setup();
      renderExportLayoutPage({
        columns: [{ type: 'dates' }, role, { ...role, header: 'Grade', description: 'Second People Display column' }],
        rows: [{ type: 'defaults' }, senior],
      });
      const second = within(screen.getByText('Second People Display column').closest<HTMLElement>('[draggable]')!);
      await user.click(second.getByRole('button', { name: 'Edit' }));
      const header = screen.getByRole('textbox', { name: 'Column Header' });
      await user.clear(header);
      await user.type(header, 'Role');
      await user.click(screen.getByRole('button', { name: 'Update' }));
      expect(updateExportConfig).not.toHaveBeenCalled();
      expect(screen.getByRole('heading', { name: 'Edit Export Rule' })).toBeVisible();
      expect(screen.getByRole('alert')).toHaveTextContent('2 People Display columns have the header Role.');
    });

    it('renames the matched header with its column and warns when no column has it', async () => {
      const user = userEvent.setup();
      const { unmount } = renderExportLayoutPage(layout([{ type: 'header' }, { type: 'people' }, senior]));
      const rows = within(screen.getByRole('heading', { name: 'Rows' }).parentElement!.parentElement!);
      expect(rows.getByText('Role shows Senior')).toBeVisible();
      expect(screen.queryByText(/cannot export/)).not.toBeInTheDocument();
      const columns = within(screen.getByRole('heading', { name: 'Columns' }).parentElement!.parentElement!);
      await user.click(within(columns.getByText('Senior').closest<HTMLElement>('[draggable]')!).getByRole('button', { name: 'Edit' }));
      const header = screen.getByRole('textbox', { name: 'Column Header' });
      await user.clear(header);
      await user.type(header, 'Grade');
      await user.click(screen.getByRole('button', { name: 'Update' }));
      const saved = updateExportConfig.mock.lastCall![0];
      expect(saved.columns[1]).toEqual({ ...role, header: 'Grade' });
      expect(saved.rows[2]).toEqual({ ...senior, countColumnValues: { header: 'Grade', values: ['Senior'] } });
      unmount();

      renderExportLayoutPage({ ...layout([{ type: 'header' }, { type: 'people' }, senior]), columns: [{ type: 'dates' }] });
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Senior D cannot export. No People Display column has the header Role.',
      );
    });

    it('adds Senior rows to the compact Default Counts from the Role column', async () => {
      const user = userEvent.setup();
      renderExportLayoutPage(
        { template: 'nurse-ward-compact', rows: [{ type: 'header' }, { type: 'people' }, { type: 'default counts' }] },
        [], [{ id: 'Senior Nurses', members: ['P1'], description: '' }],
      );
      const rows = within(screen.getByRole('heading', { name: 'Rows' }).parentElement!.parentElement!);
      await user.click(rows.getByRole('button', { name: 'Expand' }));
      const expanded = updateExportConfig.mock.lastCall![0].rows;
      expect(expanded.map((row: { type: string; header?: string }) => row.header ?? row.type)).toEqual([
        'header', 'people', 'D Count', 'N Count', 'empty', 'Senior D', 'Senior N',
      ]);
      expect(expanded[5]).toEqual({
        type: 'count', header: 'Senior D', description: 'Counts Senior.', countDisplayValues: ['D'], countPeople: ['ALL'],
        countColumnValues: { header: 'Role', values: ['Senior'] },
      });
    });
  });

  it('moves the People block and expands Row Default Counts in place', async () => {
    const user = userEvent.setup();
    renderExportLayoutPage({ rows: [{ type: 'header' }, { type: 'people' }, { type: 'default counts' }, { type: 'legends' }] });
    const section = within(screen.getByRole('heading', { name: 'Rows' }).parentElement!.parentElement!);
    const people = within(section.getByText('People', { exact: true }).closest<HTMLElement>('[draggable]')!);
    expect(people.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
    await user.click(section.getByRole('button', { name: 'Move Rows item 2 down' }));
    expect(updateExportConfig.mock.lastCall![0].rows).toEqual([
      { type: 'header' }, { type: 'default counts' }, { type: 'people' }, { type: 'legends' },
    ]);
    await user.click(section.getByRole('button', { name: 'Expand' }));
    expect(updateExportConfig.mock.lastCall![0].rows.map((row: { type: string }) => row.type)).toEqual([
      'header', 'people', 'count', 'count', 'count', 'legends',
    ]);
  });

  it('moves the required Dates block as one entry past a count column', async () => {
    const user = userEvent.setup();
    const count = { type: 'count' as const, header: 'Days', countDisplayValues: ['D'], countDates: ['ALL'] };
    renderExportLayoutPage({ columns: [{ type: 'dates' }, count] });
    const section = within(screen.getByRole('heading', { name: 'Columns' }).parentElement!.parentElement!);
    const dates = within(section.getByText('All dates stay together in one block.').closest<HTMLElement>('[draggable]')!);
    expect(dates.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
    expect(dates.queryByRole('button', { name: 'Duplicate' })).not.toBeInTheDocument();
    await user.click(section.getByRole('button', { name: 'Move Columns item 1 down' }));
    expect(updateExportConfig.mock.lastCall![0].columns).toEqual([count, { type: 'dates' }]);
  });

  it('edits weekday labels from the expanded Dates card without changing the other columns', async () => {
    const user = userEvent.setup();
    renderExportLayoutPage({ columns: expandedColumns });
    const dates = within(screen.getByText('All dates stay together in one block.').closest<HTMLElement>('[draggable]')!);
    await user.click(dates.getByRole('button', { name: 'Edit', exact: true }));
    expect(screen.getByRole('heading', { name: 'Edit Dates' })).toBeVisible();
    const labels = screen.getByRole('combobox', { name: 'Weekday labels' });
    expect(labels).toHaveDisplayValue('English (3 letters)');
    await user.selectOptions(labels, 'zh-TW');
    expect(labels).toHaveAccessibleDescription('一、二、三、四、五、六、日');
    await user.click(screen.getByRole('button', { name: 'Update', exact: true }));
    expect(updateExportConfig.mock.lastCall![0].columns).toEqual([
      { type: 'person id' }, { type: 'freeze' }, { type: 'history' },
      { type: 'dates', weekdayLabels: 'zh-TW' }, { type: 'empty' }, { type: 'default counts' },
    ]);
  });

  it('restores the English default at the existing position of a custom Dates block', async () => {
    const user = userEvent.setup();
    renderExportLayoutPage({ columns: [{ type: 'dates', weekdayLabels: 'zh-TW' }, { type: 'person id' }] });
    const dates = within(screen.getByText('All dates stay together in one block.').closest<HTMLElement>('[draggable]')!);
    await user.click(dates.getByRole('button', { name: 'Edit', exact: true }));
    const labels = screen.getByRole('combobox', { name: 'Weekday labels' });
    expect(labels).toHaveDisplayValue('繁體中文');
    await user.selectOptions(labels, 'en');
    await user.click(screen.getByRole('button', { name: 'Update', exact: true }));
    expect(updateExportConfig.mock.lastCall![0].columns).toEqual([{ type: 'dates' }, { type: 'person id' }]);
  });

  it('warns about digit-prefixed display values only when using compact history', async () => {
    const user = userEvent.setup();
    // History shows display values, so the warning lists the values that 3N and OFF show instead of their IDs.
    const shiftDisplay = [{ type: 'defaults' as const }, { shiftTypes: ['3N'], displayValue: 'N' }, { shiftTypes: ['OFF'], displayValue: '1' }];
    renderExportLayoutPage({ shiftDisplay, columns: [{ type: 'history' }, { type: 'dates' }] }, ['2D', '3N', 'D2']);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    const history = within(screen.getByText('History', { exact: true }).closest<HTMLElement>('[draggable]')!);
    await user.click(history.getByRole('button', { name: 'Edit', exact: true }));
    const format = screen.getByRole('combobox', { name: 'Display format' });
    expect(format).toHaveDisplayValue('One column per day');
    await user.selectOptions(format, 'compact');
    expect(format).toHaveAccessibleDescription(/2D1N1D/);
    const warning = screen.getByRole('alert');
    expect(warning).toHaveTextContent('Compact history may be ambiguous');
    expect(warning).toHaveTextContent('These display values start with a digit: 2D, 1.');
    expect(screen.getByRole('button', { name: 'Update', exact: true })).toBeEnabled();
    await user.selectOptions(format, 'comma-separated');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Update', exact: true }));
    expect(updateExportConfig.mock.lastCall![0].columns).toEqual([{ type: 'history', displayFormat: 'comma-separated' }, { type: 'dates' }]);
  });

  it('stops the compact history warning while the only compact History column is edited to another format', async () => {
    const user = userEvent.setup();
    renderExportLayoutPage({ columns: [{ type: 'history', displayFormat: 'compact' }, { type: 'dates' }] }, ['2D']);
    expect(screen.getByRole('alert')).toHaveTextContent('These display values start with a digit: 2D.');
    const history = within(screen.getByText('History', { exact: true }).closest<HTMLElement>('[draggable]')!);
    await user.click(history.getByRole('button', { name: 'Edit', exact: true }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Display format' }), 'per-day');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('deletes Default Counts without removing the other columns', async () => {
    const user = userEvent.setup();
    renderExportLayoutPage({ ...defaultExportConfig, columns: expandedColumns, extraColumns: undefined });
    const section = within(screen.getByRole('heading', { name: 'Columns' }).parentElement!.parentElement!);
    const card = within(section.getByRole('heading', { name: 'Default Counts' }).closest<HTMLElement>('[draggable]')!);
    await user.click(card.getByRole('button', { name: 'Delete', exact: true }));
    expect(updateExportConfig).toHaveBeenLastCalledWith({
      columns: expandedColumns.slice(0, -1),
      formatting: defaultExportConfig.formatting, rows: defaultExportConfig.rows,
    });
  });

  it('adds Default Counts without restoring absent Person ID or Freeze columns', async () => {
    const user = userEvent.setup();
    const columns = [{ type: 'history' }, { type: 'dates' }] satisfies ExportConfig['columns'];
    renderExportLayoutPage({ columns });
    await user.click(screen.getByRole('button', { name: 'Add Default Counts', exact: true }));
    expect(updateExportConfig.mock.lastCall![0].columns).toEqual([...columns, { type: 'default counts' }]);
  });

  it('offers Reset in empty sections alongside sections with a Defaults entry', async () => {
    const user = userEvent.setup();
    const exportData: ExportConfig = {
      formatting: [], extraColumns: [], shiftDisplay: [],
      extraRows: [{ type: 'defaults' }],
    };
    renderExportLayoutPage(exportData);
    const resetButtons = screen.getAllByRole('button', { name: /^Reset / });
    expect(resetButtons.map(button => button.getAttribute('aria-label'))).toEqual([
      'Reset Columns',
      'Reset Shift Display Rules',
      'Reset Style Rules',
    ]);
    expect(screen.queryByRole('heading', { name: 'Reset Data' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Add Defaults', exact: true })).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Add Default Counts', exact: true })).toBeVisible();
    for (const message of [
      'Without a matching rule, each shift shows its shift ID, and a day off shows OFF.',
      'Cells use the base workbook style when no style rule applies.',
      'All dates stay together in one block.',
    ]) {
      expect(screen.getByText(message)).toBeInTheDocument();
    }

    await user.click(resetButtons[2]);
    expect(updateExportConfig).toHaveBeenLastCalledWith({ ...exportData, formatting: [{ type: 'defaults' }] });
    await user.click(resetButtons[1]);
    expect(updateExportConfig).toHaveBeenLastCalledWith({ ...exportData, shiftDisplay: [{ type: 'defaults' }] });
  });

  it('shows the export rule form above the layout sections', async () => {
    const user = userEvent.setup();
    renderExportLayoutPage();
    await user.click(screen.getByRole('button', { name: 'Add Export Rule' }));
    const form = screen.getByRole('heading', { name: 'Add Export Rule' });
    const columns = screen.getByRole('heading', { name: 'Columns' });
    expect(form.compareDocumentPosition(columns) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('saves descriptions of shift display rules, leading columns and people display rules', async () => {
    const user = userEvent.setup();
    const shiftDisplayRule = { description: 'Working shifts', shiftTypes: ['WORK'], displayValue: 'W' };
    renderExportLayoutPage({
      formatting: [], extraRows: [],
      shiftDisplay: [shiftDisplayRule],
      columns: [
        { type: 'person id' },
        {
          description: 'Role of each person',
          type: 'people display',
          header: 'Role',
          peopleDisplay: [{ description: 'Fallback', people: ['P1'], displayValue: 'Nurse' }],
        },
        { type: 'dates' },
      ],
    });
    expect(screen.getByRole('heading', { name: 'Working shifts' })).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Role of each person' })).toBeVisible();
    expect(screen.getByText('· Fallback')).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Add Export Rule' }));
    await user.selectOptions(screen.getAllByRole('combobox')[0], 'shift display');
    await user.type(screen.getByPlaceholderText('Optional note for this export rule'), ' Day ');
    await user.click(screen.getByRole('checkbox', { name: 'D' }));
    await user.type(screen.getByRole('textbox', { name: 'Display Value' }), 'D');
    await user.click(screen.getByRole('button', { name: 'Add', exact: true }));
    expect(updateExportConfig).toHaveBeenLastCalledWith(expect.objectContaining({
      shiftDisplay: [shiftDisplayRule, { description: 'Day', shiftTypes: ['D'], displayValue: 'D' }],
    }));

    const role = within(screen.getByRole('heading', { name: 'Role of each person' }).closest<HTMLElement>('[draggable]')!);
    await user.click(role.getByRole('button', { name: 'Edit', exact: true }));
    const columnDescription = screen.getByPlaceholderText('Optional note for this export rule');
    expect(columnDescription).toHaveValue('Role of each person');
    await user.clear(columnDescription);
    await user.type(columnDescription, 'Team');
    const ruleDescription = screen.getByPlaceholderText('Optional note for this rule');
    await user.clear(ruleDescription);
    await user.type(ruleDescription, ' Default ');
    await user.click(screen.getByRole('button', { name: 'Update' }));
    expect(updateExportConfig).toHaveBeenLastCalledWith(expect.objectContaining({
      columns: [
        { type: 'person id' },
        {
          description: 'Team',
          type: 'people display',
          header: 'Role',
          peopleDisplay: [{ description: 'Default', people: ['P1'], displayValue: 'Nurse' }],
        },
        { type: 'dates' },
      ],
    }));
  });

  it('adds an entry from its section header with the Rule Kind selected and returns to the section', async () => {
    const user = userEvent.setup();
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    Object.defineProperty(window, 'scrollY', { value: 640, configurable: true });
    renderExportLayoutPage({ formatting: [], extraColumns: [], extraRows: [] });

    for (const [label, kind] of [
      ['Add Column', 'column'],
      ['Add Row', 'row'],
      ['Add Shift Display', 'shift display'],
      ['Add Style', 'style'],
    ] as const) {
      await user.click(screen.getByRole('button', { name: label }));
      expect(screen.getByRole('heading', { name: 'Add Export Rule' })).toBeVisible();
      expect(screen.getAllByRole('combobox')[0]).toHaveValue(kind);
      await user.click(screen.getByRole('button', { name: 'Cancel' }));
      await waitFor(() => expect(scrollTo).toHaveBeenLastCalledWith({ top: 640, behavior: 'instant' }));
    }

    await user.click(screen.getByRole('button', { name: 'Add Shift Display' }));
    await user.click(screen.getByRole('checkbox', { name: 'D' }));
    await user.type(screen.getByRole('textbox', { name: 'Display Value' }), 'X');
    await user.click(screen.getByRole('button', { name: 'Add', exact: true }));
    // The Defaults marker stays in place when the first rule is added.
    expect(updateExportConfig).toHaveBeenLastCalledWith({
      formatting: [], extraColumns: [], extraRows: [],
      shiftDisplay: [{ type: 'defaults' }, { shiftTypes: ['D'], displayValue: 'X' }],
    });
    await waitFor(() => expect(scrollTo).toHaveBeenLastCalledWith({ top: 640, behavior: 'instant' }));
    Object.defineProperty(window, 'scrollY', { value: 0, configurable: true });
    scrollTo.mockRestore();
  });

  it('orders export rule fields from description to selection to the mapped value', async () => {
    const user = userEvent.setup();
    renderExportLayoutPage();
    const inOrder = (...elements: Element[]) => elements.slice(1).every((element, index) =>
      Boolean(elements[index].compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING));

    await user.click(screen.getByRole('button', { name: 'Add Export Rule' }));
    await user.click(screen.getByRole('button', { name: 'Add Condition' }));
    expect(inOrder(
      screen.getByPlaceholderText('Optional note for this export rule'),
      screen.getByText('People *'),
      screen.getByRole('heading', { name: 'When' }),
      screen.getByText('Background Color'),
      screen.getByText('Later rules override earlier rules.'),
    )).toBe(true);

    await user.selectOptions(screen.getAllByRole('combobox')[0], 'shift display');
    expect(inOrder(
      screen.getByPlaceholderText('Optional note for this export rule'),
      screen.getByText('Shift Types *'),
      screen.getByRole('textbox', { name: 'Display Value' }),
    )).toBe(true);
  });

  it('adds a shift display rule for a group and preserves the display text', async () => {
    const user = userEvent.setup();
    renderExportLayoutPage();
    await user.click(screen.getByRole('button', { name: 'Add Export Rule' }));
    await user.selectOptions(screen.getAllByRole('combobox')[0], 'shift display');
    await user.click(screen.getByRole('checkbox', { name: 'WORK' }));
    const displayValue = screen.getByRole('textbox', { name: 'Display Value' });
    // Spaces look like a blank cell but are not empty.
    await user.type(displayValue, '  ');
    await user.click(screen.getByRole('button', { name: 'Add', exact: true }));
    expect(screen.getByText('Enter a single-line display value, or leave it empty for a blank cell.')).toBeVisible();
    await user.clear(displayValue);
    await user.type(displayValue, '01');
    await user.click(screen.getByRole('button', { name: 'Add', exact: true }));
    expect(updateExportConfig).toHaveBeenCalledWith({
      formatting: [], extraColumns: [], extraRows: [],
      shiftDisplay: [{ type: 'defaults' }, { shiftTypes: ['WORK'], displayValue: '01' }],
    });
  });

  it('saves an empty display value and warns about blank working shifts', async () => {
    const user = userEvent.setup();
    const { unmount } = renderExportLayoutPage();
    expect(screen.queryByText('Shift display warnings')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add Shift Display' }));
    await user.click(screen.getByRole('checkbox', { name: 'D' }));
    await user.click(screen.getByRole('button', { name: 'Add', exact: true }));
    expect(updateExportConfig).toHaveBeenLastCalledWith(expect.objectContaining({
      shiftDisplay: [{ type: 'defaults' }, { shiftTypes: ['D'], displayValue: '' }],
    }));
    unmount();

    // A later rule overrides an earlier one, so only N stays blank.
    renderExportLayoutPage({
      formatting: [], extraColumns: [], extraRows: [],
      shiftDisplay: [{ shiftTypes: ['WORK'], displayValue: '' }, { shiftTypes: ['D'], displayValue: 'Day' }],
    });
    const warning = within(screen.getByText('Shift display warnings').parentElement!);
    expect(warning.getByRole('listitem')).toHaveTextContent('N');
    expect(screen.getByText('Blank cell')).toBeVisible();
  });

  it('duplicates an export rule under the original with a copied description', async () => {
    const user = userEvent.setup();
    renderExportLayoutPage({
      formatting: [],
      extraColumns: [{
        type: 'count',
        header: 'Existing Score',
        countShiftTypes: ['D'],
        countDates: ['2026-01-01'],
      }],
      extraRows: [],
    });

    const count = within(screen.getByText('Existing Score').closest<HTMLElement>('[draggable]')!);
    await user.click(count.getByRole('button', { name: 'Duplicate' }));

    expect(updateExportConfig.mock.lastCall![0].columns.slice(-2)).toEqual([
      expect.objectContaining({ header: 'Existing Score' }),
      expect.objectContaining({ header: 'Existing Score', description: 'Copy' }),
    ]);
  });

  it('translates request shape labels while preserving draft selection and saved identifiers', async () => {
    const user = userEvent.setup();
    renderExportLayoutPage({
      formatting: [{
        type: 'cell', people: ['P1'], dates: ['2026-01-01'], shiftTypes: ['D'],
        backgroundColor: '#ffffff',
        when: [{ type: 'shiftRequest', requestShape: ['person-item-to-date-item'] }],
      }],
    });
    const style = within(screen.getByRole('heading', { name: 'Style Rules' }).parentElement!.parentElement!);
    await user.click(style.getByRole('button', { name: 'Edit' }));
    await user.click(screen.getByRole('button', { name: 'Choose Request Shape' }));
    expect(screen.getByRole('checkbox', { name: 'Person item to date item' })).toBeChecked();
    localStorage.setItem(LOCALE_STORAGE_KEY, 'zh-TW');
    fireEvent(window, new StorageEvent('storage', { key: LOCALE_STORAGE_KEY }));
    expect(screen.getByRole('checkbox', { name: '個別人員對個別日期' })).toBeChecked();
    await user.click(screen.getByRole('button', { name: '更新', exact: true }));
    expect(updateExportConfig).toHaveBeenCalledWith(expect.objectContaining({
      formatting: [
        expect.objectContaining({ when: [{ type: 'shiftRequest', requestShape: ['person-item-to-date-item'] }] }),
      ],
    }));
    localStorage.removeItem(LOCALE_STORAGE_KEY);
  });

  it('selects the labels that shift requests use in a style rule', async () => {
    const user = userEvent.setup();
    const request = { type: 'shift request', person: ['P1'], date: ['2026-01-01'], shiftType: ['D'], weight: 1 } as const;
    renderExportLayoutPage({
      formatting: [{
        type: 'cell', people: ['P1'], dates: ['2026-01-01'], shiftTypes: ['D'], bold: true,
        when: [{ type: 'shiftRequest', labels: ['vacation', 'typo'] }],
      }],
    }, [], [], [{ ...request, labels: ['vacation'] }, { ...request, labels: ['primary shift'] }]);
    const style = within(screen.getByRole('heading', { name: 'Style Rules' }).parentElement!.parentElement!);
    expect(style.getByText('vacation, typo')).toBeInTheDocument();
    expect(style.getByText('No shift request has typo.')).toBeInTheDocument();
    await user.click(style.getByRole('button', { name: 'Edit' }));
    await user.click(screen.getByRole('button', { name: 'Choose Labels' }));
    expect(screen.getByRole('checkbox', { name: 'vacation' })).toBeChecked();
    await user.click(screen.getByRole('checkbox', { name: 'vacation' }));
    await user.click(screen.getByRole('checkbox', { name: 'typo' }));
    await user.click(screen.getByRole('checkbox', { name: 'primary shift' }));
    await user.click(screen.getByRole('button', { name: 'Update', exact: true }));
    expect(updateExportConfig).toHaveBeenCalledWith(expect.objectContaining({
      formatting: [expect.objectContaining({ when: [{ type: 'shiftRequest', labels: ['primary shift'] }] })],
    }));
  });

  it('keeps the border field and hides the pattern field when a request rule has no status', async () => {
    const user = userEvent.setup();
    renderExportLayoutPage({
      formatting: [{
        type: 'cell', people: ['P1'], dates: ['2026-01-01'], shiftTypes: ['D'], fontColor: '#c00000',
        when: [{ type: 'shiftRequest', status: 'unmet' }],
      }],
    });
    const style = within(screen.getByRole('heading', { name: 'Style Rules' }).parentElement!.parentElement!);
    await user.click(style.getByRole('button', { name: 'Edit' }));
    await user.type(screen.getByTitle('Enter border color in hex'), '#DC2626');
    await user.type(screen.getByTitle('Enter pattern color in hex'), '#FFFFFF');
    await user.click(screen.getByRole('button', { name: 'Update', exact: true }));
    expect(updateExportConfig).toHaveBeenLastCalledWith(expect.objectContaining({
      formatting: [expect.objectContaining({
        borderColor: '#dc2626', patternColor: '#ffffff', when: [{ type: 'shiftRequest', status: 'unmet' }],
      })],
    }));

    await user.click(style.getByRole('button', { name: 'Edit' }));
    await user.selectOptions(screen.getByLabelText('Status'), '');
    expect(screen.getByTitle('Enter border color in hex')).toBeVisible();
    expect(screen.queryByTitle('Enter pattern color in hex')).not.toBeInTheDocument();
  });

  it('dismisses the edited export draft before duplicating export entries', async () => {
    const user = userEvent.setup();
    renderExportLayoutPage({
      formatting: [{
        description: 'Weekend style',
        type: 'cell',
        people: ['P1'],
        dates: ['2026-01-01'],
        shiftTypes: ['D'],
        backgroundColor: '#ffffff',
      }],
      extraColumns: [{
        type: 'count',
        header: 'Existing Score',
        countShiftTypes: ['D'],
        countDates: ['2026-01-01'],
      }],
      extraRows: [{
        type: 'count',
        header: 'Existing Total',
        countShiftTypes: ['D'],
        countPeople: ['P1'],
      }],
    });

    const style = within(screen.getByRole('heading', { name: 'Weekend style' }).closest<HTMLElement>('[draggable]')!);
    await user.click(style.getByRole('button', { name: 'Edit' }));
    for (const duplicateButton of screen.getAllByRole('button', { name: 'Duplicate' })) {
      await user.click(duplicateButton);
    }

    expect(screen.queryByRole('button', { name: 'Update' })).not.toBeInTheDocument();
    expect(duplicateExportFormatting).toHaveBeenCalledWith(0);
    expect(updateExportConfig.mock.calls.some(([config]) =>
      config.columns?.at(-1)?.description === 'Copy')).toBe(true);
    expect(updateExportConfig.mock.calls.some(([config]) =>
      config.rows?.some((row: { description?: string }) => row.description === 'Copy'))).toBe(true);
  });

  it('duplicates a People Display column and a Shift Display rule', async () => {
    const user = userEvent.setup();
    renderExportLayoutPage({
      columns: [
        { type: 'person id' },
        { type: 'people display', header: 'Role', peopleDisplay: [{ people: ['P1'], displayValue: 'Lead' }] },
        { type: 'freeze' },
        { type: 'history' },
        { type: 'dates' },
      ],
      shiftDisplay: [{ shiftTypes: ['D'], displayValue: 'D' }],
      formatting: [], extraRows: [],
    });
    const section = (title: string) => within(screen.getByRole('heading', { name: title }).parentElement!.parentElement!);

    await user.click(section('Columns').getByRole('button', { name: 'Duplicate' }));
    expect(updateExportConfig.mock.lastCall![0].columns.slice(1, 3)).toEqual([
      expect.objectContaining({ type: 'people display', header: 'Role' }),
      expect.objectContaining({ type: 'people display', header: 'Role', description: 'Copy' }),
    ]);
    await user.click(section('Shift Display Rules').getByRole('button', { name: 'Duplicate' }));
    expect(duplicateExportShiftDisplayRule).toHaveBeenCalledWith(0);
  });

  it('dismisses an added export draft before duplicating export entries', async () => {
    const user = userEvent.setup();
    renderExportLayoutPage({
      formatting: [{
        description: 'Weekend style',
        type: 'cell',
        people: ['P1'],
        dates: ['2026-01-01'],
        shiftTypes: ['D'],
        backgroundColor: '#ffffff',
      }],
      extraColumns: [],
      extraRows: [],
    });

    await user.click(screen.getByRole('button', { name: 'Add Export Rule' }));
    await user.type(screen.getByPlaceholderText('Optional note for this export rule'), 'Unsaved rule');
    const style = within(screen.getByRole('heading', { name: 'Style Rules' }).parentElement!.parentElement!);
    await user.click(style.getByRole('button', { name: 'Duplicate' }));

    expect(screen.queryByRole('button', { name: 'Add', exact: true })).not.toBeInTheDocument();
    expect(screen.queryByDisplayValue('Unsaved rule')).not.toBeInTheDocument();
    expect(duplicateExportFormatting).toHaveBeenCalledWith(0);
  });

  it('dismisses an added export draft before deleting an export entry', async () => {
    const user = userEvent.setup();
    renderExportLayoutPage({
      formatting: [{
        description: 'Weekend style',
        type: 'cell',
        people: ['P1'],
        dates: ['2026-01-01'],
        shiftTypes: ['D'],
        backgroundColor: '#ffffff',
      }],
      extraColumns: [],
      extraRows: [],
    });

    await user.click(screen.getByRole('button', { name: 'Add Export Rule' }));
    await user.type(screen.getByPlaceholderText('Optional note for this export rule'), 'Unsaved rule');
    const styleRules = within(screen.getByRole('heading', { name: 'Style Rules' }).parentElement!.parentElement!);
    await user.click(styleRules.getByRole('button', { name: 'Delete' }));

    expect(screen.queryByRole('button', { name: 'Add', exact: true })).not.toBeInTheDocument();
    expect(screen.queryByDisplayValue('Unsaved rule')).not.toBeInTheDocument();
    expect(updateExportFormatting).toHaveBeenCalledWith([]);
  });


  it.each(['Delete', 'Reset Rows'])('keeps the open draft when %s would remove a count used by a style', async action => {
    const user = userEvent.setup();
    renderExportLayoutPage({
      rows: [
        { type: 'header' }, { type: 'people' },
        { type: 'count', header: 'Ward D', countPeople: ['ALL'], countDisplayValues: ['D'] },
      ],
      formatting: [{
        type: 'row', matchHeader: 'Ward D', alert: true,
        when: [{ type: 'shiftTypeRequirement', labels: ['ward day staffing'], compareTo: 'preferred', compare: 'below' }],
      }],
    });
    await user.click(screen.getByRole('button', { name: 'Add Export Rule' }));
    await user.type(screen.getByPlaceholderText('Optional note for this export rule'), 'Unsaved rule');
    const rows = within(screen.getByRole('heading', { name: 'Rows' }).parentElement!.parentElement!);
    await user.click(rows.getByRole('button', { name: action }));

    expect(screen.getByDisplayValue('Unsaved rule')).toBeVisible();
    expect(screen.getByText('Update the style that matches Ward D before changing that count.')).toBeVisible();
    expect(updateExportConfig).not.toHaveBeenCalled();
  });

  it.each([
    {
      kind: 'row', section: 'Rows', placeholder: 'Day Count',
      layout: { extraRows: [{ type: 'count', header: 'Ward D', countPeople: ['P1'], countDisplayValues: ['D'] }] },
      when: [{ type: 'shiftTypeRequirement', labels: ['ward day staffing'], compareTo: 'preferred', compare: 'below' }],
    },
    {
      kind: 'column', section: 'Columns', placeholder: 'OFF (Weekend)',
      layout: { extraColumns: [{ type: 'count', header: 'Ward D', countDates: ['2026-01-01'], countDisplayValues: ['D'] }] },
      when: [{ type: 'shiftCount', labels: ['coverage'], compare: 'below' }],
    },
  ] as const)('renames the style that matches a renamed count $kind', async ({ kind, section, placeholder, layout, when }) => {
    const user = userEvent.setup();
    renderExportLayoutPage({ ...layout, formatting: [{ type: kind, matchHeader: 'Ward D', alert: true, when }] } as ExportConfig);
    const entries = within(screen.getByRole('heading', { name: section }).parentElement!.parentElement!);
    await user.click(entries.getAllByRole('button', { name: 'Edit' }).at(-1)!);
    await user.clear(screen.getByPlaceholderText(placeholder));
    await user.type(screen.getByPlaceholderText(placeholder), 'Ward day');
    await user.click(screen.getByRole('button', { name: 'Update', exact: true }));

    expect(screen.queryByText(/before changing that count/)).not.toBeInTheDocument();
    expect(updateExportConfig).toHaveBeenLastCalledWith(expect.objectContaining({
      formatting: [{ type: kind, matchHeader: 'Ward day', alert: true, when }],
    }));
  });

  it('blocks renaming a styled count to the header of another count', async () => {
    const user = userEvent.setup();
    renderExportLayoutPage({
      extraRows: [
        { type: 'count', header: 'Ward D', countPeople: ['P1'], countDisplayValues: ['D'] },
        { type: 'count', header: 'Ward N', countPeople: ['P1'], countDisplayValues: ['N'] },
      ],
      formatting: [{
        type: 'row', matchHeader: 'Ward D', alert: true,
        when: [{ type: 'shiftTypeRequirement', labels: ['ward day staffing'], compareTo: 'preferred', compare: 'below' }],
      }],
    });
    const rows = within(screen.getByRole('heading', { name: 'Rows' }).parentElement!.parentElement!);
    await user.click(rows.getAllByRole('button', { name: 'Edit' }).at(-2)!);
    await user.clear(screen.getByPlaceholderText('Day Count'));
    await user.type(screen.getByPlaceholderText('Day Count'), 'Ward N');
    await user.click(screen.getByRole('button', { name: 'Update', exact: true }));

    expect(screen.getByText('Update the style that matches Ward D before changing that count.')).toBeVisible();
    expect(updateExportConfig).not.toHaveBeenCalled();
  });

  it('saves other layout edits while a style matches no count', async () => {
    const user = userEvent.setup();
    renderExportLayoutPage({
      rows: [{ type: 'header' }, { type: 'people' }, { type: 'count', header: 'Ward D', countPeople: ['ALL'], countDisplayValues: ['D'] }],
      // A rename can leave a style without its count. The warnings report it, and other edits stay possible.
      formatting: [{
        type: 'row', matchHeader: 'Old ward D', alert: true,
        when: [{ type: 'shiftTypeRequirement', labels: ['ward day staffing'], compareTo: 'preferred', compare: 'below' }],
      }],
    });
    const rows = within(screen.getByRole('heading', { name: 'Rows' }).parentElement!.parentElement!);
    await user.click(rows.getByRole('button', { name: 'Delete' }));

    expect(screen.queryByText(/before changing that count/)).not.toBeInTheDocument();
    expect(updateExportConfig).toHaveBeenCalledWith(expect.objectContaining({ rows: [{ type: 'header' }, { type: 'people' }] }));
  });

  it('shows the required header error under the header input with a red border', async () => {
    const user = userEvent.setup();
    renderExportLayoutPage();

    await user.click(screen.getByRole('button', { name: 'Add Export Rule' }));
    await user.selectOptions(screen.getAllByRole('combobox')[0], 'column');
    await user.type(screen.getByRole('textbox', { name: 'Display Values *' }), 'D');
    await user.click(screen.getByRole('checkbox', { name: '2026-01-01' }));
    await user.click(screen.getByRole('button', { name: 'Add', exact: true }));

    const headerInput = screen.getByPlaceholderText('OFF (Weekend)');
    const headerError = screen.getByText('Column header is required');
    expect(headerInput).toHaveClass('border-red-300');
    expect(
      headerInput.compareDocumentPosition(headerError) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();

    await user.type(headerInput, 'Score');

    expect(screen.queryByText('Column header is required')).not.toBeInTheDocument();
    expect(headerInput).not.toHaveClass('border-red-300');
  });

  it('shows the count dates error under the count dates list', async () => {
    const user = userEvent.setup();
    renderExportLayoutPage();

    await user.click(screen.getByRole('button', { name: 'Add Export Rule' }));
    await user.selectOptions(screen.getAllByRole('combobox')[0], 'column');
    await user.type(screen.getByPlaceholderText('OFF (Weekend)'), 'Score');
    await user.type(screen.getByRole('textbox', { name: 'Display Values *' }), 'D');
    await user.click(screen.getByRole('button', { name: 'Add', exact: true }));

    const countDatesLabel = screen.getByText('Count Dates *');
    const countDatesError = screen.getByText('Select at least one date target to count over');
    expect(
      countDatesLabel.compareDocumentPosition(countDatesError) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
  });

  it('shows color errors under the corresponding color field with a red border', async () => {
    const user = userEvent.setup();
    renderExportLayoutPage();

    await startExtraColumn(user);
    const rightBorderInput = screen.getByTitle('Enter right border color in hex');
    await user.type(rightBorderInput, 'red');
    await user.click(screen.getByRole('button', { name: 'Add', exact: true }));

    expect(screen.getByText('Right Border Color must be a valid hex color in #RRGGBB format')).toBeInTheDocument();
    expect(rightBorderInput).toHaveClass('border-red-300');
  });

  it('shows all extra column validation errors from one save attempt', async () => {
    const user = userEvent.setup();
    renderExportLayoutPage();

    await user.click(screen.getByRole('button', { name: 'Add Export Rule' }));
    await user.selectOptions(screen.getAllByRole('combobox')[0], 'column');
    await user.type(screen.getByTitle('Enter right border color in hex'), 'red');
    await user.type(screen.getByRole('textbox', { name: 'Display Values *' }), 'D');
    await user.click(screen.getByRole('button', { name: 'Add', exact: true }));

    expect(screen.getByText('Column header is required')).toBeInTheDocument();
    expect(screen.getByText('Right Border Color must be a valid hex color in #RRGGBB format')).toBeInTheDocument();
    expect(screen.getByText('Select at least one date target to count over')).toBeInTheDocument();
    expect(updateExportConfig).not.toHaveBeenCalled();
  });

  it('shows all style validation errors and places the style field error after styles', async () => {
    const user = userEvent.setup();
    renderExportLayoutPage();

    await user.click(screen.getByRole('button', { name: 'Add Export Rule' }));
    await user.click(screen.getByRole('button', { name: 'Add Condition' }));
    await user.click(screen.getByRole('button', { name: 'Add', exact: true }));

    const fontColorInput = screen.getByTitle('Enter font color in hex');
    const styleFieldError = screen.getByText('At least one style field is required');

    expect(screen.getByText('Select at least one people')).toBeInTheDocument();
    expect(screen.getByText('Select at least one dates')).toBeInTheDocument();
    expect(screen.getByText('Select at least one shift types')).toBeInTheDocument();
    expect(
      fontColorInput.compareDocumentPosition(styleFieldError) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(updateExportConfig).not.toHaveBeenCalled();
  });


});
