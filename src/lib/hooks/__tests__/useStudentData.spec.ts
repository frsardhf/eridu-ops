// @vitest-environment jsdom
import { effectScope } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FetchedData, StudentProps } from '@/types/student';
import type { ResourceProps } from '@/types/resource';

const catalog = vi.hoisted(() => ({
  fetch: vi.fn(),
  save: vi.fn(),
  readResources: vi.fn(),
  publishResources: vi.fn(),
}));

vi.mock('@/lib/services/dbService', () => ({
  getAllStudents: async () => [{ Id: 1, Name: 'Cached' }],
  getAllItems: async () => [],
  getAllFormData: async () => ({}),
  needsRefresh: async () => true,
  saveCatalogData: catalog.save,
}));

vi.mock('@/lib/services/schaleDbFetchService', () => ({
  fetchAllData: catalog.fetch,
  isCompleteCatalog: () => true,
  loadLocalizationData: async () => ({}),
  refreshLocalizationData: async () => ({}),
}));

vi.mock('@/lib/stores/resourceCacheStore', () => ({
  readResourceCaches: catalog.readResources,
  publishResourceCaches: catalog.publishResources,
}));

vi.mock('@/lib/utils/migration', () => ({
  migrateFromLocalStorageToIndexedDB: async () => {},
}));
vi.mock('@/lib/utils/giftUtils', () => ({
  buildGiftsByStudent: () => ({}),
}));
vi.mock('@/lib/utils/materialUtils', () => ({
  preloadAllStudentsData: () => {},
}));

function payload(name: string): FetchedData {
  return {
    students: { 1: { Id: 1, Name: name } as StudentProps },
    items: { 2: { Id: 2 } as ResourceProps },
    equipment: { 3: { Id: 3 } as ResourceProps },
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((accept) => {
    resolve = accept;
  });
  return { promise, resolve };
}

let scope: ReturnType<typeof effectScope>;

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  localStorage.clear();
  catalog.fetch.mockReset();
  catalog.save.mockReset().mockResolvedValue(true);
  catalog.readResources.mockReset().mockResolvedValue({ items: {}, equipment: {} });
  catalog.publishResources.mockReset();
  scope = effectScope();
});

afterEach(() => {
  scope.stop();
  vi.clearAllTimers();
  vi.useRealTimers();
});

async function start() {
  const { setLanguage } = await import('@/lib/stores/localizationStore');
  setLanguage('en');
  const { useStudentData } = await import('../useStudentData');
  const view = scope.run(useStudentData)!;
  await vi.advanceTimersByTimeAsync(0);
  expect(view.studentData.value[1]?.Name).toBe('Cached');
  expect(catalog.fetch).toHaveBeenCalledWith('en');
  return { setLanguage, view };
}

describe('catalog publication', () => {
  it('ignores a background response during the language switch debounce', async () => {
    const english = deferred<FetchedData>();
    const japanese = payload('Japanese');
    catalog.fetch.mockImplementation((lang) =>
      lang === 'en' ? english.promise : Promise.resolve(japanese),
    );
    const { setLanguage, view } = await start();

    setLanguage('jp');
    english.resolve(payload('Stale English'));
    await vi.advanceTimersByTimeAsync(199);
    expect(catalog.save).not.toHaveBeenCalled();
    expect(view.studentData.value[1]?.Name).toBe('Cached');

    await vi.advanceTimersByTimeAsync(1);
    expect(catalog.fetch).toHaveBeenCalledWith('jp');
    expect(catalog.save).toHaveBeenCalledExactlyOnceWith(japanese, 'jp', expect.any(Function));
    expect(view.studentData.value[1]?.Name).toBe('Japanese');
  });

  it('invalidates a write already in progress and publishes only the newer response', async () => {
    const english = deferred<FetchedData>();
    const writing = deferred<void>();
    const japanese = payload('Japanese');
    catalog.fetch.mockImplementation((lang) =>
      lang === 'en' ? english.promise : Promise.resolve(japanese),
    );
    const oldWrite = vi.fn(
      async (_data: FetchedData, _language: string, isCurrent: () => boolean) => {
        await writing.promise;
        return isCurrent();
      },
    );
    catalog.save.mockImplementationOnce(oldWrite);
    const { setLanguage, view } = await start();

    const stale = payload('Stale English');
    english.resolve(stale);
    await vi.advanceTimersByTimeAsync(0);
    expect(oldWrite).toHaveBeenCalledExactlyOnceWith(stale, 'en', expect.any(Function));

    setLanguage('jp');
    await vi.advanceTimersByTimeAsync(200);
    expect(catalog.fetch).toHaveBeenCalledWith('jp');
    expect(view.studentData.value[1]?.Name).toBe('Cached');
    expect(oldWrite.mock.calls[0][2]()).toBe(false);

    writing.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(catalog.save).toHaveBeenLastCalledWith(japanese, 'jp', expect.any(Function));
    expect(view.studentData.value[1]?.Name).toBe('Japanese');
    expect(catalog.publishResources).toHaveBeenCalledTimes(2);
  });
});
