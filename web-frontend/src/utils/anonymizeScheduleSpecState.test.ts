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

import type { ScheduleSpecState } from '@/hooks/useScheduleSpec';
import { anonymizeScheduleSpecState, anonymizeScheduleSpecStateWithMapping, removeDescriptionFields } from '@/utils/anonymizeScheduleSpecState';

const state: ScheduleSpecState = {
  apiVersion: 'alpha',
  description: 'schedule',
  dates: { range: {}, items: [], groups: [] },
  people: {
    items: [
      { id: 'Alice', description: 'first person' },
      { id: 'Bob', description: 'second person' }
    ],
    groups: [{ id: 'Team', members: ['Alice', 'Bob'], description: 'all people' }]
  },
  shiftTypes: { items: [{ id: 'D', description: '' }], groups: [] },
  preferences: [
    { type: 'shift request', description: 'Alice wants day', person: ['Alice'], date: ['01'], shiftType: ['D'], weight: 1 },
    { type: 'shift type requirement', qualifiedPeople: ['Team'], date: ['ALL'], shiftType: ['D'], requiredNumPeople: 1, weight: 2 },
    { type: 'shift type successions', person: ['Bob'], pattern: ['D'], date: ['ALL'], weight: 3 },
    { type: 'shift count', person: ['Alice', 'Team'], countDates: ['ALL'], countShiftTypes: ['D'], expression: 'x >= T', target: 1, weight: 4 },
    { type: 'shift affinity', people1: ['Alice'], people2: ['Team'], date: ['ALL'], shiftTypes: ['D'], weight: 5 }
  ],
  export: {
    formatting: [{ type: 'row', description: 'Highlight Alice', people: ['ALL', 'Alice', 'Team'], backgroundColor: '#ffffff' }],
    extraRows: [{ type: 'count', description: 'Count people', header: 'People', countPeople: ['ALL', 'Bob', 'Team'], countDisplayValues: ['D'] }],
    columns: [
      { type: 'person id' },
      { type: 'people display', header: 'Role', peopleDisplay: [{ people: ['Team', 'Bob'], displayValue: 'Lead' }] },
      { type: 'dates' },
    ],
  }
};

describe('anonymizeScheduleSpecState', () => {
  it('replaces people item IDs and item references without mutating the source state', () => {
    const result = anonymizeScheduleSpecState(state, {
      anonymizePeopleItems: true,
      anonymizePeopleGroups: false
    });

    expect(result.people.items.map(item => item.id)).toEqual(['P1', 'P2']);
    expect(result.people.groups).toEqual([{ id: 'Team', members: ['P1', 'P2'], description: 'all people' }]);
    expect(result.preferences).toEqual([
      { type: 'shift request', description: 'Alice wants day', person: ['P1'], date: ['01'], shiftType: ['D'], weight: 1 },
      { type: 'shift type requirement', qualifiedPeople: ['Team'], date: ['ALL'], shiftType: ['D'], requiredNumPeople: 1, weight: 2 },
      { type: 'shift type successions', person: ['P2'], pattern: ['D'], date: ['ALL'], weight: 3 },
      { type: 'shift count', person: ['P1', 'Team'], countDates: ['ALL'], countShiftTypes: ['D'], expression: 'x >= T', target: 1, weight: 4 },
      { type: 'shift affinity', people1: ['P1'], people2: ['Team'], date: ['ALL'], shiftTypes: ['D'], weight: 5 }
    ]);
    expect(result.export?.formatting?.[0]).toMatchObject({ people: ['ALL', 'P1', 'Team'] });
    expect(result.export?.extraRows?.[0]).toMatchObject({ countPeople: ['ALL', 'P2', 'Team'] });
    expect(result.export?.columns?.[1]).toMatchObject({ peopleDisplay: [{ people: ['Team', 'P2'], displayValue: 'Lead' }] });
    expect(state.people.items.map(item => item.id)).toEqual(['Alice', 'Bob']);
  });

  it('replaces nested affinity people references in imported backend syntax', () => {
    const nestedState: ScheduleSpecState = {
      ...state,
      preferences: [
        {
          type: 'shift affinity',
          people1: [['Alice', 'Team']] as unknown as string[],
          people2: [['Bob']] as unknown as string[],
          date: ['ALL'],
          shiftTypes: ['D'],
          weight: 5
        }
      ]
    };

    const result = anonymizeScheduleSpecState(nestedState, {
      anonymizePeopleItems: true,
      anonymizePeopleGroups: false
    });

    expect(result.preferences[0]).toMatchObject({
      people1: [['P1', 'Team']],
      people2: [['P2']],
    });
  });

  it('replaces people group IDs and references independently', () => {
    const result = anonymizeScheduleSpecState(state, {
      anonymizePeopleItems: false,
      anonymizePeopleGroups: true
    });

    expect(result.people.items.map(item => item.id)).toEqual(['Alice', 'Bob']);
    expect(result.people.groups).toEqual([{ id: 'G1', members: ['Alice', 'Bob'], description: 'all people' }]);
    expect(result.preferences[1]).toMatchObject({ qualifiedPeople: ['G1'] });
    expect(result.preferences[3]).toMatchObject({ person: ['Alice', 'G1'] });
    expect(result.preferences[4]).toMatchObject({ people2: ['G1'] });
    expect(result.export?.formatting?.[0]).toMatchObject({ people: ['ALL', 'Alice', 'G1'] });
    expect(result.export?.extraRows?.[0]).toMatchObject({ countPeople: ['ALL', 'Bob', 'G1'] });
  });

  it('keeps the template columns that name people groups', () => {
    const wardState = {
      ...state,
      people: { ...state.people, groups: [{ id: 'Senior Nurses', members: ['Alice'] }] },
      export: { template: 'nurse-ward-compact' as const },
    };
    const result = anonymizeScheduleSpecState(wardState, { anonymizePeopleItems: false, anonymizePeopleGroups: true });
    expect(result.export?.columns).toEqual([
      { type: 'person id' },
      { type: 'freeze' },
      {
        type: 'people display', header: 'Role',
        peopleDisplay: [{ people: ['ALL'], displayValue: 'Nurse' }, { people: ['G1'], displayValue: 'Senior' }],
      },
      { type: 'history', displayFormat: 'compact' },
      { type: 'dates' },
      { type: 'empty' },
      { type: 'default counts' },
    ]);
    expect(anonymizeScheduleSpecState(wardState, { anonymizePeopleItems: true, anonymizePeopleGroups: false }).export)
      .toEqual({ template: 'nurse-ward-compact' });
  });

  it('returns a reverse mapping for restoring anonymized IDs', () => {
    const result = anonymizeScheduleSpecStateWithMapping(state, {
      anonymizePeopleItems: true,
      anonymizePeopleGroups: false
    });

    expect(result.originalIdByAnonymizedId).toEqual(new Map([
      ['P1', 'Alice'],
      ['P2', 'Bob']
    ]));
  });

  it('removes description fields when requested', () => {
    const result = anonymizeScheduleSpecState(state, {
      anonymizePeopleItems: true,
      anonymizePeopleGroups: false,
      removeDescriptions: true
    });

    expect(result).toEqual(removeDescriptionFields(result));
    expect('description' in result).toBe(false);
    expect(result.people.items).toEqual([{ id: 'P1' }, { id: 'P2' }]);
    expect(result.people.groups).toEqual([{ id: 'Team', members: ['P1', 'P2'] }]);
    expect(result.preferences[0]).toEqual({
      type: 'shift request',
      person: ['P1'],
      date: ['01'],
      shiftType: ['D'],
      weight: 1
    });
    expect(result.export?.formatting?.[0]).toEqual({
      type: 'row',
      people: ['ALL', 'P1', 'Team'],
      backgroundColor: '#ffffff'
    });
    expect(result.export?.extraRows?.[0]).toEqual({
      type: 'count',
      header: 'People',
      countPeople: ['ALL', 'P2', 'Team'],
      countDisplayValues: ['D']
    });
    expect(state.description).toBe('schedule');
  });

  it('replaces the descriptions that the workbook shows with placeholders', () => {
    const withLabels = {
      ...state,
      preferences: state.preferences.map((pref) => {
        if (pref.type === 'shift type requirement') return { ...pref, description: 'Staffing note' };
        if (pref.type === 'shift count') return { ...pref, description: 'Count note' };
        return pref;
      }).concat(state.preferences[0]),
      export: {
        ...state.export,
        formatting: [...state.export!.formatting!, { type: 'defaults' as const }, { ...state.export!.formatting![0], description: 'Other' }],
      },
    };
    const result = anonymizeScheduleSpecStateWithMapping(withLabels, {
      anonymizePeopleItems: true,
      anonymizePeopleGroups: false,
      removeDescriptions: true,
      useWorkbookDescriptionPlaceholders: true,
    });

    // The same text gets the same placeholder. Other descriptions stay removed.
    expect(result.state.preferences.map(pref => pref.description))
      .toEqual(['\u20631\u2063', '\u20632\u2063', undefined, '\u20633\u2063', undefined, '\u20631\u2063']);
    expect(result.state.export?.formatting?.map(rule => 'description' in rule ? rule.description : undefined))
      .toEqual(['\u20634\u2063', undefined, '\u20635\u2063']);
    expect(result.state.export?.extraRows?.[0]).not.toHaveProperty('description');
    expect(result.state.people.groups[0]).not.toHaveProperty('description');
    expect(result.originalDescriptionByPlaceholder).toEqual(new Map([
      ['\u20631\u2063', 'Alice wants day'], ['\u20632\u2063', 'Staffing note'], ['\u20633\u2063', 'Count note'],
      ['\u20634\u2063', 'Highlight Alice'], ['\u20635\u2063', 'Other'],
    ]));
  });
});
