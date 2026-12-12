// importExportService.ts - Full-account data export/import: the native v3.0
// JSON format plus the third-party justin163 planner format.
// (Moved from utils/studentStorage.)

import { EquipmentLevels, EquipmentType } from '../../types/gear';
import { arrayToRecord, db, type ItemsInventoryRecord, type FormRecord } from '../db/database';
import { getSettings, saveSettings, type AppSettings } from '../utils/settingsStorage';
import { decodeSavedStudentForms } from '../db/decodeSavedStudentForms';

/**
 * Schema for the third-party "other site" (justin163) JSON import format.
 * Numeric fields are strings in the source JSON; parseInt handles both.
 */
interface OtherSiteCharacterState {
  bond?: string;
  level?: string;
  ex?: string;
  basic?: string;
  passive?: string;
  sub?: string;
  gear1?: string;
  gear2?: string;
  gear3?: string;
  bond_gear?: string;
  star?: string;
  ue?: string;
  book_atk?: string;
  book_hp?: string;
  book_heal?: string;
}

interface OtherSiteCharacter {
  id: string | number;
  current: OtherSiteCharacterState;
  target: OtherSiteCharacterState;
  eleph?: {
    owned?: string;
    cost?: string;
    purchasable?: string;
  };
}

interface OtherSiteImport {
  characters: OtherSiteCharacter[];
  owned_materials?: Record<string, number | string>;
}

/** parseInt with explicit radix and a fallback for missing / non-numeric input. */
function parseIntOr(value: string | number | undefined, fallback: number): number {
  return parseInt(String(value ?? ''), 10) || fallback;
}

/** Zero explicitly means unequipped. Older planner exports can omit a tier. */
function gearTier(value: string | number | undefined): number {
  const tier = parseInt(String(value ?? ''), 10);
  return tier >= 0 ? tier : 1;
}

/** Exports all IndexedDB data + settings to a Blob URL for download. */
async function exportLocalStorageData(): Promise<string> {
  try {
    // Read one consistent snapshot. UI getters fall back to empty records on read errors.
    const [forms, resources, equipments] = await db.transaction(
      'r',
      [db.forms, db.items_inventory, db.equipment_inventory],
      () =>
        Promise.all([
          db.forms.toArray(),
          db.items_inventory.toArray(),
          db.equipment_inventory.toArray(),
        ]),
    );

    const settings = getSettings();

    const exportData = {
      version: '3.0',
      timestamp: Date.now(),
      settings,
      userData: {
        forms: Object.fromEntries(forms.map((form) => [form.studentId, form])),
        resources: exportInventory(resources),
        equipments: exportInventory(equipments),
      },
    };

    const exportString = JSON.stringify(exportData, null, 2);
    const blob = new Blob([exportString], { type: 'application/json' });
    return URL.createObjectURL(blob);
  } catch (error) {
    console.error('Error exporting data:', error);
    return '';
  }
}

/**
 * Triggers download of IndexedDB data as a JSON file
 */
export async function downloadLocalStorageData(): Promise<void> {
  const url = await exportLocalStorageData();
  if (!url) throw new Error('Could not create an Eridu Ops backup.');

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const filename = `eridu-ops-export-${timestamp}.json`;

  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();

  // Clean up the URL object
  setTimeout(() => URL.revokeObjectURL(url), 100);
}

/** Parsed shape of a v3.0 export blob (user data + optional settings). */
interface ImportV3Blob {
  userData: {
    forms?: unknown;
    items?: unknown;
    resources?: unknown;
    equipments?: unknown;
  };
  settings?: Partial<AppSettings>;
}

function inventoryRow(key: string, quantity: unknown): ItemsInventoryRecord {
  const Id = Number(key);
  if (
    !Number.isSafeInteger(Id) ||
    Id <= 0 ||
    String(Id) !== key ||
    typeof quantity !== 'number' ||
    !Number.isSafeInteger(quantity) ||
    quantity < 0
  ) {
    throw new Error('Invalid inventory row.');
  }
  return { Id, QuantityOwned: quantity };
}

// Do not report a successful backup before Clear Data if restore would reject its contents.
function exportInventory(rows: ItemsInventoryRecord[]) {
  return Object.fromEntries(
    rows.map((row) => {
      const { Id, QuantityOwned } = inventoryRow(String(row.Id), row.QuantityOwned);
      return [Id, QuantityOwned];
    }),
  );
}

function decodeInventory(source: unknown): ItemsInventoryRecord[] | undefined {
  if (source === undefined) return undefined;
  if (!source || typeof source !== 'object' || Array.isArray(source)) {
    throw new Error('Invalid inventory in Eridu Ops backup.');
  }
  return Object.entries(source).map(([key, quantity]) => inventoryRow(key, quantity));
}

/** Imports the v3.0 user-data-only format (parsed export blob). */
async function importV3Format(importData: ImportV3Blob): Promise<void> {
  const { userData, settings } = importData;

  if (
    !userData ||
    typeof userData !== 'object' ||
    Array.isArray(userData) ||
    userData.forms === null
  ) {
    throw new Error('Invalid user data in Eridu Ops backup.');
  }
  // Legacy files may omit sections. Only an explicitly empty section clears its data.
  const forms = userData.forms === undefined ? undefined : decodeSavedStudentForms(userData.forms);
  const items = decodeInventory(userData.items === undefined ? userData.resources : userData.items);
  const equipment = decodeInventory(userData.equipments);
  if (!forms && !items && !equipment) throw new Error('No user data in Eridu Ops backup.');

  await db.transaction(
    'rw',
    [db.forms, db.items_inventory, db.equipment_inventory, db.plan_history],
    async () => {
      if (forms) {
        await db.forms.clear();
        if (forms.length) await db.forms.bulkPut(forms);
        await db.plan_history.clear();
      }
      if (items) {
        await db.items_inventory.clear();
        if (items.length) await db.items_inventory.bulkPut(items);
      }
      if (equipment) {
        await db.equipment_inventory.clear();
        if (equipment.length) await db.equipment_inventory.bulkPut(equipment);
      }
    },
  );

  // Merge settings with existing ones to preserve new/default keys (localStorage, outside transaction)
  if (settings) {
    saveSettings({
      ...getSettings(),
      ...settings,
    });
  }
}

/** Imports the third-party justin163 planner format from raw JSON text. */
export async function importFromOtherSite(importText: string): Promise<boolean> {
  try {
    const importData = JSON.parse(importText) as OtherSiteImport;

    if (!importData.characters || !Array.isArray(importData.characters)) {
      throw new Error('Invalid import data format: missing characters array');
    }

    const students = arrayToRecord(await db.students.toArray());

    const formDataArray: FormRecord[] = [];

    importData.characters.forEach((char) => {
      if (!char.id) return;
      const studentId = parseInt(String(char.id), 10);
      // Reject IDs not present in the SchaleDB cache: prevents phantom form records
      // from a crafted import that would poison every later iteration over `forms`.
      if (!studentId || !students[studentId]) return;

      const studentData = students[studentId];
      const equipmentTypes = (studentData?.Equipment ?? []) as EquipmentType[];
      const starData = studentData?.StarGrade ?? 1;
      const equipmentLevels: EquipmentLevels = {};
      const importedGearValues = [
        { current: gearTier(char.current.gear1), target: gearTier(char.target.gear1) },
        { current: gearTier(char.current.gear2), target: gearTier(char.target.gear2) },
        { current: gearTier(char.current.gear3), target: gearTier(char.target.gear3) },
      ];
      equipmentTypes.forEach((type, idx) => {
        const imported = importedGearValues[idx];
        if (!imported) return;
        equipmentLevels[type] = imported;
      });

      const formData = {
        studentId,
        // justin163 has no ownership field: every student in `characters[]` is one
        // the user added to their planner, i.e. one they own. `enabled` is only a
        // "count this toward farming targets" toggle, NOT ownership, so a disabled
        // student is still owned. Mark them all recruited; users prune any non-owned
        // planning targets via the Bulk Modify tool.
        isOwned: true,
        bondDetailData: {
          currentBond: parseIntOr(char.current.bond, 1),
        },
        boxFormData: {},
        characterLevels: {
          current: parseIntOr(char.current.level, 1),
          target: parseIntOr(char.target.level, 1),
        },
        equipmentLevels,
        // exclusiveGearLevel = bond gear (unlocked at bond 15)
        exclusiveGearLevel: {
          current: parseIntOr(char.current.bond_gear, 0),
          target: parseIntOr(char.target.bond_gear, 0),
        },
        giftFormData: {},
        // gradeLevels = star grade + UE additions (e.g. ★5 + UE3 -> 8)
        gradeLevels: {
          current: parseIntOr(char.current.star, starData) + parseIntOr(char.current.ue, 0),
          target: parseIntOr(char.target.star, starData) + parseIntOr(char.target.ue, 0),
        },
        // book_atk -> attack, book_hp -> maxhp, book_heal -> healpower
        potentialLevels: {
          attack: {
            current: parseIntOr(char.current.book_atk, 0),
            target: parseIntOr(char.target.book_atk, 0),
          },
          maxhp: {
            current: parseIntOr(char.current.book_hp, 0),
            target: parseIntOr(char.target.book_hp, 0),
          },
          healpower: {
            current: parseIntOr(char.current.book_heal, 0),
            target: parseIntOr(char.target.book_heal, 0),
          },
        },
        skillLevels: {
          Ex: { current: parseIntOr(char.current.ex, 1), target: parseIntOr(char.target.ex, 1) },
          Public: {
            current: parseIntOr(char.current.basic, 1),
            target: parseIntOr(char.target.basic, 1),
          },
          Passive: {
            current: parseIntOr(char.current.passive, 1),
            target: parseIntOr(char.target.passive, 1),
          },
          ExtraPassive: {
            current: parseIntOr(char.current.sub, 1),
            target: parseIntOr(char.target.sub, 1),
          },
        },
        gradeInfos: {
          owned: parseIntOr(char.eleph?.owned, 0),
          price: parseIntOr(char.eleph?.cost, 1),
          purchasable: parseIntOr(char.eleph?.purchasable, 20),
        },
      };

      formDataArray.push(formData);
    });

    // Import numeric-ID materials into items_inventory (skip string-keyed entries
    // like 'T6_Hat', 'Xp', etc. which use justin163's own naming scheme)
    const itemInventoryRows = Object.entries(importData.owned_materials ?? {})
      .filter(([key]) => /^\d+$/.test(key))
      .map(([key, qty]) =>
        inventoryRow(key, typeof qty === 'string' && /^\d+$/.test(qty) ? Number(qty) : qty),
      );

    if (!formDataArray.length && !itemInventoryRows.length) return false;
    await db.transaction('rw', [db.forms, db.items_inventory, db.plan_history], async () => {
      if (formDataArray.length) {
        const existing = await db.forms.bulkGet(formDataArray.map((form) => form.studentId));
        const merged = formDataArray.map((form, index) => {
          const { id: _id, ...previous } = (existing[index] ?? {}) as FormRecord & { id?: number };
          return { ...previous, ...form };
        });
        await db.forms.bulkPut(merged);
        await db.plan_history.clear();
      }
      if (itemInventoryRows.length) await db.items_inventory.bulkPut(itemInventoryRows);
    });

    return true;
  } catch (error) {
    console.error('Error importing data from other site:', error);
    return false;
  }
}

/** Imports data from a user-selected JSON file into IndexedDB. */
export function importLocalStorageData(file: File): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();

    reader.onload = async (e) => {
      try {
        const fileContent = e.target?.result as string;
        const importData = JSON.parse(fileContent);

        if (typeof importData !== 'object' || importData === null) {
          reject(new Error('Invalid import data format'));
          return;
        }

        // PRIORITY 1: Check for native v3.0 format first so a file that
        // somehow contains both keys uses the canonical format.
        if (importData.version === '3.0' && importData.userData) {
          await importV3Format(importData);
          resolve(true);
          return;
        }

        // PRIORITY 2: Check for SchaleDB / other-site format
        if (importData.characters && Array.isArray(importData.characters)) {
          const success = await importFromOtherSite(fileContent);
          resolve(success);
          return;
        }

        reject(new Error('Unrecognized import format. Please use a valid export file.'));
      } catch (error) {
        console.error('Error importing data:', error);
        reject(error);
      }
    };

    reader.onerror = (error) => {
      console.error('Error reading file:', error);
      reject(error);
    };

    reader.readAsText(file);
  });
}
