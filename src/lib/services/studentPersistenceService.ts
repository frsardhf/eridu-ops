// studentPersistenceService.ts - IndexedDB persistence facade for form data and
// inventories. Thin wrappers over dbService that add id coercion, inventory
// cache updates and ref hydration. (Moved from utils/studentStorage.)

import {
  getFormData as dbGetFormData,
  saveFormData as dbSaveFormData,
  saveItemsInventories,
  saveEquipmentInventories,
} from './dbService';
import type { ItemsInventoryRecord, FormRecord } from '../db/database';
import type { PlanHistorySource } from '../db/database';
import { normalizeStudentForm } from '../db/normalizeStudentForm';
import type { CachedResource } from '../../types/resource';
import { toNumericId } from '../utils/idCoercion';
import { recordPlanHistoryEvent } from './planHistoryService';
import {
  getEquipmentDataByIdSync,
  getResourceDataByIdSync,
  updateEquipmentInCache,
  updateItemInCache,
} from '../stores/resourceCacheStore';

/** Saves a student's form data to IndexedDB (id coerced to numeric). */
export async function saveFormData(
  studentId: string | number,
  data: Partial<FormRecord>,
  historySource: PlanHistorySource,
): Promise<FormRecord | null> {
  if (!studentId) return null;

  try {
    const numericId = toNumericId(studentId);
    const before = normalizeStudentForm(
      (await dbGetFormData(numericId)) ?? { studentId: numericId },
    );
    const saved = await dbSaveFormData(numericId, data);
    if (saved) {
      await recordPlanHistoryEvent(historySource, [{ studentId: numericId, before, after: saved }]);
    }
    return saved;
  } catch (error) {
    console.error('Error saving form data to IndexedDB:', error);
    return null;
  }
}

/** Retrieves a single student's form data from IndexedDB (null if not found). */
async function getFormData(studentId: string | number): Promise<FormRecord | null> {
  if (!studentId) return null;

  try {
    const numericId = toNumericId(studentId);
    const formData = await dbGetFormData(numericId);
    return formData || null;
  } catch (error) {
    console.error('Error retrieving form data from IndexedDB:', error);
    return null;
  }
}

/**
 * Deep-merges a student's stored form data into `refs` (keyed by storage key),
 * falling back to `defaultValues` for absent keys. Returns false if no data.
 */
export async function loadFormDataToRefs(
  studentId: string | number,
  refs: Record<string, { value: unknown }>,
  defaultValues: Record<string, unknown> = {},
): Promise<boolean> {
  if (!studentId) return false;

  try {
    const formRecord = await getFormData(studentId);
    if (!formRecord) return false;
    // Read dynamically by storage key; FormRecord has no string index signature.
    const studentData = normalizeStudentForm(formRecord) as unknown as Record<string, unknown>;

    for (const key of Object.keys(refs)) {
      let mergedValue: unknown;

      if (key in studentData) {
        const storedValue = studentData[key];
        const defaultValue = defaultValues[key];

        if (
          typeof defaultValue === 'object' &&
          defaultValue !== null &&
          !Array.isArray(defaultValue) &&
          typeof storedValue === 'object' &&
          storedValue !== null
        ) {
          // Deep merge objects
          const base = structuredClone(defaultValue) as Record<string, unknown>;

          for (const nestedKey of Object.keys(base)) {
            if (nestedKey in (storedValue as Record<string, unknown>)) {
              const baseVal = base[nestedKey];
              const storedVal = (storedValue as Record<string, unknown>)[nestedKey];

              if (
                typeof baseVal === 'object' &&
                baseVal !== null &&
                typeof storedVal === 'object' &&
                storedVal !== null
              ) {
                base[nestedKey] = {
                  ...(baseVal as Record<string, unknown>),
                  ...(storedVal as Record<string, unknown>),
                };
              } else {
                base[nestedKey] = storedVal;
              }
            }
          }

          // Include extra keys from stored value
          for (const storedKey of Object.keys(storedValue as Record<string, unknown>)) {
            if (!(storedKey in base)) {
              base[storedKey] = (storedValue as Record<string, unknown>)[storedKey];
            }
          }

          mergedValue = base;
        } else {
          // Primitives / arrays
          mergedValue = storedValue;
        }
      } else if (key in defaultValues) {
        mergedValue = structuredClone(defaultValues[key]);
      }

      if (mergedValue !== undefined) {
        refs[key].value = mergedValue;
      }
    }

    return true;
  } catch (error) {
    console.error('Error loading form data to refs:', error);
    return false;
  }
}

type InventoryPatch = Record<string, number> | Record<string, { QuantityOwned?: number }>;

async function saveInventoryPatch(
  data: InventoryPatch,
  save: (rows: ItemsInventoryRecord[]) => Promise<boolean>,
  getCached: (id: number) => CachedResource | null,
  updateCache: (id: number, resource: CachedResource) => void,
): Promise<boolean> {
  try {
    const rows: ItemsInventoryRecord[] = Object.entries(data).map(([id, value]) => ({
      Id: Number(id),
      QuantityOwned: (typeof value === 'number' ? value : value?.QuantityOwned) || 0,
    }));

    if (!rows.length) return true;
    if (!(await save(rows))) return false;

    for (const { Id, QuantityOwned } of rows) {
      const resource = getCached(Id);
      if (resource) updateCache(Id, { ...resource, QuantityOwned });
    }

    return true;
  } catch (error) {
    console.error('Error saving inventory to IndexedDB:', error);
    return false;
  }
}

/** Saves the changed items and updates their cached quantities on success. */
export function saveItemsInventory(data: InventoryPatch): Promise<boolean> {
  return saveInventoryPatch(data, saveItemsInventories, getResourceDataByIdSync, updateItemInCache);
}

/** Saves the changed equipment and updates their cached quantities on success. */
export function saveEquipmentInventory(data: InventoryPatch): Promise<boolean> {
  return saveInventoryPatch(
    data,
    saveEquipmentInventories,
    getEquipmentDataByIdSync,
    updateEquipmentInCache,
  );
}
