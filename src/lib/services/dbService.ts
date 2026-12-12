// dbService.ts - Database operations and cache management

import { db, arrayToRecord } from '../db/database';
import { normalizeStudentForm } from '../db/normalizeStudentForm';
import { isQuotaExceededError, clearImageCacheStorage } from '../utils/storageQuota';
import { isSecondaryStudent } from '../constants/linkedStudents';
import type { FetchedData } from '../../types/student';
import type {
  StudentRecord,
  ItemRecord,
  EquipmentRecord,
  FormRecord,
  PlanHistoryChange,
  ItemsInventoryRecord,
  EquipmentInventoryRecord,
} from '../db/database';

/**
 * Run an IndexedDB write, recovering from a full storage budget. The schaledb
 * image cache shares the origin quota with IndexedDB, so once it fills up every
 * write throws QuotaExceededError. On that error we free the image cache (drops
 * usage back under the limit) and retry the write once. `fallback` is returned
 * if the write still fails.
 */
async function withQuotaRetry<T>(write: () => Promise<T>, label: string, fallback: T): Promise<T> {
  try {
    return await write();
  } catch (error) {
    if (isQuotaExceededError(error) && (await clearImageCacheStorage())) {
      try {
        return await write();
      } catch (retryError) {
        console.error(`${label} after freeing storage:`, retryError);
        return fallback;
      }
    }
    console.error(`${label}:`, error);
    return fallback;
  }
}

// --- Metadata Operations ---

/**
 * Get metadata value by key
 */
export async function getMetadata<T = unknown>(key: string): Promise<T | undefined> {
  try {
    const record = await db.metadata.get(key);
    return record?.value as T | undefined;
  } catch (error) {
    console.error(`Error getting metadata ${key}:`, error);
    return undefined;
  }
}

/**
 * Set metadata value
 */
export async function setMetadata(key: string, value: unknown): Promise<boolean> {
  try {
    await db.metadata.put({ key, value });
    return true;
  } catch (error) {
    console.error(`Error setting metadata ${key}:`, error);
    return false;
  }
}

/**
 * Check if migration is completed
 */
export async function isMigrationCompleted(): Promise<boolean> {
  const completed = await getMetadata<boolean>('migrationCompleted');
  return completed === true;
}

/**
 * Get last fetched timestamp
 */
async function getLastFetched(): Promise<number> {
  const timestamp = await getMetadata<number>('lastFetched');
  return timestamp || 0;
}

/**
 * Get data source (api or migration)
 */
async function getDataSource(): Promise<'api' | 'migration' | undefined> {
  return await getMetadata<'api' | 'migration'>('dataSource');
}

/** The shared catalog may have been fetched in a different language on a previous visit. */
export async function needsRefresh(language: string, maxAgeDays = 7): Promise<boolean> {
  const [lastFetched, dataSource, catalogLanguage] = await Promise.all([
    getLastFetched(),
    getDataSource(),
    getMetadata<string>('catalogLanguage'),
  ]);
  if (!lastFetched || dataSource === 'migration' || catalogLanguage !== language) return true;

  const maxAgeMs = maxAgeDays * 24 * 60 * 60 * 1000;
  return Date.now() - lastFetched > maxAgeMs;
}

/**
 * Save one complete catalog and its freshness marker together. Check the
 * selection inside the transaction so a request superseded during a write
 * cannot commit part of an older catalog.
 */
export async function saveCatalogData(
  data: FetchedData,
  language: string,
  isCurrent: () => boolean,
): Promise<boolean> {
  const superseded = new Error('Catalog request superseded.');
  return withQuotaRetry(
    async () => {
      try {
        return await db.transaction(
          'rw',
          [db.students, db.forms, db.items, db.equipment, db.metadata],
          async () => {
            if (!isCurrent()) return false;
            const students = Object.values(data.students);
            await seedDiscoveredStudents(students);
            await Promise.all([db.students.clear(), db.items.clear(), db.equipment.clear()]);
            await Promise.all([
              db.students.bulkPut(students),
              db.items.bulkPut(Object.values(data.items)),
              db.equipment.bulkPut(Object.values(data.equipment)),
              db.metadata.bulkPut([
                { key: 'lastFetched', value: Date.now() },
                { key: 'catalogLanguage', value: language },
                { key: 'dataSource', value: 'api' },
              ]),
            ]);
            if (!isCurrent()) throw superseded;
            return true;
          },
        );
      } catch (error) {
        if (error === superseded) return false;
        throw error;
      }
    },
    'Error saving catalog data',
    false,
  );
}

// --- Student Operations ---

/**
 * Get all students as array
 */
export async function getAllStudents(): Promise<StudentRecord[]> {
  try {
    return await db.students.toArray();
  } catch (error) {
    console.error('Error getting all students:', error);
    return [];
  }
}

/**
 * Get all students as record keyed by Id
 */
export async function getAllStudentsAsRecord(): Promise<Record<number, StudentRecord>> {
  const students = await getAllStudents();
  return arrayToRecord(students);
}

async function seedDiscoveredStudents(students: StudentRecord[]): Promise<void> {
  const knownIds = new Set(await db.students.toCollection().primaryKeys());
  const discovered = students.filter((s) => !knownIds.has(s.Id) && !isSecondaryStudent(s.Id));
  const existingForms = await db.forms.bulkGet(discovered.map((s) => s.Id));
  const ownershipDefaults: FormRecord[] = discovered
    .filter((_, index) => !existingForms[index])
    .map((s) => ({ studentId: s.Id, isOwned: false }));
  if (ownershipDefaults.length) await db.forms.bulkPut(ownershipDefaults);
}

/**
 * Save students (bulk upsert)
 */
export async function saveStudents(students: StudentRecord[]): Promise<boolean> {
  try {
    await db.transaction('rw', db.students, db.forms, async () => {
      await seedDiscoveredStudents(students);
      await db.students.bulkPut(students);
    });
    return true;
  } catch (error) {
    console.error('Error saving students:', error);
    return false;
  }
}

// --- Item Operations ---

/**
 * Get all items as array
 */
export async function getAllItems(): Promise<ItemRecord[]> {
  try {
    return await db.items.toArray();
  } catch (error) {
    console.error('Error getting all items:', error);
    return [];
  }
}

/**
 * Get all items as record keyed by Id
 */
export async function getAllItemsAsRecord(): Promise<Record<number, ItemRecord>> {
  const items = await getAllItems();
  return arrayToRecord(items);
}

// --- Equipment Operations ---

/**
 * Get all equipment as array
 */
async function getAllEquipment(): Promise<EquipmentRecord[]> {
  try {
    return await db.equipment.toArray();
  } catch (error) {
    console.error('Error getting all equipment:', error);
    return [];
  }
}

/**
 * Get all equipment as record keyed by Id
 */
export async function getAllEquipmentAsRecord(): Promise<Record<number, EquipmentRecord>> {
  const equipment = await getAllEquipment();
  return arrayToRecord(equipment);
}

// --- Form Operations ---

/**
 * Get form data for a student
 */
export async function getFormData(studentId: number): Promise<FormRecord | undefined> {
  try {
    return await db.forms.get(studentId);
  } catch (error) {
    console.error(`Error getting form data for student ${studentId}:`, error);
    return undefined;
  }
}

/**
 * Sanitize form data to plain JSON-serializable objects
 * Removes Vue reactivity (refs, computed, proxies) and non-cloneable data
 */
function sanitizeFormData(data: unknown): unknown {
  if (data === null || data === undefined) {
    return data;
  }

  // Handle primitives
  if (typeof data !== 'object') {
    return data;
  }

  // Handle Date objects
  if (data instanceof Date) {
    return data.toISOString();
  }

  // Handle arrays
  if (Array.isArray(data)) {
    return data.map((item) => sanitizeFormData(item));
  }

  // Handle plain objects and Vue Proxies - recursively sanitize
  // Use JSON parse/stringify as a safe way to strip Vue reactivity
  // This handles Proxy objects, refs, and other Vue internals
  try {
    const sanitized: Record<string, unknown> = {};
    for (const key in data) {
      // Use hasOwnProperty to avoid prototype chain
      if (Object.prototype.hasOwnProperty.call(data, key)) {
        const value = (data as Record<string, unknown>)[key];

        // Skip functions, symbols, undefined
        if (typeof value === 'function' || typeof value === 'symbol' || value === undefined) {
          continue;
        }

        // Recursively sanitize nested objects
        sanitized[key] = sanitizeFormData(value);
      }
    }
    return sanitized;
  } catch (error) {
    // Fallback: if iteration fails, try JSON round-trip
    console.warn('Sanitization iteration failed, using JSON fallback:', error);
    try {
      return JSON.parse(JSON.stringify(data));
    } catch (jsonError) {
      console.error('JSON sanitization also failed:', jsonError);
      return {};
    }
  }
}

/**
 * Save form data for a student.
 *
 * Wrapped in an `rw` transaction so concurrent get-merge-put calls serialize
 * on the row. The original motivation was a real race between the per-domain
 * hooks (useStudentUpgrade / useStudentGear / useStudentGifts) that all wrote
 * to `forms[studentId]`; those are now consolidated into `useStudentForm`
 * (one persistence cycle, one writer). The transaction stays as a defensive
 * guard for any future caller that touches this row from a separate context.
 *
 * Returns the actual before and after values for history and store updates.
 */
export async function saveFormData(
  studentId: number,
  formData: Partial<FormRecord>,
): Promise<PlanHistoryChange | null> {
  // Sanitize outside the transaction: pure CPU work, no DB I/O needed.
  const sanitizedFormData = sanitizeFormData(formData) as Partial<FormRecord>;

  return withQuotaRetry(
    () =>
      db.transaction('rw', db.forms, async () => {
        const existing = (await db.forms.get(studentId)) ?? { studentId };
        const before = normalizeStudentForm(existing);
        const after = normalizeStudentForm({ ...before, ...sanitizedFormData, studentId });
        await db.forms.put(after);
        return { studentId, before, after };
      }),
    `Error saving form data for student ${studentId}`,
    null,
  );
}

/**
 * Get all form data as record keyed by studentId
 */
export async function getAllFormData(): Promise<Record<number, FormRecord>> {
  try {
    const forms = await db.forms.toArray();
    return forms.reduce(
      (acc, form) => {
        acc[form.studentId] = form;
        return acc;
      },
      {} as Record<number, FormRecord>,
    );
  } catch (error) {
    console.error('Error getting all form data:', error);
    return {};
  }
}

// --- Items Inventory Operations ---

/**
 * Get all items inventories as id->quantity record
 */
export async function getAllItemsInventories(): Promise<Record<number, number>> {
  try {
    const records = await db.items_inventory.toArray();
    return records.reduce(
      (acc, record) => {
        acc[record.Id] = record.QuantityOwned;
        return acc;
      },
      {} as Record<number, number>,
    );
  } catch (error) {
    console.error('Error getting all items inventories:', error);
    return {};
  }
}

/**
 * Save multiple items inventories (bulk upsert)
 */
export async function saveItemsInventories(inventories: ItemsInventoryRecord[]): Promise<boolean> {
  return withQuotaRetry(
    async () => {
      await db.transaction('rw', db.items_inventory, () => db.items_inventory.bulkPut(inventories));
      return true;
    },
    'Error saving items inventories',
    false,
  );
}

// --- Equipment Inventory Operations ---

/**
 * Get all equipment inventories
 */
export async function getAllEquipmentInventories(): Promise<Record<number, number>> {
  try {
    const records = await db.equipment_inventory.toArray();
    return records.reduce(
      (acc, record) => {
        acc[record.Id] = record.QuantityOwned;
        return acc;
      },
      {} as Record<number, number>,
    );
  } catch (error) {
    console.error('Error getting all equipment inventories:', error);
    return {};
  }
}

/**
 * Save multiple equipment inventories (bulk upsert)
 */
export async function saveEquipmentInventories(
  inventories: EquipmentInventoryRecord[],
): Promise<boolean> {
  return withQuotaRetry(
    async () => {
      await db.transaction('rw', db.equipment_inventory, () =>
        db.equipment_inventory.bulkPut(inventories),
      );
      return true;
    },
    'Error saving equipment inventories',
    false,
  );
}
