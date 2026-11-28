import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FormRecord } from '@/lib/db/database';

const state = vi.hoisted(() => ({
  rows: {} as Record<string, unknown[]>,
  activeTables: null as string[] | null,
  transactions: [] as Array<{ mode: string; tables: string[] }>,
  calls: [] as string[],
  failAt: null as string | null,
  localStorage: { clear: vi.fn(), setItem: vi.fn(), removeItem: vi.fn(), getItem: vi.fn() },
}));

vi.mock('@/lib/db/database', () => {
  function operation(name: string, action: string) {
    if (!state.activeTables?.includes(name))
      throw new Error(`${name} accessed outside its transaction`);
    const call = `${name}.${action}`;
    state.calls.push(call);
    if (state.failAt === call) throw new Error(`Simulated ${call} failure`);
  }

  function table(name: string) {
    return {
      name,
      clear: async () => {
        operation(name, 'clear');
        state.rows[name] = [];
      },
    };
  }

  return {
    db: {
      students: {
        ...table('students'),
        toCollection: () => ({
          primaryKeys: async () => {
            operation('students', 'primaryKeys');
            return (state.rows.students as Array<{ Id: number }>).map((student) => student.Id);
          },
        }),
      },
      forms: {
        ...table('forms'),
        bulkPut: async (records: FormRecord[]) => {
          operation('forms', 'bulkPut');
          state.rows.forms = structuredClone(records);
          // Also exercise a failure after writes have already occurred.
          if (state.failAt === 'forms.bulkPut.afterWrite')
            throw new Error('Simulated reseed failure');
        },
      },
      plan_history: table('plan_history'),
      items_inventory: table('items_inventory'),
      equipment_inventory: table('equipment_inventory'),
      items: table('items'),
      equipment: table('equipment'),
      metadata: table('metadata'),
      decks: table('decks'),
      transaction: async (
        mode: string,
        tables: Array<{ name: string }>,
        write: () => Promise<void>,
      ) => {
        const names = tables.map(({ name }) => name);
        state.transactions.push({ mode, tables: names });
        const before = structuredClone(state.rows);
        state.activeTables = names;
        try {
          await write();
        } catch (error) {
          state.rows = before;
          throw error;
        } finally {
          state.activeTables = null;
        }
      },
    },
  };
});

import { clearLocalData } from '../clearLocalDataService';

beforeEach(() => {
  state.rows = {
    students: [10000, 10001, 10098, 10099, 10143, 10144].map((Id) => ({
      Id,
      Name: `Student ${Id}`,
    })),
    forms: [
      {
        studentId: 10000,
        isOwned: true,
        characterLevels: { current: 90, target: 90 },
        bondDetailData: { currentBond: 25, targetBond: 50 },
        scanObservation: {
          observedAt: '2026-11-28T12:00:00Z',
          weaponLevel: 50,
          availability: { observedAt: '2026-11-28T12:00:00Z', unlockMystic: true },
        },
      },
      { studentId: 10098, isOwned: true, skillLevels: { Ex: { current: 5, target: 5 } } },
      { studentId: 99999, isOwned: true },
    ],
    plan_history: [{ id: 1, source: 'bulk', changes: [{ studentId: 10000 }] }],
    items_inventory: [{ Id: 5, QuantityOwned: 12345 }],
    equipment_inventory: [{ Id: 1001, QuantityOwned: 99 }],
    items: [{ Id: 5, Name: 'Credits' }],
    equipment: [{ Id: 1001, Name: 'Hat', Tier: 1 }],
    metadata: [{ key: 'version', value: 'cached-catalog' }],
    decks: [{ id: 1, name: 'Keep this deck', teams: [{ units: [10000] }] }],
  };
  state.activeTables = null;
  state.transactions = [];
  state.calls = [];
  state.failAt = null;
  vi.clearAllMocks();
  vi.stubGlobal('localStorage', state.localStorage);
});

afterEach(() => vi.unstubAllGlobals());

function expectSettingsUntouched() {
  for (const method of Object.values(state.localStorage)) expect(method).not.toHaveBeenCalled();
}

function expectMasterDataUntouched(before: Record<string, unknown[]>) {
  for (const table of ['students', 'items', 'equipment', 'metadata', 'decks']) {
    expect(state.rows[table]).toEqual(before[table]);
  }
  expectSettingsUntouched();
}

describe('clear local data', () => {
  it('skips empty selection without opening a transaction or reading any stores', async () => {
    const before = structuredClone(state.rows);
    await clearLocalData({ studentPlanner: false, inventory: false });
    expect(state.transactions).toEqual([]);
    expect(state.calls).toEqual([]);
    expect(state.rows).toEqual(before);
    expectSettingsUntouched();
  });

  it('resets only student plans/history and explicitly seeds primary students as unowned', async () => {
    const before = structuredClone(state.rows);
    await clearLocalData({ studentPlanner: true, inventory: false });
    expect(state.rows.forms).toEqual(
      [10000, 10001, 10098, 10143].map((studentId) => ({ studentId, isOwned: false })),
    );
    expect(state.rows.plan_history).toEqual([]);
    expect(state.rows.items_inventory).toEqual(before.items_inventory);
    expect(state.rows.equipment_inventory).toEqual(before.equipment_inventory);
    expect(state.transactions).toEqual([
      { mode: 'rw', tables: ['students', 'forms', 'plan_history'] },
    ]);
    expect(state.calls).toEqual([
      'students.primaryKeys',
      'forms.clear',
      'plan_history.clear',
      'forms.bulkPut',
    ]);
    expectMasterDataUntouched(before);
  });

  it('clears only inventory with no catalog read or student/history writes', async () => {
    const before = structuredClone(state.rows);
    await clearLocalData({ studentPlanner: false, inventory: true });
    expect(state.rows.items_inventory).toEqual([]);
    expect(state.rows.equipment_inventory).toEqual([]);
    expect(state.rows.forms).toEqual(before.forms);
    expect(state.rows.plan_history).toEqual(before.plan_history);
    expect(state.transactions).toEqual([
      { mode: 'rw', tables: ['items_inventory', 'equipment_inventory'] },
    ]);
    expect(state.calls).toEqual(['items_inventory.clear', 'equipment_inventory.clear']);
    expectMasterDataUntouched(before);
  });

  it('clears both selections together in one transaction and preserves master/settings/deck data', async () => {
    const before = structuredClone(state.rows);
    await clearLocalData({ studentPlanner: true, inventory: true });
    expect(state.transactions).toEqual([
      {
        mode: 'rw',
        tables: ['students', 'forms', 'plan_history', 'items_inventory', 'equipment_inventory'],
      },
    ]);
    expect(state.rows.forms).toEqual(
      [10000, 10001, 10098, 10143].map((studentId) => ({ studentId, isOwned: false })),
    );
    for (const name of ['plan_history', 'items_inventory', 'equipment_inventory'])
      expect(state.rows[name]).toEqual([]);
    expectMasterDataUntouched(before);
  });

  it('handles an empty cached catalog without retaining stale form rows', async () => {
    state.rows.students = [];
    await clearLocalData({ studentPlanner: true, inventory: false });
    expect(state.rows.forms).toEqual([]);
    expect(state.rows.plan_history).toEqual([]);
    expect(state.calls).not.toContain('forms.bulkPut');
  });

  it.each([
    'students.primaryKeys',
    'plan_history.clear',
    'forms.bulkPut.afterWrite',
    'equipment_inventory.clear',
  ])('rolls back the entire selected batch on %s failure', async (failure) => {
    const before = structuredClone(state.rows);
    state.failAt = failure;
    await expect(clearLocalData({ studentPlanner: true, inventory: true })).rejects.toThrow(
      'Simulated',
    );
    expect(state.rows).toEqual(before);
    expect(state.transactions).toHaveLength(1);
    expectSettingsUntouched();
  });
});
