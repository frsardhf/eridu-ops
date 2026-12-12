// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FormRecord } from '@/lib/db/database';
import {
  downloadLocalStorageData,
  importFromOtherSite,
  importLocalStorageData,
} from '../importExportService';

const storage = vi.hoisted(() => ({
  forms: {} as Record<number, FormRecord>,
  history: true,
  readForms: vi.fn(),
  readItems: vi.fn(),
  readEquipment: vi.fn(),
  clearForms: vi.fn(),
  clearItems: vi.fn(),
  clearEquipment: vi.fn(),
  putItems: vi.fn(),
  putEquipment: vi.fn(),
  put: vi.fn<(forms: FormRecord[]) => Promise<void>>(),
}));
vi.mock('@/lib/utils/settingsStorage', () => ({ getSettings: () => ({}), saveSettings: vi.fn() }));
vi.mock('@/lib/db/database', () => ({
  arrayToRecord: (rows: { Id: number }[]) => Object.fromEntries(rows.map((row) => [row.Id, row])),
  db: {
    transaction: async (_mode: string, tables: unknown[], run: () => Promise<unknown>) => {
      const before = structuredClone(storage.forms);
      const history = storage.history;
      try {
        return await run();
      } catch (error) {
        if (tables.includes(db.forms)) storage.forms = before;
        if (tables.includes(db.plan_history)) storage.history = history;
        throw error;
      }
    },
    students: { toArray: async () => [{ Id: 1, Equipment: ['Hat', 'Hairpin', 'Watch'] }] },
    forms: {
      clear: storage.clearForms,
      bulkPut: storage.put,
      toArray: storage.readForms,
      bulkGet: async (ids: number[]) => ids.map((id) => storage.forms[id]),
    },
    items_inventory: {
      clear: storage.clearItems,
      bulkPut: storage.putItems,
      toArray: storage.readItems,
    },
    equipment_inventory: {
      clear: storage.clearEquipment,
      bulkPut: storage.putEquipment,
      toArray: storage.readEquipment,
    },
    plan_history: {
      clear: async () => {
        storage.history = false;
      },
    },
  },
}));
import { db } from '@/lib/db/database';

beforeEach(() => {
  vi.clearAllMocks();
  storage.forms = {};
  storage.history = true;
  storage.readForms.mockImplementation(async () => Object.values(storage.forms));
  storage.readItems.mockResolvedValue([{ Id: 5, QuantityOwned: 4321 }]);
  storage.readEquipment.mockResolvedValue([{ Id: 101, QuantityOwned: 0 }]);
  storage.put.mockImplementation(async (forms) => {
    for (const form of forms) storage.forms[form.studentId] = form;
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('native future-plan backups', () => {
  it.each(['readForms', 'readItems', 'readEquipment'] as const)(
    'stops the download if %s fails',
    async (read) => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      storage[read].mockRejectedValueOnce(new Error('Read failed'));
      const createObjectURL = vi.fn(() => 'blob:test');
      vi.stubGlobal('URL', { createObjectURL });
      await expect(downloadLocalStorageData()).rejects.toThrow(
        'Could not create an Eridu Ops backup.',
      );
      expect(createObjectURL).not.toHaveBeenCalled();
    },
  );

  it('stops the download if the stored quantities could not be restored', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    storage.readItems.mockResolvedValueOnce([{ Id: 5, QuantityOwned: -1 }]);
    const createObjectURL = vi.fn(() => 'blob:test');
    vi.stubGlobal('URL', { createObjectURL });
    await expect(downloadLocalStorageData()).rejects.toThrow();
    expect(createObjectURL).not.toHaveBeenCalled();
  });

  it('reports a backup that could not be created to the caller', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal(
      'URL',
      class extends URL {
        static createObjectURL(): never {
          throw new Error('Backup unavailable');
        }
      },
    );
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click');

    await expect(downloadLocalStorageData()).rejects.toThrow(
      'Could not create an Eridu Ops backup.',
    );
    expect(click).not.toHaveBeenCalled();
  });

  it('preserves ownership, planning opt-in, and targets through export and import', async () => {
    storage.forms = {
      1: {
        studentId: 1,
        isOwned: false,
        planEnabled: true,
        characterLevels: { current: 1, target: 90 },
      },
      2: { studentId: 2, isOwned: false, planEnabled: false },
      3: {
        studentId: 3,
        gradeLevels: { current: 9, target: 9 },
        exclusiveWeaponLevels: { current: 1 },
      },
    };
    let exportedBlob!: Blob;
    vi.stubGlobal(
      'URL',
      class extends URL {
        static createObjectURL(blob: Blob) {
          exportedBlob = blob;
          return 'blob:test';
        }
        static revokeObjectURL() {}
      },
    );
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    vi.useFakeTimers();
    await downloadLocalStorageData();
    vi.runAllTimers();
    vi.useRealTimers();

    const text = await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.readAsText(exportedBlob);
    });
    expect(
      await importLocalStorageData(new File([text], 'backup.json', { type: 'application/json' })),
    ).toBe(true);
    expect(storage.put).toHaveBeenCalledWith(Object.values(storage.forms));
    expect(storage.putItems).toHaveBeenCalledWith([{ Id: 5, QuantityOwned: 4321 }]);
    expect(storage.putEquipment).toHaveBeenCalledWith([{ Id: 101, QuantityOwned: 0 }]);
  });

  it('promotes a legacy weapon level while restoring a native backup', async () => {
    const legacy = {
      studentId: 1,
      gradeLevels: { current: 9, target: 9 },
      scanObservation: { observedAt: '2026-11-29T00:00:00Z', weaponLevel: 60 },
    };
    const text = JSON.stringify({ version: '3.0', userData: { forms: { 1: legacy } } });
    expect(await importLocalStorageData(new File([text], 'legacy.json'))).toBe(true);
    expect(storage.clearItems).not.toHaveBeenCalled();
    expect(storage.clearEquipment).not.toHaveBeenCalled();
    expect(storage.history).toBe(false);
    expect(storage.put).toHaveBeenCalledWith([
      {
        ...legacy,
        exclusiveWeaponLevels: { current: 60 },
        scanObservation: { observedAt: legacy.scanObservation.observedAt },
      },
    ]);
  });
});

describe('saved form validation', () => {
  it.each([
    {},
    { unexpected: {} },
    { forms: null },
    { forms: {}, resources: null },
    { forms: {}, items: { broken: 1 } },
    { forms: {}, equipments: [] },
    { items: { 5: -1 } },
  ])('rejects empty or malformed backup data before clearing any table (%j)', async (userData) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const text = JSON.stringify({ version: '3.0', userData });
    await expect(importLocalStorageData(new File([text], 'bad.json'))).rejects.toThrow();
    expect(storage.clearForms).not.toHaveBeenCalled();
    expect(storage.clearItems).not.toHaveBeenCalled();
    expect(storage.clearEquipment).not.toHaveBeenCalled();
    expect(storage.history).toBe(true);
  });

  it('clears an explicitly empty inventory without touching omitted sections or history', async () => {
    const text = JSON.stringify({ version: '3.0', userData: { items: {} } });
    expect(await importLocalStorageData(new File([text], 'items.json'))).toBe(true);
    expect(storage.clearItems).toHaveBeenCalledOnce();
    expect(storage.clearEquipment).not.toHaveBeenCalled();
    expect(storage.clearForms).not.toHaveBeenCalled();
    expect(storage.history).toBe(true);
  });

  it('normalizes array rows with legacy string IDs', async () => {
    const text = JSON.stringify({
      version: '3.0',
      userData: { forms: [{ id: '97', isOwned: false }] },
    });
    expect(await importLocalStorageData(new File([text], 'array.json'))).toBe(true);
    expect(storage.put).toHaveBeenLastCalledWith([{ studentId: 97, isOwned: false }]);
  });

  it.each([
    { 1: { studentId: 2 } },
    [{ studentId: 1 }, { id: '1' }],
    { broken: { isOwned: true } },
  ])('rejects invalid forms before replacing existing data (%j)', async (forms) => {
    storage.clearForms.mockClear();
    storage.put.mockClear();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const text = JSON.stringify({ version: '3.0', userData: { forms } });
    await expect(importLocalStorageData(new File([text], 'invalid.json'))).rejects.toThrow();
    expect(storage.clearForms).not.toHaveBeenCalled();
    expect(storage.put).not.toHaveBeenCalled();
  });
});

describe('third-party planner imports', () => {
  const text = JSON.stringify({
    characters: [
      { id: 1, current: { level: '60', gear1: '0', gear2: 0 }, target: { gear1: '0', gear2: '3' } },
    ],
    owned_materials: { 5: 54, T6_Hat: 2 },
  });

  it('keeps explicit empty slots for current and target gear and merges existing data', async () => {
    storage.forms = { 1: { studentId: 1, planEnabled: true } };
    expect(await importFromOtherSite(text)).toBe(true);
    expect(storage.forms[1]).toMatchObject({
      planEnabled: true,
      equipmentLevels: {
        Hat: { current: 0, target: 0 },
        Hairpin: { current: 0, target: 3 },
        Watch: { current: 1, target: 1 },
      },
    });
    expect(storage.history).toBe(false);
    expect(storage.putItems).toHaveBeenCalledWith([{ Id: 5, QuantityOwned: 54 }]);
  });

  it('rolls back form changes and history when saving inventory fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    storage.forms = { 1: { studentId: 1, characterLevels: { current: 32, target: 90 } } };
    storage.putItems.mockRejectedValueOnce(new Error('Inventory write failed'));
    expect(await importFromOtherSite(text)).toBe(false);
    expect(storage.put).toHaveBeenCalledOnce();
    expect(storage.forms[1].characterLevels?.current).toBe(32);
    expect(storage.history).toBe(true);
  });

  it('does not convert a malformed material count into a destructive zero', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const invalid = JSON.stringify({ ...JSON.parse(text), owned_materials: { 5: 'unknown' } });
    expect(await importFromOtherSite(invalid)).toBe(false);
    expect(storage.put).not.toHaveBeenCalled();
    expect(storage.putItems).not.toHaveBeenCalled();
  });
});
