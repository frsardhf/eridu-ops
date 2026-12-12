// useStudentData.ts - Load pipeline + facade. State lives elsewhere:
//   stores/masterDataStore  - SchaleDB data, gift derivations, sorted views, load flags
//   stores/uiPrefsStore     - search/sort/pins/filters/theme (settings-backed)
// This hook owns orchestration only (init, refresh, language switch, retry)
// and returns one combined API so components keep a single entry point.

import { watch } from 'vue';
import { StudentProps } from '../../types/student';
import { ResourceProps, GIFT_BOX_IDS } from '../../types/resource';
import {
  searchQuery,
  currentTheme,
  currentSort,
  sortDirection,
  isPinnedMode,
  activeFilters,
  loadUiPrefs,
  syncPinnedStudents,
  setSortOption,
  toggleDirection,
  setTheme,
  updateSearchQuery,
  togglePinnedMode,
  setStudentFilters,
  clearStudentFilters,
  areFiltersEmpty,
} from '../stores/uiPrefsStore';
import {
  studentData,
  favoredGift,
  allGifts,
  giftBoxData,
  isLoading,
  isReady,
  loadError,
  availableSchools,
  ownedStudentsArray,
  unownedStudentsArray,
  sortedStudentsArray,
} from '../stores/masterDataStore';
import {
  getAllStudents,
  getAllItems,
  getAllFormData,
  needsRefresh,
  saveCatalogData,
} from '../services/dbService';
import { migrateFromLocalStorageToIndexedDB } from '../utils/migration';
import type { FormRecord } from '../db/database';
import { batchSetStudentData, studentDataStore } from '../stores/studentStore';
import { publishResourceCaches, readResourceCaches } from '../stores/resourceCacheStore';
import {
  currentLanguage,
  initializeLocalizationData,
  localizationData,
} from '../stores/localizationStore';
import {
  fetchAllData,
  isCompleteCatalog,
  loadLocalizationData,
  refreshLocalizationData,
} from '../services/schaleDbFetchService';
import { filterByProperty } from '../utils/filterUtils';
import { SchaleLocalization } from '@/types/schaledb';
import { isSecondaryStudent } from '../constants/linkedStudents';
import { buildGiftsByStudent } from '../utils/giftUtils';
import { preloadAllStudentsData } from '../utils/materialUtils';
import { attachElephIcons, toRecordById } from '../utils/studentDataHydrationUtils';

// --- One-shot lifecycle guards (shared across all hook calls) ---
let _langChangeTimer: ReturnType<typeof setTimeout> | null = null;
let _catalogGeneration = 0;
let _catalogPublication = Promise.resolve();

function captureCatalogSelection() {
  const language = currentLanguage.value;
  const generation = _catalogGeneration;
  return {
    language,
    isCurrent: () => generation === _catalogGeneration && language === currentLanguage.value,
  };
}

type CatalogSelection = ReturnType<typeof captureCatalogSelection>;

// Fetches may overlap. Serialize the short publication phase with cache-only
// reloads so an older cache snapshot never reaches the UI after a newer one.
function publishCatalog(publish: () => Promise<void>): Promise<void> {
  const pending = _catalogPublication.then(publish);
  _catalogPublication = pending.catch(() => {});
  return pending;
}
let _isInitialized = false;
let _initPromise: Promise<void> | null = null;

// --- Load pipeline (writes masterDataStore) ---

function loadFromCache(selection: CatalogSelection): Promise<void> {
  return publishCatalog(async () => {
    if (!selection.isCurrent()) return;
    try {
      const [students, items] = await Promise.all([getAllStudents(), getAllItems()]);
      await processAndPopulateData(
        toRecordById(students),
        toRecordById(items),
        selection.isCurrent,
      );
    } catch (error) {
      console.error('Error loading from cache:', error);
    }
  });
}

async function loadCatalog(selection: CatalogSelection, mode: 'refresh' | 'language') {
  const { language, isCurrent } = selection;
  if (!isCurrent()) return;
  try {
    const [data, localization] = await Promise.all([
      fetchAllData(language),
      mode === 'refresh'
        ? refreshLocalizationData(language).catch(() => null)
        : loadLocalizationData(language),
    ]);
    if (!isCurrent()) return;
    if (!isCompleteCatalog(data)) {
      markLoadErrorIfEmpty();
      return;
    }

    await publishCatalog(async () => {
      if (!isCurrent()) return;
      const saved = await saveCatalogData(data, language, isCurrent);
      if (!isCurrent()) return;
      if (!saved) throw new Error('Failed to persist localized catalog.');
      await processAndPopulateData(data.students, data.items, isCurrent, localization ?? undefined);
      if (isCurrent()) loadError.value = false;
    });
  } catch (error) {
    if (!isCurrent()) return;
    console.error('Catalog load failed:', error);
    markLoadErrorIfEmpty();
  } finally {
    if (mode === 'language' && isCurrent()) isLoading.value = false;
  }
}

// Only surface the error banner when the failure leaves the user with nothing:
// a stale-but-present cache is still a working app, not an error state.
function markLoadErrorIfEmpty() {
  if (Object.keys(studentData.value).length === 0) {
    loadError.value = true;
  }
}

async function processAndPopulateData(
  students: Record<string, StudentProps>,
  items: Record<string, ResourceProps>,
  isCurrent: () => boolean,
  localization?: SchaleLocalization,
) {
  // Single item/equipment source: resourceCacheStore reads both tables merged
  // with inventory quantities here, and per-id updates keep it current after
  // inventory edits. Nothing else holds a copy.
  if (!isCurrent()) return;
  const forms = await readStudentForms();
  if (!isCurrent()) return;
  const resources = await readResourceCaches();
  if (!isCurrent()) return;
  if (forms) batchSetStudentData(forms);
  publishResourceCaches(resources);

  // On a language switch, swap localization in the same synchronous block as the
  // student/gift data so the grid and its school/club labels never render a mix
  // of languages (Vue batches both ref writes into one re-render).
  if (localization) localizationData.value = localization;
  studentData.value = attachElephIcons(students, items);

  // Gift metadata slices are pipeline locals; only the per-student maps persist.
  const gifts = filterByProperty(items, 'category', 'Favor');
  const boxes = filterByProperty(items, 'id', GIFT_BOX_IDS);

  favoredGift.value = buildGiftsByStudent(studentData.value, gifts);
  allGifts.value = buildGiftsByStudent(studentData.value, gifts, {
    includeAll: true,
  });
  giftBoxData.value = buildGiftsByStudent(studentData.value, boxes, {
    isGiftBox: true,
    favoredGiftByStudent: favoredGift.value,
  });

  syncPinnedStudents();

  // Recompute the per-student materials/gears aggregates from the freshly
  // loaded forms. Running here covers init, imports (reinitializeData), and
  // language switches alike instead of only the first App.vue mount.
  preloadAllStudentsData(studentData.value, studentDataStore.value);
}

async function readStudentForms(): Promise<Record<number, FormRecord> | null> {
  try {
    const allFormData = await getAllFormData();
    const numericKeyData: Record<number, FormRecord> = {};
    Object.entries(allFormData).forEach(([studentId, formData]) => {
      const id = Number(studentId);
      if (isSecondaryStudent(id)) return;
      numericKeyData[id] = formData;
    });
    return numericKeyData;
  } catch (error) {
    console.error('Error preloading student store:', error);
    return null;
  }
}

async function initializeData() {
  const selection = captureCatalogSelection();
  try {
    isLoading.value = true;
    loadError.value = false;
    await Promise.all([
      migrateFromLocalStorageToIndexedDB(),
      initializeLocalizationData(selection.language, selection.isCurrent),
    ]);

    loadUiPrefs();
    await loadFromCache(selection);
    if (!selection.isCurrent()) return;
    if (Object.keys(studentData.value).length === 0) {
      await loadCatalog(selection, 'refresh');
    } else if (await needsRefresh(selection.language)) {
      void loadCatalog(selection, 'refresh');
    }
  } catch (error) {
    console.error('Error initializing data:', error);
    if (selection.isCurrent()) markLoadErrorIfEmpty();
  } finally {
    isReady.value = true;
    if (selection.isCurrent()) isLoading.value = false;
  }
}

// Banner retry: rerun the full initialization (failed fetches are evicted from
// the per-language caches, so this really refetches).
async function retryDataLoad() {
  await initializeData();
}

// Reload the in-memory caches from IndexedDB after an import or inventory update.
// No network and no SchaleDB re-fetch: the master data is unchanged, only the
// user's forms/inventory differ, so re-reading IndexedDB and reprocessing is
// enough (and far cheaper than the old full refresh).
async function reinitializeData() {
  const selection = captureCatalogSelection();
  isLoading.value = true;
  try {
    await loadFromCache(selection);
  } finally {
    if (selection.isCurrent()) isLoading.value = false;
  }
}

// --- Composable entry point ---

export function useStudentData() {
  if (!_isInitialized && !_initPromise) {
    // Watch for language changes and load the new language (only once).
    // Debounced 200ms so a rapid toggle burst only triggers one coordinated load.
    watch(
      () => currentLanguage.value,
      () => {
        // Invalidate older requests during the debounce, including A → B → A.
        _catalogGeneration++;
        const selection = captureCatalogSelection();
        isLoading.value = true;
        if (_langChangeTimer) clearTimeout(_langChangeTimer);
        _langChangeTimer = setTimeout(() => {
          _langChangeTimer = null;
          void loadCatalog(selection, 'language');
        }, 200);
      },
      { flush: 'sync' },
    );

    // Initialize data only once
    _initPromise = initializeData().then(() => {
      _isInitialized = true;
    });
  }

  return {
    studentData,
    favoredGift,
    allGifts,
    giftBoxData,
    sortedStudentsArray,
    ownedStudentsArray,
    unownedStudentsArray,
    availableSchools,
    reinitializeData,
    isLoading,
    isReady,
    loadError,
    retryDataLoad,
    // UI preference state/actions, re-exported from uiPrefsStore so existing
    // consumers keep their single useStudentData() entry point.
    searchQuery,
    currentTheme,
    setTheme,
    setSortOption,
    currentSort,
    sortDirection,
    updateSearchQuery,
    toggleDirection,
    syncPinnedStudents,
    isPinnedMode,
    togglePinnedMode,
    activeFilters,
    setStudentFilters,
    clearStudentFilters,
    isFiltersEmpty: areFiltersEmpty,
  };
}
