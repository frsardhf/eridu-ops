import { db, type FormRecord } from '../db/database';
import { isSecondaryStudent } from '../constants/linkedStudents';

export interface LocalDataScope {
  studentPlanner: boolean;
  inventory: boolean;
}

/** Clears the selected browser-local user data; callers reload caches after success. */
export async function clearLocalData(scope: LocalDataScope): Promise<void> {
  if (!scope.studentPlanner && !scope.inventory) return;

  const tables = [
    ...(scope.studentPlanner ? [db.students, db.forms, db.plan_history] : []),
    ...(scope.inventory ? [db.items_inventory, db.equipment_inventory] : []),
  ];

  await db.transaction('rw', tables, async () => {
    if (scope.studentPlanner) {
      // Include the catalog read in the transaction: a concurrent catalog refresh
      // must not introduce a student whose explicit unowned flag gets erased.
      const studentIds = await db.students.toCollection().primaryKeys();
      const unownedForms: FormRecord[] = studentIds
        .filter((studentId) => !isSecondaryStudent(studentId))
        .map((studentId) => ({ studentId, isOwned: false }));
      await db.forms.clear();
      await db.plan_history.clear();
      if (unownedForms.length > 0) await db.forms.bulkPut(unownedForms);
    }

    if (scope.inventory) {
      await db.items_inventory.clear();
      await db.equipment_inventory.clear();
    }
  });
}
