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

import { createElement } from 'react';
import { act, render, renderHook, screen, waitFor } from '@testing-library/react';
import yaml from 'js-yaml';
import { ScheduleSpecProvider, useScheduleSpec } from '@/hooks/useScheduleSpec';
import { loadStateFromStorage } from '@/hooks/schedulingStorage';
import { LEGACY_EXPORT_LAYOUT_WARNING } from '@/compat/exportLayout';
import {
  AT_MOST_ONE_SHIFT_PER_DAY,
  DataType,
  SHIFT_AFFINITY,
  SHIFT_COUNT,
  SHIFT_REQUEST,
  SHIFT_TYPE_REQUIREMENT,
  SHIFT_TYPE_SUCCESSIONS,
  ShiftRequestPreference,
  type ExportRow,
} from '@/types/scheduling';
import { anonymizeScheduleSpecStateWithMapping } from '@/utils/anonymizeScheduleSpecState';
import { ALL, OFF } from '@/utils/keywords';
import { TAIWAN_FREEDAY_GROUP_ID, TAIWAN_WORKDAY_GROUP_ID } from '@/utils/taiwanHolidays';
import { generateYamlFromState } from '@/utils/yamlGenerator';

const STORAGE_KEY = 'nurse-scheduling-spec';
const rowsWithCounts = (counts: ExportRow[]): ExportRow[] => [
  { type: 'header' }, { type: 'freeze' }, { type: 'people' }, { type: 'optimization results' }, { type: 'empty' },
  ...counts, { type: 'empty' }, { type: 'legends' },
];

function createPopulatedHistoryState() {
  const state = {
    apiVersion: 'alpha',
    description: '',
    dates: {
      range: {},
      items: [],
      groups: [
        { id: 'WORKDAY', members: [], description: 'Workdays' },
        { id: 'FREEDAY', members: [], description: 'Freedays' },
      ],
    },
    people: {
      items: Array.from({ length: 10 }, (_, index) => ({
        id: `Person ${index + 1}`,
        description: '',
        history: [],
      })),
      groups: [
        { id: 'Group 1', members: ['Person 1', 'Person 2'], description: '' },
        { id: 'Group 2', members: ['Person 2', 'Person 3', 'Person 4'], description: '' },
        { id: 'Group 3', members: ['Person 3', 'Person 4', 'Person 5', 'Person 6'], description: '' },
        { id: 'Group 4', members: ['Person 4', 'Person 5', 'Person 6', 'Person 7', 'Person 8'], description: '' },
        { id: 'Group 5', members: ['Person 5', 'Person 6', 'Person 7', 'Person 8', 'Person 9', 'Person 10'], description: '' },
      ],
    },
    shiftTypes: {
      items: [
        { id: 'D', description: 'Day (All Levels)' },
        { id: 'D+', description: 'Day (Senior Only)' },
        { id: 'E', description: 'Evening (All Levels)' },
        { id: 'E+', description: 'Evening (Senior Only)' },
        { id: 'N', description: 'Night (All Levels)' },
        { id: 'N+', description: 'Night (Senior Only)' },
        { id: 'A', description: 'Admin (All Levels)' },
        { id: 'A+', description: 'Admin (Senior Only)' },
        { id: 'A-', description: 'Admin (Assistant Only)' },
      ],
      groups: [
        { id: 'Day', members: ['D', 'D+'], description: 'All day shift types' },
        { id: 'Evening', members: ['E', 'E+'], description: 'All evening shift types' },
        { id: 'Night', members: ['N', 'N+'], description: 'All night shift types' },
        { id: 'Administrative', members: ['A', 'A+', 'A-'], description: 'All administrative shift types' },
      ],
    },
    preferences: [{ type: 'at most one shift per day' }],
  };
  return { state, history: [state], currentHistoryIndex: 0 };
}

describe('useScheduleSpec', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    localStorage.setItem(STORAGE_KEY, JSON.stringify(createPopulatedHistoryState()));
  });

  it('hydrates state from localStorage on mount', async () => {
    const storedState = {
      state: {
        apiVersion: 'alpha',
        description: 'loaded from storage',
        dates: {
          range: {
            startDate: '2026-01-10T12:00:00.000Z',
            endDate: '2026-01-11T12:00:00.000Z',
          },
          items: undefined,
          groups: [],
        },
        people: {
          items: [{ id: 'P1', description: '', history: [] }],
          groups: [],
          history: [],
        },
        shiftTypes: {
          items: [{ id: 'D', description: 'Day' }],
          groups: [],
        },
        preferences: [{ type: 'at most one shift per day' }],
        export: { formatting: [] },
      },
      history: [
        {
          apiVersion: 'alpha',
          description: 'loaded from storage',
          dates: {
            range: {
              startDate: '2026-01-10T12:00:00.000Z',
              endDate: '2026-01-11T12:00:00.000Z',
            },
            items: undefined,
            groups: [],
          },
          people: {
            items: [{ id: 'P1', description: '', history: [] }],
            groups: [],
            history: [],
          },
          shiftTypes: {
            items: [{ id: 'D', description: 'Day' }],
            groups: [],
          },
          preferences: [{ type: 'at most one shift per day' }],
          export: { formatting: [] },
        },
      ],
      currentHistoryIndex: 0,
    };

    localStorage.setItem(STORAGE_KEY, JSON.stringify(storedState));

    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    await waitFor(() => {
      expect(result.current.descriptionData).toBe('loaded from storage');
    });

    expect(result.current.dateData.range.startDate).toBeInstanceOf(Date);
    expect(result.current.dateData.range.endDate).toBeInstanceOf(Date);
    expect(result.current.peopleData.items.some(item => item.id === 'P1')).toBe(true);
    expect(result.current.dateData.items.map(item => item.id)).toEqual(['10', '11']);
  });

  it('keeps hydrated state in the provider when consumers remount', async () => {
    const getItemSpy = vi.spyOn(Storage.prototype, 'getItem');

    function Consumer() {
      useScheduleSpec();
      return null;
    }

    const { rerender } = render(
      createElement(ScheduleSpecProvider, null, createElement(Consumer))
    );

    await waitFor(() => {
      expect(getItemSpy).toHaveBeenCalledTimes(1);
    });

    rerender(createElement(ScheduleSpecProvider));
    rerender(createElement(ScheduleSpecProvider, null, createElement(Consumer)));

    expect(getItemSpy).toHaveBeenCalledTimes(1);
  });

  it('shows and dismisses the cross-tab change banner for matching storage events', async () => {
    render(createElement(ScheduleSpecProvider));

    expect(screen.queryByText('Schedule Spec changed in another browser tab.')).not.toBeInTheDocument();

    act(() => {
      window.dispatchEvent(new StorageEvent('storage', {
        key: STORAGE_KEY,
        newValue: JSON.stringify({ changed: true }),
        storageArea: localStorage,
      }));
    });

    expect(screen.getByText('Schedule Spec changed in another browser tab.')).toBeInTheDocument();

    act(() => {
      screen.getByRole('button', { name: 'Dismiss' }).click();
    });

    expect(screen.queryByText('Schedule Spec changed in another browser tab.')).not.toBeInTheDocument();
  });

  it('shows the cross-tab change banner when localStorage is cleared in another tab', async () => {
    render(createElement(ScheduleSpecProvider));

    act(() => {
      window.dispatchEvent(new StorageEvent('storage', {
        key: null,
        storageArea: localStorage,
      }));
    });

    expect(screen.getByText('Schedule Spec changed in another browser tab.')).toBeInTheDocument();
  });

  it('shows and dismisses YAML import warnings for preserved advanced reference syntax', async () => {
    function Importer() {
      const { loadFromYaml } = useScheduleSpec();
      return createElement(
        'button',
        {
          type: 'button',
          onClick: () => loadFromYaml({
            apiVersion: 'alpha',
            people: {
              items: [{ id: 'P1', description: '', history: [] }, { id: 'P2', description: '', history: [] }],
              groups: [],
            },
            shiftTypes: {
              items: [{ id: 'D', description: '' }, { id: 'N', description: '' }],
              groups: [],
            },
            preferences: [
              {
                type: SHIFT_AFFINITY,
                date: ['ALL'],
                people1: [['P1', 'P2']],
                people2: ['P1'],
                shiftTypes: [['D', 'N']],
                weight: 1,
              },
            ],
          }),
        },
        'Import YAML'
      );
    }

    render(createElement(ScheduleSpecProvider, null, createElement(Importer)));

    act(() => {
      screen.getByRole('button', { name: 'Import YAML' }).click();
    });

    expect(screen.getByText('Check these Schedule Spec warnings.')).toBeInTheDocument();
    expect(screen.getByText(/preferences\[0\]\.people1/)).toBeInTheDocument();
    expect(screen.getByText(/preferences\[0\]\.shiftTypes/)).toBeInTheDocument();

    act(() => {
      screen.getByRole('button', { name: 'Dismiss' }).click();
    });

    expect(screen.queryByText('Check these Schedule Spec warnings.')).not.toBeInTheDocument();
  });

  it('ignores storage events for unrelated keys and storage areas', async () => {
    render(createElement(ScheduleSpecProvider));

    act(() => {
      window.dispatchEvent(new StorageEvent('storage', {
        key: 'unrelated-key',
        newValue: JSON.stringify({ changed: true }),
        storageArea: localStorage,
      }));
      window.dispatchEvent(new StorageEvent('storage', {
        key: STORAGE_KEY,
        newValue: JSON.stringify({ changed: true }),
        storageArea: sessionStorage,
      }));
    });

    expect(screen.queryByText('Schedule Spec changed in another browser tab.')).not.toBeInTheDocument();
  });

  it('reloads provider state from storage when the cross-tab banner reload action is clicked', async () => {
    const initialState = {
      state: {
        apiVersion: 'alpha',
        description: 'initial state',
        dates: {
          range: { startDate: undefined, endDate: undefined },
          items: undefined,
          groups: [],
        },
        people: {
          items: [{ id: 'P1', description: '', history: [] }],
          groups: [],
        },
        shiftTypes: {
          items: [{ id: 'D', description: 'Day' }],
          groups: [],
        },
        preferences: [{ type: 'at most one shift per day' }],
      },
      history: [
        {
          apiVersion: 'alpha',
          description: 'initial state',
          dates: {
            range: { startDate: undefined, endDate: undefined },
            items: undefined,
            groups: [],
          },
          people: {
            items: [{ id: 'P1', description: '', history: [] }],
            groups: [],
          },
          shiftTypes: {
            items: [{ id: 'D', description: 'Day' }],
            groups: [],
          },
          preferences: [{ type: 'at most one shift per day' }],
        },
      ],
      currentHistoryIndex: 0,
    };
    const updatedState = {
      ...initialState,
      state: {
        ...initialState.state,
        description: 'updated in another tab',
        people: {
          items: [{ id: 'P2', description: '', history: [] }],
          groups: [],
        },
      },
      history: [
        {
          ...initialState.history[0],
          description: 'updated in another tab',
          people: {
            items: [{ id: 'P2', description: '', history: [] }],
            groups: [],
          },
        },
      ],
    };

    localStorage.setItem(STORAGE_KEY, JSON.stringify(initialState));

    function Consumer() {
      const { descriptionData, peopleData } = useScheduleSpec();
      return createElement(
        'div',
        null,
        createElement('span', null, descriptionData),
        createElement('span', null, peopleData.items[0]?.id)
      );
    }

    render(createElement(ScheduleSpecProvider, null, createElement(Consumer)));

    await waitFor(() => {
      expect(screen.getByText('initial state')).toBeInTheDocument();
    });
    expect(screen.getByText('P1')).toBeInTheDocument();

    localStorage.setItem(STORAGE_KEY, JSON.stringify(updatedState));

    act(() => {
      window.dispatchEvent(new StorageEvent('storage', {
        key: STORAGE_KEY,
        oldValue: JSON.stringify(initialState),
        newValue: JSON.stringify(updatedState),
        storageArea: localStorage,
      }));
    });

    expect(screen.getByText('Schedule Spec changed in another browser tab.')).toBeInTheDocument();

    act(() => {
      screen.getByRole('button', { name: 'Reload data' }).click();
    });

    expect(screen.queryByText('Schedule Spec changed in another browser tab.')).not.toBeInTheDocument();
    expect(screen.getByText('updated in another tab')).toBeInTheDocument();
    expect(screen.getByText('P2')).toBeInTheDocument();
  });

  it('normalizes null qualified people from localStorage to all people', async () => {
    const storedState = {
      state: {
        apiVersion: 'alpha',
        description: 'loaded from storage',
        dates: {
          range: {
            startDate: '2026-01-10T12:00:00.000Z',
            endDate: '2026-01-10T12:00:00.000Z',
          },
          items: undefined,
          groups: [],
        },
        people: {
          items: [{ id: 'P1', description: '', history: [] }],
          groups: [],
          history: [],
        },
        shiftTypes: {
          items: [{ id: 'D', description: 'Day' }],
          groups: [],
        },
        preferences: [
          {
            type: SHIFT_TYPE_REQUIREMENT,
            shiftType: ['D'],
            requiredNumPeople: 1,
            qualifiedPeople: null,
            date: ['01'],
            weight: -1,
          },
        ],
      },
      history: [
        {
          apiVersion: 'alpha',
          description: 'loaded from storage',
          dates: {
            range: {
              startDate: '2026-01-10T12:00:00.000Z',
              endDate: '2026-01-10T12:00:00.000Z',
            },
            items: undefined,
            groups: [],
          },
          people: {
            items: [{ id: 'P1', description: '', history: [] }],
            groups: [],
            history: [],
          },
          shiftTypes: {
            items: [{ id: 'D', description: 'Day' }],
            groups: [],
          },
          preferences: [
            {
              type: SHIFT_TYPE_REQUIREMENT,
              shiftType: ['D'],
              requiredNumPeople: 1,
              qualifiedPeople: null,
              date: ['01'],
              weight: -1,
            },
          ],
        },
      ],
      currentHistoryIndex: 0,
    };

    localStorage.setItem(STORAGE_KEY, JSON.stringify(storedState));

    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    await waitFor(() => {
      const requirement = result.current.getPreferencesByType(SHIFT_TYPE_REQUIREMENT)[0] as
        | { qualifiedPeople: string[] }
        | undefined;
      expect(requirement?.qualifiedPeople).toEqual([ALL]);
    });
  });

  it('falls back to the default state and logs when localStorage.getItem throws', async () => {
    const getItemSpy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage unavailable');
    });
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    await waitFor(() => {
      expect(result.current.peopleData.items).toEqual([]);
      expect(result.current.shiftTypeData.items.filter(item => !item.isAutoGenerated)).toEqual([]);
      expect(result.current.dateData.groups.filter(group => !group.isAutoGenerated)).toEqual([]);
      expect(result.current.preferences).toEqual([{ type: AT_MOST_ONE_SHIFT_PER_DAY }]);
    });

    expect(getItemSpy).toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalledWith('Failed to load Schedule Spec from localStorage:', expect.any(Error));
  });

  it('persists date range updates to localStorage and keeps computed items out of stored payload', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.updateDateRange({
        startDate: new Date(Date.UTC(2026, 2, 1, 12)),
        endDate: new Date(Date.UTC(2026, 2, 3, 12)),
      });
    });

    await waitFor(() => {
      expect(localStorage.getItem(STORAGE_KEY)).not.toBeNull();
    });

    const storedRaw = localStorage.getItem(STORAGE_KEY);
    expect(storedRaw).not.toBeNull();

    const saved = JSON.parse(storedRaw!);

    expect(saved.state.dates.range.startDate).toBe('2026-03-01');
    expect(saved.state.dates.range.endDate).toBe('2026-03-03');
    expect(saved.state.dates.items).toBeUndefined();
    expect(result.current.dateData.items.map(item => item.id)).toEqual(['01', '02', '03']);
  });

  it('logs but still updates in-memory state when localStorage.setItem throws', async () => {
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota exceeded');
    });
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.updateDateRange({
        startDate: new Date(Date.UTC(2026, 5, 1, 12)),
        endDate: new Date(Date.UTC(2026, 5, 2, 12)),
      });
    });

    await waitFor(() => {
      expect(result.current.dateData.items.map(item => item.id)).toEqual(['01', '02']);
    });

    expect(setItemSpy).toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalledWith('Failed to save data to localStorage:', expect.any(Error));
  });

  it('undoes and redoes date identifier format transitions across month and year boundaries', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.updateDateRange({
        startDate: new Date('2026-05-01'),
        endDate: new Date('2026-05-02'),
      });
    });

    await waitFor(() => {
      expect(result.current.dateData.items.map(item => item.id)).toEqual(['01', '02']);
    });

    act(() => {
      result.current.updateDateRange({
        startDate: new Date('2026-05-31'),
        endDate: new Date('2026-06-01'),
      });
    });

    await waitFor(() => {
      expect(result.current.dateData.items.map(item => item.id)).toEqual(['05-31', '06-01']);
    });

    act(() => {
      result.current.updateDateRange({
        startDate: new Date('2026-12-31'),
        endDate: new Date('2027-01-01'),
      });
    });

    await waitFor(() => {
      expect(result.current.dateData.items.map(item => item.id)).toEqual(['2026-12-31', '2027-01-01']);
    });

    act(() => {
      result.current.undo();
    });
    await waitFor(() => {
      expect(result.current.dateData.items.map(item => item.id)).toEqual(['05-31', '06-01']);
    });

    act(() => {
      result.current.undo();
    });
    await waitFor(() => {
      expect(result.current.dateData.items.map(item => item.id)).toEqual(['01', '02']);
    });

    act(() => {
      result.current.redo();
    });
    await waitFor(() => {
      expect(result.current.dateData.items.map(item => item.id)).toEqual(['05-31', '06-01']);
    });

    act(() => {
      result.current.redo();
    });
    await waitFor(() => {
      expect(result.current.dateData.items.map(item => item.id)).toEqual(['2026-12-31', '2027-01-01']);
    });
  });

  it('imports and replaces Taiwan holiday groups when explicitly requested on a supported range', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.addGroup(DataType.DATES, result.current.dateData, TAIWAN_WORKDAY_GROUP_ID, [], 'Old workday group');
      result.current.addGroup(DataType.DATES, result.current.dateData, TAIWAN_FREEDAY_GROUP_ID, [], 'Old freeday group');
    });

    act(() => {
      result.current.updateDateRange(
        {
          startDate: new Date('2026-05-01'),
          endDate: new Date('2026-05-04'),
        },
        { importTaiwanHolidays: true },
      );
    });

    await waitFor(() => {
      const workdayGroup = result.current.dateData.groups.find(group => group.id === TAIWAN_WORKDAY_GROUP_ID);
      const freedayGroup = result.current.dateData.groups.find(group => group.id === TAIWAN_FREEDAY_GROUP_ID);

      expect(workdayGroup).toEqual(expect.objectContaining({ members: ['04'] }));
      expect(freedayGroup).toEqual(expect.objectContaining({ members: ['01', '02', '03'] }));
    });
  });

  it('preserves unrelated custom date groups while replacing existing Taiwan holiday groups', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.loadFromYaml({
        apiVersion: 'alpha',
        dates: {
          range: { startDate: '2026-05-01', endDate: '2026-05-04' },
          groups: [
            { id: 'MY_GROUP', members: ['01', '04'], description: 'Keep me' },
            { id: TAIWAN_WORKDAY_GROUP_ID, members: ['02'], description: 'Old workday group' },
            { id: TAIWAN_FREEDAY_GROUP_ID, members: ['03'], description: 'Old freeday group' },
          ],
        },
      });
    });

    act(() => {
      result.current.updateDateRange(
        {
          startDate: new Date('2026-05-01'),
          endDate: new Date('2026-05-04'),
        },
        { importTaiwanHolidays: true },
      );
    });

    await waitFor(() => {
      expect(result.current.dateData.groups.find(group => group.id === 'MY_GROUP')).toEqual(
        expect.objectContaining({ members: ['01', '04'], description: 'Keep me' }),
      );
      expect(result.current.dateData.groups.find(group => group.id === TAIWAN_WORKDAY_GROUP_ID)).toEqual(
        expect.objectContaining({ members: ['04'] }),
      );
      expect(result.current.dateData.groups.find(group => group.id === TAIWAN_FREEDAY_GROUP_ID)).toEqual(
        expect.objectContaining({ members: ['01', '02', '03'] }),
      );
    });
  });

  it('preserves custom manual date items while overwriting only generated Taiwan holiday groups', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.loadFromYaml({
        apiVersion: 'alpha',
        dates: {
          range: { startDate: '2026-05-01', endDate: '2026-05-04' },
          items: [{ id: 'SPECIAL', description: 'Manual special day' }],
          groups: [
            { id: 'MANUAL', members: ['SPECIAL'], description: 'Keep me' },
            { id: TAIWAN_WORKDAY_GROUP_ID, members: ['02'], description: 'Old workday group' },
            { id: TAIWAN_FREEDAY_GROUP_ID, members: ['03'], description: 'Old freeday group' },
          ],
        },
      });
    });

    act(() => {
      result.current.updateDateRange(
        {
          startDate: new Date('2026-05-01'),
          endDate: new Date('2026-05-04'),
        },
        { importTaiwanHolidays: true },
      );
    });

    await waitFor(() => {
      expect(result.current.dateData.items.some(item => item.id === 'SPECIAL')).toBe(true);
      expect(result.current.dateData.groups.find(group => group.id === 'MANUAL')).toEqual(
        expect.objectContaining({ members: ['SPECIAL'], description: 'Keep me' }),
      );
      expect(result.current.dateData.groups.find(group => group.id === TAIWAN_WORKDAY_GROUP_ID)?.description).not.toBe('Old workday group');
      expect(result.current.dateData.groups.find(group => group.id === TAIWAN_FREEDAY_GROUP_ID)?.description).not.toBe('Old freeday group');
    });
  });

  it('ignores Taiwan holiday import requests for unsupported ranges', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.updateDateRange(
        {
          startDate: new Date('2028-01-01'),
          endDate: new Date('2028-01-31'),
        },
        { importTaiwanHolidays: true },
      );
    });

    await waitFor(() => {
      expect(result.current.dateData.groups.find(group => group.id === TAIWAN_WORKDAY_GROUP_ID)).toEqual(
        expect.objectContaining({ members: [] }),
      );
      expect(result.current.dateData.groups.find(group => group.id === TAIWAN_FREEDAY_GROUP_ID)).toEqual(
        expect.objectContaining({ members: [] }),
      );
    });
  });

  it('undoes and redoes supported Taiwan holiday imports as one visible range change', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.updateDateRange(
        {
          startDate: new Date('2026-05-01'),
          endDate: new Date('2026-05-04'),
        },
        { importTaiwanHolidays: true },
      );
    });

    await waitFor(() => {
      expect(result.current.dateData.groups.find(group => group.id === TAIWAN_WORKDAY_GROUP_ID)).toEqual(
        expect.objectContaining({ members: ['04'] }),
      );
      expect(result.current.dateData.groups.find(group => group.id === TAIWAN_FREEDAY_GROUP_ID)).toEqual(
        expect.objectContaining({ members: ['01', '02', '03'] }),
      );
    });

    act(() => {
      result.current.undo();
    });

    await waitFor(() => {
      expect(result.current.dateData.groups.find(group => group.id === TAIWAN_WORKDAY_GROUP_ID)).toEqual(
        expect.objectContaining({ members: [] }),
      );
      expect(result.current.dateData.groups.find(group => group.id === TAIWAN_FREEDAY_GROUP_ID)).toEqual(
        expect.objectContaining({ members: [] }),
      );
    });

    act(() => {
      result.current.redo();
    });

    await waitFor(() => {
      expect(result.current.dateData.groups.find(group => group.id === TAIWAN_WORKDAY_GROUP_ID)).toEqual(
        expect.objectContaining({ members: ['04'] }),
      );
      expect(result.current.dateData.groups.find(group => group.id === TAIWAN_FREEDAY_GROUP_ID)).toEqual(
        expect.objectContaining({ members: ['01', '02', '03'] }),
      );
    });
  });


  it('supports undo and redo for history-aware updates', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.addPersonHistory('Person 1', 'D');
    });

    await waitFor(() => {
      const person1 = result.current.peopleData.items.find(item => item.id === 'Person 1');
      expect(person1?.history?.[0]).toBe('D');
    });

    act(() => {
      result.current.undo();
    });

    await waitFor(() => {
      const person1 = result.current.peopleData.items.find(item => item.id === 'Person 1');
      expect(person1?.history).toEqual([]);
    });

    act(() => {
      result.current.redo();
    });

    await waitFor(() => {
      const person1 = result.current.peopleData.items.find(item => item.id === 'Person 1');
      expect(person1?.history?.[0]).toBe('D');
    });
  });

  it('leaves undo shortcuts in text fields to the browser and reports undo and redo availability', () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });
    expect(result.current.canUndo).toBe(false);
    act(() => {
      result.current.addPersonHistory('Person 1', 'D');
    });
    expect(result.current.canUndo).toBe(true);
    expect(result.current.canRedo).toBe(false);

    const textField = document.createElement('input');
    const checkbox = Object.assign(document.createElement('input'), { type: 'checkbox' });
    document.body.append(textField, checkbox);
    const pressUndo = (target: HTMLElement) => {
      const event = new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true });
      act(() => {
        target.dispatchEvent(event);
      });
      return event;
    };
    try {
      expect(pressUndo(textField).defaultPrevented).toBe(false);
      expect(result.current.canUndo).toBe(true);

      expect(pressUndo(checkbox).defaultPrevented).toBe(true);
      expect(result.current.canUndo).toBe(false);
      expect(result.current.canRedo).toBe(true);
    } finally {
      textField.remove();
      checkbox.remove();
    }
  });

  it('replaces the latest undo entry when replaceLatestHistoryEntry is true', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.updatePreferencesByType(SHIFT_REQUEST, [
        {
          type: SHIFT_REQUEST,
          person: ['Person 1'],
          date: ['01'],
          shiftType: ['D'],
          weight: 2,
        },
      ]);
    });

    await waitFor(() => {
      const requests = result.current.getPreferencesByType<ShiftRequestPreference>(SHIFT_REQUEST);
      expect(requests).toEqual([
        {
          type: SHIFT_REQUEST,
          person: ['Person 1'],
          date: ['01'],
          shiftType: ['D'],
          weight: 2,
        },
      ]);
    });

    act(() => {
      result.current.updatePreferencesByType(SHIFT_REQUEST, [
        {
          type: SHIFT_REQUEST,
          person: ['Person 1'],
          date: ['01', '02'],
          shiftType: ['D'],
          weight: 2,
        },
      ], { replaceLatestHistoryEntry: true });
    });

    await waitFor(() => {
      const requests = result.current.getPreferencesByType<ShiftRequestPreference>(SHIFT_REQUEST);
      expect(requests).toEqual([
        {
          type: SHIFT_REQUEST,
          person: ['Person 1'],
          date: ['01', '02'],
          shiftType: ['D'],
          weight: 2,
        },
      ]);
    });

    act(() => {
      result.current.undo();
    });

    await waitFor(() => {
      const requests = result.current.getPreferencesByType<ShiftRequestPreference>(SHIFT_REQUEST);
      expect(requests).toEqual([]);
    });
  });

  it('replaces the latest undo entry across mixed history mutators', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.addPersonHistory('Person 1', 'D');
      result.current.addPersonHistory('Person 1', 'N', { replaceLatestHistoryEntry: true });
      result.current.updatePersonHistory('Person 1', 0, 'A', { replaceLatestHistoryEntry: true });
    });

    await waitFor(() => {
      const person = result.current.peopleData.items.find(item => item.id === 'Person 1');
      expect(person?.history).toEqual(['A', 'D']);
    });

    act(() => {
      result.current.undo();
    });

    await waitFor(() => {
      const person = result.current.peopleData.items.find(item => item.id === 'Person 1');
      expect(person?.history).toEqual([]);
    });
  });

  it('keeps one-step undo semantics when replaceLatestHistoryEntry mixes add and update history mutators', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.addPersonHistory('Person 1', 'D');
      result.current.addPersonHistory('Person 1', 'N', { replaceLatestHistoryEntry: true });
      result.current.updatePersonHistory('Person 1', 0, 'A', { replaceLatestHistoryEntry: true });
    });

    await waitFor(() => {
      const person = result.current.peopleData.items.find(item => item.id === 'Person 1');
      expect(person?.history).toEqual(['A', 'D']);
    });

    act(() => {
      result.current.undo();
    });

    await waitFor(() => {
      const person = result.current.peopleData.items.find(item => item.id === 'Person 1');
      expect(person?.history).toEqual([]);
    });
  });

  it('truncates redo history after undo and a new mixed replacement mutation chain', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.updatePreferencesByType<ShiftRequestPreference>(SHIFT_REQUEST, [
        {
          type: SHIFT_REQUEST,
          person: ['Person 1'],
          date: ['01'],
          shiftType: ['D'],
          weight: 1,
        },
      ]);
    });

    await waitFor(() => {
      expect(result.current.getPreferencesByType<ShiftRequestPreference>(SHIFT_REQUEST)).toHaveLength(1);
    });

    act(() => {
      result.current.updatePreferencesByType<ShiftRequestPreference>(SHIFT_REQUEST, [
        {
          type: SHIFT_REQUEST,
          person: ['Person 1'],
          date: ['01'],
          shiftType: ['N'],
          weight: 2,
        },
      ], { replaceLatestHistoryEntry: true });
    });

    await waitFor(() => {
      const requests = result.current.getPreferencesByType<ShiftRequestPreference>(SHIFT_REQUEST);
      expect(requests).toHaveLength(1);
      expect(requests[0].shiftType).toEqual(['N']);
    });

    act(() => {
      result.current.undo();
    });

    await waitFor(() => {
      expect(result.current.getPreferencesByType<ShiftRequestPreference>(SHIFT_REQUEST)).toHaveLength(0);
    });

    act(() => {
      result.current.addPersonHistory('Person 1', 'D');
      result.current.updatePersonHistory('Person 1', 0, 'N', { replaceLatestHistoryEntry: true });
    });

    await waitFor(() => {
      const person = result.current.peopleData.items.find(item => item.id === 'Person 1');
      expect(person?.history).toEqual(['N']);
    });

    act(() => {
      result.current.redo();
    });

    await waitFor(() => {
      expect(result.current.getPreferencesByType<ShiftRequestPreference>(SHIFT_REQUEST)).toHaveLength(0);
      const person = result.current.peopleData.items.find(item => item.id === 'Person 1');
      expect(person?.history).toEqual(['N']);
    });
  });

  it('loads YAML with compatibility conversions and restores Infinity from storage', async () => {
    const { result, unmount } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.loadFromYaml({
        apiVersion: 'alpha',
        description: 'yaml import',
        dates: {
          range: { startDate: '2026-04-01', endDate: '2026-04-02' },
          items: [{ id: 1, description: 'Date 1' }],
          groups: [{ id: 200, members: [1], description: 'Date Group' }],
        },
        people: {
          items: [{ id: 100, description: '', history: [] }],
          groups: [{ id: 200, members: [100], description: '' }],
          history: [],
        },
        shiftTypes: {
          items: [{ id: 300, description: 'Day' }],
          groups: [{ id: 400, members: [300], description: '' }],
        },
        preferences: [
          {
            type: SHIFT_TYPE_REQUIREMENT,
            shiftType: [300],
            requiredNumPeople: 1,
            qualifiedPeople: [100],
            weight: 3,
          },
          {
            type: SHIFT_TYPE_SUCCESSIONS,
            person: [100],
            pattern: [300, OFF],
            weight: 7,
          },
          {
            type: SHIFT_REQUEST,
            person: [100],
            date: [1],
            shiftType: [300],
            weight: Infinity,
          },
        ],
        export: { formatting: [] },
      });
    });

    await waitFor(() => {
      expect(result.current.descriptionData).toBe('yaml import');
    });

    expect(result.current.peopleData.items.some(item => item.id === '100')).toBe(true);
    expect(result.current.shiftTypeData.items.some(item => item.id === '300')).toBe(true);
    expect(result.current.dateData.groups).toContainEqual({ id: '200', members: ['01'], description: 'Date Group' });
    expect(result.current.peopleData.groups).toContainEqual({ id: '200', members: ['100'], description: '' });
    expect(result.current.shiftTypeData.groups).toContainEqual({ id: '400', members: ['300'], description: '' });
    // Optimization anonymizes people by default, which matches string member IDs only.
    const anonymized = anonymizeScheduleSpecStateWithMapping(result.current.savedState, {
      anonymizePeopleItems: true,
      anonymizePeopleGroups: false,
      removeDescriptions: true,
    });
    expect(anonymized.state.people.groups).toContainEqual({ id: '200', members: ['P1'] });

    const requirementPref = result.current.preferences.find(pref => pref.type === SHIFT_TYPE_REQUIREMENT) as
      | { date?: string[]; shiftType: string[]; qualifiedPeople: string[] }
      | undefined;
    const successionsPref = result.current.preferences.find(pref => pref.type === SHIFT_TYPE_SUCCESSIONS) as
      | { date?: string[]; person: string[]; pattern: string[] }
      | undefined;
    const requestPref = result.current.preferences.find(pref => pref.type === SHIFT_REQUEST) as
      | { date: string[]; person: string[]; shiftType: string[]; weight: number }
      | undefined;

    expect(requirementPref?.date).toEqual([ALL]);
    expect(requirementPref?.shiftType).toEqual(['300']);
    expect(requirementPref?.qualifiedPeople).toEqual(['100']);
    expect(successionsPref?.date).toEqual([ALL]);
    expect(successionsPref?.person).toEqual(['100']);
    expect(successionsPref?.pattern).toEqual(['300', OFF]);
    expect(requestPref?.date).toEqual(['01']);
    expect(requestPref?.weight).toBe(Infinity);

    const storedRaw = localStorage.getItem(STORAGE_KEY);
    expect(storedRaw).toContain('__INFINITY__');

    unmount();

    const { result: reloadedResult } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });
    await waitFor(() => {
      const reloadedRequest = reloadedResult.current.preferences.find(pref => pref.type === SHIFT_REQUEST) as
        | { weight: number }
        | undefined;
      expect(reloadedRequest?.weight).toBe(Infinity);
    });
  });

  it('replaces stale people and shift-type metadata when loading sparse YAML sections', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.loadFromYaml({
        apiVersion: 'alpha',
        people: {
          items: [{ id: 'Alice', description: 'Existing description', history: ['D'] }],
          groups: [{ id: 'Team A', members: ['Alice'], description: 'Existing group' }],
          history: [],
        },
        shiftTypes: {
          items: [{ id: 'D', description: 'Day' }],
          groups: [{ id: 'Day', members: ['D'], description: 'Existing shift group' }],
        },
      });
    });

    act(() => {
      result.current.loadFromYaml({
        apiVersion: 'alpha',
        people: {
          items: [{ id: 'Alice', description: '', history: [] }],
        },
        shiftTypes: {
          items: [{ id: 'N', description: '' }],
        },
      });
    });

    await waitFor(() => {
      expect(result.current.peopleData.items).toEqual([{ id: 'Alice', description: '', history: [] }]);
      expect(result.current.peopleData.groups).toEqual([expect.objectContaining({ id: 'ALL', members: ['Alice'] })]);
      expect(result.current.shiftTypeData.items).toEqual(
        expect.arrayContaining([
          { id: 'N', description: '' },
          expect.objectContaining({ id: 'OFF', description: 'Off shift type', isAutoGenerated: true }),
        ]),
      );
      expect(result.current.shiftTypeData.groups).toEqual([
        expect.objectContaining({ id: 'ALL', members: ['N'] }),
      ]);
    });
  });

  it('defaults omitted descriptions and person history when loading backend-shaped YAML', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.loadFromYaml({
        apiVersion: 'alpha',
        dates: {
          range: { startDate: '2025-01-01', endDate: '2025-01-06' },
          groups: [{ id: 'Weekend', members: ['04', '05'] }],
        },
        people: {
          items: [{ id: 'n1' }, { id: 'n2' }],
          groups: [{ id: 'Team A', members: ['n1'] }],
        },
        shiftTypes: {
          items: [{ id: 'D' }],
          groups: [{ id: 'Day', members: ['D'] }],
        },
      });
    });

    await waitFor(() => {
      expect(result.current.peopleData.items).toEqual([
        { id: 'n1', description: '', history: [] },
        { id: 'n2', description: '', history: [] },
      ]);
      expect(result.current.peopleData.groups).toEqual(
        expect.arrayContaining([{ id: 'Team A', members: ['n1'], description: '' }]),
      );
      expect(result.current.shiftTypeData.items).toEqual(
        expect.arrayContaining([{ id: 'D', description: '' }]),
      );
      expect(result.current.shiftTypeData.groups).toEqual(
        expect.arrayContaining([{ id: 'Day', members: ['D'], description: '' }]),
      );
      expect(result.current.dateData.groups).toEqual(
        expect.arrayContaining([{ id: 'Weekend', members: ['04', '05'], description: '' }]),
      );
    });
  });

  it('defaults omitted descriptions and person history when hydrating older stored state', async () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        state: {
          apiVersion: 'alpha',
          description: '',
          dates: { range: {}, items: [], groups: [] },
          people: { items: [{ id: 'n1' }], groups: [{ id: 'Team A', members: ['n1'] }] },
          shiftTypes: { items: [{ id: 'D' }], groups: [] },
          preferences: [],
        },
        history: [],
        currentHistoryIndex: 0,
      }),
    );

    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    await waitFor(() => {
      expect(result.current.peopleData.items).toEqual([{ id: 'n1', description: '', history: [] }]);
      expect(result.current.peopleData.groups).toEqual(
        expect.arrayContaining([{ id: 'Team A', members: ['n1'], description: '' }]),
      );
      expect(result.current.shiftTypeData.items).toEqual(
        expect.arrayContaining([{ id: 'D', description: '' }]),
      );
    });
  });

  it('repairs numeric group members saved by older YAML imports', async () => {
    const savedState = {
      apiVersion: 'alpha',
      description: '',
      dates: { range: {}, items: [], groups: [] },
      people: { items: [{ id: '1' }, { id: '2' }], groups: [{ id: 'Team A', members: [1, 2] }] },
      shiftTypes: { items: [{ id: '10' }], groups: [{ id: 'Shifts', members: [10] }] },
      preferences: [],
    };
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ state: savedState, history: [savedState], currentHistoryIndex: 0 }),
    );

    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    await waitFor(() => {
      expect(result.current.peopleData.groups).toEqual(
        expect.arrayContaining([{ id: 'Team A', members: ['1', '2'], description: '' }]),
      );
    });
    expect(result.current.shiftTypeData.groups).toEqual(
      expect.arrayContaining([{ id: 'Shifts', members: ['10'], description: '' }]),
    );
    expect(loadStateFromStorage().history[0].people.groups).toEqual(
      expect.arrayContaining([{ id: 'Team A', members: ['1', '2'], description: '' }]),
    );
  });

  it('sorts SHIFT_REQUEST preferences and date arrays in updatePreferencesByType', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.updateDateRange({
        startDate: new Date(Date.UTC(2026, 2, 1, 12)),
        endDate: new Date(Date.UTC(2026, 2, 3, 12)),
      });
    });

    await waitFor(() => {
      expect(result.current.dateData.items.map(item => item.id)).toEqual(['01', '02', '03']);
    });

    act(() => {
      result.current.updatePreferencesByType(SHIFT_REQUEST, [
        {
          type: SHIFT_REQUEST,
          person: ['Person 2'],
          date: ['03', '01'],
          shiftType: ['N'],
          weight: 10,
        },
        {
          type: SHIFT_REQUEST,
          person: ['Person 1'],
          date: ['02', '01'],
          shiftType: ['D'],
          weight: 5,
        },
        {
          type: SHIFT_REQUEST,
          person: ['Person 1'],
          date: ['03', '02'],
          shiftType: ['D'],
          weight: 1,
        },
        {
          type: SHIFT_REQUEST,
          person: ['Group 1'],
          date: ['03', '01'],
          shiftType: ['Day'],
          weight: 1,
        },
      ]);
    });

    await waitFor(() => {
      const requests = result.current.preferences.filter(pref => pref.type === SHIFT_REQUEST) as Array<{
        person: string[];
        shiftType: string[];
        date: string[];
        weight: number;
      }>;
      expect(requests).toHaveLength(4);
      expect(requests.map(req => [req.person[0], req.shiftType[0], req.weight])).toEqual([
        ['Person 1', 'D', 1],
        ['Person 1', 'D', 5],
        ['Person 2', 'N', 10],
        ['Group 1', 'Day', 1],
      ]);
      expect(requests[0].date).toEqual(['02', '03']);
      expect(requests[1].date).toEqual(['01', '02']);
      expect(requests[2].date).toEqual(['01', '03']);
      expect(requests[3].date).toEqual(['01', '03']);
    });
  });

  it('sorts SHIFT_TYPE_REQUIREMENT arrays in updatePreferencesByType', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.updateDateRange({
        startDate: new Date(Date.UTC(2026, 2, 1, 12)),
        endDate: new Date(Date.UTC(2026, 2, 3, 12)),
      });
    });

    await waitFor(() => {
      expect(result.current.dateData.items.map(item => item.id)).toEqual(['01', '02', '03']);
    });

    act(() => {
      result.current.updatePreferencesByType(SHIFT_TYPE_REQUIREMENT, [
        {
          type: SHIFT_TYPE_REQUIREMENT,
          date: [ALL, '03', '01'],
          shiftType: ['Night', 'E', 'D'],
          qualifiedPeople: ['Group 1', 'Person 2', 'Person 1'],
          requiredNumPeople: 1,
          weight: -1,
        },
      ]);
    });

    await waitFor(() => {
      const requirement = result.current.preferences.find(pref => pref.type === SHIFT_TYPE_REQUIREMENT) as
        | { date: string[]; shiftType: string[]; qualifiedPeople: string[] }
        | undefined;
      expect(requirement?.shiftType).toEqual(['D', 'E', 'Night']);
      expect(requirement?.qualifiedPeople).toEqual(['Person 1', 'Person 2', 'Group 1']);
      expect(requirement?.date).toEqual(['01', '03', ALL]);
    });
  });

  it('sorts unordered arrays for remaining preference types in updatePreferencesByType', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.updateDateRange({
        startDate: new Date(Date.UTC(2026, 2, 1, 12)),
        endDate: new Date(Date.UTC(2026, 2, 3, 12)),
      });
    });

    await waitFor(() => {
      expect(result.current.dateData.items.map(item => item.id)).toEqual(['01', '02', '03']);
    });

    act(() => {
      result.current.updatePreferencesByType(SHIFT_TYPE_SUCCESSIONS, [
        {
          type: SHIFT_TYPE_SUCCESSIONS,
          person: ['Group 1', 'Person 2', 'Person 1'],
          pattern: ['Night', 'D'],
          date: [ALL, '03', '01'],
          weight: -1,
        },
      ]);
    });

    await waitFor(() => {
      expect(result.current.preferences.some(pref => pref.type === SHIFT_TYPE_SUCCESSIONS)).toBe(true);
    });

    act(() => {
      result.current.updatePreferencesByType(SHIFT_COUNT, [
        {
          type: SHIFT_COUNT,
          person: ['Group 1', 'Person 2', 'Person 1'],
          countDates: [ALL, '03', '01'],
          countShiftTypes: ['Night', 'E', 'D'],
          expression: 'x >= T',
          target: 1,
          weight: -1,
        },
      ]);
    });

    await waitFor(() => {
      expect(result.current.preferences.some(pref => pref.type === SHIFT_COUNT)).toBe(true);
    });

    act(() => {
      result.current.updatePreferencesByType(SHIFT_AFFINITY, [
        {
          type: SHIFT_AFFINITY,
          date: [ALL, '03', '01'],
          people1: ['Group 1', 'Person 2', 'Person 1'],
          people2: ['Group 2', 'Person 3', 'Person 1'],
          shiftTypes: ['Night', 'E', 'D'],
          weight: 1,
        },
      ]);
    });

    await waitFor(() => {
      const successions = result.current.preferences.find(pref => pref.type === SHIFT_TYPE_SUCCESSIONS) as
        | { person: string[]; pattern: string[]; date: string[] }
        | undefined;
      const count = result.current.preferences.find(pref => pref.type === SHIFT_COUNT) as
        | { person: string[]; countDates: string[]; countShiftTypes: string[] }
        | undefined;
      const affinity = result.current.preferences.find(pref => pref.type === SHIFT_AFFINITY) as
        | { date: string[]; people1: string[]; people2: string[]; shiftTypes: string[] }
        | undefined;

      expect(successions?.person).toEqual(['Person 1', 'Person 2', 'Group 1']);
      expect(successions?.pattern).toEqual(['Night', 'D']);
      expect(successions?.date).toEqual(['01', '03', ALL]);
      expect(count?.person).toEqual(['Person 1', 'Person 2', 'Group 1']);
      expect(count?.countDates).toEqual(['01', '03', ALL]);
      expect(count?.countShiftTypes).toEqual(['D', 'E', 'Night']);
      expect(affinity?.date).toEqual(['01', '03', ALL]);
      expect(affinity?.people1).toEqual(['Person 1', 'Person 2', 'Group 1']);
      expect(affinity?.people2).toEqual(['Person 1', 'Person 3', 'Group 2']);
      expect(affinity?.shiftTypes).toEqual(['D', 'E', 'Night']);
    });
  });

  it('sorts unordered arrays in direct updatePreferences calls', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.updateDateRange({
        startDate: new Date(Date.UTC(2026, 2, 1, 12)),
        endDate: new Date(Date.UTC(2026, 2, 3, 12)),
      });
    });

    await waitFor(() => {
      expect(result.current.dateData.items.map(item => item.id)).toEqual(['01', '02', '03']);
    });

    act(() => {
      result.current.updatePreferences([
        {
          type: SHIFT_COUNT,
          person: ['Group 1', 'Person 2', 'Person 1'],
          countDates: [ALL, '03', '01'],
          countShiftTypes: ['Night', 'E', 'D'],
          expression: 'x >= T',
          target: 1,
          weight: -1,
        },
      ]);
    });

    await waitFor(() => {
      const count = result.current.preferences.find(pref => pref.type === SHIFT_COUNT) as
        | { person: string[]; countDates: string[]; countShiftTypes: string[] }
        | undefined;
      expect(count?.person).toEqual(['Person 1', 'Person 2', 'Group 1']);
      expect(count?.countDates).toEqual(['01', '03', ALL]);
      expect(count?.countShiftTypes).toEqual(['D', 'E', 'Night']);
    });
  });

  it('blocks reserved keyword mutations for people items/groups', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const initialItemCount = result.current.peopleData.items.length;
    const initialGroupCount = result.current.peopleData.groups.length;

    act(() => {
      result.current.addItem(DataType.PEOPLE, result.current.peopleData, ALL, [], '');
      result.current.deleteGroup(DataType.PEOPLE, result.current.peopleData, ALL);
    });

    await waitFor(() => {
      expect(result.current.peopleData.items.length).toBe(initialItemCount);
      expect(result.current.peopleData.groups.length).toBe(initialGroupCount);
    });

    expect(errorSpy).toHaveBeenCalled();
  });

  it('deleting a person cascades and removes invalid dependent preferences', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.loadFromYaml({
        apiVersion: 'alpha',
        description: 'cascade test',
        dates: {
          range: { startDate: '2026-05-01', endDate: '2026-05-01' },
          items: [{ id: '01', description: 'Date 1' }],
          groups: [],
        },
        people: {
          items: [
            { id: 'P1', description: '', history: [] },
            { id: 'P2', description: '', history: [] },
          ],
          groups: [],
          history: [],
        },
        shiftTypes: {
          items: [{ id: 'D', description: 'Day' }],
          groups: [],
        },
        preferences: [
          { type: SHIFT_REQUEST, person: ['P1'], date: ['01'], shiftType: ['D'], weight: 1 },
          {
            type: SHIFT_COUNT,
            person: ['P1'],
            countDates: ['01'],
            countShiftTypes: ['D'],
            expression: 'x >= T',
            target: 1,
            weight: 2,
          },
          {
            type: SHIFT_AFFINITY,
            date: ['01'],
            people1: ['P1'],
            people2: ['P2'],
            shiftTypes: ['D'],
            weight: 3,
          },
        ],
        export: { formatting: [] },
      });
    });

    await waitFor(() => {
      expect(result.current.peopleData.items.some(item => item.id === 'P1')).toBe(true);
      expect(result.current.preferences.length).toBeGreaterThan(1);
    });

    act(() => {
      result.current.deleteItem(DataType.PEOPLE, result.current.peopleData, 'P1');
    });

    await waitFor(() => {
      expect(result.current.peopleData.items.some(item => item.id === 'P1')).toBe(false);
      expect(result.current.preferences.some(pref => pref.type === SHIFT_REQUEST)).toBe(false);
      expect(result.current.preferences.some(pref => pref.type === SHIFT_COUNT)).toBe(false);
      expect(result.current.preferences.some(pref => pref.type === SHIFT_AFFINITY)).toBe(false);
    });
  });

  it('handles keyboard shortcuts for undo and redo', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.addPersonHistory('Person 1', 'D');
    });

    await waitFor(() => {
      const person = result.current.peopleData.items.find(item => item.id === 'Person 1');
      expect(person?.history).toEqual(['D']);
    });

    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }));
    });

    await waitFor(() => {
      const person = result.current.peopleData.items.find(item => item.id === 'Person 1');
      expect(person?.history).toEqual([]);
    });

    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'y', ctrlKey: true, bubbles: true }));
    });

    await waitFor(() => {
      const person = result.current.peopleData.items.find(item => item.id === 'Person 1');
      expect(person?.history).toEqual(['D']);
    });
  });

  it('propagates people ID renames across all preference types via updateItem and updateGroup', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.loadFromYaml({
        apiVersion: 'alpha',
        description: 'rename propagation',
        dates: {
          range: { startDate: '2026-06-01', endDate: '2026-06-01' },
          items: [{ id: '01', description: 'Date 1' }],
          groups: [],
        },
        people: {
          items: [
            { id: 'P1', description: '', history: [] },
            { id: 'P2', description: '', history: [] },
          ],
          groups: [{ id: 'G1', members: ['P1'], description: '' }],
          history: [],
        },
        shiftTypes: {
          items: [{ id: 'D', description: 'Day' }],
          groups: [],
        },
        preferences: [
          {
            type: SHIFT_TYPE_REQUIREMENT,
            shiftType: ['D'],
            requiredNumPeople: 1,
            qualifiedPeople: ['P1', 'G1'],
            date: ['01'],
            weight: 1,
          },
          { type: SHIFT_REQUEST, person: ['G1'], date: ['01'], shiftType: ['D'], weight: 2 },
          { type: SHIFT_TYPE_SUCCESSIONS, person: ['P1'], pattern: ['D'], date: ['01'], weight: 3 },
          {
            type: SHIFT_COUNT,
            person: ['G1'],
            countDates: ['01'],
            countShiftTypes: ['D'],
            expression: 'x >= T',
            target: 1,
            weight: 4,
          },
          {
            type: SHIFT_AFFINITY,
            date: ['01'],
            people1: ['P1'],
            people2: ['G1'],
            shiftTypes: ['D'],
            weight: 5,
          },
        ],
        export: { formatting: [] },
      });
    });

    await waitFor(() => {
      expect(result.current.peopleData.items.some(item => item.id === 'P1')).toBe(true);
      expect(result.current.peopleData.groups.some(group => group.id === 'G1')).toBe(true);
    });

    act(() => {
      result.current.updateItem(DataType.PEOPLE, result.current.peopleData, 'P1', 'P1X');
    });

    await waitFor(() => {
      expect(result.current.peopleData.items.some(item => item.id === 'P1X')).toBe(true);
    });

    act(() => {
      result.current.updateGroup(DataType.PEOPLE, result.current.peopleData, 'G1', 'G1X');
    });

    await waitFor(() => {
      const requirement = result.current.preferences.find(pref => pref.type === SHIFT_TYPE_REQUIREMENT) as
        | { qualifiedPeople: string[] }
        | undefined;
      const request = result.current.preferences.find(pref => pref.type === SHIFT_REQUEST) as
        | { person: string[] }
        | undefined;
      const successions = result.current.preferences.find(pref => pref.type === SHIFT_TYPE_SUCCESSIONS) as
        | { person: string[] }
        | undefined;
      const count = result.current.preferences.find(pref => pref.type === SHIFT_COUNT) as
        | { person: string[] }
        | undefined;
      const affinity = result.current.preferences.find(pref => pref.type === SHIFT_AFFINITY) as
        | { people1: string[]; people2: string[] }
        | undefined;

      expect(requirement?.qualifiedPeople).toEqual(['P1X', 'G1X']);
      expect(request?.person).toEqual(['G1X']);
      expect(successions?.person).toEqual(['P1X']);
      expect(count?.person).toEqual(['G1X']);
      expect(affinity?.people1).toEqual(['P1X']);
      expect(affinity?.people2).toEqual(['G1X']);
    });
  });

  it('logs and ignores out-of-bounds updatePersonHistory operations', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    act(() => {
      result.current.updatePersonHistory('Person 1', 5, 'N');
    });

    await waitFor(() => {
      const person = result.current.peopleData.items.find(item => item.id === 'Person 1');
      expect(person?.history).toEqual([]);
    });

    expect(errorSpy).toHaveBeenCalled();
  });

  it('caps history length to MAX_HISTORY_SIZE through repeated updates', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      for (let i = 0; i < 60; i++) {
        result.current.addPersonHistory('Person 1', 'D');
      }
    });

    await waitFor(() => {
      const person = result.current.peopleData.items.find(item => item.id === 'Person 1');
      expect(person?.history?.length).toBe(60);
    });

    const storedRaw = localStorage.getItem(STORAGE_KEY);
    expect(storedRaw).not.toBeNull();
    const saved = JSON.parse(storedRaw!);
    expect(saved.history.length).toBeLessThanOrEqual(50);
    expect(saved.currentHistoryIndex).toBe(saved.history.length - 1);
  });

  it('keeps state unchanged when undo/redo are called at boundaries', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    // At initial boundary: undo should be a no-op.
    act(() => {
      result.current.undo();
    });

    await waitFor(() => {
      const person = result.current.peopleData.items.find(item => item.id === 'Person 1');
      expect(person?.history).toEqual([]);
    });

    // Move to non-empty state then test both end boundaries.
    act(() => {
      result.current.addPersonHistory('Person 1', 'D');
    });

    await waitFor(() => {
      const person = result.current.peopleData.items.find(item => item.id === 'Person 1');
      expect(person?.history).toEqual(['D']);
    });

    // At latest boundary: redo should be a no-op.
    act(() => {
      result.current.redo();
    });

    await waitFor(() => {
      const person = result.current.peopleData.items.find(item => item.id === 'Person 1');
      expect(person?.history).toEqual(['D']);
    });

    // Go back once, then beyond lower boundary.
    act(() => {
      result.current.undo();
    });

    await waitFor(() => {
      const person = result.current.peopleData.items.find(item => item.id === 'Person 1');
      expect(person?.history).toEqual([]);
    });
  });

  it('logs and skips invalid SHIFT_REQUEST entries with empty date arrays', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    act(() => {
      result.current.updateDateRange({
        startDate: new Date(Date.UTC(2026, 7, 1, 12)),
        endDate: new Date(Date.UTC(2026, 7, 2, 12)),
      });
    });

    await waitFor(() => {
      expect(result.current.dateData.items.map(item => item.id)).toEqual(['01', '02']);
    });

    act(() => {
      result.current.updatePreferencesByType(SHIFT_REQUEST, [
        {
          type: SHIFT_REQUEST,
          person: ['Person 1'],
          date: [],
          shiftType: ['D'],
          weight: 1,
        },
      ]);
    });

    await waitFor(() => {
      const requests = result.current.preferences.filter(pref => pref.type === SHIFT_REQUEST) as Array<{ date: string[] }>;
      expect(requests).toHaveLength(1);
      expect(requests[0].date).toEqual([]);
    });

    expect(errorSpy).toHaveBeenCalled();
  });

  it('restores the formatting defaults on omission and clears them with an empty list', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.updateExportFormatting([
        {
          type: 'row',
          people: ['Person 1'],
          backgroundColor: '#ffffff',
        },
      ]);
    });

    await waitFor(() => {
      expect(result.current.exportData.formatting).toHaveLength(1);
    });

    act(() => {
      result.current.updateExportFormatting(undefined);
    });

    await waitFor(() => {
      expect(result.current.exportData).toBeUndefined();
      expect(result.current.effectiveExportData.formatting).toEqual([{ type: 'defaults' }]);
    });

    act(() => {
      result.current.updateExportFormatting([]);
    });
    expect(result.current.exportData.formatting).toEqual([]);
    expect(result.current.effectiveExportData.formatting).toEqual([]);
  });

  it('keeps display value cell rules through YAML round trips and rejects mixed targets', () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });
    act(() => {
      result.current.loadFromYaml({
        people: { items: [{ id: 'P1', description: '' }], groups: [] },
        shiftTypes: { items: [{ id: 'D', description: '' }], groups: [] },
        export: {
          formatting: [
            { type: 'cell', people: ['ALL'], dates: ['ALL'], displayValues: ['D', 1], backgroundColor: '#fef9c3' },
            { type: 'defaults' },
          ],
          extraColumns: [],
          extraRows: [],
        },
      });
    });
    const expected = { type: 'cell', people: ['ALL'], dates: ['ALL'], displayValues: ['D', '1'], backgroundColor: '#fef9c3' };
    expect(result.current.exportData?.formatting?.[0]).toEqual(expected);
    const serialized = generateYamlFromState(result.current.savedState);
    act(() => result.current.loadFromYaml(yaml.load(serialized)));
    expect(result.current.exportData?.formatting?.[0]).toEqual(expected);
    act(() => result.current.deleteItem(DataType.SHIFT_TYPES, result.current.shiftTypeData, 'D'));
    expect(result.current.exportData?.formatting?.[0]).toEqual(expected);

    for (const rule of [
      { type: 'cell', people: ['ALL'], dates: ['ALL'], shiftTypes: ['ALL'], displayValues: ['D'], fontColor: '#000000' },
      { type: 'cell', people: ['ALL'], dates: ['ALL'], displayValues: [], fontColor: '#000000' },
      { type: 'cell', people: ['ALL'], dates: ['ALL'], displayValues: ['D\nE'], fontColor: '#000000' },
    ]) {
      expect(() => result.current.loadFromYaml({ export: { formatting: [rule] } }))
        .toThrow('needs either shift types or a list of single-line display values');
    }
  });

  it('keeps count styles through YAML round trips and rejects unknown comparisons', () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });
    const rule = {
      type: 'row', matchHeader: 'Senior N', fontColor: '#dc2626', bold: true, alert: true,
      when: [{
        type: 'shiftTypeRequirement', labels: ['night regular staffing', 'night senior staffing'], compare: 'below',
        compareTo: 'preferred', reduction: 'sum',
      }],
    };
    act(() => result.current.loadFromYaml({ export: { formatting: [rule] } }));
    expect(result.current.exportData?.formatting).toEqual([rule]);
    const serialized = generateYamlFromState(result.current.savedState);
    act(() => result.current.loadFromYaml(yaml.load(serialized)));
    expect(result.current.exportData?.formatting).toEqual([rule]);

    for (const change of [{ compareTo: undefined }, { compareTo: 'preferredOrRequired' }, { reduction: 'max' }]) {
      const invalid = { ...rule, when: [{ ...rule.when[0], ...change }] };
      expect(() => result.current.loadFromYaml({ export: { formatting: [invalid] } }))
        .toThrow('export.formatting[0] needs a count header and a matching count condition.');
    }
  });

  it('keeps leading columns through YAML round trips and updates people references', () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });
    const layoutColumns = [
      { type: 'person id', header: '人員' },
      {
        type: 'people display',
        header: '身分',
        peopleDisplay: [
          { people: ['ALL'], displayValue: '一般' },
          { people: ['Senior'], displayValue: '資深' },
          { people: ['P2'], displayValue: '組長' },
        ],
      },
      { type: 'freeze' },
      { type: 'history' },
      // Person ID and History columns can repeat in any order.
      { type: 'person id', header: 'Again' },
      { type: 'history', header: 'Past' },
      { type: 'dates' },
    ];
    act(() => {
      result.current.loadFromYaml({
        people: {
          items: [{ id: 'P1', description: '' }, { id: 'P2', description: '' }],
          groups: [{ id: 'Senior', members: ['P1'], description: '' }],
        },
        export: { columns: layoutColumns, formatting: [{ type: 'defaults' }], extraRows: [] },
      });
    });
    expect(result.current.exportData?.columns).toEqual(layoutColumns);
    const previous = result.current.exportData;
    const serialized = generateYamlFromState(result.current.savedState);
    act(() => result.current.loadFromYaml(yaml.load(serialized)));
    expect(result.current.exportData).toEqual(previous);

    act(() => result.current.updateGroup(DataType.PEOPLE, result.current.peopleData, 'Senior', 'Lead'));
    act(() => result.current.updateItem(DataType.PEOPLE, result.current.peopleData, 'P2', 'P2X'));
    expect(result.current.exportData?.columns?.[1]).toEqual({
      type: 'people display',
      header: '身分',
      peopleDisplay: [
        { people: ['ALL'], displayValue: '一般' },
        { people: ['Lead'], displayValue: '資深' },
        { people: ['P2X'], displayValue: '組長' },
      ],
    });
    act(() => result.current.deleteItem(DataType.PEOPLE, result.current.peopleData, 'P2X'));
    expect(result.current.exportData?.columns?.[1]).toMatchObject({
      peopleDisplay: [{ people: ['ALL'], displayValue: '一般' }, { people: ['Lead'], displayValue: '資深' }],
    });

    for (const [columns, message] of [
      [[{ type: 'defaults' }, { type: 'defaults' }], 'Columns needs one Dates block'],
      [[{ type: 'person id' }, { type: 'freeze' }, { type: 'freeze' }], 'at most one Freeze'],
      [[{ type: 'person id' }, { type: 'freeze', header: 'F' }], 'Invalid leading column'],
      [[{ type: 'person id' }, { type: 'freeze', description: 'F' }], 'Invalid leading column'],
      [[{ type: 'person id' }, { type: 'people display', header: 'R', peopleDisplay: [
        { people: ['Missing'], displayValue: 'X' },
      ] }], 'known people or groups'],
      [[{ type: 'person id', extra: true }], 'Invalid leading column'],
    ] as const) {
      const withDates = columns.some(column => column.type === 'defaults') ? columns : [...columns, { type: 'dates' }];
      expect(() => result.current.loadFromYaml({ export: { columns: withDates } })).toThrow(message);
    }
    expect(result.current.exportData?.columns?.[0]).toEqual({ type: 'person id', header: '人員' });
  });

  it('round-trips both ordered Defaults lists and keeps them when shift types change', () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });
    const columns = [{ type: 'defaults' }, { type: 'freeze' }];
    const shiftDisplay = [{ type: 'defaults' }, { shiftTypes: ['D'], displayValue: 'Day' }];
    act(() => result.current.loadFromYaml({ shiftTypes: { items: [{ id: 'D' }] }, export: { columns, shiftDisplay } }));
    const serialized = generateYamlFromState(result.current.savedState);
    act(() => result.current.loadFromYaml(yaml.load(serialized)));
    expect(result.current.exportData).toMatchObject({ columns, shiftDisplay });
    act(() => result.current.updateItem(DataType.SHIFT_TYPES, result.current.shiftTypeData, 'D', 'Day'));
    expect(result.current.exportData?.shiftDisplay).toEqual([{ type: 'defaults' }, { shiftTypes: ['Day'], displayValue: 'Day' }]);
    act(() => result.current.deleteItem(DataType.SHIFT_TYPES, result.current.shiftTypeData, 'Day'));
    // Only Defaults remain, so the saved layout leaves the list out.
    expect(result.current.exportData?.shiftDisplay).toBeUndefined();
    act(() => result.current.updateExportConfig({ ...result.current.exportData, columns: [{ type: 'dates' }] }));
    expect(result.current.exportData?.columns).toEqual([{ type: 'dates' }]);
    expect(() => result.current.loadFromYaml({ export: { shiftDisplay: [{ type: 'defaults' }, { type: 'defaults' }] } }))
      .toThrow('allows one Defaults entry');
  });

  it('keeps counts and style rules on the cells of a renamed shift type that shows its ID', () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });
    act(() => result.current.loadFromYaml({
      shiftTypes: { items: [{ id: 'N' }, { id: 'N1' }, { id: 'A' }, { id: 'E' }] },
      export: {
        shiftDisplay: [{ shiftTypes: ['N1'], displayValue: 'N' }, { shiftTypes: ['E'], displayValue: 'Eve' }],
        columns: [
          { type: 'defaults' },
          { type: 'count', header: 'A', countDisplayValues: ['A'], countDisplayValueCoefficients: [['A', 3]], countDates: ['ALL'] },
          { type: 'count', header: 'E', countDisplayValues: ['E', 'Eve'], countDates: ['ALL'] },
        ],
        rows: [
          { type: 'defaults' },
          {
            type: 'count', header: 'N Count', countDisplayValues: ['N', 'O'],
            countDisplayValueCoefficients: [['N', 2]], countPeople: ['ALL'],
          },
        ],
        formatting: [{ type: 'cell', people: ['ALL'], dates: ['ALL'], displayValues: ['N'], backgroundColor: '#dbeafe' }],
      },
    }));

    // N1 still shows N, so N stays and NIGHT joins it with the same weight.
    act(() => result.current.updateItem(DataType.SHIFT_TYPES, result.current.shiftTypeData, 'N', 'NIGHT'));
    expect(result.current.exportData?.rows?.[1]).toMatchObject({
      countDisplayValues: ['N', 'NIGHT', 'O'], countDisplayValueCoefficients: [['N', 2], ['NIGHT', 2]],
    });
    expect(result.current.exportData?.formatting?.[0]).toMatchObject({ displayValues: ['N', 'NIGHT'] });

    // No other shift type shows A, so AM replaces it.
    act(() => result.current.updateItem(DataType.SHIFT_TYPES, result.current.shiftTypeData, 'A', 'AM'));
    expect(result.current.exportData?.columns?.[1]).toMatchObject({
      countDisplayValues: ['AM'], countDisplayValueCoefficients: [['AM', 3]],
    });

    // E shows Eve through its Shift Display rule, so the rename leaves the shown text and the counts alone.
    act(() => result.current.updateItem(DataType.SHIFT_TYPES, result.current.shiftTypeData, 'E', 'EVE'));
    expect(result.current.exportData?.columns?.[2]).toMatchObject({ countDisplayValues: ['E', 'Eve'] });
  });

  it('keeps counts and style rules on the same cells when Shift Display text or the template changes', () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });
    act(() => result.current.loadFromYaml({
      shiftTypes: { items: [{ id: 'N' }, { id: 'D' }, { id: 'D+' }] },
      export: {
        shiftDisplay: [{ type: 'defaults' }, { shiftTypes: ['N'], displayValue: 'N' }],
        columns: [
          { type: 'defaults' },
          { type: 'count', header: 'Day', countDisplayValues: ['D', 'D+'], countDates: ['ALL'] },
          { type: 'count', header: 'Plus', countDisplayValues: ['D+'], countDates: ['ALL'] },
          { type: 'count', header: 'Off', countDisplayValues: [''], countDates: ['ALL'] },
        ],
        rows: [
          { type: 'defaults' },
          { type: 'count', header: 'N Count', countDisplayValues: ['N'], countDisplayValueCoefficients: [['N', 2]], countPeople: ['ALL'] },
        ],
        formatting: [{ type: 'cell', people: ['ALL'], dates: ['ALL'], displayValues: ['N'], backgroundColor: '#dbeafe' }],
      },
    }));
    const setShiftDisplay = (...rules: { shiftTypes: string[]; displayValue: string }[]) => act(() => (
      result.current.updateExportConfig({ ...result.current.exportData, shiftDisplay: [{ type: 'defaults' }, ...rules] })
    ));

    setShiftDisplay({ shiftTypes: ['N'], displayValue: '夜' });
    expect(result.current.exportData?.rows?.[1]).toMatchObject({
      countDisplayValues: ['夜'], countDisplayValueCoefficients: [['夜', 2]],
    });
    expect(result.current.exportData?.formatting?.[0]).toMatchObject({ displayValues: ['夜'] });

    // D+ now shows D like D. The Day count still covers the same shift types, but Plus would also cover D.
    setShiftDisplay({ shiftTypes: ['N'], displayValue: '夜' }, { shiftTypes: ['D+'], displayValue: 'D' });
    expect(result.current.exportData?.columns?.[1]).toMatchObject({ countDisplayValues: ['D'] });
    expect(result.current.exportData?.columns?.[2]).toMatchObject({ countDisplayValues: ['D+'] });

    // The nurse ward template shows days off as O instead of a blank cell.
    act(() => result.current.updateExportConfig({ ...result.current.exportData, template: 'nurse-ward-compact' }));
    expect(result.current.exportData?.columns?.[3]).toMatchObject({ countDisplayValues: ['O'] });

    // A blank cell can also be another shift type, so a change to a blank is skipped.
    setShiftDisplay({ shiftTypes: ['N'], displayValue: '' });
    expect(result.current.exportData?.rows?.[1]).toMatchObject({ countDisplayValues: ['夜'] });
  });

  it('follows a display change only when each count keeps its shift types and their weights', () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });
    act(() => result.current.loadFromYaml({
      shiftTypes: { items: [{ id: 'D' }, { id: 'E' }, { id: 'N' }] },
      export: {
        columns: [
          { type: 'defaults' },
          { type: 'count', header: 'D only', countDisplayValues: ['D'], countDates: ['ALL'] },
          { type: 'count', header: 'D and E', countDisplayValues: ['D', 'E'], countDates: ['ALL'] },
          {
            type: 'count', header: 'Weighted', countDisplayValues: ['D', 'E'],
            countDisplayValueCoefficients: [['D', 2], ['E', 3]], countDates: ['ALL'],
          },
          {
            type: 'count', header: 'Night', countDisplayValues: ['N', 'NIGHT'],
            countDisplayValueCoefficients: [['N', 2]], countDates: ['ALL'],
          },
        ],
      },
    }));
    const columns = () => result.current.exportData?.columns;

    // One edit makes D and E show W, so only the count that covered both can follow it.
    act(() => result.current.updateExportConfig({
      ...result.current.exportData, shiftDisplay: [{ type: 'defaults' }, { shiftTypes: ['D', 'E'], displayValue: 'W' }],
    }));
    expect(columns()?.[1]).toMatchObject({ countDisplayValues: ['D'] });
    expect(columns()?.[2]).toEqual(expect.objectContaining({ countDisplayValues: ['W'] }));
    expect(columns()?.[2]).not.toHaveProperty('countDisplayValueCoefficients');
    // D and E count with different weights, and one value cannot keep both.
    expect(columns()?.[3]).toMatchObject({ countDisplayValues: ['D', 'E'], countDisplayValueCoefficients: [['D', 2], ['E', 3]] });

    // No cell showed NIGHT before the rename, so N's cells keep their weight.
    act(() => result.current.updateItem(DataType.SHIFT_TYPES, result.current.shiftTypeData, 'N', 'NIGHT'));
    expect(columns()?.[4]).toMatchObject({ countDisplayValues: ['NIGHT'], countDisplayValueCoefficients: [['NIGHT', 2]] });
  });

  it('keeps weighted counts and styles on the same shift through Compact group changes', () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });
    act(() => result.current.loadFromYaml({
      shiftTypes: { items: [{ id: 'D1' }] },
      export: {
        template: 'nurse-ward-compact',
        extraColumns: [{
          type: 'count', header: 'Work', countDates: ['ALL'], countDisplayValues: ['D1'], countDisplayValueCoefficients: [['D1', 2]],
        }],
        formatting: [{ type: 'cell', people: ['ALL'], dates: ['ALL'], displayValues: ['D1'], fontColor: '#dc2626' }],
      },
    }));
    const checkDisplayValue = (value: string) => {
      expect(result.current.exportData.extraColumns?.[0]).toMatchObject({
        countDisplayValues: [value], countDisplayValueCoefficients: [[value, 2]],
      });
      expect(result.current.exportData.formatting?.[0]).toMatchObject({ displayValues: [value] });
    };

    act(() => result.current.addGroup(DataType.SHIFT_TYPES, result.current.shiftTypeData, 'Day', ['D1']));
    checkDisplayValue('D');
    act(() => result.current.updateGroup(DataType.SHIFT_TYPES, result.current.shiftTypeData, 'Day', 'Days'));
    checkDisplayValue('D1');
    act(() => result.current.updateGroup(DataType.SHIFT_TYPES, result.current.shiftTypeData, 'Days', 'Day'));
    checkDisplayValue('D');
    act(() => result.current.removeItemFromGroup(DataType.SHIFT_TYPES, result.current.shiftTypeData, 'D1', 'Day'));
    checkDisplayValue('D1');
    act(() => result.current.updateItem(DataType.SHIFT_TYPES, result.current.shiftTypeData, 'D1', 'D1', ['Day']));
    checkDisplayValue('D');
    act(() => result.current.deleteGroup(DataType.SHIFT_TYPES, result.current.shiftTypeData, 'Day'));
    checkDisplayValue('D1');
  });

  it('follows the Compact OFF display when a working shift takes its old label', () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });
    act(() => result.current.loadFromYaml({
      shiftTypes: { items: [{ id: 'A' }, { id: 'B' }] },
      export: {
        template: 'nurse-ward-compact',
        columns: [
          { type: 'defaults' },
          { type: 'count', header: 'Days off', countDates: ['ALL'], countDisplayValues: ['O'], countDisplayValueCoefficients: [['O', 2]] },
          { type: 'count', header: 'A count', countDates: ['ALL'], countDisplayValues: ['A'] },
        ],
        formatting: [{ type: 'cell', people: ['ALL'], dates: ['ALL'], displayValues: ['O'], fontColor: '#dc2626' }],
      },
    }));
    const offCount = () => result.current.exportData.columns?.[1];
    const offStyle = () => result.current.exportData.formatting?.[0];
    act(() => result.current.updateItem(DataType.SHIFT_TYPES, result.current.shiftTypeData, 'B', 'C'));
    expect(offCount()).toMatchObject({ countDisplayValues: ['O'], countDisplayValueCoefficients: [['O', 2]] });
    expect(offStyle()).toMatchObject({ displayValues: ['O'] });

    act(() => result.current.updateItem(DataType.SHIFT_TYPES, result.current.shiftTypeData, 'A', 'O'));
    expect(offCount()).toMatchObject({ countDisplayValues: ['OFF'], countDisplayValueCoefficients: [['OFF', 2]] });
    expect(offStyle()).toMatchObject({ displayValues: ['OFF'] });
    expect(result.current.exportData.columns?.[2]).toMatchObject({ countDisplayValues: ['O'] });
  });

  it('carries count weights with shifts when their display values swap', () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });
    act(() => result.current.loadFromYaml({
      shiftTypes: { items: [{ id: 'A' }, { id: 'B' }] },
      export: {
        shiftDisplay: [{ shiftTypes: ['A'], displayValue: 'B' }, { shiftTypes: ['B'], displayValue: 'Z' }],
        extraColumns: [{
          type: 'count', header: 'Weighted shifts', countDates: ['ALL'],
          countDisplayValues: ['B', 'Z'], countDisplayValueCoefficients: [['B', 2], ['Z', 3]],
        }],
      },
    }));
    act(() => result.current.updateExportConfig({
      ...result.current.exportData, shiftDisplay: [{ shiftTypes: ['A'], displayValue: 'Z' }],
    }));

    expect(result.current.exportData.extraColumns?.[0]).toMatchObject({
      countDisplayValues: ['Z', 'B'], countDisplayValueCoefficients: [['Z', 2], ['B', 3]],
    });
  });

  it('updates counts but keeps style values valid when a shift display grows past the style limit', () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });
    act(() => result.current.loadFromYaml({
      shiftTypes: { items: [{ id: 'D' }] },
      export: {
        columns: [{ type: 'defaults' }, { type: 'count', header: 'D', countDisplayValues: ['D'], countDates: ['ALL'] }],
        formatting: [{ type: 'cell', people: ['ALL'], dates: ['ALL'], displayValues: ['D'], fontColor: '#ff0000' }],
      },
    }));
    const displayValue = 'x'.repeat(256);
    act(() => result.current.updateExportConfig({
      ...result.current.exportData, shiftDisplay: [{ shiftTypes: ['D'], displayValue }],
    }));
    expect(result.current.exportData.columns?.[1]).toMatchObject({ countDisplayValues: [displayValue] });
    expect(result.current.exportData.formatting?.[0]).toMatchObject({ displayValues: ['D'] });
  });

  it('keeps shift request labels and rejects labels the cell editor cannot edit', () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });
    const request = { type: 'shift request', person: 'P1', date: '01', shiftType: 'D', weight: 1 };
    const base = { people: { items: [{ id: 'P1' }] }, shiftTypes: { items: [{ id: 'D' }] } };
    act(() => result.current.loadFromYaml({ ...base, preferences: [{ ...request, labels: ['primary shift', 'vacation'] }] }));
    expect(result.current.savedState.preferences).toEqual([expect.objectContaining({ labels: ['primary shift', 'vacation'] })]);
    act(() => result.current.loadFromYaml({ ...base, preferences: [{ ...request, labels: null }] }));
    expect(result.current.savedState.preferences[0]).not.toHaveProperty('labels');
    for (const labels of [['a,b'], [' vacation'], ['vacation', 'vacation'], 'vacation']) {
      expect(() => result.current.loadFromYaml({ ...base, preferences: [{ ...request, labels }] }))
        .toThrow('preferences[0].labels must list unique labels without commas or surrounding spaces.');
    }
  });

  it('accepts absent shift count and staffing labels and rejects malformed labels', () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });
    const base = { people: { items: [{ id: 'P1' }] }, shiftTypes: { items: [{ id: 'D' }] } };
    const preferences = [
      { type: 'shift count', person: 'ALL', countDates: 'ALL', countShiftTypes: 'OFF', expression: 'x >= T', target: 1, weight: 1 },
      { type: 'shift type requirement', shiftType: 'D', requiredNumPeople: 1, weight: -1 },
    ];
    for (const preference of preferences) {
      act(() => result.current.loadFromYaml({ ...base, preferences: [{ ...preference, labels: ['total off target'] }] }));
      expect(result.current.savedState.preferences).toEqual([expect.objectContaining({ labels: ['total off target'] })]);
      act(() => result.current.loadFromYaml({ ...base, preferences: [{ ...preference, labels: null }] }));
      expect(result.current.savedState.preferences[0]).not.toHaveProperty('labels');
      // A single string would break the Labels field of the edit form.
      for (const labels of ['total off target', ['a,b'], [' target']]) {
        expect(() => result.current.loadFromYaml({ ...base, preferences: [{ ...preference, labels }] }))
          .toThrow('preferences[0].labels must list labels without commas or surrounding spaces.');
      }
    }
  });

  it('rejects a style condition that is not a list of conditions', () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });
    const rule = { type: 'cell', people: ['ALL'], dates: ['ALL'], shiftTypes: ['ALL'], fontColor: '#dc2626' };
    const when = [{ type: 'shiftRequest', status: 'unmet', labels: ['primary'], requestShape: ['ALL'], weightRange: [1, Infinity] }];
    act(() => result.current.loadFromYaml({ export: { formatting: [{ ...rule, when }] } }));
    expect(result.current.exportData.formatting).toEqual([expect.objectContaining({ when })]);
    // Export Layout reads each condition, so another shape would break the page.
    for (const value of [{ status: 'unmet' }, [null], 'unmet']) {
      expect(() => result.current.loadFromYaml({ export: { formatting: [{ ...rule, when: value }] } }))
        .toThrow('export.formatting[0].when must list conditions.');
    }
    // The backend rejects these values too, so the importer does not keep them.
    for (const [field, value] of [
      ['labels', 'primary'], ['labels', []], ['requestShape', 'ALL'], ['requestShape', []],
      ['requestShape', ['person-to-date']], ['weightRange', 1], ['weightRange', [1]],
      ['status', 'Unmet'], ['presence', 'missing'], ['matchShift', 'requested'],
    ] as const) {
      expect(() => result.current.loadFromYaml({ export: { formatting: [{ ...rule, when: [{ ...when[0], [field]: value }] }] } }))
        .toThrow(`export.formatting[0].when[0].${field}`);
    }
    expect(() => result.current.loadFromYaml({ export: { formatting: [{ ...rule, when: [{ ...when[0], weight: 5 }] }] } }))
      .toThrow('export.formatting[0].when[0] has an unknown field weight.');
  });

  it('loads null Export Layout fields as omitted fields, as the backend does', () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });
    const cell = { type: 'cell', people: ['ALL'], dates: ['ALL'], displayValues: ['D'], fontColor: '#123456' };
    const rows = [{ type: 'header' }, { type: 'people' }, { type: 'count', header: 'Day', countDisplayValues: ['D'], countPeople: ['ALL'] }];
    act(() => result.current.loadFromYaml({
      export: {
        columns: null,
        rows: [...rows.slice(0, 2), { ...rows[2], description: null, countColumnValues: null }],
        shiftDisplay: [{ shiftTypes: ['ALL'], displayValue: 'D', description: null }],
        formatting: [
          { ...cell, shiftTypes: null, description: null },
          { type: 'column', matchHeader: 'Day', dates: null, fontColor: '#dc2626',
            when: [{ type: 'shiftCount', labels: ['day'], compare: 'below', reduction: null }] },
        ],
      },
    }));
    expect(result.current.exportData).toEqual({
      rows,
      shiftDisplay: [{ shiftTypes: ['ALL'], displayValue: 'D' }],
      formatting: [
        cell,
        { type: 'column', matchHeader: 'Day', fontColor: '#dc2626', when: [{ type: 'shiftCount', labels: ['day'], compare: 'below' }] },
      ],
    });
    act(() => result.current.loadFromYaml({ export: { rows: null } }));
    expect(result.current.exportData).toEqual({});
    // These fields have a default that is not null, so the backend rejects null.
    for (const exportConfig of [
      { template: null }, { formatting: null }, { extraColumns: null }, { extraRows: null },
      { columns: [{ type: 'person id', header: null }, { type: 'dates' }] },
      { columns: [{ type: 'dates', weekdayLabels: null }] },
    ]) {
      expect(() => result.current.loadFromYaml({ export: exportConfig })).toThrow();
    }
  });

  it('reads unquoted dates in an Export Layout like quoted dates', () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });
    const load = (date: string) => yaml.load(`
dates: {range: {startDate: 2026-05-01, endDate: 2026-05-02}}
shiftTypes: {items: [{id: D}]}
export:
  columns:
    - {type: dates}
    - {type: count, header: Days, countDisplayValues: [D], countDates: [${date}]}
  formatting:
    - {type: cell, people: [ALL], dates: [${date}], shiftTypes: [D], bold: true}
`);
    act(() => result.current.loadFromYaml(load("'2026-05-01'")));
    const quoted = result.current.exportData;
    // js-yaml reads the unquoted date as a Date object.
    act(() => result.current.loadFromYaml(load('2026-05-01')));
    expect(result.current.exportData).toEqual(quoted);
  });

  it('stores the boolean that the backend reads from a style format', () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });
    const cell = { type: 'cell', people: ['ALL'], dates: ['ALL'], shiftTypes: ['ALL'] };
    // js-yaml keeps unquoted yes as text, and Python's YAML parser and Pydantic read it as true.
    act(() => result.current.loadFromYaml(yaml.load(`
export:
  formatting:
    - {type: cell, people: [ALL], dates: [ALL], shiftTypes: [ALL], bold: yes, underline: 0}
    - {type: cell, people: [ALL], dates: [ALL], shiftTypes: [ALL], bold: 'No', underline: 1}
`)));
    expect(result.current.exportData?.formatting).toEqual([
      { ...cell, bold: true, underline: false },
      { ...cell, bold: false, underline: true },
    ]);
  });

  it('uses Defaults for a retired style field set to null, as the backend does', () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });
    act(() => result.current.loadFromYaml({
      export: { formatting: [{ type: 'cell', people: ['ALL'], dates: ['ALL'], shiftTypes: ['ALL'], bold: true, appendText: null }] },
    }));
    expect(result.current.exportData).toBeUndefined();
    expect(result.current.yamlImportWarnings).toEqual([LEGACY_EXPORT_LAYOUT_WARNING]);
  });

  it('round-trips the export template and rejects an unknown one', () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });
    act(() => result.current.loadFromYaml({ export: { template: 'nurse-ward-compact' } }));
    const serialized = generateYamlFromState(result.current.savedState);
    act(() => result.current.loadFromYaml(yaml.load(serialized)));
    expect(result.current.exportData).toEqual({ template: 'nurse-ward-compact' });
    expect(() => result.current.loadFromYaml({ export: { template: 'ward' } }))
      .toThrow('Unknown export template "ward". Use one of: standard, nurse-ward-compact.');
  });

  it('loads an ordered Columns list and preserves it when a referenced person is renamed', () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });
    const columns = [
      { type: 'dates', weekdayLabels: 'zh-TW' },
      { type: 'people display', header: 'Role', peopleDisplay: [{ people: ['P1'], displayValue: 'Lead' }] },
      { type: 'history', displayFormat: 'per-day' },
      { type: 'default counts' },
    ];
    act(() => result.current.loadFromYaml({ people: { items: [{ id: 'P1' }] }, export: { columns } }));
    expect(result.current.exportData?.columns).toEqual(columns);
    expect(result.current.exportData?.extraColumns).toBeUndefined();
    expect(() => result.current.loadFromYaml({ export: { columns: [{ type: 'dates' }, { type: 'dates' }] } })).toThrow('one Dates block');
    expect(() => result.current.loadFromYaml({ export: { columns: [{ type: 'dates', weekdayLabels: 'fr' }] } })).toThrow('weekdayLabels');
    expect(() => result.current.loadFromYaml({
      export: { columns: [{ type: 'dates' }, { type: 'history', displayFormat: 'other' }] },
    })).toThrow('displayFormat');
    expect(result.current.exportData?.columns).toEqual(columns);
    act(() => result.current.updateItem(DataType.PEOPLE, result.current.peopleData, 'P1', 'P2'));
    expect(result.current.exportData?.columns?.[1]).toMatchObject({ peopleDisplay: [{ people: ['P2'], displayValue: 'Lead' }] });
    const serialized = generateYamlFromState(result.current.savedState);
    expect(serialized).toContain('columns:');
    expect(serialized).toContain('weekdayLabels: zh-TW');
    expect(serialized).toContain('displayFormat: per-day');
    expect(serialized).not.toContain('extraColumns:');
  });

  it('duplicates shift display rules under the original', () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });
    const roleColumn = { type: 'people display', header: 'Role', peopleDisplay: [{ people: ['ALL'], displayValue: 'Nurse' }] };
    act(() => {
      result.current.loadFromYaml({
        people: { items: [{ id: 'P1', description: '' }], groups: [] },
        shiftTypes: { items: [{ id: 'D', description: '' }], groups: [] },
        export: {
          shiftDisplay: [{ description: 'Day', shiftTypes: ['D'], displayValue: 'D' }, { shiftTypes: ['OFF'], displayValue: 'O' }],
          columns: [{ type: 'person id' }, roleColumn, { type: 'freeze' }, { type: 'history' }, { type: 'dates' }],
          formatting: [], extraRows: [],
        },
      });
    });

    act(() => result.current.duplicateExportShiftDisplayRule(0));
    expect(result.current.exportData?.shiftDisplay).toEqual([
      { description: 'Day', shiftTypes: ['D'], displayValue: 'D' },
      { description: 'Day copy', shiftTypes: ['D'], displayValue: 'D' },
      { shiftTypes: ['OFF'], displayValue: 'O' },
    ]);
  });

  it('keeps empty display values and an empty shift display list through YAML round trips', () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });
    // An empty list has no rules, so OFF shows OFF instead of the default blank cell.
    for (const shiftDisplay of [[{ shiftTypes: ['OFF'], displayValue: '' }, { shiftTypes: ['D'], displayValue: '' }], []]) {
      act(() => {
        result.current.loadFromYaml({
          shiftTypes: { items: [{ id: 'D', description: '' }], groups: [] },
          export: { shiftDisplay, formatting: [{ type: 'defaults' }], extraColumns: [{ type: 'defaults' }], extraRows: [{ type: 'defaults' }] },
        });
      });
      expect(result.current.exportData?.shiftDisplay).toEqual(shiftDisplay);
      act(() => result.current.loadFromYaml(yaml.load(generateYamlFromState(result.current.savedState))));
      expect(result.current.exportData?.shiftDisplay).toEqual(shiftDisplay);
    }
  });

  it('keeps descriptions of shift display rules and leading columns and rejects non-text ones', () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });
    const exportConfig = {
      shiftDisplay: [{ description: 'Day shifts', shiftTypes: ['D'], displayValue: 'D' }],
      columns: [
        { description: 'Staff ID', type: 'person id' },
        {
          description: 'Role of each person',
          type: 'people display',
          header: 'Role',
          peopleDisplay: [{ description: 'Fallback', people: ['ALL'], displayValue: 'Nurse' }],
        },
        { description: 'Past shifts', type: 'history' },
        { type: 'dates' },
      ],
      formatting: [{ type: 'defaults' }],
      extraRows: [],
    };
    act(() => {
      result.current.loadFromYaml({
        people: { items: [{ id: 'P1', description: '' }], groups: [] },
        shiftTypes: { items: [{ id: 'D', description: '' }], groups: [] },
        export: exportConfig,
      });
    });
    expect(result.current.exportData?.shiftDisplay).toEqual(exportConfig.shiftDisplay);
    expect(result.current.exportData?.columns).toEqual(exportConfig.columns);
    const previous = result.current.exportData;
    act(() => result.current.loadFromYaml(yaml.load(generateYamlFromState(result.current.savedState))));
    expect(result.current.exportData).toEqual(previous);

    for (const [exportPart, message] of [
      [{ shiftDisplay: [{ description: 1, shiftTypes: ['D'], displayValue: 'D' }] }, 'Invalid shift display rule'],
      [{ shiftDisplay: [{ shiftTypes: ['D'], displayValue: ' ' }] }, 'or an empty one for a blank cell'],
      [{ columns: [{ description: 1, type: 'person id' }, { type: 'dates' }] }, 'Invalid leading column'],
      [{ columns: [{ type: 'person id' }, { type: 'people display', header: 'R', peopleDisplay: [
        { description: 1, people: ['ALL'], displayValue: 'X' },
      ] }, { type: 'dates' }] }, 'Invalid people display rule'],
    ] as const) {
      expect(() => result.current.loadFromYaml({ export: exportPart })).toThrow(message);
    }
  });

  it('keeps shift display order through YAML round trips and updates group references', () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });
    act(() => {
      result.current.loadFromYaml({
        shiftTypes: {
          items: [{ id: 'D', description: '' }, { id: 'E', description: '' }],
          groups: [{ id: 'Evening', members: ['E'], description: '' }],
        },
        export: {
          shiftDisplay: [
            { shiftTypes: ['Evening'], displayValue: '01' },
            { shiftTypes: ['ALL'], displayValue: 'W' },
          ],
          formatting: [{ type: 'defaults' }],
          extraColumns: [{ type: 'defaults' }],
          extraRows: [{ type: 'defaults' }],
        },
      });
    });
    const previous = result.current.exportData;
    act(() => result.current.updateExportConfig(previous));
    // Saving leaves out the Defaults-only lists, which mean the same as omitted lists.
    expect(result.current.exportData).toEqual({ shiftDisplay: previous?.shiftDisplay });
    const serialized = generateYamlFromState(result.current.savedState);
    act(() => result.current.loadFromYaml(yaml.load(serialized)));
    expect(result.current.exportData).toEqual({ shiftDisplay: previous?.shiftDisplay });
    act(() => result.current.updateGroup(DataType.SHIFT_TYPES, result.current.shiftTypeData, 'Evening', 'Late'));
    expect(result.current.exportData?.shiftDisplay).toEqual([
      { shiftTypes: ['Late'], displayValue: '01' },
      { shiftTypes: ['ALL'], displayValue: 'W' },
    ]);
    act(() => result.current.deleteGroup(DataType.SHIFT_TYPES, result.current.shiftTypeData, 'Late'));
    expect(result.current.exportData?.shiftDisplay).toEqual([{ shiftTypes: ['ALL'], displayValue: 'W' }]);
    expect(() => result.current.loadFromYaml({
      export: { shiftDisplay: [{ shiftTypes: ['Missing'], displayValue: 'D' }] },
    })).toThrow('known shift types or groups');
    expect(result.current.exportData?.shiftDisplay).toEqual([{ shiftTypes: ['ALL'], displayValue: 'W' }]);
  });

  it('uses Defaults and preserves the Schedule Spec when importing a retired count', () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });
    act(() => {
      result.current.loadFromYaml({
        shiftTypes: { items: [{ id: 'D' }, { id: 'D+' }] },
        export: {
          shiftDisplay: [{ shiftTypes: ['D+'], displayValue: 'D' }],
          extraColumns: [{ type: 'count', header: 'Day shifts', countDates: ['ALL'], countShiftTypes: ['D+'] }],
        },
      });
    });
    expect(result.current.shiftTypeData.items.map(item => item.id)).toEqual(['D', 'D+', 'OFF']);
    expect(result.current.exportData).toBeUndefined();
    expect(result.current.yamlImportWarnings).toEqual([LEGACY_EXPORT_LAYOUT_WARNING]);
  });

  it('keeps an explicit Role column unambiguous when adding a ward people group', () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });
    act(() => result.current.loadFromYaml({
      people: { items: [{ id: 'P1' }], groups: [] },
      export: {
        template: 'nurse-ward-compact',
        columns: [
          { type: 'defaults' },
          { type: 'people display', header: 'Role', peopleDisplay: [{ people: ['ALL'], displayValue: 'Nurse' }] },
        ],
        rows: [
          { type: 'header' }, { type: 'people' },
          { type: 'count', header: 'Day nurses', countDisplayValues: ['D'], countPeople: ['ALL'],
            countColumnValues: { header: 'Role', values: ['Nurse'] } },
        ],
      },
    }));
    const previous = result.current.savedState;
    act(() => {
      const { addGroup, peopleData } = result.current;
      expect(addGroup(DataType.PEOPLE, peopleData, 'Senior Nurses', ['P1']))
        .toBe('This change would prevent Day nurses from exporting. 2 People Display columns have the header Role. Give them distinct headers.');
    });
    expect(result.current.savedState).toEqual(previous);
  });

  it('preserves literal display-count values across YAML round trips and reference changes', () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });
    const column = { type: 'count', header: 'Day labels', countDisplayValues: ['01', 'D'], countDates: ['ALL'] };
    const row = { type: 'count', header: 'Day duty', countDisplayValues: ['D'], countPeople: ['Team'] };
    act(() => {
      result.current.loadFromYaml({
        people: { items: [{ id: 'P1' }], groups: [{ id: 'Team', members: ['P1'] }] },
        shiftTypes: { items: [{ id: 'D' }], groups: [] },
        export: { extraColumns: [column], extraRows: [row] },
      });
    });
    act(() => result.current.loadFromYaml(yaml.load(generateYamlFromState(result.current.savedState))));
    expect(result.current.exportData?.extraColumns).toEqual([column]);
    expect(result.current.exportData?.rows).toEqual(rowsWithCounts([row]));

    act(() => result.current.deleteItem(DataType.SHIFT_TYPES, result.current.shiftTypeData, 'D'));
    act(() => result.current.updateGroup(DataType.PEOPLE, result.current.peopleData, 'Team', 'Seniors'));
    expect(result.current.exportData?.extraColumns).toEqual([column]);
    expect(result.current.exportData?.rows).toEqual(rowsWithCounts([{ ...row, countPeople: ['Seniors'] }]));

    const previous = result.current.exportData;
    for (const badColumn of [
      { ...column, countDisplayValues: [1] },
      { ...column, countPeople: ['Team'] },
    ]) {
      expect(() => result.current.loadFromYaml({ export: { extraColumns: [badColumn] } })).toThrow('export.extraColumns[0]');
    }
    expect(() => result.current.loadFromYaml({ export: { extraRows: [{ ...row, countDates: ['ALL'] }] } }))
      .toThrow('export.extraRows[0] has an unknown field countDates.');
    expect(result.current.exportData).toEqual(previous);
  });

  it('sorts unordered export layout ID arrays without reordering rules', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.updateDateRange({
        startDate: new Date(Date.UTC(2026, 2, 1, 12)),
        endDate: new Date(Date.UTC(2026, 2, 3, 12)),
      });
    });

    await waitFor(() => {
      expect(result.current.dateData.items.map(item => item.id)).toEqual(['01', '02', '03']);
    });

    act(() => {
      result.current.updateExportFormatting([
        {
          type: 'cell',
          people: ['Group 1', 'Person 2', 'Person 1'],
          dates: [ALL, '03', '01'],
          shiftTypes: ['Night', 'E', 'D'],
          backgroundColor: '#ffffff',
        },
        {
          type: 'row',
          people: ['Group 2', 'Person 3', 'Person 1'],
          backgroundColor: '#eeeeee',
        },
      ]);
    });
    act(() => {
      result.current.updateExportConfig({ ...result.current.exportData, extraColumns: [
        {
          type: 'count',
          header: 'Count',
          countDates: [ALL, '03', '01'],
          countDisplayValues: ['Night', 'E', 'D'],
          countDisplayValueCoefficients: [['Night', 3], ['D', 2]],
        },
      ] });
    });
    act(() => {
      result.current.updateExportConfig({ ...result.current.exportData, rows: rowsWithCounts([
        {
          type: 'count',
          header: 'People',
          countPeople: ['Group 1', 'Person 2', 'Person 1'],
          countDisplayValues: ['Night', 'E', 'D'],
        },
      ]) });
    });

    await waitFor(() => {
      const formatting = result.current.exportData?.formatting;
      const cell = formatting?.[0] as
        | { people: string[]; dates: string[]; shiftTypes: string[] }
        | undefined;
      const row = formatting?.[1] as
        | { people: string[] }
        | undefined;
      expect(formatting?.map(rule => rule.type)).toEqual(['cell', 'row']);
      expect(cell?.people).toEqual(['Person 1', 'Person 2', 'Group 1']);
      expect(cell?.dates).toEqual(['01', '03', ALL]);
      expect(cell?.shiftTypes).toEqual(['D', 'E', 'Night']);
      expect(row?.people).toEqual(['Person 1', 'Person 3', 'Group 2']);
      expect(result.current.exportData?.extraColumns?.[0].countDates).toEqual(['01', '03', ALL]);
      expect(result.current.exportData?.extraColumns?.[0].countDisplayValues).toEqual(['Night', 'E', 'D']);
      expect(result.current.exportData?.extraColumns?.[0].countDisplayValueCoefficients).toEqual([['Night', 3], ['D', 2]]);
      expect(result.current.exportData?.rows?.find(rule => rule.type === 'count')?.countPeople).toEqual(['Person 1', 'Person 2', 'Group 1']);
      expect(result.current.exportData?.rows?.find(rule => rule.type === 'count')?.countDisplayValues).toEqual(['Night', 'E', 'D']);
    });
  });

  it('sorts unordered export layout ID arrays in updateExportConfig', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.updateDateRange({
        startDate: new Date(Date.UTC(2026, 2, 1, 12)),
        endDate: new Date(Date.UTC(2026, 2, 3, 12)),
      });
    });

    await waitFor(() => {
      expect(result.current.dateData.items.map(item => item.id)).toEqual(['01', '02', '03']);
    });

    act(() => {
      result.current.updateExportConfig({
        formatting: [{
          type: 'cell',
          people: ['Group 1', 'Person 2', 'Person 1'],
          dates: [ALL, '03', '01'],
          shiftTypes: ['Night', 'E', 'D'],
          backgroundColor: '#ffffff',
        }],
        extraColumns: [{
          type: 'count',
          header: 'Count',
          countDates: [ALL, '03', '01'],
          countDisplayValues: ['Night', 'E', 'D'],
          countDisplayValueCoefficients: [['Night', 3], ['D', 2]],
        }],
        extraRows: [{
          type: 'count',
          header: 'People',
          countPeople: ['Group 1', 'Person 2', 'Person 1'],
          countDisplayValues: ['Night', 'E', 'D'],
        }],
      });
    });

    await waitFor(() => {
      const cell = result.current.exportData?.formatting?.[0] as
        | { people: string[]; dates: string[]; shiftTypes: string[] }
        | undefined;
      expect(cell?.people).toEqual(['Person 1', 'Person 2', 'Group 1']);
      expect(cell?.dates).toEqual(['01', '03', ALL]);
      expect(cell?.shiftTypes).toEqual(['D', 'E', 'Night']);
      expect(result.current.exportData?.extraColumns?.[0].countDates).toEqual(['01', '03', ALL]);
      expect(result.current.exportData?.extraColumns?.[0].countDisplayValues).toEqual(['Night', 'E', 'D']);
      expect(result.current.exportData?.extraColumns?.[0].countDisplayValueCoefficients).toEqual([['Night', 3], ['D', 2]]);
      expect(result.current.exportData?.rows?.find(rule => rule.type === 'count')?.countPeople).toEqual(['Person 1', 'Person 2', 'Group 1']);
      expect(result.current.exportData?.rows?.find(rule => rule.type === 'count')?.countDisplayValues).toEqual(['Night', 'E', 'D']);
    });
  });

  it('replaces existing export formatting when YAML omits the export section', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.updateExportFormatting([
        {
          type: 'row',
          people: ['Person 1'],
          backgroundColor: '#ffffff',
        },
      ]);
    });

    await waitFor(() => {
      expect(result.current.exportData.formatting).toHaveLength(1);
    });

    act(() => {
      result.current.loadFromYaml({
        description: 'yaml without export formatting',
        people: {
          items: [{ id: 'Reloaded Person', description: '', history: [] }],
          groups: [],
          history: [],
        },
      });
    });

    await waitFor(() => {
      expect(result.current.descriptionData).toBe('yaml without export formatting');
      expect(result.current.exportData).toBeUndefined();
    });
  });

  it('replaces existing export extra rows and columns when loading sparse export YAML', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.updateExportConfig({ extraColumns: [
        { type: 'count', header: 'Old column', countDates: ['ALL'], countDisplayValues: ['D'] },
      ] });
    });
    act(() => {
      result.current.updateExportConfig({ ...result.current.exportData, rows: rowsWithCounts([
        { type: 'count', header: 'Old row', countPeople: ['ALL'], countDisplayValues: ['D'] },
      ]) });
    });

    await waitFor(() => {
      expect(result.current.exportData?.extraColumns).toHaveLength(1);
      expect(result.current.exportData?.rows?.filter(rule => rule.type === 'count')).toHaveLength(1);
    });

    act(() => {
      result.current.loadFromYaml({
        apiVersion: 'alpha',
        description: 'sparse export replacement',
        dates: { range: { startDate: '2026-05-01', endDate: '2026-05-01' }, groups: [] },
        people: { items: [{ id: 'P1', description: '', history: [] }], groups: [], history: [] },
        shiftTypes: { items: [{ id: 'D', description: '' }], groups: [] },
        preferences: [{ type: 'at most one shift per day' }],
        export: { formatting: [] },
      });
    });

    await waitFor(() => {
      expect(result.current.descriptionData).toBe('sparse export replacement');
      expect(result.current.exportData).toEqual({ formatting: [] });
    });
  });

  it.each([
    [
      'export.extraColumns[0] needs a list of single-line count display values.',
      {
        extraColumns: [{ type: 'count', header: 'D count', countDates: ['01'] }],
      },
    ],
    [
      'export.extraColumns[0].countDates is required',
      {
        extraColumns: [{ type: 'count', header: 'D count', countDisplayValues: ['D'] }],
      },
    ],
    [
      'export.extraRows[0] needs a list of single-line count display values.',
      {
        extraRows: [{ type: 'count', header: 'P1 count', countPeople: ['P1'] }],
      },
    ],
    [
      'export.extraRows[0].countPeople is required',
      {
        extraRows: [{ type: 'count', header: 'P1 count', countDisplayValues: ['D'] }],
      },
    ],
  ])('rejects imported export layout entries missing %s', (expectedError, exportLayout) => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    expect(() => {
      act(() => {
        result.current.loadFromYaml({
          apiVersion: 'alpha',
          dates: {
            range: { startDate: '2026-05-01', endDate: '2026-05-01' },
            items: [{ id: '01', description: '' }],
            groups: [],
          },
          people: {
            items: [{ id: 'P1', description: '', history: [] }],
            groups: [],
            history: [],
          },
          shiftTypes: {
            items: [{ id: 'D', description: '' }],
            groups: [],
          },
          preferences: [{ type: 'at most one shift per day' }],
          export: {
            formatting: [],
            ...exportLayout,
          },
        });
      });
    }).toThrow(expectedError);
  });

  it('imports the column match of a count row and rejects an incomplete one', () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });
    const spec = (countColumnValues: unknown) => ({
      apiVersion: 'alpha',
      dates: { range: { startDate: '2026-05-01', endDate: '2026-05-01' }, items: [{ id: '01', description: '' }], groups: [] },
      people: { items: [{ id: 'P1', description: '', history: [] }], groups: [] },
      shiftTypes: { items: [{ id: 'D', description: '' }], groups: [] },
      preferences: [{ type: 'at most one shift per day' }],
      export: {
        rows: [
          { type: 'defaults' },
          { type: 'count', header: 'Senior D', countDisplayValues: ['D'], countPeople: ['ALL'], countColumnValues },
        ],
      },
    });
    act(() => {
      result.current.loadFromYaml(spec({ header: 'Role', values: ['Senior', 1, 'Senior'] }));
    });
    expect(result.current.exportData?.rows?.[1]).toEqual(expect.objectContaining({
      countColumnValues: { header: 'Role', values: ['Senior', '1'] },
    }));
    for (const invalid of [
      { header: 'Role', values: [] },
      { header: ' ', values: ['Senior'] },
      { header: 'Role', values: ['Senior'], other: 1 },
      'Role',
    ]) {
      expect(() => act(() => {
        result.current.loadFromYaml(spec(invalid));
      })).toThrow('export.rows[1].countColumnValues needs a column header and a list of single-line values to match.');
    }
  });

  it('cascades entity deletion through export layout rules and extra count rows', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.loadFromYaml({
        apiVersion: 'alpha',
        dates: {
          range: { startDate: '2026-05-01', endDate: '2026-05-02' },
          items: [{ id: '01', description: '' }, { id: '02', description: '' }],
          groups: [],
        },
        people: {
          items: [
            { id: 'P1', description: '', history: [] },
            { id: 'P2', description: '', history: [] },
          ],
          groups: [],
          history: [],
        },
        shiftTypes: {
          items: [{ id: 'D', description: '' }, { id: 'N', description: '' }],
          groups: [],
        },
        preferences: [{ type: 'at most one shift per day' }],
        export: {
          formatting: [
            { type: 'row', people: ['P1', 'P2'], backgroundColor: '#111111' },
            { type: 'column', dates: ['01', '02'], backgroundColor: '#222222' },
            { type: 'cell', people: ['P1'], dates: ['02'], shiftTypes: ['N'], backgroundColor: '#333333' },
            { type: 'history header', backgroundColor: '#444444' },
          ],
          extraColumns: [
            {
              type: 'count',
              header: 'N on second day',
              countDates: ['02'],
              countDisplayValues: ['N'],
              countDisplayValueCoefficients: [['N', 2]],
            },
          ],
          extraRows: [
            { type: 'count', header: 'P1 nights', countPeople: ['P1'], countDisplayValues: ['N'] },
          ],
        },
      });
    });

    await waitFor(() => {
      expect(result.current.exportData?.formatting).toHaveLength(4);
    });

    act(() => {
      result.current.deleteItem(DataType.PEOPLE, result.current.peopleData, 'P1');
    });

    await waitFor(() => {
      expect(result.current.exportData?.formatting).toEqual([
        { type: 'row', people: ['P2'], backgroundColor: '#111111' },
        { type: 'column', dates: ['01', '02'], backgroundColor: '#222222' },
        { type: 'history header', backgroundColor: '#444444' },
      ]);
      expect(result.current.exportData?.rows).toEqual(rowsWithCounts([]));
    });

    act(() => {
      result.current.deleteItem(DataType.SHIFT_TYPES, result.current.shiftTypeData, 'N');
    });

    await waitFor(() => {
      expect(result.current.exportData?.formatting).toEqual([
        { type: 'row', people: ['P2'], backgroundColor: '#111111' },
        { type: 'column', dates: ['01', '02'], backgroundColor: '#222222' },
        { type: 'history header', backgroundColor: '#444444' },
      ]);
      expect(result.current.exportData?.extraColumns?.[0]).toMatchObject({ countDisplayValues: ['N'] });
      expect(result.current.exportData?.rows).toEqual(rowsWithCounts([]));
    });

    act(() => {
      result.current.updateDateRange({
        startDate: new Date('2026-05-01T12:00:00.000Z'),
        endDate: new Date('2026-05-01T12:00:00.000Z'),
      });
    });

    await waitFor(() => {
      expect(result.current.exportData?.formatting).toEqual([
        { type: 'row', people: ['P2'], backgroundColor: '#111111' },
        { type: 'column', dates: ['01'], backgroundColor: '#222222' },
        { type: 'history header', backgroundColor: '#444444' },
      ]);
    });
  });

  it('renames people, date groups, and shift types inside export layout state', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.loadFromYaml({
        apiVersion: 'alpha',
        dates: {
          range: { startDate: '2026-05-01', endDate: '2026-05-01' },
          items: [{ id: '01', description: '' }],
          groups: [{ id: 'Weekend Team', members: ['01'], description: '' }],
        },
        people: {
          items: [{ id: 'P1', description: '', history: [] }],
          groups: [],
          history: [],
        },
        shiftTypes: {
          items: [{ id: 'D', description: '' }],
          groups: [],
        },
        preferences: [{ type: 'at most one shift per day' }],
        export: {
          formatting: [
            { type: 'row', people: ['P1'], backgroundColor: '#111111' },
            { type: 'column', dates: ['Weekend Team'], backgroundColor: '#222222' },
            { type: 'cell', people: ['P1'], dates: ['Weekend Team'], shiftTypes: ['D'], backgroundColor: '#333333' },
          ],
          extraColumns: [
            {
              type: 'count',
              header: 'Day group count',
              countDates: ['Weekend Team'],
              countDisplayValues: ['D'],
              countDisplayValueCoefficients: [['D', 2]],
            },
          ],
          extraRows: [
            { type: 'count', header: 'Person day count', countPeople: ['P1'], countDisplayValues: ['D'] },
          ],
        },
      });
    });

    await waitFor(() => {
      expect(result.current.exportData?.formatting).toHaveLength(3);
    });

    act(() => {
      result.current.updateItem(DataType.PEOPLE, result.current.peopleData, 'P1', 'P1X');
      result.current.updateGroup(DataType.DATES, result.current.dateData, 'Weekend Team', 'Weekend Crew');
      result.current.updateItem(DataType.SHIFT_TYPES, result.current.shiftTypeData, 'D', 'DX');
    });

    await waitFor(() => {
      expect(result.current.exportData?.formatting).toEqual([
        { type: 'row', people: ['P1X'], backgroundColor: '#111111' },
        { type: 'column', dates: ['Weekend Crew'], backgroundColor: '#222222' },
        {
          type: 'cell',
          people: ['P1X'],
          dates: ['Weekend Crew'],
          shiftTypes: ['DX'],
          backgroundColor: '#333333',
        },
      ]);
      expect(result.current.exportData?.extraColumns).toEqual([
        {
          type: 'count',
          header: 'Day group count',
          countDates: ['Weekend Crew'],
          countDisplayValues: ['DX'],
          countDisplayValueCoefficients: [['DX', 2]],
        },
      ]);
      expect(result.current.exportData?.rows).toEqual(rowsWithCounts([
        { type: 'count', header: 'Person day count', countPeople: ['P1X'], countDisplayValues: ['DX'] },
      ]));
    });
  });

  it('restores the Schedule Spec and Undo history with a numeric request description', () => {
    const saved = createPopulatedHistoryState();
    const request = { type: SHIFT_REQUEST, person: ['Person 1'], date: ['01'], shiftType: ['D'], weight: 2 };
    const previous = {
      ...saved.state,
      description: 'Previous Schedule Spec',
      preferences: [{ ...request, description: 'Appointment' }, { ...request, description: 123 }],
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      state: { ...saved.state, description: 'Current Schedule Spec' },
      history: [previous, saved.state],
      currentHistoryIndex: 1,
    }));

    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });
    expect(result.current.descriptionData).toBe('Current Schedule Spec');
    act(() => result.current.undo());
    expect(result.current.descriptionData).toBe('Previous Schedule Spec');
    expect(result.current.preferences.map(pref => pref.description)).toEqual(['123', 'Appointment']);
  });

  it('orders tied shift requests by description, including requests with infinite weight', () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });
    const request = { type: SHIFT_REQUEST, person: ['P1'], date: ['01'], shiftType: ['D'], weight: Infinity } as const;

    act(() => {
      result.current.loadFromYaml({
        preferences: [
          { ...request, description: 'Zebra' },
          { ...request, description: 'appointment' },
          { ...request },
          { ...request, weight: 2, description: 'Weekend' },
        ],
      });
    });

    const requests = result.current.preferences.filter(pref => pref.type === SHIFT_REQUEST);
    expect(requests.map(pref => [pref.weight, pref.description])).toEqual([
      [2, 'Weekend'],
      [Infinity, undefined],
      [Infinity, 'appointment'],
      [Infinity, 'Zebra'],
    ]);
  });

  it('accepts SHIFT_REQUEST entries with multiple people or shift types', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    act(() => {
      result.current.updateDateRange({
        startDate: new Date(Date.UTC(2026, 8, 1, 12)),
        endDate: new Date(Date.UTC(2026, 8, 1, 12)),
      });
    });

    await waitFor(() => {
      expect(result.current.dateData.items.map(item => item.id)).toEqual(['01']);
    });

    act(() => {
      result.current.updatePreferencesByType(SHIFT_REQUEST, [
        {
          type: SHIFT_REQUEST,
          person: ['Person 1', 'Person 2'],
          date: ['01'],
          shiftType: ['D'],
          weight: 1,
        },
        {
          type: SHIFT_REQUEST,
          person: ['Person 1'],
          date: ['01'],
          shiftType: ['D', 'N'],
          weight: 2,
        },
      ]);
    });

    await waitFor(() => {
      const requests = result.current.preferences.filter(pref => pref.type === SHIFT_REQUEST);
      expect(requests).toHaveLength(2);
      expect(requests).toEqual(expect.arrayContaining([
        expect.objectContaining({ person: ['Person 1', 'Person 2'], shiftType: ['D'] }),
        expect.objectContaining({ person: ['Person 1'], shiftType: ['D', 'N'] }),
      ]));
    });

    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('clears person history entries before a position when shiftTypeId is undefined', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.addPersonHistory('Person 1', 'D');
      result.current.addPersonHistory('Person 1', 'N');
      result.current.addPersonHistory('Person 1', 'A');
    });

    await waitFor(() => {
      const person = result.current.peopleData.items.find(item => item.id === 'Person 1');
      expect(person?.history).toEqual(['A', 'N', 'D']);
    });

    act(() => {
      result.current.updatePersonHistory('Person 1', 1);
    });

    await waitFor(() => {
      const person = result.current.peopleData.items.find(item => item.id === 'Person 1');
      expect(person?.history).toEqual(['D']);
    });
  });

  it('keeps state unchanged when person history is updated for unknown person IDs', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    const getPerson1History = () =>
      result.current.peopleData.items.find(item => item.id === 'Person 1')?.history ?? [];

    expect(getPerson1History()).toEqual([]);

    act(() => {
      result.current.addPersonHistory('UNKNOWN_PERSON', 'D');
      result.current.updatePersonHistory('UNKNOWN_PERSON', 0, 'N');
      result.current.updatePersonHistory('UNKNOWN_PERSON', 0);
    });

    await waitFor(() => {
      expect(getPerson1History()).toEqual([]);
    });
  });

  it('filters by preference type and supports direct preference replacement', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.updatePreferences([
        { type: 'at most one shift per day' },
        {
          type: SHIFT_REQUEST,
          person: ['Person 1'],
          date: ['01'],
          shiftType: ['D'],
          weight: 3,
        },
        {
          type: SHIFT_COUNT,
          person: ['Person 1'],
          countDates: ['01'],
          countShiftTypes: ['D'],
          expression: 'x >= T',
          target: 1,
          weight: 5,
        },
      ]);
    });

    await waitFor(() => {
      expect(result.current.preferences).toHaveLength(3);
    });

    const shiftRequests = result.current.getPreferencesByType<{
      type: string;
      person: string[];
      weight: number;
    }>(SHIFT_REQUEST);
    const shiftCounts = result.current.getPreferencesByType<{ type: string; weight: number }>(SHIFT_COUNT);

    expect(shiftRequests).toHaveLength(1);
    expect(shiftRequests[0].person).toEqual(['Person 1']);
    expect(shiftRequests[0].weight).toBe(3);
    expect(shiftCounts).toHaveLength(1);
    expect(shiftCounts[0].weight).toBe(5);
  });

  it('resets to defaults via createNewState after mutations', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.updatePreferences([
        {
          type: SHIFT_REQUEST,
          person: ['Person 1'],
          date: ['01'],
          shiftType: ['D'],
          weight: 99,
        },
      ]);
      result.current.addPersonHistory('Person 1', 'N');
    });

    await waitFor(() => {
      expect(result.current.preferences.some(pref => pref.type === SHIFT_REQUEST)).toBe(true);
      const person = result.current.peopleData.items.find(item => item.id === 'Person 1');
      expect(person?.history).toEqual(['N']);
    });

    act(() => {
      result.current.createNewState();
    });

    await waitFor(() => {
      expect(result.current.peopleData.items).toEqual([]);
      expect(result.current.peopleData.groups.filter(group => !group.isAutoGenerated)).toEqual([]);
      expect(result.current.shiftTypeData.items.filter(item => !item.isAutoGenerated)).toEqual([]);
      expect(result.current.shiftTypeData.groups.filter(group => !group.isAutoGenerated)).toEqual([]);
      expect(result.current.dateData.groups.filter(group => !group.isAutoGenerated)).toEqual([]);
      expect(result.current.preferences).toEqual([{ type: AT_MOST_ONE_SHIFT_PER_DAY }]);
    });
  });

  it('undoes and redoes across a loadFromYaml to createNewState boundary', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.loadFromYaml({
        apiVersion: 'alpha',
        description: 'loaded state',
        people: {
          items: [{ id: 'Uploaded Person', description: '', history: [] }],
          groups: [],
          history: [],
        },
        shiftTypes: { items: [{ id: 'X', description: 'Extra' }], groups: [] },
        preferences: [{ type: SHIFT_REQUEST, person: ['Uploaded Person'], date: ['ALL'], shiftType: ['X'], weight: 1 }],
        export: { formatting: [] },
      });
    });

    await waitFor(() => {
      expect(result.current.descriptionData).toBe('loaded state');
      expect(result.current.peopleData.items.some(item => item.id === 'Uploaded Person')).toBe(true);
    });

    act(() => {
      result.current.createNewState();
    });

    await waitFor(() => {
      expect(result.current.descriptionData).toBe('');
      expect(result.current.peopleData.items.some(item => item.id === 'Uploaded Person')).toBe(false);
      expect(result.current.peopleData.items).toEqual([]);
    });

    act(() => {
      result.current.undo();
    });

    await waitFor(() => {
      expect(result.current.descriptionData).toBe('loaded state');
      expect(result.current.peopleData.items.some(item => item.id === 'Uploaded Person')).toBe(true);
    });

    act(() => {
      result.current.redo();
    });

    await waitFor(() => {
      expect(result.current.descriptionData).toBe('');
      expect(result.current.peopleData.items.some(item => item.id === 'Uploaded Person')).toBe(false);
    });
  });

  it('reorders people groups and preserves the new order', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    const originalGroups = result.current.peopleData.groups;
    expect(originalGroups.length).toBeGreaterThan(1);

    const reordered = [...originalGroups].reverse();

    act(() => {
      result.current.reorderGroups(DataType.PEOPLE, result.current.peopleData, reordered);
    });

    await waitFor(() => {
      const nonAutoGroupIds = result.current.peopleData.groups.filter(group => !group.isAutoGenerated).map(group => group.id);
      const expectedNonAutoGroupIds = reordered.filter(group => !group.isAutoGenerated).map(group => group.id);
      expect(nonAutoGroupIds).toEqual(expectedNonAutoGroupIds);
      expect(result.current.peopleData.groups.some(group => group.id === ALL)).toBe(true);
    });
  });

  it('deleting a people group cascades and removes dependent group-based preferences', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.loadFromYaml({
        apiVersion: 'alpha',
        description: 'group cascade',
        dates: {
          range: { startDate: '2026-10-01', endDate: '2026-10-01' },
          items: [{ id: '01', description: 'Date 1' }],
          groups: [],
        },
        people: {
          items: [{ id: 'P1', description: '', history: [] }],
          groups: [{ id: 'G1', members: ['P1'], description: '' }],
          history: [],
        },
        shiftTypes: {
          items: [{ id: 'D', description: 'Day' }],
          groups: [],
        },
        preferences: [
          { type: SHIFT_REQUEST, person: ['G1'], date: ['01'], shiftType: ['D'], weight: 1 },
          {
            type: SHIFT_COUNT,
            person: ['G1'],
            countDates: ['01'],
            countShiftTypes: ['D'],
            expression: 'x >= T',
            target: 1,
            weight: 2,
          },
          {
            type: SHIFT_AFFINITY,
            date: ['01'],
            people1: ['G1'],
            people2: ['P1'],
            shiftTypes: ['D'],
            weight: 3,
          },
        ],
        export: { formatting: [] },
      });
    });

    await waitFor(() => {
      expect(result.current.peopleData.groups.some(group => group.id === 'G1')).toBe(true);
      expect(result.current.preferences.length).toBeGreaterThan(0);
    });

    act(() => {
      result.current.deleteGroup(DataType.PEOPLE, result.current.peopleData, 'G1');
    });

    await waitFor(() => {
      expect(result.current.peopleData.groups.some(group => group.id === 'G1')).toBe(false);
      expect(result.current.preferences.some(pref => pref.type === SHIFT_REQUEST)).toBe(false);
      expect(result.current.preferences.some(pref => pref.type === SHIFT_COUNT)).toBe(false);
      expect(result.current.preferences.some(pref => pref.type === SHIFT_AFFINITY)).toBe(false);
    });
  });

  it('undoes and redoes grouped delete cascades across dependent preferences', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.loadFromYaml({
        apiVersion: 'alpha',
        description: 'group cascade undo redo',
        dates: {
          range: { startDate: '2026-10-01', endDate: '2026-10-01' },
          items: [{ id: '01', description: 'Date 1' }],
          groups: [{ id: 'DATES_G', members: ['01'], description: '' }],
        },
        people: {
          items: [{ id: 'P1', description: '', history: [] }, { id: 'P2', description: '', history: [] }],
          groups: [{ id: 'G1', members: ['P1', 'P2'], description: '' }],
          history: [],
        },
        shiftTypes: {
          items: [{ id: 'D', description: 'Day' }],
          groups: [{ id: 'SHIFT_G', members: ['D'], description: '' }],
        },
        preferences: [
          { type: SHIFT_REQUEST, person: ['G1'], date: ['DATES_G'], shiftType: ['SHIFT_G'], weight: 1 },
          { type: SHIFT_TYPE_SUCCESSIONS, person: ['G1'], pattern: ['SHIFT_G'], weight: 2 },
          {
            type: SHIFT_COUNT,
            person: ['G1'],
            countDates: ['DATES_G'],
            countShiftTypes: ['SHIFT_G'],
            expression: 'x >= T',
            target: 1,
            weight: 3,
          },
          {
            type: SHIFT_AFFINITY,
            date: ['DATES_G'],
            people1: ['G1'],
            people2: ['P2'],
            shiftTypes: ['SHIFT_G'],
            weight: 4,
          },
        ],
        export: { formatting: [] },
      });
    });

    act(() => {
      result.current.deleteGroup(DataType.PEOPLE, result.current.peopleData, 'G1');
    });

    await waitFor(() => {
      expect(result.current.peopleData.groups.some(group => group.id === 'G1')).toBe(false);
      expect(result.current.preferences.some(pref => JSON.stringify(pref).includes('"G1"'))).toBe(false);
    });

    act(() => {
      result.current.undo();
    });

    await waitFor(() => {
      expect(result.current.peopleData.groups.some(group => group.id === 'G1')).toBe(true);
      expect(result.current.preferences.some(pref => JSON.stringify(pref).includes('"G1"'))).toBe(true);
    });

    act(() => {
      result.current.redo();
    });

    await waitFor(() => {
      expect(result.current.peopleData.groups.some(group => group.id === 'G1')).toBe(false);
      expect(result.current.preferences.some(pref => JSON.stringify(pref).includes('"G1"'))).toBe(false);
    });
  });

  it('reorders items and keeps each group member order aligned to item order', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    const reversedItems = [...result.current.peopleData.items].reverse();
    const group1Before = result.current.peopleData.groups.find(group => group.id === 'Group 1');
    expect(group1Before?.members).toEqual(['Person 1', 'Person 2']);

    act(() => {
      result.current.reorderItems(DataType.PEOPLE, result.current.peopleData, reversedItems);
    });

    await waitFor(() => {
      const group1After = result.current.peopleData.groups.find(group => group.id === 'Group 1');
      expect(group1After?.members).toEqual(['Person 2', 'Person 1']);
      expect(group1After?.members.every(id => reversedItems.some(item => item.id === id))).toBe(true);
    });
  });

  it('duplicates items and groups under the original with hook-generated copied IDs', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.loadFromYaml({
        apiVersion: 'alpha',
        description: 'duplicate entities',
        dates: {
          range: { startDate: '2026-01-01', endDate: '2026-01-01' },
          items: [{ id: '01', description: 'Jan 1' }],
          groups: [],
        },
        people: {
          items: [
            { id: 'P1', description: 'Person 1', history: ['D'] },
            { id: 'P1 copy', description: 'Existing copy', history: [] },
          ],
          groups: [{ id: 'G1', description: 'Group 1', members: ['P1'] }],
          history: [],
        },
        shiftTypes: {
          items: [{ id: 'D', description: 'Day' }],
          groups: [],
        },
        preferences: [],
      });
    });

    await waitFor(() => {
      expect(result.current.peopleData.items.map(item => item.id)).toEqual(['P1', 'P1 copy']);
    });

    act(() => {
      result.current.duplicateItem(DataType.PEOPLE, result.current.peopleData, 'P1');
    });

    await waitFor(() => {
      expect(result.current.peopleData.items.map(item => item.id)).toEqual(['P1', 'P1 copy 2', 'P1 copy']);
      expect(result.current.peopleData.items[1]).toMatchObject({ id: 'P1 copy 2', description: 'Person 1', history: ['D'] });
      expect(result.current.peopleData.items[1].history).not.toBe(result.current.peopleData.items[0].history);
      expect(result.current.peopleData.groups[0].members).toEqual(['P1', 'P1 copy 2']);
    });

    act(() => {
      result.current.duplicateGroup(DataType.PEOPLE, result.current.peopleData, 'G1');
    });

    await waitFor(() => {
      expect(result.current.peopleData.groups.slice(0, 2).map(group => group.id)).toEqual(['G1', 'G1 copy']);
      expect(result.current.peopleData.groups[1].members).toEqual(['P1', 'P1 copy 2']);
      expect(result.current.peopleData.groups[1].members).not.toBe(result.current.peopleData.groups[0].members);
    });
  });

  it('duplicates preferences by type under the original with hook-generated copied descriptions', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.loadFromYaml({
        apiVersion: 'alpha',
        description: 'duplicate preferences',
        dates: {
          range: { startDate: '2026-01-01', endDate: '2026-01-01' },
          items: [{ id: '01', description: 'Jan 1' }],
          groups: [],
        },
        people: {
          items: [{ id: 'P1', description: 'Person 1', history: [] }],
          groups: [],
          history: [],
        },
        shiftTypes: {
          items: [{ id: 'D', description: 'Day' }],
          groups: [],
        },
        preferences: [{
          type: SHIFT_COUNT,
          description: 'Original count',
          person: ['P1'],
          countDates: ['01'],
          countShiftTypes: ['D'],
          expression: 'x >= T',
          target: 1,
          weight: -1,
        }],
      });
    });

    act(() => {
      result.current.duplicatePreferenceByType(SHIFT_COUNT, 0);
    });

    await waitFor(() => {
      expect(result.current.getPreferencesByType(SHIFT_COUNT)).toMatchObject([
        { description: 'Original count', target: 1 },
        { description: 'Original count copy', target: 1 },
      ]);
    });
  });

  it('preserves Defaults alongside custom rules across entity changes and history reload', () => {
    const defaults = { type: 'defaults' } as const;
    const layout = {
      formatting: [{ type: 'row' as const, people: ['P1'], backgroundColor: '#ffffff' }, defaults],
      extraColumns: [{ type: 'count' as const, header: 'Count', countDisplayValues: ['D'], countDates: ['01'] }, defaults],
      extraRows: [defaults, { type: 'count' as const, header: 'Count', countDisplayValues: ['D'], countPeople: ['P1'] }],
    };
    const { result, unmount } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });
    act(() => result.current.loadFromYaml({
      dates: { range: { startDate: '2026-01-01', endDate: '2026-01-03' } },
      people: { items: [{ id: 'P1', description: '' }] },
      shiftTypes: { items: [{ id: 'D', description: '' }] },
      export: layout,
    }));
    act(() => result.current.updateExportConfig({ ...result.current.exportData, rows: [defaults] }));
    unmount();

    const { result: reloaded } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });
    // An omitted Rows list uses its Defaults.
    expect(reloaded.current.savedState.export).toEqual({ formatting: layout.formatting, extraColumns: layout.extraColumns });
    act(() => reloaded.current.undo());
    expect(reloaded.current.savedState.export).toEqual({
      formatting: layout.formatting,
      extraColumns: layout.extraColumns,
      rows: rowsWithCounts([{ type: 'default counts' }, { type: 'count', header: 'Count', countDisplayValues: ['D'], countPeople: ['P1'] }]),
    });
    act(() => reloaded.current.redo());
    expect(reloaded.current.savedState.export?.rows).toBeUndefined();
    act(() => reloaded.current.deleteItem(DataType.PEOPLE, reloaded.current.peopleData, 'P1'));
    expect(reloaded.current.savedState.export).toEqual({ extraColumns: layout.extraColumns });
  });

  it.each([
    { section: 'default extra columns', keepEmptyColumns: false },
    { section: 'empty extra columns', keepEmptyColumns: true },
  ])('saves the layout after deleting the last custom rule with $section', ({ keepEmptyColumns }) => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });
    const defaults = { type: 'defaults' } as const;
    const custom = { type: 'row' as const, people: ['P1'], backgroundColor: '#ffffff' };
    const layout = {
      formatting: [defaults, custom],
      extraColumns: keepEmptyColumns ? [] : [defaults],
      rows: [defaults],
    };
    act(() => result.current.loadFromYaml({
      people: { items: [{ id: 'P1', description: '' }] },
      export: layout,
    }));

    act(() => result.current.deleteItem(DataType.PEOPLE, result.current.peopleData, 'P1'));
    // Lists that hold only Defaults are left out of the saved layout.
    const expectedLayout = keepEmptyColumns ? { extraColumns: [] } : undefined;
    expect(result.current.savedState.export).toEqual(expectedLayout);
    expect(loadStateFromStorage().state.export).toEqual(expectedLayout);

    act(() => result.current.undo());
    expect(result.current.savedState.export).toEqual(layout);
    act(() => result.current.redo());
    expect(result.current.savedState.export).toEqual(expectedLayout);
  });

  it('names the Columns entry in an invalid column error', () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });
    expect(() => result.current.loadFromYaml({ export: { columns: [{ type: 'dates' }, { type: 'bogus' }] } }))
      .toThrow('Invalid leading column at export.columns[1].');
  });

  it('saves only the export lists that differ from their Defaults', () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });
    // The Template card spreads the effective layout, which fills in each omitted list with Defaults.
    act(() => result.current.updateExportConfig({ ...result.current.effectiveExportData, template: 'nurse-ward-compact' }));
    expect(result.current.savedState.export).toEqual({ template: 'nurse-ward-compact' });

    const rule = { type: 'row' as const, people: ['ALL'], backgroundColor: '#111111' };
    act(() => result.current.updateExportFormatting([{ type: 'defaults' }, rule]));
    expect(result.current.savedState.export).toEqual({ template: 'nurse-ward-compact', formatting: [{ type: 'defaults' }, rule] });
    expect(yaml.load(generateYamlFromState(result.current.savedState))).toMatchObject({
      export: { template: 'nurse-ward-compact', formatting: [{ type: 'defaults' }, rule] },
    });
  });

  it('keeps custom row positions after YAML import and rejects a missing People block', () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });
    const rows = [
      { type: 'header' }, { type: 'freeze' }, { type: 'default counts' }, { type: 'people' },
      { type: 'legends' }, { type: 'optimization results' },
    ];
    act(() => result.current.loadFromYaml({ export: { rows } }));
    const saved = result.current.savedState;
    expect(yaml.load(generateYamlFromState(saved))).toMatchObject({ export: { rows } });
    expect(() => result.current.loadFromYaml({ export: { rows: [{ type: 'legends' }] } })).toThrow(/one People block/);
    expect(() => result.current.loadFromYaml({ export: { rows: [...rows, { type: 'header' }] } })).toThrow(/at most one/);
    expect(() => result.current.loadFromYaml({ export: { rows: [{ type: 'people' }, { type: 'legends' }] } }))
      .toThrow(/one Header block/);
    const explicitResults = { type: 'optimization results' };
    const rowsWithDefaults = [{ type: 'defaults' }, explicitResults];
    expect(() => result.current.loadFromYaml({ export: { rows: [...rowsWithDefaults, explicitResults] } }))
      .toThrow(/at most one/);
    expect(() => result.current.loadFromYaml({ export: { rows, extraRows: [] } })).toThrow(/without Extra Rows/);
    expect(result.current.savedState).toBe(saved);

    act(() => result.current.loadFromYaml({ export: { rows: rowsWithDefaults } }));
    expect(result.current.savedState.export).toEqual({ rows: rowsWithDefaults });
    act(() => result.current.loadFromYaml({ export: { template: 'nurse-ward-compact', rows: rowsWithDefaults } }));
    expect(result.current.savedState.export).toEqual({ template: 'nurse-ward-compact', rows: rowsWithDefaults });
  });

  it('rejects an invalid Defaults import without replacing the current Schedule Spec', () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });
    const saved = result.current.savedState;
    const defaults = { type: 'defaults' };
    expect(() => result.current.loadFromYaml({ export: { extraRows: [defaults, defaults] } })).toThrow(/Defaults entry/);
    expect(() => result.current.loadFromYaml({ export: { extraColumns: [{ ...defaults, header: 'Custom' }] } }))
      .toThrow(/Defaults entry/);
    expect(result.current.savedState).toBe(saved);
  });

  it('preserves automatic and custom export layouts through saved schedule round trips', () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });
    act(() => result.current.createNewState());
    expect(result.current.savedState.export).toBeUndefined();
    act(() => result.current.loadFromYaml({ ...result.current.savedState, description: 'AI edit' }));
    expect(result.current.exportData).toBeUndefined();
    expect(result.current.effectiveExportData.formatting?.length).toBeGreaterThan(0);
    act(() => result.current.updateExportConfig({ formatting: [] }));
    const customState = result.current.savedState;
    expect(customState.export).toEqual(expect.objectContaining({ formatting: [] }));
    act(() => result.current.loadFromYaml({ ...customState, description: 'Another AI edit' }));
    expect(result.current.exportData?.formatting).toEqual([]);
  });

  it('logs and no-ops when duplicate preference or export indexes are invalid', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.loadFromYaml({
        apiVersion: 'alpha',
        description: 'invalid duplicate indexes',
        dates: {
          range: { startDate: '2026-01-01', endDate: '2026-01-01' },
          items: [{ id: '01', description: 'Jan 1' }],
          groups: [],
        },
        people: {
          items: [{ id: 'P1', description: 'Person 1', history: [] }],
          groups: [],
          history: [],
        },
        shiftTypes: {
          items: [{ id: 'D', description: 'Day' }],
          groups: [],
        },
        preferences: [{
          type: SHIFT_COUNT,
          description: 'Original count',
          person: ['P1'],
          countDates: ['01'],
          countShiftTypes: ['D'],
          expression: 'x >= T',
          target: 1,
          weight: -1,
        }],
        export: {
          formatting: [],
          extraColumns: [{
            type: 'count',
            header: 'Existing Score',
            countDisplayValues: ['D'],
            countDates: ['01'],
          }],
          extraRows: [],
        },
      });
    });

    act(() => {
      result.current.duplicatePreferenceByType(SHIFT_COUNT, 9);
    });

    await waitFor(() => {
      expect(result.current.getPreferencesByType(SHIFT_COUNT)).toHaveLength(1);
      expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('Cannot duplicate shift count at index 9'));
    });
  });

  it('renaming/deleting shift types cascades to preferences and people history', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.loadFromYaml({
        apiVersion: 'alpha',
        description: 'shift-type cascade',
        dates: {
          range: { startDate: '2026-11-01', endDate: '2026-11-01' },
          items: [{ id: '01', description: 'Date 1' }],
          groups: [],
        },
        people: {
          items: [{ id: 'P1', description: '', history: ['A', 'D', 'N'] }],
          groups: [],
          history: [],
        },
        shiftTypes: {
          items: [
            { id: 'A', description: 'Admin' },
            { id: 'D', description: 'Day' },
            { id: 'N', description: 'Night' },
          ],
          groups: [],
        },
        preferences: [
          {
            type: SHIFT_TYPE_REQUIREMENT,
            shiftType: ['D'],
            requiredNumPeople: 1,
            qualifiedPeople: ['P1'],
            date: ['01'],
            weight: 1,
          },
          { type: SHIFT_REQUEST, person: ['P1'], date: ['01'], shiftType: ['D'], weight: 2 },
          { type: SHIFT_TYPE_SUCCESSIONS, person: ['P1'], pattern: ['D'], date: ['01'], weight: 3 },
          {
            type: SHIFT_COUNT,
            person: ['P1'],
            countDates: ['01'],
            countShiftTypes: ['D'],
            countShiftTypeCoefficients: [['D', 7]],
            expression: 'x >= T',
            target: 1,
            weight: 4,
          },
          {
            type: SHIFT_AFFINITY,
            date: ['01'],
            people1: ['P1'],
            people2: ['P1'],
            shiftTypes: ['D'],
            weight: 5,
          },
        ],
        export: { formatting: [] },
      });
    });

    await waitFor(() => {
      expect(result.current.shiftTypeData.items.some(item => item.id === 'D')).toBe(true);
    });

    act(() => {
      result.current.updateItem(DataType.SHIFT_TYPES, result.current.shiftTypeData, 'D', 'DX');
    });

    await waitFor(() => {
      const person = result.current.peopleData.items.find(item => item.id === 'P1');
      const count = result.current.preferences.find(pref => pref.type === SHIFT_COUNT) as
        | { countShiftTypes: string[]; countShiftTypeCoefficients?: Array<[string, number]> }
        | undefined;
      expect(person?.history).toEqual(['A', 'DX', 'N']);
      expect(count?.countShiftTypes).toEqual(['DX']);
      expect(count?.countShiftTypeCoefficients).toEqual([['DX', 7]]);
      expect(result.current.preferences.some(pref => JSON.stringify(pref).includes('"D"'))).toBe(false);
      expect(result.current.preferences.some(pref => JSON.stringify(pref).includes('"DX"'))).toBe(true);
    });

    act(() => {
      result.current.deleteItem(DataType.SHIFT_TYPES, result.current.shiftTypeData, 'DX');
    });

    await waitFor(() => {
      const person = result.current.peopleData.items.find(item => item.id === 'P1');
      expect(person?.history).toEqual(['N']);
      expect(result.current.preferences.some(pref => pref.type === SHIFT_REQUEST)).toBe(false);
      expect(result.current.preferences.some(pref => pref.type === SHIFT_TYPE_REQUIREMENT)).toBe(false);
      expect(result.current.preferences.some(pref => pref.type === SHIFT_TYPE_SUCCESSIONS)).toBe(false);
      expect(result.current.preferences.some(pref => pref.type === SHIFT_COUNT)).toBe(false);
      expect(result.current.preferences.some(pref => pref.type === SHIFT_AFFINITY)).toBe(false);
    });
  });

  it('deleting dates cascades through date-based preferences', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.loadFromYaml({
        apiVersion: 'alpha',
        description: 'date cascade',
        dates: {
          range: { startDate: '2026-12-01', endDate: '2026-12-01' },
          items: [{ id: '01', description: 'Date 1' }],
          groups: [],
        },
        people: {
          items: [{ id: 'P1', description: '', history: [] }],
          groups: [],
          history: [],
        },
        shiftTypes: {
          items: [{ id: 'D', description: 'Day' }],
          groups: [],
        },
        preferences: [
          {
            type: SHIFT_TYPE_REQUIREMENT,
            shiftType: ['D'],
            requiredNumPeople: 1,
            qualifiedPeople: ['P1'],
            date: ['01'],
            weight: 1,
          },
          { type: SHIFT_REQUEST, person: ['P1'], date: ['01'], shiftType: ['D'], weight: 2 },
          { type: SHIFT_TYPE_SUCCESSIONS, person: ['P1'], pattern: ['D'], date: ['01'], weight: 3 },
          {
            type: SHIFT_COUNT,
            person: ['P1'],
            countDates: ['01'],
            countShiftTypes: ['D'],
            expression: 'x >= T',
            target: 1,
            weight: 4,
          },
          {
            type: SHIFT_AFFINITY,
            date: ['01'],
            people1: ['P1'],
            people2: ['P1'],
            shiftTypes: ['D'],
            weight: 5,
          },
        ],
        export: { formatting: [] },
      });
    });

    act(() => {
      result.current.deleteItem(DataType.DATES, result.current.dateData, '01');
    });

    await waitFor(() => {
      expect(result.current.preferences.some(pref => pref.type === SHIFT_REQUEST)).toBe(false);
      expect(result.current.preferences.some(pref => pref.type === SHIFT_TYPE_REQUIREMENT)).toBe(false);
      expect(result.current.preferences.some(pref => pref.type === SHIFT_COUNT)).toBe(false);
      expect(result.current.preferences.some(pref => pref.type === SHIFT_AFFINITY)).toBe(false);
      expect(result.current.preferences.some(pref => pref.type === SHIFT_TYPE_SUCCESSIONS)).toBe(false);
    });
  });

  it('renames date groups across all date-based preference fields', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.loadFromYaml({
        apiVersion: 'alpha',
        description: 'date group succession rename',
        dates: {
          range: { startDate: '2026-12-01', endDate: '2026-12-02' },
          items: [
            { id: '01', description: 'Date 1' },
            { id: '02', description: 'Date 2' },
          ],
          groups: [{ id: 'Weekend Team', members: ['01', '02'], description: '' }],
        },
        people: {
          items: [{ id: 'P1', description: '', history: [] }],
          groups: [],
          history: [],
        },
        shiftTypes: {
          items: [
            { id: 'D', description: 'Day' },
            { id: 'N', description: 'Night' },
          ],
          groups: [],
        },
        preferences: [
          {
            type: SHIFT_TYPE_REQUIREMENT,
            shiftType: ['D'],
            requiredNumPeople: 1,
            qualifiedPeople: ['P1'],
            date: ['Weekend Team'],
            weight: 1,
          },
          { type: SHIFT_REQUEST, person: ['P1'], date: ['Weekend Team'], shiftType: ['D'], weight: 2 },
          {
            type: SHIFT_TYPE_SUCCESSIONS,
            person: ['P1'],
            pattern: ['D', 'N'],
            date: ['Weekend Team'],
            weight: -3,
          },
          {
            type: SHIFT_COUNT,
            person: ['P1'],
            countDates: ['Weekend Team'],
            countShiftTypes: ['D'],
            expression: 'x >= T',
            target: 1,
            weight: 4,
          },
          {
            type: SHIFT_AFFINITY,
            date: ['Weekend Team'],
            people1: ['P1'],
            people2: ['P1'],
            shiftTypes: ['D'],
            weight: 5,
          },
        ],
        export: { formatting: [] },
      });
    });

    act(() => {
      result.current.updateGroup(DataType.DATES, result.current.dateData, 'Weekend Team', 'Weekend Crew');
    });

    await waitFor(() => {
      const requirement = result.current.preferences.find(pref => pref.type === SHIFT_TYPE_REQUIREMENT) as
        | { date: string[] }
        | undefined;
      const request = result.current.preferences.find(pref => pref.type === SHIFT_REQUEST) as
        | { date: string[] }
        | undefined;
      const successions = result.current.preferences.find(pref => pref.type === SHIFT_TYPE_SUCCESSIONS) as
        | { date: string[] }
        | undefined;
      const count = result.current.preferences.find(pref => pref.type === SHIFT_COUNT) as
        | { countDates: string[] }
        | undefined;
      const affinity = result.current.preferences.find(pref => pref.type === SHIFT_AFFINITY) as
        | { date: string[] }
        | undefined;

      expect(requirement?.date).toEqual(['Weekend Crew']);
      expect(request?.date).toEqual(['Weekend Crew']);
      expect(successions?.date).toEqual(['Weekend Crew']);
      expect(count?.countDates).toEqual(['Weekend Crew']);
      expect(affinity?.date).toEqual(['Weekend Crew']);
      expect(JSON.stringify(result.current.preferences)).not.toContain('Weekend Team');
    });
  });

  it('deletes shift type successions when their date group reference is deleted', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.loadFromYaml({
        apiVersion: 'alpha',
        description: 'date group succession delete',
        dates: {
          range: { startDate: '2026-12-01', endDate: '2026-12-02' },
          items: [
            { id: '01', description: 'Date 1' },
            { id: '02', description: 'Date 2' },
          ],
          groups: [{ id: 'Weekend Team', members: ['01', '02'], description: '' }],
        },
        people: {
          items: [{ id: 'P1', description: '', history: [] }],
          groups: [],
          history: [],
        },
        shiftTypes: {
          items: [
            { id: 'D', description: 'Day' },
            { id: 'N', description: 'Night' },
          ],
          groups: [],
        },
        preferences: [
          {
            type: SHIFT_TYPE_SUCCESSIONS,
            person: ['P1'],
            pattern: ['D', 'N'],
            date: ['Weekend Team'],
            weight: -1,
          },
        ],
        export: { formatting: [] },
      });
    });

    act(() => {
      result.current.deleteGroup(DataType.DATES, result.current.dateData, 'Weekend Team');
    });

    await waitFor(() => {
      expect(result.current.preferences.some(pref => pref.type === SHIFT_TYPE_SUCCESSIONS)).toBe(false);
    });
  });

  it('deletes shift type requirements when their only qualified person reference is deleted', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.loadFromYaml({
        apiVersion: 'alpha',
        description: 'requirement qualified person delete',
        dates: {
          range: { startDate: '2026-12-01', endDate: '2026-12-01' },
          items: [{ id: '01', description: 'Date 1' }],
          groups: [],
        },
        people: {
          items: [{ id: 'P1', description: '', history: [] }],
          groups: [],
          history: [],
        },
        shiftTypes: {
          items: [{ id: 'D', description: 'Day' }],
          groups: [],
        },
        preferences: [
          {
            type: SHIFT_TYPE_REQUIREMENT,
            shiftType: ['D'],
            requiredNumPeople: 1,
            qualifiedPeople: ['P1'],
            date: ['01'],
            weight: 1,
          },
        ],
        export: { formatting: [] },
      });
    });

    act(() => {
      result.current.deleteItem(DataType.PEOPLE, result.current.peopleData, 'P1');
    });

    await waitFor(() => {
      expect(result.current.preferences.some(pref => pref.type === SHIFT_TYPE_REQUIREMENT)).toBe(false);
    });
  });

  it('blocks reserved-keyword mutations for update item/group and remove-from-group across data types', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    act(() => {
      result.current.updateDateRange({
        startDate: new Date(Date.UTC(2026, 0, 1, 12)),
        endDate: new Date(Date.UTC(2026, 0, 1, 12)),
      });
    });

    await waitFor(() => {
      expect(result.current.dateData.groups.some(group => group.id === ALL)).toBe(true);
    });

    const beforePeople = result.current.peopleData;
    const beforeShiftTypes = result.current.shiftTypeData;
    const beforeDates = result.current.dateData;

    act(() => {
      result.current.updateItem(DataType.PEOPLE, result.current.peopleData, 'Person 1', ALL);
      result.current.updateGroup(DataType.PEOPLE, result.current.peopleData, 'Group 1', ALL);
      result.current.removeItemFromGroup(DataType.PEOPLE, result.current.peopleData, 'Person 1', ALL);

      result.current.updateItem(DataType.SHIFT_TYPES, result.current.shiftTypeData, 'D', OFF);
      result.current.updateGroup(DataType.SHIFT_TYPES, result.current.shiftTypeData, ALL, OFF);
      result.current.removeItemFromGroup(DataType.SHIFT_TYPES, result.current.shiftTypeData, 'D', ALL);

      result.current.updateItem(DataType.DATES, result.current.dateData, '01', ALL);
      result.current.updateGroup(DataType.DATES, result.current.dateData, ALL, ALL);
      result.current.removeItemFromGroup(DataType.DATES, result.current.dateData, '01', ALL);
    });

    await waitFor(() => {
      expect(result.current.peopleData.items[0].id).toBe(beforePeople.items[0].id);
      expect(result.current.shiftTypeData.items.some(item => item.id === 'D')).toBe(
        beforeShiftTypes.items.some(item => item.id === 'D'),
      );
      expect(result.current.dateData.items.some(item => item.id === '01')).toBe(
        beforeDates.items.some(item => item.id === '01'),
      );
    });

    expect(errorSpy).toHaveBeenCalled();
  });

  it('removes item membership from a non-reserved group', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    const beforeGroup = result.current.peopleData.groups.find(group => group.id === 'Group 1');
    expect(beforeGroup?.members).toContain('Person 1');

    act(() => {
      result.current.removeItemFromGroup(DataType.PEOPLE, result.current.peopleData, 'Person 1', 'Group 1');
    });

    await waitFor(() => {
      const afterGroup = result.current.peopleData.groups.find(group => group.id === 'Group 1');
      expect(afterGroup?.members).not.toContain('Person 1');
    });
  });

  it('leaves state unchanged when removing an item from a group it is not part of', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    const beforeGroup1 = result.current.peopleData.groups.find(group => group.id === 'Group 1');
    const beforeGroup2 = result.current.peopleData.groups.find(group => group.id === 'Group 2');

    act(() => {
      result.current.removeItemFromGroup(DataType.PEOPLE, result.current.peopleData, 'Person 10', 'Group 1');
    });

    await waitFor(() => {
      const afterGroup1 = result.current.peopleData.groups.find(group => group.id === 'Group 1');
      const afterGroup2 = result.current.peopleData.groups.find(group => group.id === 'Group 2');
      expect(afterGroup1?.members).toEqual(beforeGroup1?.members);
      expect(afterGroup2?.members).toEqual(beforeGroup2?.members);
    });
  });

  it('logs and no-ops when updateItem would create inconsistent group members', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    act(() => {
      result.current.loadFromYaml({
        apiVersion: 'alpha',
        description: 'inconsistent members',
        dates: { range: { startDate: '2026-01-01', endDate: '2026-01-01' }, items: [{ id: '01', description: '' }], groups: [] },
        people: {
          items: [{ id: 'P1', description: '', history: [] }],
          groups: [{ id: 'G1', members: ['P1', 'MISSING'], description: '' }],
          history: [],
        },
        shiftTypes: { items: [{ id: 'D', description: '' }], groups: [] },
        preferences: [],
        export: { formatting: [] },
      });
    });

    act(() => {
      result.current.updateItem(DataType.PEOPLE, result.current.peopleData, 'P1', 'P1X');
    });

    await waitFor(() => {
      const group = result.current.peopleData.groups.find(g => g.id === 'G1');
      expect(group?.members).toEqual(['P1', 'MISSING']);
    });
    expect(errorSpy).toHaveBeenCalled();
  });

  it('logs and no-ops when updateGroup receives members not present in items', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    act(() => {
      result.current.updateGroup(DataType.PEOPLE, result.current.peopleData, 'Group 1', 'Group 1X', ['Person 1', 'Ghost']);
    });

    await waitFor(() => {
      expect(result.current.peopleData.groups.some(group => group.id === 'Group 1X')).toBe(false);
      expect(result.current.peopleData.groups.some(group => group.id === 'Group 1')).toBe(true);
    });
    expect(errorSpy).toHaveBeenCalled();
  });

  it('updates person history at a valid index when shiftTypeId is provided', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.addPersonHistory('Person 1', 'D');
      result.current.addPersonHistory('Person 1', 'N');
    });

    await waitFor(() => {
      const person = result.current.peopleData.items.find(item => item.id === 'Person 1');
      expect(person?.history).toEqual(['N', 'D']);
    });

    act(() => {
      result.current.updatePersonHistory('Person 1', 1, 'A');
    });

    await waitFor(() => {
      const person = result.current.peopleData.items.find(item => item.id === 'Person 1');
      expect(person?.history).toEqual(['N', 'A']);
    });
  });

  it('keeps preferences unchanged when updateDateRange removes no date IDs', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.updateDateRange({
        startDate: new Date(Date.UTC(2026, 0, 1, 12)),
        endDate: new Date(Date.UTC(2026, 0, 2, 12)),
      });
    });

    act(() => {
      result.current.updatePreferencesByType(SHIFT_REQUEST, [
        { type: SHIFT_REQUEST, person: ['Person 1'], date: ['01'], shiftType: ['D'], weight: 1 },
      ]);
    });

    await waitFor(() => {
      expect(result.current.preferences.filter(pref => pref.type === SHIFT_REQUEST)).toHaveLength(1);
    });

    act(() => {
      result.current.updateDateRange({
        startDate: new Date(Date.UTC(2026, 0, 1, 12)),
        endDate: new Date(Date.UTC(2026, 0, 2, 12)),
      });
    });

    await waitFor(() => {
      expect(result.current.preferences.filter(pref => pref.type === SHIFT_REQUEST)).toHaveLength(1);
    });
  });

  it('keeps memberships and preferences stable for description-only item updates', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.updatePreferencesByType(SHIFT_REQUEST, [
        { type: SHIFT_REQUEST, person: ['Person 1'], date: ['ALL'], shiftType: ['D'], weight: 1 },
      ]);
    });

    const groupsBefore = result.current.peopleData.groups.map(group => ({
      id: group.id,
      members: [...group.members],
    }));
    const requestsBefore = result.current.preferences.filter(pref => pref.type === SHIFT_REQUEST);

    act(() => {
      result.current.updateItem(
        DataType.PEOPLE,
        result.current.peopleData,
        'Person 1',
        'Person 1',
        undefined,
        'Updated description only',
      );
    });

    await waitFor(() => {
      const person1 = result.current.peopleData.items.find(item => item.id === 'Person 1');
      expect(person1?.description).toBe('Updated description only');
      expect(result.current.peopleData.groups.map(group => ({ id: group.id, members: group.members }))).toEqual(
        groupsBefore,
      );
      expect(result.current.preferences.filter(pref => pref.type === SHIFT_REQUEST)).toEqual(requestsBefore);
    });
  });

  it('keeps group memberships and preference identities intact across chained reorders', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.updatePreferencesByType(SHIFT_REQUEST, [
        { type: SHIFT_REQUEST, person: ['Person 1'], date: ['ALL'], shiftType: ['D'], weight: 1 },
        { type: SHIFT_REQUEST, person: ['Person 2'], date: ['ALL'], shiftType: ['N'], weight: 2 },
      ]);
    });

    const baselineIds = result.current.peopleData.items.slice(0, 3).map(item => item.id);

    act(() => {
      const reorderedOnce = [
        result.current.peopleData.items[1],
        result.current.peopleData.items[2],
        result.current.peopleData.items[0],
        ...result.current.peopleData.items.slice(3),
      ];
      result.current.reorderItems(DataType.PEOPLE, result.current.peopleData, reorderedOnce);
    });

    act(() => {
      const reorderedTwice = [
        result.current.peopleData.items[2],
        result.current.peopleData.items[0],
        result.current.peopleData.items[1],
        ...result.current.peopleData.items.slice(3),
      ];
      result.current.reorderItems(DataType.PEOPLE, result.current.peopleData, reorderedTwice);
    });

    await waitFor(() => {
      const group1 = result.current.peopleData.groups.find(group => group.id === 'Group 1');
      expect(group1?.members).toEqual(['Person 1', 'Person 2']);
      const requests = result.current.preferences.filter(pref => pref.type === SHIFT_REQUEST) as Array<{ person: string[] }>;
      expect(requests.map(req => req.person[0]).sort()).toEqual(['Person 1', 'Person 2']);
      expect(baselineIds).toEqual(['Person 1', 'Person 2', 'Person 3']);
    });
  });

  it('truncates redo history after loadFromYaml is called from an undone state', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.addPersonHistory('Person 1', 'D');
      result.current.addPersonHistory('Person 1', 'N');
    });

    await waitFor(() => {
      const person = result.current.peopleData.items.find(item => item.id === 'Person 1');
      expect(person?.history).toEqual(['N', 'D']);
    });

    act(() => {
      result.current.undo();
    });

    await waitFor(() => {
      const person = result.current.peopleData.items.find(item => item.id === 'Person 1');
      expect(person?.history).toEqual(['D']);
    });

    act(() => {
      result.current.loadFromYaml({ description: 'branch replacement' });
    });

    await waitFor(() => {
      expect(result.current.descriptionData).toBe('branch replacement');
    });

    act(() => {
      result.current.redo();
    });

    await waitFor(() => {
      expect(result.current.descriptionData).toBe('branch replacement');
      const person = result.current.peopleData.items.find(item => item.id === 'Person 1');
      expect(person?.history?.[0]).not.toBe('N');
    });
  });

  it('treats loadFromYaml as a single undoable history boundary', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.addPersonHistory('Person 1', 'D');
    });

    await waitFor(() => {
      expect(result.current.peopleData.items.find(item => item.id === 'Person 1')?.history).toEqual(['D']);
    });

    act(() => {
      result.current.loadFromYaml({
        description: 'loaded replacement',
        people: {
          items: [{ id: 'Uploaded Person', description: '', history: [] }],
          groups: [],
          history: [],
        },
      });
    });

    await waitFor(() => {
      expect(result.current.descriptionData).toBe('loaded replacement');
      expect(result.current.peopleData.items.some(item => item.id === 'Uploaded Person')).toBe(true);
    });

    act(() => {
      result.current.undo();
    });

    await waitFor(() => {
      expect(result.current.descriptionData).toBe('');
      expect(result.current.peopleData.items.find(item => item.id === 'Person 1')?.history).toEqual(['D']);
      expect(result.current.peopleData.items.some(item => item.id === 'Uploaded Person')).toBe(false);
    });

    act(() => {
      result.current.redo();
    });

    await waitFor(() => {
      expect(result.current.descriptionData).toBe('loaded replacement');
      expect(result.current.peopleData.items.some(item => item.id === 'Uploaded Person')).toBe(true);
    });
  });

  it('keeps persisted history length capped with mixed mutators', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    for (let i = 0; i < 60; i++) {
      act(() => {
        if (i % 2 === 0) {
          result.current.addPersonHistory('Person 1', 'D');
        } else {
          result.current.updateDateRange({
            startDate: new Date(Date.UTC(2026, 0, 1, 12)),
            endDate: new Date(Date.UTC(2026, 0, 1 + (i % 5), 12)),
          });
        }
      });
    }

    await waitFor(() => {
      const storedRaw = localStorage.getItem(STORAGE_KEY);
      expect(storedRaw).not.toBeNull();
      const parsed = JSON.parse(storedRaw!);
      expect(parsed.history.length).toBeLessThanOrEqual(50);
      expect(parsed.currentHistoryIndex).toBe(parsed.history.length - 1);
    });
  });

  it('falls back to default state when localStorage contains malformed history shape', async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ state: null, history: 'bad', currentHistoryIndex: 999 }));
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    await waitFor(() => {
      expect(result.current.peopleData.items).toEqual([]);
    });

    expect(result.current.descriptionData).toBe('');
    expect(errorSpy).toHaveBeenCalled();
  });

  it('falls back to default state when storage is missing current state and contains malformed history entries', async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      history: [
        null,
        {
          apiVersion: 'alpha',
          description: 'broken-history-entry',
        },
      ],
      currentHistoryIndex: 5,
    }));
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    await waitFor(() => {
      expect(result.current.peopleData.items).toEqual([]);
    });

    expect(result.current.descriptionData).toBe('');
    expect(errorSpy).toHaveBeenCalled();
  });

  it('converts numeric IDs in affinity and count preference shapes during YAML load', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.loadFromYaml({
        apiVersion: 'alpha',
        people: {
          items: [{ id: 1, description: '', history: [] }, { id: 2, description: '', history: [] }],
          groups: [],
          history: [],
        },
        shiftTypes: {
          items: [{ id: 10, description: '' }, { id: 11, description: '' }],
          groups: [],
        },
        dates: {
          range: { startDate: '2026-04-01', endDate: '2026-04-01' },
          items: [{ id: 1, description: '' }],
          groups: [],
        },
        preferences: [
          {
            type: SHIFT_AFFINITY,
            date: [1],
            people1: [1],
            people2: [2],
            shiftTypes: [10, 11],
            weight: 5,
          },
          {
            type: SHIFT_COUNT,
            person: [1],
            countDates: [1],
            minCount: 0,
            maxCount: 2,
            countShiftTypes: [10, 11],
            countShiftTypeCoefficients: [[10, 2], [11, 3]],
            weight: 1,
          },
        ],
        export: { formatting: [] },
      });
    });

    await waitFor(() => {
      const affinity = result.current.preferences.find(pref => pref.type === SHIFT_AFFINITY) as
        | { date: string[]; people1: string[]; people2: string[]; shiftTypes: string[] }
        | undefined;
      const count = result.current.preferences.find(pref => pref.type === SHIFT_COUNT) as
        | { person: string[]; countDates: string[]; countShiftTypes: string[]; countShiftTypeCoefficients?: Array<[string, number]> }
        | undefined;

      expect(affinity).toEqual({
        type: SHIFT_AFFINITY,
        date: ['01'],
        people1: ['1'],
        people2: ['2'],
        shiftTypes: ['10', '11'],
        weight: 5,
      });
      expect(count?.person).toEqual(['1']);
      expect(count?.countDates).toEqual(['01']);
      expect(count?.countShiftTypes).toEqual(['10', '11']);
      expect(count?.countShiftTypeCoefficients).toEqual([['10', 2], ['11', 3]]);
    });
  });

  it('normalizes scalar YAML preference references into frontend arrays', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.loadFromYaml({
        apiVersion: 'alpha',
        dates: {
          range: { startDate: '2026-04-01', endDate: '2026-04-01' },
          items: [{ id: 1, description: '' }],
          groups: [],
        },
        people: {
          items: [{ id: 'P1', description: '', history: [] }],
          groups: [],
        },
        shiftTypes: {
          items: [{ id: 'D', description: '' }],
          groups: [],
        },
        preferences: [
          {
            type: SHIFT_REQUEST,
            person: 'P1',
            date: 1,
            shiftType: 'D',
            weight: 1,
          },
          {
            type: SHIFT_TYPE_REQUIREMENT,
            shiftType: 'D',
            qualifiedPeople: 'P1',
            requiredNumPeople: 1,
            weight: 2,
          },
        ],
        export: { formatting: [] },
      });
    });

    await waitFor(() => {
      const request = result.current.preferences.find(pref => pref.type === SHIFT_REQUEST) as
        | { person: string[]; date: string[]; shiftType: string[] }
        | undefined;
      const requirement = result.current.preferences.find(pref => pref.type === SHIFT_TYPE_REQUIREMENT) as
        | { date: string[]; qualifiedPeople: string[]; shiftType: string[] }
        | undefined;

      expect(request).toMatchObject({
        person: ['P1'],
        date: ['01'],
        shiftType: ['D'],
      });
      expect(requirement).toMatchObject({
        date: [ALL],
        qualifiedPeople: ['P1'],
        shiftType: ['D'],
      });
      expect(result.current.yamlImportWarnings).toEqual([]);
    });
  });

  it('warns for backend-compatible shift request shapes outside the frontend editing subset', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.loadFromYaml({
        apiVersion: 'alpha',
        dates: {
          range: { startDate: '2026-04-01', endDate: '2026-04-01' },
          items: [{ id: '01', description: '' }],
          groups: [],
        },
        people: {
          items: [{ id: 'P1', description: '', history: [] }, { id: 'P2', description: '', history: [] }],
          groups: [],
        },
        shiftTypes: {
          items: [{ id: 'D', description: '' }, { id: 'N', description: '' }],
          groups: [],
        },
        preferences: [
          {
            type: SHIFT_REQUEST,
            person: ['P1', 'P2'],
            date: ['01'],
            shiftType: ['D', 'N'],
            weight: 1,
          },
          // One date group, or only dates, has a matrix column. A date group with other dates does not.
          { type: SHIFT_REQUEST, person: ['P1'], date: [ALL], shiftType: ['D'], weight: 1 },
          { type: SHIFT_REQUEST, person: ['P1'], date: [ALL, '01'], shiftType: ['N'], weight: 1 },
        ],
        export: { formatting: [] },
      });
    });

    await waitFor(() => {
      const request = result.current.preferences.find(pref => pref.type === SHIFT_REQUEST) as
        | { person: string[]; shiftType: string[] }
        | undefined;

      expect(request).toMatchObject({
        person: ['P1', 'P2'],
        shiftType: ['D', 'N'],
      });
      expect(result.current.yamlImportWarnings).toEqual([
        expect.stringContaining('preferences[0].person'),
        expect.stringContaining('preferences[0].shiftType'),
        expect.stringContaining('preferences[2].date'),
      ]);
    });
  });

  it('warns for backend-compatible shift count vector expressions outside the frontend editing subset', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.loadFromYaml({
        apiVersion: 'alpha',
        dates: {
          range: { startDate: '2026-04-01', endDate: '2026-04-01' },
          items: [{ id: '01', description: '' }],
          groups: [],
        },
        people: {
          items: [{ id: 'P1', description: '', history: [] }],
          groups: [],
        },
        shiftTypes: {
          items: [{ id: 'D', description: '' }],
          groups: [],
        },
        preferences: [
          {
            type: SHIFT_COUNT,
            person: ['P1'],
            countDates: ['01'],
            countShiftTypes: ['D'],
            expression: ['x >= T', 'x <= T'],
            target: [1, 3],
            weight: 1,
          },
        ],
        export: { formatting: [] },
      });
    });

    await waitFor(() => {
      const count = result.current.preferences.find(pref => pref.type === SHIFT_COUNT) as
        | { expression: string[]; target: number[] }
        | undefined;

      expect(count).toMatchObject({
        expression: ['x >= T', 'x <= T'],
        target: [1, 3],
      });
      expect(result.current.yamlImportWarnings).toEqual([
        expect.stringContaining('preferences[0].expression'),
        expect.stringContaining('preferences[0].target'),
      ]);
    });
  });

  it('preserves nested YAML reference syntax and still updates nested references on rename', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.loadFromYaml({
        apiVersion: 'alpha',
        people: {
          items: [{ id: 'P1', description: '', history: [] }, { id: 'P2', description: '', history: [] }],
          groups: [],
        },
        shiftTypes: {
          items: [{ id: 'D', description: '' }, { id: 'N', description: '' }],
          groups: [],
        },
        preferences: [
          {
            type: SHIFT_TYPE_REQUIREMENT,
            date: ['ALL'],
            shiftType: [['D', 'N']],
            qualifiedPeople: ['P1'],
            requiredNumPeople: 1,
            weight: 2,
          },
          {
            type: SHIFT_AFFINITY,
            date: ['ALL'],
            people1: [['P1', 'P2']],
            people2: ['P1'],
            shiftTypes: [['D', 'N']],
            weight: 1,
          },
        ],
        export: { formatting: [] },
      });
    });

    await waitFor(() => {
      expect(result.current.yamlImportWarnings).toEqual([
        expect.stringContaining('preferences[0].shiftType'),
        expect.stringContaining('preferences[1].people1'),
        expect.stringContaining('preferences[1].shiftTypes'),
      ]);
    });

    act(() => {
      result.current.updateItem(DataType.SHIFT_TYPES, result.current.shiftTypeData, 'D', 'Day');
      result.current.updateItem(DataType.PEOPLE, result.current.peopleData, 'P1', 'Alice');
    });

    await waitFor(() => {
      const requirement = result.current.preferences.find(pref => pref.type === SHIFT_TYPE_REQUIREMENT) as
        | { shiftType: string[][]; qualifiedPeople: string[] }
        | undefined;
      const affinity = result.current.preferences.find(pref => pref.type === SHIFT_AFFINITY) as
        | { people1: string[][]; people2: string[]; shiftTypes: string[][] }
        | undefined;

      expect(requirement?.shiftType).toEqual([['Day', 'N']]);
      expect(requirement?.qualifiedPeople).toEqual(['Alice']);
      expect(affinity?.people1).toEqual([['Alice', 'P2']]);
      expect(affinity?.people2).toEqual(['Alice']);
      expect(affinity?.shiftTypes).toEqual([['Day', 'N']]);
    });
  });

  it('cascades person deletion across multiple preference types in one state blob', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.loadFromYaml({
        apiVersion: 'alpha',
        dates: {
          range: { startDate: '2026-04-01', endDate: '2026-04-01' },
          items: [{ id: '01', description: '' }],
          groups: [],
        },
        people: {
          items: [
            { id: 'P1', description: '', history: [] },
            { id: 'P2', description: '', history: [] },
          ],
          groups: [],
          history: [],
        },
        shiftTypes: {
          items: [{ id: 'D', description: '' }, { id: 'N', description: '' }],
          groups: [],
        },
        preferences: [
          { type: SHIFT_REQUEST, person: ['P1'], date: ['01'], shiftType: ['D'], weight: 1 },
          { type: SHIFT_TYPE_SUCCESSIONS, person: ['P1'], pattern: ['D', 'N'], weight: 2 },
          { type: SHIFT_COUNT, person: ['P1'], countDates: ['01'], minCount: 0, maxCount: 1, weight: 3 },
          { type: SHIFT_AFFINITY, date: ['01'], people1: ['P1'], people2: ['P2'], shiftTypes: ['D'], weight: 4 },
        ],
        export: { formatting: [] },
      });
    });

    act(() => {
      result.current.deleteItem(DataType.PEOPLE, result.current.peopleData, 'P1');
    });

    await waitFor(() => {
      expect(result.current.peopleData.items.some(item => item.id === 'P1')).toBe(false);
      expect(result.current.preferences.some(pref => pref.type === SHIFT_REQUEST)).toBe(false);
      expect(result.current.preferences.some(pref => pref.type === SHIFT_TYPE_SUCCESSIONS)).toBe(false);
      expect(result.current.preferences.some(pref => pref.type === SHIFT_COUNT)).toBe(false);
      expect(result.current.preferences.some(pref => pref.type === SHIFT_AFFINITY)).toBe(false);
    });
  });

  it('renames a shift type consistently across combined preference shapes in one mutation', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.loadFromYaml({
        apiVersion: 'alpha',
        dates: {
          range: { startDate: '2026-04-01', endDate: '2026-04-02' },
          items: [{ id: '01', description: '' }, { id: '02', description: '' }],
          groups: [],
        },
        people: {
          items: [
            { id: 'P1', description: '', history: ['D'] },
            { id: 'P2', description: '', history: [] },
          ],
          groups: [{ id: 'G1', members: ['P1', 'P2'], description: '' }],
          history: [],
        },
        shiftTypes: {
          items: [{ id: 'D', description: '' }, { id: 'N', description: '' }],
          groups: [],
        },
        preferences: [
          { type: SHIFT_REQUEST, person: ['G1'], date: ['01'], shiftType: ['D'], weight: 1 },
          {
            type: SHIFT_TYPE_REQUIREMENT,
            date: ['01'],
            shiftType: ['D'],
            qualifiedPeople: ['P1', 'G1'],
            requiredNumPeople: 1,
            weight: 2,
          },
          { type: SHIFT_TYPE_SUCCESSIONS, person: ['P1'], date: ['01'], pattern: ['D', 'N'], weight: 3 },
          {
            type: SHIFT_COUNT,
            person: ['P2'],
            countDates: ['01', '02'],
            countShiftTypes: ['D', 'N'],
            countShiftTypeCoefficients: [['D', 2], ['N', 5]],
            expression: 'x >= T',
            target: 1,
            weight: 4,
          },
          {
            type: SHIFT_AFFINITY,
            date: ['02'],
            people1: ['P1'],
            people2: ['P2'],
            shiftTypes: ['D'],
            weight: 5,
          },
        ],
        export: { formatting: [] },
      });
    });

    act(() => {
      result.current.updateItem(DataType.SHIFT_TYPES, result.current.shiftTypeData, 'D', 'DX');
    });

    await waitFor(() => {
      const request = result.current.preferences.find(pref => pref.type === SHIFT_REQUEST) as
        | { shiftType: string[] }
        | undefined;
      const requirement = result.current.preferences.find(pref => pref.type === SHIFT_TYPE_REQUIREMENT) as
        | { shiftType: string[] }
        | undefined;
      const successions = result.current.preferences.find(pref => pref.type === SHIFT_TYPE_SUCCESSIONS) as
        | { pattern: string[] }
        | undefined;
      const count = result.current.preferences.find(pref => pref.type === SHIFT_COUNT) as
        | { countShiftTypes: string[]; countShiftTypeCoefficients?: Array<[string, number]> }
        | undefined;
      const affinity = result.current.preferences.find(pref => pref.type === SHIFT_AFFINITY) as
        | { shiftTypes: string[] }
        | undefined;
      const person = result.current.peopleData.items.find(item => item.id === 'P1');

      expect(request?.shiftType).toEqual(['DX']);
      expect(requirement?.shiftType).toEqual(['DX']);
      expect(successions?.pattern).toEqual(['DX', 'N']);
      expect(count?.countShiftTypes).toEqual(['DX', 'N']);
      expect(count?.countShiftTypeCoefficients).toEqual([['DX', 2], ['N', 5]]);
      expect(affinity?.shiftTypes).toEqual(['DX']);
      expect(person?.history).toEqual(['DX']);
      expect(result.current.preferences.some(pref => JSON.stringify(pref).includes('"D"'))).toBe(false);
    });
  });

  it('rejects renaming derived date IDs and leaves date-based preferences unchanged', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    act(() => {
      result.current.loadFromYaml({
        apiVersion: 'alpha',
        dates: {
          range: { startDate: '2026-05-01', endDate: '2026-05-02' },
          items: [{ id: '01', description: '' }, { id: '02', description: '' }],
          groups: [],
        },
        people: {
          items: [{ id: 'P1', description: '', history: [] }],
          groups: [],
          history: [],
        },
        shiftTypes: {
          items: [{ id: 'D', description: '' }],
          groups: [],
        },
        preferences: [
          { type: SHIFT_REQUEST, person: ['P1'], date: ['01'], shiftType: ['D'], weight: 1 },
          { type: SHIFT_TYPE_REQUIREMENT, date: ['01'], shiftType: ['D'], qualifiedPeople: ['P1'], requiredNumPeople: 1, weight: 2 },
          { type: SHIFT_TYPE_SUCCESSIONS, person: ['P1'], date: ['01'], pattern: ['D'], weight: 3 },
          { type: SHIFT_COUNT, person: ['P1'], countDates: ['01', '02'], countShiftTypes: ['D'], expression: 'x >= T', target: 1, weight: 4 },
          { type: SHIFT_AFFINITY, date: ['01'], people1: ['P1'], people2: ['P1'], shiftTypes: ['D'], weight: 5 },
        ],
        export: { formatting: [] },
      });
    });

    act(() => {
      result.current.updateItem(DataType.DATES, result.current.dateData, '01', '01X');
    });

    await waitFor(() => {
      const request = result.current.preferences.find(pref => pref.type === SHIFT_REQUEST) as { date: string[] } | undefined;
      const requirement = result.current.preferences.find(pref => pref.type === SHIFT_TYPE_REQUIREMENT) as { date: string[] } | undefined;
      const successions = result.current.preferences.find(pref => pref.type === SHIFT_TYPE_SUCCESSIONS) as { date: string[] } | undefined;
      const count = result.current.preferences.find(pref => pref.type === SHIFT_COUNT) as { countDates: string[] } | undefined;
      const affinity = result.current.preferences.find(pref => pref.type === SHIFT_AFFINITY) as { date: string[] } | undefined;

      expect(request?.date).toEqual(['01']);
      expect(requirement?.date).toEqual(['01']);
      expect(successions?.date).toEqual(['01']);
      expect(count?.countDates).toEqual(['01', '02']);
      expect(affinity?.date).toEqual(['01']);
      expect(result.current.dateData.items.some(item => item.id === '01X')).toBe(false);
    });

    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('Cannot rename derived date item ID "01" to "01X"'),
    );
  });

  it('falls back cleanly when localStorage contains a partially corrupted nested state subtree', async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      state: {
        apiVersion: 'alpha',
        description: 'broken',
        dates: { range: null, items: [], groups: [] },
        people: { items: [], groups: [], history: [] },
        shiftTypes: { items: [], groups: [] },
        preferences: [],
        export: { formatting: [] },
      },
      history: [],
      currentHistoryIndex: 0,
    }));
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    await waitFor(() => {
      expect(result.current.peopleData.items).toEqual([]);
    });

    expect(result.current.descriptionData).toBe('');
    expect(errorSpy).toHaveBeenCalled();
  });

  it.each([999, 'invalid', 0.5, undefined])('loads stored currentHistoryIndex %s at the last entry', async (index) => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      state: {
        apiVersion: 'alpha',
        description: 'current',
        dates: { range: { startDate: undefined, endDate: undefined }, items: undefined, groups: [] },
        people: { items: [{ id: 'P-current', description: '', history: [] }], groups: [], history: [] },
        shiftTypes: { items: [{ id: 'D', description: 'Day' }], groups: [] },
        preferences: [],
        export: { formatting: [] },
      },
      history: [
        {
          apiVersion: 'alpha',
          description: 'first',
          dates: { range: { startDate: undefined, endDate: undefined }, items: undefined, groups: [] },
          people: { items: [{ id: 'P-first', description: '', history: [] }], groups: [], history: [] },
          shiftTypes: { items: [{ id: 'D', description: 'Day' }], groups: [] },
          preferences: [],
          export: { formatting: [] },
        },
        {
          apiVersion: 'alpha',
          description: 'second',
          dates: { range: { startDate: undefined, endDate: undefined }, items: undefined, groups: [] },
          people: { items: [{ id: 'P-second', description: '', history: [] }], groups: [], history: [] },
          shiftTypes: { items: [{ id: 'D', description: 'Day' }], groups: [] },
          preferences: [],
          export: { formatting: [] },
        },
      ],
      currentHistoryIndex: index,
    }));

    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    await waitFor(() => {
      expect(result.current.descriptionData).toBe('current');
    });

    act(() => {
      result.current.undo();
    });

    await waitFor(() => {
      expect(result.current.descriptionData).toBe('first');
    });

    act(() => {
      result.current.redo();
    });

    await waitFor(() => {
      expect(result.current.descriptionData).toBe('second');
    });
  });

  it('clamps stored currentHistoryIndex to zero when stored history is empty', () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      state: {
        apiVersion: 'alpha',
        description: 'empty history',
        dates: { range: { startDate: undefined, endDate: undefined }, items: undefined, groups: [] },
        people: { items: [{ id: 'P1', description: '', history: [] }], groups: [], history: [] },
        shiftTypes: { items: [{ id: 'D', description: 'Day' }], groups: [] },
        preferences: [],
        export: { formatting: [] },
      },
      history: [],
      currentHistoryIndex: 0,
    }));

    expect(loadStateFromStorage().currentHistoryIndex).toBe(0);
  });

  it('renames a shift-type group consistently across group-referenced preferences', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.loadFromYaml({
        apiVersion: 'alpha',
        dates: {
          range: { startDate: '2026-06-01', endDate: '2026-06-01' },
          items: [{ id: '01', description: '' }],
          groups: [],
        },
        people: {
          items: [{ id: 'P1', description: '', history: [] }],
          groups: [],
          history: [],
        },
        shiftTypes: {
          items: [{ id: 'D', description: '' }, { id: 'N', description: '' }],
          groups: [{ id: 'DN', members: ['D', 'N'], description: '' }],
        },
        preferences: [
          { type: SHIFT_REQUEST, person: ['P1'], date: ['01'], shiftType: ['DN'], weight: 1 },
          { type: SHIFT_TYPE_REQUIREMENT, date: ['01'], shiftType: ['DN'], qualifiedPeople: ['P1'], requiredNumPeople: 1, weight: 2 },
          { type: SHIFT_TYPE_SUCCESSIONS, person: ['P1'], date: ['01'], pattern: ['DN', 'D'], weight: -2 },
          {
            type: SHIFT_COUNT,
            person: ['P1'],
            countDates: ['01'],
            countShiftTypes: ['DN'],
            countShiftTypeCoefficients: [['DN', 4]],
            expression: 'x >= T',
            target: 1,
            weight: 3
          },
          { type: SHIFT_AFFINITY, date: ['01'], people1: ['P1'], people2: ['P1'], shiftTypes: ['DN'], weight: 4 },
        ],
        export: { formatting: [] },
      });
    });

    act(() => {
      result.current.updateGroup(DataType.SHIFT_TYPES, result.current.shiftTypeData, 'DN', 'DAYNIGHT');
    });

    await waitFor(() => {
      const request = result.current.preferences.find(pref => pref.type === SHIFT_REQUEST) as { shiftType: string[] } | undefined;
      const requirement = result.current.preferences.find(pref => pref.type === SHIFT_TYPE_REQUIREMENT) as { shiftType: string[] } | undefined;
      const successions = result.current.preferences.find(pref => pref.type === SHIFT_TYPE_SUCCESSIONS) as { pattern: string[] } | undefined;
      const count = result.current.preferences.find(pref => pref.type === SHIFT_COUNT) as
        | { countShiftTypes: string[]; countShiftTypeCoefficients?: Array<[string, number]> }
        | undefined;
      const affinity = result.current.preferences.find(pref => pref.type === SHIFT_AFFINITY) as { shiftTypes: string[] } | undefined;

      expect(result.current.shiftTypeData.groups.some(group => group.id === 'DAYNIGHT')).toBe(true);
      expect(request?.shiftType).toEqual(['DAYNIGHT']);
      expect(requirement?.shiftType).toEqual(['DAYNIGHT']);
      expect(successions?.pattern).toEqual(['DAYNIGHT', 'D']);
      expect(count?.countShiftTypes).toEqual(['DAYNIGHT']);
      expect(count?.countShiftTypeCoefficients).toEqual([['DAYNIGHT', 4]]);
      expect(affinity?.shiftTypes).toEqual(['DAYNIGHT']);
    });
  });

  it('renames a people group referenced across mixed preference types', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.loadFromYaml({
        apiVersion: 'alpha',
        dates: {
          range: { startDate: '2026-08-01', endDate: '2026-08-01' },
          items: [{ id: '01', description: '' }],
          groups: [],
        },
        people: {
          items: [{ id: 'P1', description: '', history: [] }, { id: 'P2', description: '', history: [] }],
          groups: [{ id: 'G1', members: ['P1', 'P2'], description: '' }],
          history: [],
        },
        shiftTypes: {
          items: [{ id: 'D', description: '' }],
          groups: [],
        },
        preferences: [
          { type: SHIFT_REQUEST, person: ['G1'], date: ['01'], shiftType: ['D'], weight: 1 },
          { type: SHIFT_COUNT, person: ['G1'], countDates: ['01'], countShiftTypes: ['D'], expression: 'x >= T', target: 1, weight: 2 },
          { type: SHIFT_TYPE_SUCCESSIONS, person: ['G1'], date: ['01'], pattern: ['D', 'N'], weight: -2 },
          { type: SHIFT_AFFINITY, date: ['01'], people1: ['P1'], people2: ['G1'], shiftTypes: ['D'], weight: 3 },
          { type: SHIFT_TYPE_REQUIREMENT, date: ['01'], shiftType: ['D'], qualifiedPeople: ['P1', 'G1'], requiredNumPeople: 1, weight: 4 },
        ],
        export: { formatting: [] },
      });
    });

    act(() => {
      result.current.updateGroup(DataType.PEOPLE, result.current.peopleData, 'G1', 'G1X');
    });

    await waitFor(() => {
      const request = result.current.preferences.find(pref => pref.type === SHIFT_REQUEST) as { person: string[] } | undefined;
      const count = result.current.preferences.find(pref => pref.type === SHIFT_COUNT) as { person: string[] } | undefined;
      const successions = result.current.preferences.find(pref => pref.type === SHIFT_TYPE_SUCCESSIONS) as { person: string[] } | undefined;
      const affinity = result.current.preferences.find(pref => pref.type === SHIFT_AFFINITY) as { people2: string[] } | undefined;
      const requirement = result.current.preferences.find(pref => pref.type === SHIFT_TYPE_REQUIREMENT) as { qualifiedPeople: string[] } | undefined;

      expect(request?.person).toEqual(['G1X']);
      expect(count?.person).toEqual(['G1X']);
      expect(successions?.person).toEqual(['G1X']);
      expect(affinity?.people2).toEqual(['G1X']);
      expect(requirement?.qualifiedPeople).toEqual(['P1', 'G1X']);
    });
  });

  it('renames only the targeted reference when item and group IDs are mixed in preferences', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.loadFromYaml({
        apiVersion: 'alpha',
        dates: {
          range: { startDate: '2026-08-02', endDate: '2026-08-02' },
          items: [{ id: '01', description: '' }],
          groups: [],
        },
        people: {
          items: [{ id: 'P1', description: '', history: [] }, { id: 'P2', description: '', history: [] }],
          groups: [{ id: 'G1', members: ['P1'], description: '' }],
          history: [],
        },
        shiftTypes: {
          items: [{ id: 'D', description: '' }],
          groups: [],
        },
        preferences: [
          { type: SHIFT_TYPE_REQUIREMENT, date: ['01'], shiftType: ['D'], qualifiedPeople: ['P1', 'G1'], requiredNumPeople: 1, weight: 1 },
          { type: SHIFT_AFFINITY, date: ['01'], people1: ['P1'], people2: ['G1'], shiftTypes: ['D'], weight: 2 },
        ],
        export: { formatting: [] },
      });
    });

    act(() => {
      result.current.updateItem(DataType.PEOPLE, result.current.peopleData, 'P1', 'P1X');
    });

    await waitFor(() => {
      const requirement = result.current.preferences.find(pref => pref.type === SHIFT_TYPE_REQUIREMENT) as { qualifiedPeople: string[] } | undefined;
      const affinity = result.current.preferences.find(pref => pref.type === SHIFT_AFFINITY) as { people1: string[]; people2: string[] } | undefined;

      expect(requirement?.qualifiedPeople).toEqual(['P1X', 'G1']);
      expect(affinity?.people1).toEqual(['P1X']);
      expect(affinity?.people2).toEqual(['G1']);
    });
  });

  it('removes old IDs after chained person renames', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.loadFromYaml({
        apiVersion: 'alpha',
        dates: {
          range: { startDate: '2026-08-03', endDate: '2026-08-03' },
          items: [{ id: '01', description: '' }],
          groups: [],
        },
        people: {
          items: [{ id: 'P1', description: '', history: [] }],
          groups: [{ id: 'G1', members: ['P1'], description: '' }],
          history: [],
        },
        shiftTypes: {
          items: [{ id: 'D', description: '' }],
          groups: [],
        },
        preferences: [
          { type: SHIFT_REQUEST, person: ['P1'], date: ['01'], shiftType: ['D'], weight: 1 },
          { type: SHIFT_AFFINITY, date: ['01'], people1: ['P1'], people2: ['G1'], shiftTypes: ['D'], weight: 2 },
        ],
        export: { formatting: [] },
      });
    });

    act(() => {
      result.current.updateItem(DataType.PEOPLE, result.current.peopleData, 'P1', 'P1X');
    });

    await waitFor(() => {
      expect(result.current.peopleData.items.some(item => item.id === 'P1X')).toBe(true);
    });

    act(() => {
      result.current.updateItem(DataType.PEOPLE, result.current.peopleData, 'P1X', 'P1Y');
    });

    await waitFor(() => {
      const serialized = JSON.stringify(result.current.preferences);
      expect(result.current.peopleData.items.some(item => item.id === 'P1Y')).toBe(true);
      expect(serialized.includes('"P1"')).toBe(false);
      expect(serialized.includes('"P1X"')).toBe(false);
      expect(serialized.includes('"P1Y"')).toBe(true);
    });
  });

  it('keeps renamed references coherent when updatePreferencesByType runs afterward', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.loadFromYaml({
        apiVersion: 'alpha',
        dates: {
          range: { startDate: '2026-08-04', endDate: '2026-08-04' },
          items: [{ id: '01', description: '' }],
          groups: [],
        },
        people: {
          items: [{ id: 'P1', description: '', history: [] }],
          groups: [{ id: 'G1', members: ['P1'], description: '' }],
          history: [],
        },
        shiftTypes: {
          items: [{ id: 'D', description: '' }],
          groups: [],
        },
        preferences: [
          { type: SHIFT_REQUEST, person: ['P1'], date: ['01'], shiftType: ['D'], weight: 1 },
        ],
        export: { formatting: [] },
      });
    });

    act(() => {
      result.current.updateItem(DataType.PEOPLE, result.current.peopleData, 'P1', 'P1X');
      result.current.updatePreferencesByType(SHIFT_REQUEST, [
        { type: SHIFT_REQUEST, person: ['P1X'], date: ['01'], shiftType: ['D'], weight: 3 },
        { type: SHIFT_REQUEST, person: ['G1'], date: ['01'], shiftType: ['D'], weight: 2 },
      ]);
    });

    await waitFor(() => {
      const requests = result.current.preferences.filter(pref => pref.type === SHIFT_REQUEST) as Array<{ person: string[]; weight: number }>;
      expect(requests.map(req => req.person[0])).toEqual(['P1X', 'G1']);
      expect(requests.map(req => req.weight)).toEqual([3, 2]);
    });
  });

  it('deleting a repeated shift type from history keeps only the usable suffix', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.loadFromYaml({
        apiVersion: 'alpha',
        dates: { range: { startDate: '2026-09-01', endDate: '2026-09-01' }, items: [{ id: '01', description: '' }], groups: [] },
        people: {
          items: [{ id: 'P1', description: '', history: ['D', 'N', 'D', 'A'] }],
          groups: [],
          history: [],
        },
        shiftTypes: {
          items: [{ id: 'D', description: '' }, { id: 'N', description: '' }, { id: 'A', description: '' }],
          groups: [],
        },
        preferences: [{ type: 'at most one shift per day' }],
        export: { formatting: [] },
      });
    });

    act(() => {
      result.current.deleteItem(DataType.SHIFT_TYPES, result.current.shiftTypeData, 'D');
    });

    await waitFor(() => {
      expect(result.current.peopleData.items.find(item => item.id === 'P1')?.history).toEqual(['A']);
    });
  });

  it('deleting an unrelated shift type leaves people history unchanged', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.loadFromYaml({
        apiVersion: 'alpha',
        dates: { range: { startDate: '2026-09-01', endDate: '2026-09-01' }, items: [{ id: '01', description: '' }], groups: [] },
        people: {
          items: [{ id: 'P1', description: '', history: ['D', 'N'] }],
          groups: [],
          history: [],
        },
        shiftTypes: {
          items: [{ id: 'D', description: '' }, { id: 'N', description: '' }, { id: 'A', description: '' }],
          groups: [],
        },
        preferences: [{ type: 'at most one shift per day' }],
        export: { formatting: [] },
      });
    });

    act(() => {
      result.current.deleteItem(DataType.SHIFT_TYPES, result.current.shiftTypeData, 'A');
    });

    await waitFor(() => {
      expect(result.current.peopleData.items.find(item => item.id === 'P1')?.history).toEqual(['D', 'N']);
    });
  });

  it('deleting multiple shift types shortens history through repeated public deletions', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.loadFromYaml({
        apiVersion: 'alpha',
        dates: { range: { startDate: '2026-09-01', endDate: '2026-09-01' }, items: [{ id: '01', description: '' }], groups: [] },
        people: {
          items: [{ id: 'P1', description: '', history: ['A', 'D', 'N', 'E'] }],
          groups: [],
          history: [],
        },
        shiftTypes: {
          items: [
            { id: 'A', description: '' },
            { id: 'D', description: '' },
            { id: 'N', description: '' },
            { id: 'E', description: '' },
          ],
          groups: [],
        },
        preferences: [{ type: 'at most one shift per day' }],
        export: { formatting: [] },
      });
    });

    act(() => {
      result.current.deleteItem(DataType.SHIFT_TYPES, result.current.shiftTypeData, 'D');
    });

    await waitFor(() => {
      expect(result.current.peopleData.items.find(item => item.id === 'P1')?.history).toEqual(['N', 'E']);
    });

    act(() => {
      result.current.deleteItem(DataType.SHIFT_TYPES, result.current.shiftTypeData, 'N');
    });

    await waitFor(() => {
      expect(result.current.peopleData.items.find(item => item.id === 'P1')?.history).toEqual(['E']);
    });
  });

  it('undoes and redoes shift-type deletion history truncation exactly', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.loadFromYaml({
        apiVersion: 'alpha',
        dates: { range: { startDate: '2026-09-01', endDate: '2026-09-01' }, items: [{ id: '01', description: '' }], groups: [] },
        people: {
          items: [{ id: 'P1', description: '', history: ['A', 'D', 'N'] }],
          groups: [],
          history: [],
        },
        shiftTypes: {
          items: [{ id: 'A', description: '' }, { id: 'D', description: '' }, { id: 'N', description: '' }],
          groups: [],
        },
        preferences: [{ type: 'at most one shift per day' }],
        export: { formatting: [] },
      });
    });

    act(() => {
      result.current.deleteItem(DataType.SHIFT_TYPES, result.current.shiftTypeData, 'D');
    });

    await waitFor(() => {
      expect(result.current.peopleData.items.find(item => item.id === 'P1')?.history).toEqual(['N']);
    });

    act(() => {
      result.current.undo();
    });

    await waitFor(() => {
      expect(result.current.peopleData.items.find(item => item.id === 'P1')?.history).toEqual(['A', 'D', 'N']);
    });

    act(() => {
      result.current.redo();
    });

    await waitFor(() => {
      expect(result.current.peopleData.items.find(item => item.id === 'P1')?.history).toEqual(['N']);
    });
  });

  it('renames repeated shift-type history entries and export layout references', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.loadFromYaml({
        apiVersion: 'alpha',
        dates: { range: { startDate: '2026-09-01', endDate: '2026-09-01' }, items: [{ id: '01', description: '' }], groups: [] },
        people: {
          items: [{ id: 'P1', description: '', history: ['D', 'N', 'D'] }],
          groups: [],
          history: [],
        },
        shiftTypes: {
          items: [{ id: 'D', description: '' }, { id: 'N', description: '' }],
          groups: [],
        },
        preferences: [{ type: 'at most one shift per day' }],
        export: {
          formatting: [{ type: 'cell', people: ['P1'], dates: ['01'], shiftTypes: ['D'], backgroundColor: '#111111' }],
          extraColumns: [{
            type: 'count',
            header: 'D count',
            countDates: ['01'],
            countDisplayValues: ['D'],
            countDisplayValueCoefficients: [['D', 2]],
          }],
          extraRows: [{ type: 'count', header: 'P1 D', countPeople: ['P1'], countDisplayValues: ['D'] }],
        },
      });
    });

    act(() => {
      result.current.updateItem(DataType.SHIFT_TYPES, result.current.shiftTypeData, 'D', 'DX');
    });

    await waitFor(() => {
      expect(result.current.peopleData.items.find(item => item.id === 'P1')?.history).toEqual(['DX', 'N', 'DX']);
      expect(result.current.exportData?.formatting?.[0]).toMatchObject({ shiftTypes: ['DX'] });
      expect(result.current.exportData?.extraColumns?.[0].countDisplayValues).toEqual(['DX']);
      expect(result.current.exportData?.extraColumns?.[0].countDisplayValueCoefficients).toEqual([['DX', 2]]);
      expect(result.current.exportData?.rows?.find(rule => rule.type === 'count')?.countDisplayValues).toEqual(['DX']);
    });
  });

  it.each([
    { type: 'column', when: [{ type: 'shiftCount', labels: ['coverage'], compare: 'below' }] },
    { type: 'row', when: [{ type: 'shiftTypeRequirement', labels: ['coverage'], compareTo: 'required', compare: 'below' }] },
  ])('protects a generated $type while a style matches its header', rule => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });
    const formatting = [{ ...rule, matchHeader: 'A Count', bold: true }];
    act(() => result.current.loadFromYaml({
      shiftTypes: { items: [{ id: 'A' }, { id: 'A+' }, { id: 'N' }] },
      export: { formatting, shiftDisplay: [{ shiftTypes: ['A+'], displayValue: 'A' }] },
    }));

    act(() => expect(result.current.deleteItem(DataType.SHIFT_TYPES, result.current.shiftTypeData, 'A+')).toBeUndefined());
    expect(result.current.shiftTypeData.items.map(item => item.id)).not.toContain('A+');
    act(() => expect(result.current.deleteItem(DataType.SHIFT_TYPES, result.current.shiftTypeData, 'A'))
      .toBe('Update the style that matches A Count before changing that count.'));
    expect(result.current.shiftTypeData.items.map(item => item.id)).toContain('A');
    expect(result.current.exportData.formatting).toEqual(formatting);
  });

  it('blocks a shift group that would give a styled count header a second count', () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });
    const formatting = [{
      type: 'column', matchHeader: 'D Count', bold: true, when: [{ type: 'shiftCount', labels: ['coverage'], compare: 'below' }],
    }];
    act(() => result.current.loadFromYaml({
      shiftTypes: { items: [{ id: 'D1' }, { id: 'N' }] },
      export: { formatting, shiftDisplay: [{ shiftTypes: ['D1'], displayValue: 'D' }, { shiftTypes: ['N'], displayValue: 'N' }] },
    }));

    // The group D counts the display value D under the same header as the shift D1.
    act(() => expect(result.current.addGroup(DataType.SHIFT_TYPES, result.current.shiftTypeData, 'D', ['D1']))
      .toBe('Update the style that matches D Count before changing that count.'));
    expect(result.current.shiftTypeData.groups.map(group => group.id)).not.toContain('D');
    act(() => expect(result.current.addGroup(DataType.SHIFT_TYPES, result.current.shiftTypeData, 'Day', ['D1'])).toBeUndefined());
    expect(result.current.shiftTypeData.groups.map(group => group.id)).toContain('Day');
    expect(result.current.exportData.formatting).toEqual(formatting);
  });

  it('blocks adding a shift type that gives a styled count header a second count', () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });
    const formatting = [{
      type: 'column', matchHeader: 'D Count', bold: true, when: [{ type: 'shiftCount', labels: ['coverage'], compare: 'below' }],
    }];
    act(() => result.current.loadFromYaml({
      shiftTypes: { items: [{ id: 'D1' }, { id: 'N' }], groups: [{ id: 'D', members: [] }] },
      export: { formatting, shiftDisplay: [{ shiftTypes: ['D1'], displayValue: 'D' }, { shiftTypes: ['N'], displayValue: 'N' }] },
    }));

    // The empty group D has no count until it gets a member.
    act(() => expect(result.current.addItem(DataType.SHIFT_TYPES, result.current.shiftTypeData, 'D2', ['D']))
      .toBe('Update the style that matches D Count before changing that count.'));
    expect(result.current.shiftTypeData.items.map(item => item.id)).not.toContain('D2');
    act(() => expect(result.current.addItem(DataType.SHIFT_TYPES, result.current.shiftTypeData, 'D2', [])).toBeUndefined());
    expect(result.current.shiftTypeData.items.map(item => item.id)).toContain('D2');
    act(() => expect(result.current.updateItem(DataType.SHIFT_TYPES, result.current.shiftTypeData, 'D2', 'D2', ['D']))
      .toBe('Update the style that matches D Count before changing that count.'));
    expect(result.current.shiftTypeData.groups.find(group => group.id === 'D')?.members).toEqual([]);
  });

  it('blocks removing the last member of a styled shift group', () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });
    const formatting = [{
      type: 'column', matchHeader: 'Day Count', bold: true, when: [{ type: 'shiftCount', labels: ['coverage'], compare: 'below' }],
    }];
    act(() => result.current.loadFromYaml({
      shiftTypes: { items: [{ id: 'D' }, { id: 'E' }, { id: 'N' }], groups: [{ id: 'Day', members: ['D', 'E'] }] },
      export: { formatting },
    }));

    act(() => expect(result.current.removeItemFromGroup(DataType.SHIFT_TYPES, result.current.shiftTypeData, 'E', 'Day')).toBeUndefined());
    act(() => expect(result.current.removeItemFromGroup(DataType.SHIFT_TYPES, result.current.shiftTypeData, 'D', 'Day'))
      .toBe('Update the style that matches Day Count before changing that count.'));
    act(() => expect(result.current.updateItem(DataType.SHIFT_TYPES, result.current.shiftTypeData, 'D', 'D', []))
      .toBe('Update the style that matches Day Count before changing that count.'));
    expect(result.current.shiftTypeData.groups.find(group => group.id === 'Day')?.members).toEqual(['D']);
  });

  it('lets a rename break a count match, which the Export Layout warnings report', () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });
    const style = (matchHeader: string) => ({
      type: 'column', matchHeader, bold: true, when: [{ type: 'shiftCount', labels: ['coverage'], compare: 'below' }],
    });
    const formatting = [style('Day Count'), style('N Count')];
    act(() => result.current.loadFromYaml({
      shiftTypes: { items: [{ id: 'D' }, { id: 'N' }], groups: [{ id: 'Day', members: ['D'] }] },
      export: { formatting },
    }));

    // A style can match only a count header that exists, so it can follow a rename only afterward.
    act(() => expect(result.current.updateGroup(DataType.SHIFT_TYPES, result.current.shiftTypeData, 'Day', 'Days')).toBeUndefined());
    act(() => expect(result.current.updateItem(DataType.SHIFT_TYPES, result.current.shiftTypeData, 'N', 'Night')).toBeUndefined());
    expect(result.current.shiftTypeData.groups.map(group => group.id)).toContain('Days');
    expect(result.current.shiftTypeData.items.map(item => item.id)).toContain('Night');
    expect(result.current.exportData.formatting).toEqual(formatting);

    // The renamed people group no longer adds the Role column that the count row matches.
    const row = { type: 'count', header: 'Senior day', countDisplayValues: ['D'], countPeople: ['ALL'],
      countColumnValues: { header: 'Role', values: ['Senior'] } };
    act(() => result.current.loadFromYaml({
      people: { items: [{ id: 'P1' }], groups: [{ id: 'Senior Nurses', members: ['P1'] }] },
      export: { template: 'nurse-ward-compact', rows: [{ type: 'header' }, { type: 'people' }, row] },
    }));
    act(() => expect(result.current.updateGroup(DataType.PEOPLE, result.current.peopleData, 'Senior Nurses', 'Senior Staff'))
      .toBeUndefined());
    expect(result.current.peopleData.groups.map(group => group.id)).toContain('Senior Staff');
    expect(result.current.exportData.rows).toContainEqual(row);
  });

  it('keeps styled counts when deleting their last selector and still allows pruning other selectors', () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });
    const row = { type: 'count', header: 'Ward D', countPeople: ['Ward', 'P2'], countDisplayValues: ['D'] };
    const column = { type: 'count', header: 'Days', countDates: ['01'], countDisplayValues: ['D'] };
    const formatting = [
      { type: 'row', matchHeader: 'Ward D', bold: true, when: [{ type: 'shiftTypeRequirement', labels: ['staffing'], compare: 'below', compareTo: 'required' }] },
      { type: 'column', matchHeader: 'Days', bold: true, when: [{ type: 'shiftCount', labels: ['days'], compare: 'below' }] },
    ];
    act(() => result.current.loadFromYaml({
      dates: { range: { startDate: '2026-09-01', endDate: '2026-09-02' }, groups: [] },
      people: { items: [{ id: 'P1' }, { id: 'P2' }], groups: [{ id: 'Ward', members: ['P1'] }] },
      shiftTypes: { items: [{ id: 'D' }, { id: 'E' }], groups: [] },
      export: { extraRows: [row], extraColumns: [column], formatting },
    }));

    act(() => expect(result.current.deleteGroup(DataType.PEOPLE, result.current.peopleData, 'Ward')).toBeUndefined());
    expect(result.current.exportData.rows).toEqual(rowsWithCounts([{ ...row, countPeople: ['P2'] }] as ExportRow[]));
    act(() => expect(result.current.deleteItem(DataType.PEOPLE, result.current.peopleData, 'P2'))
      .toBe('Update the style that matches Ward D before changing that count.'));
    act(() => expect(result.current.deleteItem(DataType.SHIFT_TYPES, result.current.shiftTypeData, 'D'))
      .toBeUndefined());
    act(() => expect(result.current.updateDateRange({ startDate: new Date('2026-09-02'), endDate: new Date('2026-09-02') }))
      .toBe('Update the style that matches Days before changing that count.'));

    expect(result.current.peopleData.items.map(item => item.id)).toContain('P2');
    expect(result.current.shiftTypeData.items.map(item => item.id)).not.toContain('D');
    expect(result.current.exportData.extraColumns).toEqual([column]);
    expect(result.current.exportData.formatting).toEqual(formatting);
  });

  it('removes person references across export formatting, extra rows, and extra columns together', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.loadFromYaml({
        apiVersion: 'alpha',
        dates: { range: { startDate: '2026-09-01', endDate: '2026-09-01' }, items: [{ id: '01', description: '' }], groups: [] },
        people: {
          items: [{ id: 'P1', description: '', history: [] }, { id: 'P2', description: '', history: [] }],
          groups: [],
          history: [],
        },
        shiftTypes: { items: [{ id: 'D', description: '' }], groups: [] },
        preferences: [{ type: 'at most one shift per day' }],
        export: {
          formatting: [
            { type: 'row', people: ['P1', 'P2'], backgroundColor: '#111111' },
            { type: 'people header', people: ['P1'], backgroundColor: '#222222' },
          ],
          extraColumns: [{ type: 'count', header: 'D count', countDates: ['01'], countDisplayValues: ['D'] }],
          extraRows: [
            { type: 'count', header: 'Both people', countPeople: ['P1', 'P2'], countDisplayValues: ['D'] },
            { type: 'count', header: 'P1 only', countPeople: ['P1'], countDisplayValues: ['D'] },
          ],
        },
      });
    });

    act(() => {
      result.current.deleteItem(DataType.PEOPLE, result.current.peopleData, 'P1');
    });

    await waitFor(() => {
      expect(result.current.exportData?.formatting).toEqual([
        { type: 'row', people: ['P2'], backgroundColor: '#111111' },
      ]);
      expect(result.current.exportData?.extraColumns).toEqual([
        { type: 'count', header: 'D count', countDates: ['01'], countDisplayValues: ['D'] },
      ]);
      expect(result.current.exportData?.rows).toEqual(rowsWithCounts([
        { type: 'count', header: 'Both people', countPeople: ['P2'], countDisplayValues: ['D'] },
      ]));
    });
  });

  it('removes stale export formatting rules when a date range shrinks', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.loadFromYaml({
        apiVersion: 'alpha',
        dates: {
          range: { startDate: '2026-09-01', endDate: '2026-09-02' },
          items: [{ id: '01', description: '' }, { id: '02', description: '' }],
          groups: [],
        },
        people: { items: [{ id: 'P1', description: '', history: [] }], groups: [], history: [] },
        shiftTypes: { items: [{ id: 'D', description: '' }], groups: [] },
        preferences: [{ type: 'at most one shift per day' }],
        export: {
          formatting: [
            { type: 'column', dates: ['01', '02'], backgroundColor: '#111111' },
            { type: 'date header', dates: ['02'], backgroundColor: '#222222' },
          ],
          extraColumns: [
            { type: 'count', header: 'Both days', countDates: ['01', '02'], countDisplayValues: ['D'] },
            { type: 'count', header: 'Second day', countDates: ['02'], countDisplayValues: ['D'] },
          ],
        },
      });
    });

    act(() => {
      result.current.updateDateRange({
        startDate: new Date('2026-09-01T12:00:00.000Z'),
        endDate: new Date('2026-09-01T12:00:00.000Z'),
      });
    });

    await waitFor(() => {
      expect(result.current.exportData?.formatting).toEqual([
        { type: 'column', dates: ['01'], backgroundColor: '#111111' },
      ]);
      expect(result.current.exportData?.extraColumns).toEqual([
        { type: 'count', header: 'Both days', countDates: ['01'], countDisplayValues: ['D'] },
      ]);
    });
  });

  it('preserves date references when dates remain in range under new IDs', () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });
    const request = { type: SHIFT_REQUEST, person: ['P1'], shiftType: ['D'], weight: 3 };

    act(() => {
      result.current.loadFromYaml({
        dates: {
          range: { startDate: '2026-11-30', endDate: '2026-12-03' },
          groups: [{ id: 'Special', members: ['11-30', new Date('2026-12-02')] }],
        },
        people: { items: [{ id: 'P1' }] },
        shiftTypes: { items: [{ id: 'D' }] },
        preferences: [
          { type: AT_MOST_ONE_SHIFT_PER_DAY },
          { ...request, date: ['11-30', '2026-12-02\n'] },
          { ...request, date: ['11-30'], weight: 5 },
          {
            type: SHIFT_COUNT, person: ['P1'], countDates: ['2026-12-03'],
            countShiftTypes: ['D'], expression: 'x = T', target: 1, weight: 1,
          },
        ],
        export: {
          formatting: [{ type: 'column', dates: ['2026-12-02', '11-30'] }],
          extraColumns: [{ type: 'count', header: 'Days', countDates: ['12-03'], countDisplayValues: ['D'] }],
        },
      });
    });

    expect(result.current.dateData.groups.find(group => group.id === 'Special')?.members).toEqual(['11-30', '12-02']);
    act(() => {
      result.current.updateDateRange({
        startDate: new Date('2026-12-01'),
        endDate: new Date('2026-12-03'),
      });
    });

    expect(result.current.dateData.groups.find(group => group.id === 'Special')?.members).toEqual(['02']);
    expect(result.current.getPreferencesByType(SHIFT_REQUEST)).toEqual([{ ...request, date: ['02'] }]);
    expect(result.current.getPreferencesByType(SHIFT_COUNT)).toEqual([expect.objectContaining({ countDates: ['03'] })]);
    expect(result.current.exportData?.formatting).toEqual([{ type: 'column', dates: ['02'] }]);
    expect(result.current.exportData?.extraColumns).toEqual([
      expect.objectContaining({ header: 'Days', countDates: ['03'] }),
    ]);

    act(() => result.current.undo());
    expect(result.current.getPreferencesByType(SHIFT_REQUEST)).toContainEqual({ ...request, date: ['11-30', '12-02'] });
    act(() => result.current.redo());
    expect(result.current.getPreferencesByType(SHIFT_REQUEST)).toEqual([{ ...request, date: ['02'] }]);
  });

  it.each(['3', '12-03', '2026-12-03', '3~4', '３~４', new Date('2026-12-03')])(
    'rejects YAML imports with a date-shaped group ID %s',
    groupId => {
      const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });
      expect(() => result.current.loadFromYaml({
        dates: { groups: [{ id: groupId, members: [] }] },
      })).toThrow('dates.groups[0].id');
    },
  );

  it.each(['０３', '１２-０３', '２０２６-１２-０３', '３~４'])('rejects YAML date selectors with non-ASCII digits (%s)', selector => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });
    expect(() => result.current.loadFromYaml({
      dates: { range: { startDate: '2026-12-01', endDate: '2026-12-31' } },
      preferences: [{ type: SHIFT_REQUEST, date: [selector] }],
    })).toThrow('preferences[0].date[0]');
  });

  it('rejects a non-ASCII date range boundary in YAML', () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });
    expect(() => result.current.loadFromYaml({
      dates: { range: { startDate: '２０２６-１２-０１', endDate: '2026-12-31' } },
    })).toThrow('dates.range.startDate');
  });

  it('keeps a legacy date-shaped group reference until the group is renamed', () => {
    const groupId = '2026-11-02';
    const { state } = createPopulatedHistoryState();
    const request = { type: SHIFT_REQUEST, person: ['Person 1'], shiftType: ['D'], weight: 3 };
    const legacy = {
      ...state,
      dates: {
        ...state.dates,
        range: { startDate: '2026-11-01', endDate: '2026-11-03' },
        groups: [
          { id: groupId, members: ['2026-11-03'], description: '' },
          { id: 'Dependent', members: [groupId], description: '' },
        ],
      },
      preferences: [...state.preferences, { ...request, date: [groupId] }],
      export: { formatting: [{ type: 'column', dates: [groupId] }] },
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ state: legacy, history: [legacy], currentHistoryIndex: 0 }));
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });
    const expandedRange = { startDate: new Date('2026-11-01'), endDate: new Date('2027-01-01') };

    act(() => {
      expect(result.current.updateDateRange(expandedRange))
        .toBe(`Rename date group ${groupId} before changing the range. Its ID conflicts with a date.`);
    });
    expect(result.current.dateData.range.endDate).toEqual(new Date('2026-11-03'));
    expect(result.current.dateData.groups.find(group => group.id === groupId)?.members).toEqual(['03']);
    expect(result.current.dateData.groups.find(group => group.id === 'Dependent')?.members).toEqual([groupId]);
    expect(result.current.getPreferencesByType(SHIFT_REQUEST)).toEqual([{ ...request, date: [groupId] }]);

    act(() => result.current.updateGroup(DataType.DATES, result.current.dateData, groupId, 'Special Days'));
    expect(result.current.dateData.groups.find(group => group.id === 'Dependent')?.members).toEqual(['Special Days']);
    act(() => result.current.updateDateRange(expandedRange));

    expect(result.current.dateData.range).toEqual(expandedRange);
    expect(result.current.getPreferencesByType(SHIFT_REQUEST)).toEqual([{ ...request, date: ['Special Days'] }]);
    expect(result.current.exportData?.formatting).toEqual([{ type: 'column', dates: ['Special Days'] }]);
  });

  it('normalizes saved date references in the current Schedule Spec and Undo history', () => {
    const { state } = createPopulatedHistoryState();
    const dates = { ...state.dates, range: { startDate: '2026-12-01', endDate: '2026-12-31' } };
    const request = { type: SHIFT_REQUEST, person: ['Person 1'], shiftType: ['D'], weight: 3 };
    const before = { ...state, dates, preferences: [...state.preferences, { ...request, date: ['2'] }] };
    const current = {
      ...state, dates, preferences: [...state.preferences, { ...request, date: ['12-03', '04~05'] }],
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ state: current, history: [before, current], currentHistoryIndex: 1 }));
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    expect(result.current.getPreferencesByType(SHIFT_REQUEST)).toEqual([{ ...request, date: ['03', '04~05'] }]);
    expect(result.current.dateReferenceIssue?.path).toBe('preferences[1].date[1]');
    act(() => result.current.undo());
    expect(result.current.dateReferenceIssue).toBeUndefined();
    expect(result.current.getPreferencesByType(SHIFT_REQUEST)).toEqual([{ ...request, date: ['02'] }]);
    act(() => result.current.redo());
    expect(result.current.dateReferenceIssue?.path).toBe('preferences[1].date[1]');
    expect(result.current.getPreferencesByType(SHIFT_REQUEST)).toEqual([{ ...request, date: ['03', '04~05'] }]);
  });

  it('drops export date references during date identifier format transitions', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.loadFromYaml({
        apiVersion: 'alpha',
        dates: {
          range: { startDate: '2026-05-01', endDate: '2026-05-02' },
          items: [{ id: '01', description: '' }, { id: '02', description: '' }],
          groups: [],
        },
        people: { items: [{ id: 'P1', description: '', history: [] }], groups: [], history: [] },
        shiftTypes: { items: [{ id: 'D', description: '' }], groups: [] },
        preferences: [{ type: 'at most one shift per day' }],
        export: {
          formatting: [{ type: 'column', dates: ['01', '02'], backgroundColor: '#111111' }],
          extraColumns: [{ type: 'count', header: 'Old dates', countDates: ['01', '02'], countDisplayValues: ['D'] }],
        },
      });
    });

    act(() => {
      result.current.updateDateRange({
        startDate: new Date('2026-05-31T12:00:00.000Z'),
        endDate: new Date('2026-06-01T12:00:00.000Z'),
      });
    });

    await waitFor(() => {
      expect(result.current.dateData.items.map(item => item.id)).toEqual(expect.arrayContaining(['05-31', '06-01']));
      expect(result.current.exportData?.formatting).toEqual([]);
      expect(result.current.exportData?.extraColumns).toEqual([]);
    });
  });

  it('replaces formatting and extra layout arrays when loading sparse export YAML', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.loadFromYaml({
        apiVersion: 'alpha',
        description: 'full export',
        dates: { range: { startDate: '2026-09-01', endDate: '2026-09-01' }, items: [{ id: '01', description: '' }], groups: [] },
        people: { items: [{ id: 'P1', description: '', history: [] }], groups: [], history: [] },
        shiftTypes: { items: [{ id: 'D', description: '' }], groups: [] },
        preferences: [{ type: 'at most one shift per day' }],
        export: {
          formatting: [{ type: 'row', people: ['P1'], backgroundColor: '#111111' }],
          extraColumns: [{ type: 'count', header: 'Old column', countDates: ['01'], countDisplayValues: ['D'] }],
          extraRows: [{ type: 'count', header: 'Old row', countPeople: ['P1'], countDisplayValues: ['D'] }],
        },
      });
    });

    act(() => {
      result.current.loadFromYaml({
        apiVersion: 'alpha',
        description: 'sparse export',
        dates: { range: { startDate: '2026-09-01', endDate: '2026-09-01' }, groups: [] },
        people: { items: [{ id: 'P1', description: '', history: [] }], groups: [], history: [] },
        shiftTypes: { items: [{ id: 'D', description: '' }], groups: [] },
        preferences: [{ type: 'at most one shift per day' }],
        export: {
          formatting: [{ type: 'history header', backgroundColor: '#222222' }],
        },
      });
    });

    await waitFor(() => {
      expect(result.current.exportData).toEqual({
        formatting: [{ type: 'history header', backgroundColor: '#222222' }],
      });
    });
  });

  it('new schedule clears loaded export layout and people history back to defaults', async () => {
    const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

    act(() => {
      result.current.loadFromYaml({
        apiVersion: 'alpha',
        description: 'custom state',
        dates: { range: { startDate: '2026-09-01', endDate: '2026-09-01' }, items: [{ id: '01', description: '' }], groups: [] },
        people: { items: [{ id: 'P1', description: '', history: ['D'] }], groups: [], history: [] },
        shiftTypes: { items: [{ id: 'D', description: '' }], groups: [] },
        preferences: [{ type: 'at most one shift per day' }],
        export: {
          formatting: [{ type: 'row', people: ['P1'], backgroundColor: '#111111' }],
          extraColumns: [{ type: 'count', header: 'D count', countDates: ['01'], countDisplayValues: ['D'] }],
        },
      });
    });

    act(() => {
      result.current.createNewState();
    });

    await waitFor(() => {
      expect(result.current.descriptionData).toBe('');
      expect(result.current.peopleData.items).toEqual([]);
      expect(result.current.exportData).toBeUndefined();
    });
  });

  describe('default layout for retired export rules', () => {
    const style = { type: 'history header', backgroundColor: '#fefce8' };
    const count = { type: 'count', header: 'Day count', countDates: ['ALL'], countDisplayValues: ['D'] };
    const legacyExport = {
      formatting: [
        { type: 'cell', when: { preference: { types: ['shift request'], satisfied: false } }, people: ['ALL'], dates: ['ALL'], shiftTypes: ['ALL'] },
        style,
      ],
      extraColumns: [count],
      extraRows: [],
    };
    it('uses Defaults for the saved Schedule Spec and affected Undo states', async () => {
      const { state } = createPopulatedHistoryState();
      const current = { ...state, description: 'current', export: legacyExport };
      const earlier = {
        ...state,
        description: 'earlier',
        export: {
          shiftDisplay: [],
          formatting: [{
            type: 'cell', people: ['ALL'], dates: ['ALL'], shiftTypes: ['ALL'], fontColor: '#c00000',
            when: { preference: { types: ['shift request'], satisfied: false } },
          }],
        },
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ state: current, history: [earlier, current], currentHistoryIndex: 1 }));

      const warnings: string[] = [];
      const loaded = loadStateFromStorage(warnings);
      expect(loaded.state.description).toBe('current');
      expect(loaded.state.export).toBeUndefined();
      expect(loaded.history.map(entry => [entry.description, entry.export])).toEqual([
        ['earlier', undefined], ['current', undefined],
      ]);
      expect(warnings).toEqual([LEGACY_EXPORT_LAYOUT_WARNING]);

      const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });
      await waitFor(() => expect(result.current.descriptionData).toBe('current'));
      expect(result.current.exportData).toBeUndefined();
      expect(result.current.effectiveExportData.formatting).toEqual([{ type: 'defaults' }]);
      expect(result.current.yamlImportWarnings).toEqual([LEGACY_EXPORT_LAYOUT_WARNING]);
      expect(screen.getByText('Check these Schedule Spec warnings.')).toBeInTheDocument();
      expect(screen.getByText(LEGACY_EXPORT_LAYOUT_WARNING)).toBeInTheDocument();
    });

    it('warns when retired rules occur only in Undo history and keeps the current layout', () => {
      const { state } = createPopulatedHistoryState();
      const earlier = { ...state, export: {
        extraColumns: [{ type: 'count', header: 'Legacy count', countDates: ['ALL'], countShiftTypes: ['D'] }],
      } };
      const current = { ...state, export: { formatting: [style] } };
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ state: current, history: [earlier, current], currentHistoryIndex: 1 }));
      const warnings: string[] = [];

      const loaded = loadStateFromStorage(warnings);
      expect(loaded.history[0].export).toBeUndefined();
      expect(loaded.state.export?.formatting).toEqual([style]);
      expect(warnings).toEqual([LEGACY_EXPORT_LAYOUT_WARNING]);
    });

    it('uses Defaults when importing YAML with a retired style rule', async () => {
      const { result } = renderHook(() => useScheduleSpec(), { wrapper: ScheduleSpecProvider });

      act(() => {
        result.current.loadFromYaml({
          apiVersion: 'alpha',
          description: 'legacy layout',
          dates: { range: { startDate: '2026-04-01', endDate: '2026-04-01' }, items: [], groups: [] },
          people: { items: [{ id: 'P1', description: '', history: [] }], groups: [] },
          shiftTypes: { items: [{ id: 'D', description: '' }], groups: [] },
          preferences: [{ type: 'at most one shift per day' }],
          export: legacyExport,
        });
      });

      await waitFor(() => expect(result.current.descriptionData).toBe('legacy layout'));
      expect(result.current.peopleData.items.map(item => item.id)).toEqual(['P1']);
      expect(result.current.exportData).toBeUndefined();
      expect(result.current.effectiveExportData.formatting).toEqual([{ type: 'defaults' }]);
      expect(result.current.yamlImportWarnings).toEqual([LEGACY_EXPORT_LAYOUT_WARNING]);
    });
  });
});
