import type { Table } from 'dexie';
import type { UpgradeConsumptionPlan } from '@/composables/useApplyUpgrade';
import { ELIGMAS_ID } from '@/types/upgrade';
import { db, type FormRecord, type ItemsInventoryRecord } from '../db/database';
import { publishInventoryQuantities } from '../stores/resourceCacheStore';
import { calculateGradeUpgrade } from '../utils/gearMaterialUtils';
import { isSameValue, recordPlanHistoryEvent } from './planHistoryService';

export type UpgradeProgressPatch = Pick<
  FormRecord,
  | 'characterLevels'
  | 'skillLevels'
  | 'potentialLevels'
  | 'equipmentLevels'
  | 'gradeLevels'
  | 'exclusiveGearLevel'
>;

async function prepareDeductions(
  table: Table<ItemsInventoryRecord, number>,
  deductions: Record<number, number>,
): Promise<ItemsInventoryRecord[] | null> {
  const entries = Object.entries(deductions);
  if (entries.length === 0) return [];
  const ids = entries.map(([id]) => Number(id));
  const stocks = await table.bulkGet(ids);
  const rows: ItemsInventoryRecord[] = [];
  for (const [index, [, quantity]] of entries.entries()) {
    const owned = stocks[index]?.QuantityOwned ?? 0;
    if (!Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(owned) || quantity > owned)
      return null;
    rows.push({ Id: ids[index], QuantityOwned: owned - quantity });
  }
  return rows;
}

/** Applies the reviewed progress and exact consumption, or reports that the review is stale. */
export async function applyStudentUpgrade(
  expected: FormRecord,
  progress: UpgradeProgressPatch,
  deductions: UpgradeConsumptionPlan['deductions'],
): Promise<FormRecord | null> {
  const studentId = expected.studentId;
  const applied = await db.transaction(
    'rw',
    [db.forms, db.items_inventory, db.equipment_inventory],
    async () => {
      const before = await db.forms.get(studentId);
      if (!before || before.isOwned === false || !isSameValue(before, expected)) return null;

      const [items, equipment] = await Promise.all([
        prepareDeductions(db.items_inventory, deductions.items),
        prepareDeductions(db.equipment_inventory, deductions.equipment),
      ]);
      if (!items || !equipment) return null;

      const after = { ...before, ...progress };
      const currentGrade = before.gradeLevels?.current ?? 1;
      const appliedGrade = progress.gradeLevels?.current;
      if (appliedGrade !== undefined && appliedGrade > currentGrade) {
        const { eligmas, gradeInfos } = calculateGradeUpgrade(
          currentGrade,
          appliedGrade,
          before.gradeInfos ?? {},
        );
        if (eligmas !== (deductions.items[ELIGMAS_ID] ?? 0)) return null;
        after.gradeInfos = gradeInfos;
      }
      await db.forms.put(after);
      if (items.length) await db.items_inventory.bulkPut(items);
      if (equipment.length) await db.equipment_inventory.bulkPut(equipment);
      return { before, after, items, equipment };
    },
  );
  if (!applied) return null;

  publishInventoryQuantities('items', applied.items);
  publishInventoryQuantities('equipment', applied.equipment);
  await recordPlanHistoryEvent('students', [
    { studentId, before: applied.before, after: applied.after },
  ]);
  return applied.after;
}
