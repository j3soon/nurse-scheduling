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
import { I18nProvider } from '@/i18n/I18nProvider';
import { LOCALE_STORAGE_KEY } from '@/i18n/messages';
import { ExportConfig } from '@/types/scheduling';
import { UnsavedEditingStateProvider } from '@/utils/unsavedEditingState';

const mockUseScheduleSpec = vi.hoisted(() => vi.fn());

vi.mock('@/hooks/useScheduleSpec', () => ({
  useScheduleSpec: mockUseScheduleSpec,
}));

const updateExportConfig = vi.fn();
const updateExportFormatting = vi.fn();
const updateExportExtraColumns = vi.fn();
const updateExportExtraRows = vi.fn();
const duplicateExportFormatting = vi.fn();
const duplicateExportExtraColumn = vi.fn();
const duplicateExportExtraRow = vi.fn();

function renderExportLayoutPage(exportData: ExportConfig = { formatting: [], extraColumns: [], extraRows: [] }) {
  mockUseScheduleSpec.mockReturnValue({
    effectiveExportData: exportData,
    updateExportFormatting,
    updateExportExtraColumns,
    updateExportExtraRows,
    updateExportConfig,
    duplicateExportFormatting,
    duplicateExportExtraColumn,
    duplicateExportExtraRow,
    peopleData: {
      items: [{ id: 'P1', description: 'Person 1', history: [] }],
      groups: [],
    },
    dateData: {
      range: {
        startDate: new Date('2026-01-01T12:00:00.000Z'),
        endDate: new Date('2026-01-01T12:00:00.000Z'),
      },
      items: [{ id: '2026-01-01', description: 'Jan 1' }],
      groups: [],
    },
    shiftTypeData: {
      items: [
        { id: 'D', description: 'Day' },
        { id: 'N', description: 'Night' },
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

async function startExtraColumn(
  user: ReturnType<typeof userEvent.setup>,
  shiftTypeIds: string[]
) {
  await user.click(screen.getByRole('button', { name: 'Add Export Rule' }));
  await user.selectOptions(screen.getAllByRole('combobox')[0], 'extra column');
  await user.type(screen.getByPlaceholderText('OFF (Weekend)'), 'Score');
  for (const shiftTypeId of shiftTypeIds) {
    await user.click(screen.getByRole('checkbox', { name: shiftTypeId }));
  }
  await user.click(screen.getByRole('checkbox', { name: '2026-01-01' }));
}

describe('ExportLayoutPage extra column coefficients', () => {
  beforeEach(() => {
    updateExportConfig.mockReset();
    updateExportFormatting.mockReset();
    updateExportExtraColumns.mockReset();
    updateExportExtraRows.mockReset();
    duplicateExportFormatting.mockReset();
    duplicateExportExtraColumn.mockReset();
    duplicateExportExtraRow.mockReset();
  });

  it('shows Defaults as a single entry without edit or duplicate actions', () => {
    renderExportLayoutPage({
      formatting: [{ type: 'defaults' }],
      extraColumns: [{ type: 'defaults' }],
      extraRows: [{ type: 'defaults' }],
    });

    expect(screen.getAllByRole('heading', { name: 'Defaults', exact: true })).toHaveLength(3);
    expect(screen.queryByRole('button', { name: 'Edit', exact: true })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Duplicate', exact: true })).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Delete', exact: true })).toHaveLength(3);
  });

  it('previews each Defaults entry and expands it into editable entries', async () => {
    const user = userEvent.setup();
    const colorRule = { type: 'cell' as const, people: ['ALL'], dates: ['ALL'], shiftTypes: ['D'], backgroundColor: '#fef9c3' };
    const exportData: ExportConfig = {
      formatting: [colorRule, { type: 'defaults' }],
      extraColumns: [{ type: 'defaults' }],
      extraRows: [{ type: 'defaults' }],
    };
    renderExportLayoutPage(exportData);
    const section = (title: string) => within(screen.getByRole('heading', { name: title }).parentElement!.parentElement!);

    // The test Schedule Spec has shift types D and N and the group WORK.
    expect(section('Extra Columns').getByRole('button', { name: 'Show Entries (6)' })).toBeInTheDocument();
    expect(section('Extra Rows').getByRole('button', { name: 'Show Entries (3)' })).toBeInTheDocument();
    await user.click(section('Extra Rows').getByRole('button', { name: 'Show Entries (3)' }));
    expect(section('Extra Rows').getByText('WORK Count')).toBeVisible();
    expect(section('Extra Rows').getByRole('button', { name: 'Hide Entries' })).toHaveAttribute('aria-expanded', 'true');

    await user.click(section('Style Rules').getByRole('button', { name: 'Expand' }));
    const expanded = updateExportFormatting.mock.lastCall![0];
    expect(expanded[0]).toBe(colorRule);
    expect(expanded).toHaveLength(7);
    expect(expanded).toContainEqual({ type: 'column', dates: ['SATURDAY', 'SUNDAY'], backgroundColor: '#dbeafe' });

  });

  it('saves only non-default coefficients on an extra column', async () => {
    const user = userEvent.setup();
    renderExportLayoutPage();

    await startExtraColumn(user, ['D', 'N']);
    fireEvent.change(screen.getByRole('spinbutton', { name: 'N' }), { target: { value: '3' } });
    await user.click(screen.getByRole('button', { name: 'Add', exact: true }));

    expect(updateExportConfig).toHaveBeenCalledOnce();
    // A blank description stays out of the saved entry.
    expect(updateExportConfig.mock.calls[0][0].extraColumns).toEqual([{
      type: 'count',
      header: 'Score',
      countShiftTypes: ['D', 'N'],
      countShiftTypeCoefficients: [['N', 3]],
      countDates: ['2026-01-01'],
    }]);
  });

  it('omits coefficients when every selected shift type uses the default value', async () => {
    const user = userEvent.setup();
    renderExportLayoutPage();

    await startExtraColumn(user, ['D', 'WORK']);
    await user.click(screen.getByRole('button', { name: 'Add', exact: true }));

    expect(updateExportConfig).toHaveBeenCalledOnce();
    expect(updateExportConfig.mock.calls[0][0].extraColumns[0]).not.toHaveProperty('countShiftTypeCoefficients');
  });

  it('resets a coefficient after its shift type is deselected and reselected', async () => {
    const user = userEvent.setup();
    renderExportLayoutPage();

    await startExtraColumn(user, ['D', 'N']);
    fireEvent.change(screen.getByRole('spinbutton', { name: 'D' }), { target: { value: '3' } });
    await user.click(screen.getByRole('checkbox', { name: 'D' }));
    await user.click(screen.getByRole('checkbox', { name: 'D' }));
    await user.click(screen.getByRole('button', { name: 'Add', exact: true }));

    expect(updateExportConfig).toHaveBeenCalledOnce();
    expect(updateExportConfig.mock.calls[0][0].extraColumns[0]).not.toHaveProperty('countShiftTypeCoefficients');
  });

  it('blocks overlapping non-default coefficients from an item and containing group', async () => {
    const user = userEvent.setup();
    renderExportLayoutPage();

    await startExtraColumn(user, ['D', 'WORK']);
    fireEvent.change(screen.getByRole('spinbutton', { name: 'D' }), { target: { value: '2' } });
    fireEvent.change(screen.getByRole('spinbutton', { name: 'WORK' }), { target: { value: '3' } });
    await user.click(screen.getByRole('button', { name: 'Add', exact: true }));

    const overlapError = screen.getByText('Shift type coefficients overlap: D, WORK include D');
    expect(overlapError).toBeInTheDocument();
    expect(
      overlapError.compareDocumentPosition(screen.getByText('Count Dates *')) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(updateExportConfig).not.toHaveBeenCalled();
  });

  it('blocks overlapping explicit coefficient one from an item and containing group', async () => {
    const user = userEvent.setup();
    renderExportLayoutPage();

    await startExtraColumn(user, ['D', 'WORK']);
    fireEvent.change(screen.getByRole('spinbutton', { name: 'D' }), { target: { value: '1' } });
    fireEvent.change(screen.getByRole('spinbutton', { name: 'WORK' }), { target: { value: '2' } });
    await user.click(screen.getByRole('button', { name: 'Add', exact: true }));

    expect(screen.getByText('Shift type coefficients overlap: D, WORK include D')).toBeInTheDocument();
    expect(updateExportConfig).not.toHaveBeenCalled();
  });

  it('clears an overlap error when the count shift type selection changes', async () => {
    const user = userEvent.setup();
    renderExportLayoutPage();

    await startExtraColumn(user, ['D', 'WORK']);
    fireEvent.change(screen.getByRole('spinbutton', { name: 'D' }), { target: { value: '2' } });
    fireEvent.change(screen.getByRole('spinbutton', { name: 'WORK' }), { target: { value: '3' } });
    await user.click(screen.getByRole('button', { name: 'Add', exact: true }));

    expect(screen.getByText('Shift type coefficients overlap: D, WORK include D')).toBeInTheDocument();

    await user.click(screen.getByRole('checkbox', { name: 'D' }));

    expect(screen.queryByText(/Shift type coefficients overlap/)).not.toBeInTheDocument();
  });

  it('loads and updates an existing extra column coefficient', async () => {
    const user = userEvent.setup();
    renderExportLayoutPage({
      formatting: [],
      extraColumns: [{
        type: 'count',
        header: 'Existing Score',
        countShiftTypes: ['D', 'N'],
        countShiftTypeCoefficients: [['D', 2]],
        countDates: ['2026-01-01'],
      }],
      extraRows: [],
    });

    await user.click(screen.getByRole('button', { name: 'Edit' }));
    expect(screen.getByRole('spinbutton', { name: 'D' })).toHaveValue(2);
    fireEvent.change(screen.getByRole('spinbutton', { name: 'D' }), { target: { value: '4' } });
    await user.click(screen.getByRole('button', { name: 'Update', exact: true }));

    expect(updateExportConfig.mock.calls[0][0].extraColumns[0].countShiftTypeCoefficients).toEqual([['D', 4]]);
  });

  it('resets the layout or one section from the Reset Data panel without a confirm box', async () => {
    const user = userEvent.setup();
    const confirmSpy = vi.spyOn(window, 'confirm');
    const exportData: ExportConfig = {
      formatting: [], extraColumns: [], extraRows: [],
    };
    renderExportLayoutPage(exportData);
    const panel = within(screen.getByRole('heading', { name: 'Reset Data' }).parentElement!.parentElement!);
    expect(screen.queryByRole('button', { name: 'Clear All' })).not.toBeInTheDocument();

    // Undo restores the replaced entries, so the buttons apply at once.
    for (const [name, defaults] of [
      ['Reset Style Rules', { formatting: [{ type: 'defaults' }] }],
      ['Reset Extra Columns', { extraColumns: [{ type: 'defaults' }] }],
      ['Reset Extra Rows', { extraRows: [{ type: 'defaults' }] }],
    ] as const) {
      await user.click(panel.getByRole('button', { name }));
      expect(updateExportConfig).toHaveBeenLastCalledWith({ ...exportData, ...defaults });
    }
    await user.click(panel.getByRole('button', { name: 'Reset to Defaults' }));
    expect(updateExportConfig).toHaveBeenLastCalledWith(undefined);
    expect(confirmSpy).not.toHaveBeenCalled();
    confirmSpy.mockRestore();
  });

  it('offers Reset in every section header and describes empty sections', async () => {
    const user = userEvent.setup();
    const exportData: ExportConfig = {
      formatting: [], extraColumns: [], extraRows: [],
    };
    renderExportLayoutPage(exportData);
    const resetButtons = screen.getAllByText('Reset', { selector: 'button' });
    expect(resetButtons.map(button => button.getAttribute('aria-label'))).toEqual([
      'Reset Style Rules',
      'Reset Extra Columns',
      'Reset Extra Rows',
    ]);
    expect(screen.getAllByRole('button', { name: 'Add Defaults' })).toHaveLength(3);
    for (const message of [
      'Cells use the base workbook style when no style rule applies.',
      'The workbook shows no extra columns after the dates.',
      'The workbook shows no extra rows below the Score and Status rows.',
    ]) {
      expect(screen.getByText(message)).toBeInTheDocument();
    }

    await user.click(resetButtons[0]);
    expect(updateExportConfig).toHaveBeenLastCalledWith({ ...exportData, formatting: [{ type: 'defaults' }] });
  });

  it('shows the export rule form above the Reset Data panel', async () => {
    const user = userEvent.setup();
    renderExportLayoutPage();
    await user.click(screen.getByRole('button', { name: 'Add Export Rule' }));
    const form = screen.getByRole('heading', { name: 'Add Export Rule' });
    const panel = screen.getByRole('heading', { name: 'Reset Data' });
    expect(form.compareDocumentPosition(panel) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('adds an entry from its section header with the Rule Kind selected and returns to the section', async () => {
    const user = userEvent.setup();
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    Object.defineProperty(window, 'scrollY', { value: 640, configurable: true });
    renderExportLayoutPage({ formatting: [], extraColumns: [], extraRows: [] });

    for (const [label, kind] of [
      ['Add Style', 'style'],
      ['Add Extra Column', 'extra column'],
      ['Add Extra Row', 'extra row'],
    ] as const) {
      await user.click(screen.getByRole('button', { name: label }));
      expect(screen.getByRole('heading', { name: 'Add Export Rule' })).toBeVisible();
      expect(screen.getAllByRole('combobox')[0]).toHaveValue(kind);
      await user.click(screen.getByRole('button', { name: 'Cancel' }));
      await waitFor(() => expect(scrollTo).toHaveBeenLastCalledWith({ top: 640, behavior: 'instant' }));
    }

    Object.defineProperty(window, 'scrollY', { value: 0, configurable: true });
    scrollTo.mockRestore();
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

    await user.click(screen.getByRole('button', { name: 'Duplicate' }));

    expect(duplicateExportExtraColumn).toHaveBeenCalledWith(0);
    expect(updateExportExtraColumns).not.toHaveBeenCalled();
  });

  it('translates request shape labels while preserving draft selection and saved identifiers', async () => {
    const user = userEvent.setup();
    renderExportLayoutPage({
      formatting: [{
        type: 'cell', people: ['P1'], dates: ['2026-01-01'], shiftTypes: ['D'],
        backgroundColor: '#ffffff',
        when: { preference: { types: ['shift request'], requestShape: ['person-item-to-date-item'] } },
      }],
    });
    await user.click(screen.getByRole('button', { name: 'Edit' }));
    expect(screen.getByRole('checkbox', { name: 'Person item to date item' })).toBeChecked();
    localStorage.setItem(LOCALE_STORAGE_KEY, 'zh-TW');
    fireEvent(window, new StorageEvent('storage', { key: LOCALE_STORAGE_KEY }));
    expect(screen.getByRole('checkbox', { name: '個別人員對個別日期' })).toBeChecked();
    await user.click(screen.getByRole('button', { name: '更新', exact: true }));
    expect(updateExportConfig).toHaveBeenCalledWith(expect.objectContaining({
      formatting: [
        expect.objectContaining({ when: { preference: { types: ['shift request'], requestShape: ['person-item-to-date-item'] } } }),
      ],
    }));
    localStorage.removeItem(LOCALE_STORAGE_KEY);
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

    await user.click(screen.getAllByRole('button', { name: 'Edit' })[0]);
    for (const duplicateButton of screen.getAllByRole('button', { name: 'Duplicate' })) {
      await user.click(duplicateButton);
    }

    expect(screen.queryByRole('button', { name: 'Update' })).not.toBeInTheDocument();
    expect(duplicateExportFormatting).toHaveBeenCalledWith(0);
    expect(duplicateExportExtraColumn).toHaveBeenCalledWith(0);
    expect(duplicateExportExtraRow).toHaveBeenCalledWith(0);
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
    await user.click(screen.getByRole('button', { name: 'Duplicate' }));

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
    await user.click(screen.getByRole('button', { name: 'Delete' }));

    expect(screen.queryByRole('button', { name: 'Add', exact: true })).not.toBeInTheDocument();
    expect(screen.queryByDisplayValue('Unsaved rule')).not.toBeInTheDocument();
    expect(updateExportFormatting).toHaveBeenCalledWith([]);
  });

  it('clears an invalid coefficient error after correction and saves the rule', async () => {
    const user = userEvent.setup();
    renderExportLayoutPage({
      formatting: [],
      extraColumns: [{
        type: 'count',
        header: 'Score',
        countShiftTypes: ['D', 'N'],
        countShiftTypeCoefficients: [['D', 0]],
        countDates: ['2026-01-01'],
      }],
      extraRows: [],
    });

    await user.click(screen.getByRole('button', { name: 'Edit' }));
    const coefficientInput = screen.getByRole('spinbutton', { name: 'D' });
    await user.click(screen.getByRole('button', { name: 'Update', exact: true }));

    expect(screen.getByText('Coefficient for D must be an integer of at least 1')).toBeInTheDocument();
    expect(coefficientInput).toHaveClass('border-red-300');
    expect(updateExportConfig).not.toHaveBeenCalled();

    await user.type(coefficientInput, '2');
    expect(screen.queryByText('Coefficient for D must be an integer of at least 1')).not.toBeInTheDocument();
    expect(coefficientInput).not.toHaveClass('border-red-300');

    await user.click(screen.getByRole('button', { name: 'Update', exact: true }));
    expect(updateExportConfig).toHaveBeenCalledOnce();
    expect(updateExportConfig.mock.calls[0][0].extraColumns[0].countShiftTypeCoefficients).toEqual([['D', 2]]);
  });

  it('shows the required header error under the header input with a red border', async () => {
    const user = userEvent.setup();
    renderExportLayoutPage();

    await user.click(screen.getByRole('button', { name: 'Add Export Rule' }));
    await user.selectOptions(screen.getAllByRole('combobox')[0], 'extra column');
    await user.click(screen.getByRole('checkbox', { name: 'D' }));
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
    await user.selectOptions(screen.getAllByRole('combobox')[0], 'extra column');
    await user.type(screen.getByPlaceholderText('OFF (Weekend)'), 'Score');
    await user.click(screen.getByRole('checkbox', { name: 'D' }));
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

    await startExtraColumn(user, ['D', 'N']);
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
    await user.selectOptions(screen.getAllByRole('combobox')[0], 'extra column');
    await user.type(screen.getByTitle('Enter right border color in hex'), 'red');
    await user.click(screen.getByRole('checkbox', { name: 'D' }));
    await user.click(screen.getByRole('checkbox', { name: 'N' }));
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
    await user.click(screen.getByRole('button', { name: 'Add', exact: true }));

    const fontColorInput = screen.getByTitle('Enter font color in hex');
    const styleFieldError = screen.getByText('At least one style or annotation field is required');
    const appendTextLabel = screen.getByText('Append Text');

    expect(screen.getByText('Select at least one people')).toBeInTheDocument();
    expect(screen.getByText('Select at least one dates')).toBeInTheDocument();
    expect(screen.getByText('Select at least one shift types')).toBeInTheDocument();
    expect(
      fontColorInput.compareDocumentPosition(styleFieldError) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(
      styleFieldError.compareDocumentPosition(appendTextLabel) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(updateExportConfig).not.toHaveBeenCalled();
  });

  it('clears a coefficient error when the count shift type selection changes', async () => {
    const user = userEvent.setup();
    renderExportLayoutPage();

    await startExtraColumn(user, ['D', 'WORK']);
    fireEvent.change(screen.getByRole('spinbutton', { name: 'D' }), { target: { value: '2' } });
    fireEvent.change(screen.getByRole('spinbutton', { name: 'WORK' }), { target: { value: '3' } });
    await user.click(screen.getByRole('button', { name: 'Add', exact: true }));

    expect(screen.getByText('Shift type coefficients overlap: D, WORK include D')).toBeInTheDocument();

    await user.click(screen.getByRole('checkbox', { name: 'D' }));

    expect(screen.queryByText(/Shift type coefficients overlap/)).not.toBeInTheDocument();
  });

  it('preserves unrelated errors when a coefficient changes', async () => {
    const user = userEvent.setup();
    renderExportLayoutPage();

    await user.click(screen.getByRole('button', { name: 'Add Export Rule' }));
    await user.selectOptions(screen.getAllByRole('combobox')[0], 'extra column');
    await user.click(screen.getByRole('checkbox', { name: 'D' }));
    await user.click(screen.getByRole('checkbox', { name: 'N' }));
    await user.click(screen.getByRole('checkbox', { name: '2026-01-01' }));
    await user.click(screen.getByRole('button', { name: 'Add', exact: true }));

    expect(screen.getByText('Column header is required')).toBeInTheDocument();

    fireEvent.change(screen.getByRole('spinbutton', { name: 'D' }), { target: { value: '2' } });

    expect(screen.getByText('Column header is required')).toBeInTheDocument();
  });
});
