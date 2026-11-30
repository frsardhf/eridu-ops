// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { migrateFromLocalStorageToIndexedDB } from '../migration';

const storage = vi.hoisted(() => ({
  forms: vi.fn(),
  metadata: vi.fn(),
  saveSettings: vi.fn(),
}));
vi.mock('@/lib/db/database', () => ({
  db: {
    transaction: async (_mode: string, _tables: unknown[], run: () => Promise<void>) => run(),
    forms: { bulkPut: storage.forms },
    metadata: { get: async () => undefined, bulkPut: storage.metadata },
  },
}));
vi.mock('../settingsStorage', () => ({
  DEFAULT_SETTINGS: {},
  getSettings: () => ({}),
  saveSettings: storage.saveSettings,
}));

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('forms', JSON.stringify({ 41: { id: '41', planEnabled: true } }));
  storage.forms.mockReset();
  storage.metadata.mockReset();
  storage.saveSettings.mockReset().mockReturnValue(true);
});

describe('legacy storage migration', () => {
  it('keeps the source when writing the forms fails', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    storage.forms.mockRejectedValueOnce(new Error('IndexedDB write failed'));
    try {
      expect(await migrateFromLocalStorageToIndexedDB()).toBe(false);
      expect(localStorage.getItem('forms')).not.toBeNull();
      expect(storage.metadata).not.toHaveBeenCalled();
    } finally {
      log.mockRestore();
    }
  });

  it('keeps the source if preferences or completion metadata cannot be saved', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    storage.saveSettings.mockReturnValueOnce(false);
    try {
      expect(await migrateFromLocalStorageToIndexedDB()).toBe(false);
      expect(localStorage.getItem('forms')).not.toBeNull();
      expect(storage.metadata).not.toHaveBeenCalled();

      storage.metadata.mockRejectedValueOnce(new Error('Unable to mark complete'));
      expect(await migrateFromLocalStorageToIndexedDB()).toBe(false);
      expect(localStorage.getItem('forms')).not.toBeNull();
    } finally {
      log.mockRestore();
    }
  });

  it('clears only the migrated snapshot after the write and metadata succeed', async () => {
    storage.metadata.mockImplementationOnce(() => {
      expect(localStorage.getItem('forms')).not.toBeNull();
    });
    expect(await migrateFromLocalStorageToIndexedDB()).toBe(true);
    expect(storage.forms).toHaveBeenCalledExactlyOnceWith([{ studentId: 41, planEnabled: true }]);
    expect(localStorage.getItem('forms')).toBeNull();
  });
});
