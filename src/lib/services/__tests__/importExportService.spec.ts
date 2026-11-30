// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FormRecord } from '@/lib/db/database';
import { downloadLocalStorageData, importLocalStorageData } from '../importExportService';

const storage = vi.hoisted(() => ({
  forms: {} as Record<number, FormRecord>,
  put: vi.fn<(forms: FormRecord[]) => Promise<void>>(),
}));
vi.mock('../dbService', () => ({
  getAllFormData: async () => storage.forms,
  getAllItemsInventories: async () => ({}),
  getAllEquipmentInventories: async () => ({}),
  getAllStudentsAsRecord: async () => ({}),
}));
vi.mock('@/lib/utils/settingsStorage', () => ({ getSettings: () => ({}), saveSettings: vi.fn() }));
vi.mock('../planHistoryService', () => ({ clearPlanHistory: vi.fn() }));
vi.mock('@/lib/db/database', () => ({
  db: {
    transaction: async (_mode: string, _tables: unknown[], write: () => Promise<void>) => write(),
    forms: { clear: vi.fn(), bulkPut: storage.put },
    items_inventory: { clear: vi.fn(), bulkPut: vi.fn() },
    equipment_inventory: { clear: vi.fn(), bulkPut: vi.fn() },
  },
}));

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('native future-plan backups', () => {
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
  });

  it('promotes a legacy weapon level while restoring a native backup', async () => {
    const legacy = {
      studentId: 1,
      gradeLevels: { current: 9, target: 9 },
      scanObservation: { observedAt: '2026-11-29T00:00:00Z', weaponLevel: 60 },
    };
    const text = JSON.stringify({ version: '3.0', userData: { forms: { 1: legacy } } });
    expect(await importLocalStorageData(new File([text], 'legacy.json'))).toBe(true);
    expect(storage.put).toHaveBeenCalledWith([
      {
        ...legacy,
        exclusiveWeaponLevels: { current: 60 },
        scanObservation: { observedAt: legacy.scanObservation.observedAt },
      },
    ]);
  });
});
