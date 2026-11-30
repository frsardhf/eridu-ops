import { getExclusiveWeaponMaxLevel } from '@/lib/constants/gameConstants';
import { FormRecord, db } from '@/lib/db/database';
import {
  getRecordedExclusiveWeaponLevel,
  normalizeStudentForm,
} from '@/lib/db/normalizeStudentForm';
import { buildDefaultFormData } from '@/lib/services/studentFormService';
import { StudentProps } from '@/types/student';
import { getEquipmentSlotUnlockLevel } from '@/types/gear';
import { DEFAULT_SKILL_LEVELS, DEFAULT_POTENTIAL_LEVELS } from '@/types/upgrade';
import { DEFAULT_BOND_DETAIL } from '@/types/gift';
import { recordPlanHistoryEvent } from './planHistoryService';

export type AvailabilityFilter = 'fest' | 'unique' | 'regular' | 'event';

export interface BulkFormPatch {
  bondLevel: number | null;
  characterLevel: number | null;
  characterLevelTarget: number | null;
  skillEx: number | null;
  skillExTarget: number | null;
  skillPublic: number | null;
  skillPublicTarget: number | null;
  skillPassive: number | null;
  skillPassiveTarget: number | null;
  skillExtraPassive: number | null;
  skillExtraPassiveTarget: number | null;
  equipmentTierSlot1: number | null;
  equipmentTargetSlot1: number | null;
  equipmentTierSlot2: number | null;
  equipmentTargetSlot2: number | null;
  equipmentTierSlot3: number | null;
  equipmentTargetSlot3: number | null;
  gradeLevel: number | null;
  exclusiveWeaponLevel: number | null;
  potentialLevel: number | null;
}

const BULK_WRITE_CHUNK_SIZE = 200;

function hasAnyQuantity(data?: Record<string, number>): boolean {
  if (!data) return false;
  return Object.values(data).some((value) => Number(value) > 0);
}

function isDifferentPair(
  value: { current?: number; target?: number } | undefined,
  expectedCurrent: number,
  expectedTarget: number,
): boolean {
  const current = value?.current ?? expectedCurrent;
  const target = value?.target ?? expectedTarget;
  return current !== expectedCurrent || target !== expectedTarget;
}

export function classifyStudentAvailability(student: StudentProps): AvailabilityFilter {
  const flags = Array.isArray(student.IsLimited) ? student.IsLimited : [];
  const value = Number(flags[0] ?? 0);

  switch (value) {
    case 3:
      return 'fest';
    case 1:
      return 'unique';
    case 2:
      return 'event';
    case 0:
    default:
      return 'regular';
  }
}

function isNonDefaultPersistedForm(student: StudentProps, form: FormRecord | undefined): boolean {
  if (!form) return false;

  const starGrade = student.StarGrade ?? 1;

  const bondDetail = { ...DEFAULT_BOND_DETAIL, ...form.bondDetailData };
  if (
    bondDetail.currentBond !== DEFAULT_BOND_DETAIL.currentBond ||
    bondDetail.currentBondExp !== DEFAULT_BOND_DETAIL.currentBondExp ||
    bondDetail.targetBond !== DEFAULT_BOND_DETAIL.targetBond ||
    bondDetail.targetBondExp !== DEFAULT_BOND_DETAIL.targetBondExp
  ) {
    return true;
  }

  if (isDifferentPair(form.characterLevels, 1, 1)) {
    return true;
  }

  if (
    isDifferentPair(
      form.skillLevels?.Ex,
      DEFAULT_SKILL_LEVELS.Ex.current,
      DEFAULT_SKILL_LEVELS.Ex.target,
    )
  )
    return true;
  if (
    isDifferentPair(
      form.skillLevels?.Public,
      DEFAULT_SKILL_LEVELS.Public.current,
      DEFAULT_SKILL_LEVELS.Public.target,
    )
  )
    return true;
  if (
    isDifferentPair(
      form.skillLevels?.Passive,
      DEFAULT_SKILL_LEVELS.Passive.current,
      DEFAULT_SKILL_LEVELS.Passive.target,
    )
  )
    return true;
  if (
    isDifferentPair(
      form.skillLevels?.ExtraPassive,
      DEFAULT_SKILL_LEVELS.ExtraPassive.current,
      DEFAULT_SKILL_LEVELS.ExtraPassive.target,
    )
  )
    return true;

  if (
    isDifferentPair(
      form.potentialLevels?.attack,
      DEFAULT_POTENTIAL_LEVELS.attack.current,
      DEFAULT_POTENTIAL_LEVELS.attack.target,
    )
  )
    return true;
  if (
    isDifferentPair(
      form.potentialLevels?.maxhp,
      DEFAULT_POTENTIAL_LEVELS.maxhp.current,
      DEFAULT_POTENTIAL_LEVELS.maxhp.target,
    )
  )
    return true;
  if (
    isDifferentPair(
      form.potentialLevels?.healpower,
      DEFAULT_POTENTIAL_LEVELS.healpower.current,
      DEFAULT_POTENTIAL_LEVELS.healpower.target,
    )
  )
    return true;

  if (isDifferentPair(form.gradeLevels, starGrade, starGrade)) {
    return true;
  }

  if (getRecordedExclusiveWeaponLevel(form) !== undefined) {
    return true;
  }

  const gradeInfo = form.gradeInfos;
  if (
    (gradeInfo?.owned ?? 0) !== 0 ||
    (gradeInfo?.price ?? 1) !== 1 ||
    (gradeInfo?.purchasable ?? 20) !== 20
  ) {
    return true;
  }

  const equipmentLevels = form.equipmentLevels ?? {};
  for (const level of Object.values(equipmentLevels)) {
    if (isDifferentPair(level, 1, 1)) {
      return true;
    }
  }

  if (
    hasAnyQuantity(form.giftFormData) ||
    hasAnyQuantity(form.boxFormData) ||
    hasAnyQuantity(form.nonFavorGiftsMap)
  ) {
    return true;
  }

  const otherExp = form.otherExpData;
  if (
    (otherExp?.bonusExp ?? 0) > 0 ||
    !!otherExp?.cafeStartDateIso ||
    !!otherExp?.cafeTargetDateIso
  ) {
    return true;
  }

  const exclusiveGear = form.exclusiveGearLevel;
  if ((exclusiveGear?.current ?? 0) > 0 || (exclusiveGear?.target ?? 0) > 0) {
    return true;
  }

  return false;
}

export async function getBulkFilterData(
  students: StudentProps[],
): Promise<{ nonDefaultIds: Set<number>; formData: Record<number, FormRecord> }> {
  const studentMap = new Map<number, StudentProps>(students.map((s) => [s.Id, s]));
  const forms = await db.forms.toArray();
  const nonDefaultIds = new Set<number>();
  const formData: Record<number, FormRecord> = {};

  forms.forEach((storedForm) => {
    const form = normalizeStudentForm(storedForm);
    formData[form.studentId] = form;
    const student = studentMap.get(form.studentId);
    if (student && isNonDefaultPersistedForm(student, form)) {
      nonDefaultIds.add(form.studentId);
    }
  });

  return { nonDefaultIds, formData };
}

function applyPatchToForm(
  student: StudentProps,
  base: FormRecord,
  patch: BulkFormPatch,
): FormRecord {
  const next: FormRecord = {
    ...base,
    studentId: student.Id,
    bondDetailData: base.bondDetailData ? { ...base.bondDetailData } : undefined,
    characterLevels: base.characterLevels ? { ...base.characterLevels } : undefined,
    skillLevels: base.skillLevels
      ? {
          Ex: { ...base.skillLevels.Ex },
          Public: { ...base.skillLevels.Public },
          Passive: { ...base.skillLevels.Passive },
          ExtraPassive: { ...base.skillLevels.ExtraPassive },
        }
      : undefined,
    potentialLevels: base.potentialLevels
      ? {
          attack: { ...base.potentialLevels.attack },
          maxhp: { ...base.potentialLevels.maxhp },
          healpower: { ...base.potentialLevels.healpower },
        }
      : undefined,
    equipmentLevels: base.equipmentLevels
      ? Object.fromEntries(
          Object.entries(base.equipmentLevels).map(([type, level]) => [type, { ...level }]),
        )
      : undefined,
    gradeLevels: base.gradeLevels ? { ...base.gradeLevels } : undefined,
  };

  if (patch.bondLevel !== null) {
    next.bondDetailData = {
      ...DEFAULT_BOND_DETAIL,
      ...next.bondDetailData,
      currentBond: patch.bondLevel,
      currentBondExp: 0,
      targetBond:
        next.bondDetailData?.targetBond != null && next.bondDetailData.targetBond >= patch.bondLevel
          ? next.bondDetailData.targetBond
          : null,
    };
  }

  if (patch.characterLevel !== null) {
    const target = patch.characterLevelTarget ?? patch.characterLevel;
    next.characterLevels = { current: patch.characterLevel, target };
  }

  const skillLevels = next.skillLevels ?? {
    Ex: { ...DEFAULT_SKILL_LEVELS.Ex },
    Public: { ...DEFAULT_SKILL_LEVELS.Public },
    Passive: { ...DEFAULT_SKILL_LEVELS.Passive },
    ExtraPassive: { ...DEFAULT_SKILL_LEVELS.ExtraPassive },
  };

  if (patch.skillEx !== null) {
    const target = patch.skillExTarget ?? patch.skillEx;
    skillLevels.Ex = { current: patch.skillEx, target };
  }
  if (patch.skillPublic !== null) {
    const target = patch.skillPublicTarget ?? patch.skillPublic;
    skillLevels.Public = { current: patch.skillPublic, target };
  }
  if (patch.skillPassive !== null) {
    const target = patch.skillPassiveTarget ?? patch.skillPassive;
    skillLevels.Passive = { current: patch.skillPassive, target };
  }
  if (patch.skillExtraPassive !== null) {
    const target = patch.skillExtraPassiveTarget ?? patch.skillExtraPassive;
    skillLevels.ExtraPassive = { current: patch.skillExtraPassive, target };
  }
  next.skillLevels = skillLevels;

  if (patch.potentialLevel !== null) {
    next.potentialLevels = {
      attack: { current: patch.potentialLevel, target: patch.potentialLevel },
      maxhp: { current: patch.potentialLevel, target: patch.potentialLevel },
      healpower: { current: patch.potentialLevel, target: patch.potentialLevel },
    };
  }

  // Equipment: per-slot using student.Equipment array indices
  const equipmentTypes = Array.isArray(student.Equipment) ? student.Equipment : [];
  const slotPatches = [
    { current: patch.equipmentTierSlot1, target: patch.equipmentTargetSlot1 },
    { current: patch.equipmentTierSlot2, target: patch.equipmentTargetSlot2 },
    { current: patch.equipmentTierSlot3, target: patch.equipmentTargetSlot3 },
  ];
  const equipmentLevels = next.equipmentLevels ?? {};
  slotPatches.forEach((slot, index) => {
    const type = equipmentTypes[index];
    if (!type || (slot.current === null && slot.target === null)) return;
    const previous = equipmentLevels[type];
    const locked = (next.characterLevels?.current ?? 1) < getEquipmentSlotUnlockLevel(index);
    const previousCurrent = previous?.current ?? 1;
    const requestedCurrent = locked && (slot.current ?? 0) > previousCurrent ? null : slot.current;
    if (requestedCurrent === null && slot.target === null) return;
    const current = requestedCurrent ?? previousCurrent;
    const target = Math.max(
      current,
      slot.target ?? requestedCurrent ?? previous?.target ?? current,
    );
    equipmentLevels[type] = { current, target };
  });
  next.equipmentLevels = equipmentLevels;

  if (patch.gradeLevel !== null) {
    next.gradeLevels = {
      current: patch.gradeLevel,
      target: patch.gradeLevel,
    };
  }

  const weaponMaxLevel = getExclusiveWeaponMaxLevel(
    next.gradeLevels?.current ?? student.StarGrade ?? 1,
  );
  const requestedWeaponLevel = patch.exclusiveWeaponLevel;
  if (
    requestedWeaponLevel != null &&
    Number.isInteger(requestedWeaponLevel) &&
    requestedWeaponLevel >= 1 &&
    requestedWeaponLevel <= weaponMaxLevel
  ) {
    next.exclusiveWeaponLevels = { current: requestedWeaponLevel };
  } else if (
    patch.gradeLevel !== null &&
    (next.exclusiveWeaponLevels?.current ?? 0) > weaponMaxLevel
  ) {
    delete next.exclusiveWeaponLevels;
  }

  return next;
}

/**
 * Applies per-student bond updates. Each student gets a different bond value.
 * Reads existing FormRecord, merges only currentBond, batch-writes to IndexedDB.
 */
export async function applyBondUpdates(
  updates: Array<{ studentId: number; bond: number }>,
): Promise<Record<number, FormRecord>> {
  if (updates.length === 0) return {};

  const ids = updates.map((u) => u.studentId);
  const existingForms = await db.forms.bulkGet(ids);

  const updatedRows: FormRecord[] = [];
  const updatedMap: Record<number, FormRecord> = {};

  updates.forEach(({ studentId, bond }, index) => {
    const existing = existingForms[index] ?? { studentId };
    const merged: FormRecord = {
      ...existing,
      studentId,
      bondDetailData: {
        ...DEFAULT_BOND_DETAIL,
        ...existing.bondDetailData,
        currentBond: bond,
        currentBondExp: 0,
        targetBond:
          existing.bondDetailData?.targetBond != null && existing.bondDetailData.targetBond >= bond
            ? existing.bondDetailData.targetBond
            : null,
      },
    };
    updatedRows.push(merged);
    updatedMap[studentId] = merged;
  });

  await db.forms.bulkPut(updatedRows);
  await recordPlanHistoryEvent(
    'bulk',
    updatedRows.map((after, index) => ({
      studentId: after.studentId,
      before: existingForms[index] ?? { studentId: after.studentId },
      after,
    })),
  );

  return updatedMap;
}

export async function applyBulkStudentFormPatch(
  students: StudentProps[],
  selectedIds: number[],
  patch: BulkFormPatch,
): Promise<Record<number, FormRecord>> {
  const uniqueIds = Array.from(new Set(selectedIds));
  if (uniqueIds.length === 0) return {};

  const studentsById = new Map<number, StudentProps>(
    students.map((student) => [student.Id, student]),
  );
  const existingFormsById = new Map<number, FormRecord>();
  const updatedMap: Record<number, FormRecord> = {};

  await db.transaction('rw', db.forms, async () => {
    const existingForms = await db.forms.bulkGet(uniqueIds);
    const updatedRows: FormRecord[] = [];
    uniqueIds.forEach((studentId, index) => {
      const student = studentsById.get(studentId);
      if (!student) return;

      const existing = existingForms[index];
      const base = normalizeStudentForm(existing ?? buildDefaultFormData(student));
      if (existing) existingFormsById.set(studentId, base);
      const next = applyPatchToForm(student, base, patch);
      updatedRows.push(next);
      updatedMap[studentId] = next;
    });

    for (let i = 0; i < updatedRows.length; i += BULK_WRITE_CHUNK_SIZE) {
      await db.forms.bulkPut(updatedRows.slice(i, i + BULK_WRITE_CHUNK_SIZE));
    }
  });

  const updatedRows = Object.values(updatedMap);
  await recordPlanHistoryEvent(
    'bulk',
    updatedRows.map((after) => ({
      studentId: after.studentId,
      before: existingFormsById.get(after.studentId) ?? { studentId: after.studentId },
      after,
    })),
  );

  return updatedMap;
}

/**
 * Bulk-set the `isOwned` flag for a list of students in one transaction.
 * Returns the updated FormRecord map (suitable for `batchSetStudentData`).
 */
export async function bulkSetStudentOwnership(
  ids: number[],
  owned: boolean,
  currentForms: Record<number, FormRecord>,
): Promise<Record<number, FormRecord>> {
  if (ids.length === 0) return {};

  const existingForms = await db.forms.bulkGet(ids);
  const updates: Record<number, FormRecord> = {};
  const updatedRows = ids.map((studentId, index) => {
    const current = existingForms[index] ?? currentForms[studentId] ?? { studentId };
    const next = { ...current, studentId, isOwned: owned };
    updates[studentId] = next;
    return next;
  });

  await db.forms.bulkPut(updatedRows);
  await recordPlanHistoryEvent(
    'bulk',
    updatedRows.map((after, index) => ({
      studentId: after.studentId,
      before: existingForms[index] ?? { studentId: after.studentId },
      after,
    })),
  );

  return updates;
}
