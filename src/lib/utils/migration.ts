import { db, type EquipmentRecord, type ItemRecord, type StudentRecord } from '../db/database';
import { decodeSavedStudentForms } from '../db/decodeSavedStudentForms';
import type { SortOption, SortDirection } from '../../types/header';
import { isMigrationCompleted } from '../services/dbService';
import { saveSettings, getSettings, DEFAULT_SETTINGS, type AppSettings } from './settingsStorage';
import { normalizeTheme } from './themeUtils';

const LEGACY_KEYS = [
  'students',
  'resources',
  'equipments',
  'forms',
  'materials',
  'gears',
  'pinned-students',
  'theme',
  'sort-option',
  'sort-direction',
  'language',
  'forms_migration_version',
] as const;

type LegacyStorage = Map<(typeof LEGACY_KEYS)[number], string>;

function readLegacyCollection<T extends object>(raw: string | undefined): Record<string, T> | T[] {
  if (raw === undefined) return [];
  const parsed: unknown = JSON.parse(raw);
  if (
    parsed === null ||
    typeof parsed !== 'object' ||
    Object.values(parsed).some(
      (row) => row === null || typeof row !== 'object' || Array.isArray(row),
    )
  ) {
    throw new Error('Invalid collection in legacy local storage.');
  }
  return parsed as Record<string, T> | T[];
}

function readLegacyInventory<T extends ItemRecord | EquipmentRecord>(raw: string | undefined) {
  const collection = readLegacyCollection<T>(raw);
  const catalog = Object.values(collection);
  const inventory = Object.entries(collection).map(([key, item]) => {
    const Id = Array.isArray(collection) ? item.Id : Number(key);
    if (!Number.isSafeInteger(Id) || Id <= 0) throw new Error('Invalid legacy inventory ID.');
    return { Id, QuantityOwned: item.QuantityOwned || 0 };
  });
  return { catalog, inventory };
}

/** Migrate the legacy snapshot once, keeping local storage until the new data is durable. */
export async function migrateFromLocalStorageToIndexedDB(): Promise<boolean> {
  try {
    if (await isMigrationCompleted()) return true;

    const legacy: LegacyStorage = new Map();
    for (const key of LEGACY_KEYS) {
      const raw = localStorage.getItem(key);
      if (raw !== null) legacy.set(key, raw);
    }

    const students = Object.values(readLegacyCollection<StudentRecord>(legacy.get('students')));
    const items = readLegacyInventory<ItemRecord>(legacy.get('resources'));
    const equipment = readLegacyInventory<EquipmentRecord>(legacy.get('equipments'));
    const rawForms = legacy.get('forms');
    const forms = decodeSavedStudentForms(
      rawForms === undefined ? undefined : JSON.parse(rawForms),
    );

    await db.transaction(
      'rw',
      [
        db.students,
        db.items,
        db.equipment,
        db.forms,
        db.items_inventory,
        db.equipment_inventory,
        db.metadata,
      ],
      async () => {
        if ((await db.metadata.get('migrationCompleted'))?.value === true) return;
        if (students.length > 0) await db.students.bulkPut(students);
        if (items.catalog.length > 0) await db.items.bulkPut(items.catalog);
        if (equipment.catalog.length > 0) await db.equipment.bulkPut(equipment.catalog);
        if (items.inventory.length > 0) await db.items_inventory.bulkPut(items.inventory);
        if (equipment.inventory.length > 0)
          await db.equipment_inventory.bulkPut(equipment.inventory);
        if (forms.length > 0) await db.forms.bulkPut(forms);
        if (legacy.size > 0) consolidateSettings(legacy);
        await db.metadata.bulkPut([
          { key: 'schemaVersion', value: 1 },
          { key: 'dataSource', value: legacy.size > 0 ? 'migration' : 'api' },
          { key: 'lastFetched', value: 0 },
          { key: 'migrationCompleted', value: true },
        ]);
      },
    );

    for (const [key, raw] of legacy) {
      if (localStorage.getItem(key) === raw) localStorage.removeItem(key);
    }
    return true;
  } catch (error) {
    console.error('Migration failed:', error);
    return false;
  }
}

/** Save legacy preferences only while the consolidated settings still have their defaults. */
function consolidateSettings(legacy: LegacyStorage): void {
  const existing = getSettings();
  if (JSON.stringify(existing) !== JSON.stringify(DEFAULT_SETTINGS)) return;
  const pinned = legacy.get('pinned-students');
  const pinnedStudents: unknown = pinned === undefined ? [] : JSON.parse(pinned);
  if (
    !Array.isArray(pinnedStudents) ||
    pinnedStudents.some((id) => typeof id !== 'string' && typeof id !== 'number')
  ) {
    throw new Error('Invalid pinned students in legacy local storage.');
  }
  const settings: AppSettings = {
    ...DEFAULT_SETTINGS,
    theme: normalizeTheme(legacy.get('theme') ?? 'dark'),
    language: (legacy.get('language') ?? 'en') as AppSettings['language'],
    sort: {
      option: (legacy.get('sort-option') ?? 'id') as SortOption,
      direction: (legacy.get('sort-direction') ?? 'asc') as SortDirection,
    },
    pinnedStudents: pinnedStudents.map(String),
  };
  if (!saveSettings(settings)) throw new Error('Could not save migrated preferences.');
}
