import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FormRecord } from '@/lib/db/database';
import type { StudentProps } from '@/types/student';
import { buildDefaultFormData } from '../studentFormService';
import {
  applyBulkStudentFormPatch,
  getBulkFilterData,
  type BulkFormPatch,
} from '../bulkStudentFormService';

const storage = vi.hoisted(() => ({
  forms: [] as FormRecord[],
  bulkPut: vi.fn(),
  recordPlanHistoryEvent: vi.fn(),
}));
vi.mock('@/lib/db/database', () => ({
  db: {
    forms: {
      toArray: async () => storage.forms,
      bulkGet: async (ids: number[]) =>
        ids.map((id) => storage.forms.find((form) => form.studentId === id)),
      bulkPut: storage.bulkPut,
    },
    transaction: async (_mode: string, _table: unknown, run: () => Promise<void>) => run(),
  },
}));
vi.mock('../planHistoryService', () => ({
  recordPlanHistoryEvent: storage.recordPlanHistoryEvent,
}));
const student = { Id: 1, StarGrade: 3, Equipment: ['Hat', 'Hairpin', 'Watch'] } as StudentProps;

beforeEach(() => {
  storage.forms = [];
  vi.clearAllMocks();
});

describe('bulk form status', () => {
  it.each([
    undefined,
    { studentId: 1, isOwned: true },
    { studentId: 1, isOwned: false, planEnabled: true },
    buildDefaultFormData(student),
  ])(
    'treats missing, metadata-only, and untouched default forms as unfilled (%j)',
    async (form) => {
      storage.forms = form ? [form] : [];
      expect((await getBulkFilterData([student])).nonDefaultIds.size).toBe(0);
    },
  );

  it.each<Partial<FormRecord>>([
    { characterLevels: { current: 20, target: 20 } },
    { characterLevels: { current: 1, target: 80 } },
    { bondDetailData: { currentBond: 1, currentBondExp: 2 } },
    { exclusiveWeaponLevels: { current: 1 } },
    { giftFormData: { '1': 2 } },
    {
      otherExpData: {
        cafeTapsPerDay: 3,
        cafeStartDateIso: '',
        cafeTargetDateIso: '',
        cafeDateInclusive: false,
        bonusExp: 25,
      },
    },
    {
      otherExpData: {
        cafeTapsPerDay: 3,
        cafeStartDateIso: '',
        cafeTargetDateIso: '2027-01-01',
        cafeDateInclusive: false,
        bonusExp: 0,
      },
    },
  ])('recognizes changed progression and planning inputs as filled (%j)', async (patch) => {
    storage.forms = [{ ...buildDefaultFormData(student), ...patch }];
    expect((await getBulkFilterData([student])).nonDefaultIds.has(1)).toBe(true);
  });
});

describe('bulk current exclusive weapon level', () => {
  const emptyPatch: BulkFormPatch = {
    bondLevel: null,
    characterLevel: null,
    characterLevelTarget: null,
    skillEx: null,
    skillExTarget: null,
    skillPublic: null,
    skillPublicTarget: null,
    skillPassive: null,
    skillPassiveTarget: null,
    skillExtraPassive: null,
    skillExtraPassiveTarget: null,
    equipmentTierSlot1: null,
    equipmentTargetSlot1: null,
    equipmentTierSlot2: null,
    equipmentTargetSlot2: null,
    equipmentTierSlot3: null,
    equipmentTargetSlot3: null,
    gradeLevel: null,
    exclusiveWeaponLevel: null,
    potentialLevel: null,
  };

  it('records an explicit Lv. 1 only on students with an equipped weapon', async () => {
    const lockedStudent = { ...student, Id: 2 };
    storage.forms = [
      { studentId: student.Id, gradeLevels: { current: 6, target: 6 } },
      { studentId: lockedStudent.Id, gradeLevels: { current: 5, target: 6 } },
    ];

    const result = await applyBulkStudentFormPatch(
      [student, lockedStudent],
      [student.Id, lockedStudent.Id],
      { ...emptyPatch, exclusiveWeaponLevel: 1 },
    );

    expect(result[student.Id].exclusiveWeaponLevels).toEqual({ current: 1 });
    expect(result[lockedStudent.Id].exclusiveWeaponLevels).toBeUndefined();
  });

  it('uses the edited grade cap and clears a previously recorded level when it no longer fits', async () => {
    storage.forms = [
      {
        studentId: student.Id,
        gradeLevels: { current: 7, target: 7 },
        exclusiveWeaponLevels: { current: 40 },
      },
    ];

    const patch = { ...emptyPatch, gradeLevel: 6 };
    const rejected = await applyBulkStudentFormPatch([student], [student.Id], {
      ...patch,
      exclusiveWeaponLevel: 31,
    });
    const accepted = await applyBulkStudentFormPatch([student], [student.Id], {
      ...patch,
      exclusiveWeaponLevel: 30,
    });

    expect(rejected[student.Id].exclusiveWeaponLevels).toBeUndefined();
    expect(accepted[student.Id].exclusiveWeaponLevels).toEqual({ current: 30 });
  });

  it('promotes a legacy level while retaining it through edits that omit the weapon level', async () => {
    const observedAt = '2026-11-30T00:00:00.000Z';
    storage.forms = [
      {
        studentId: student.Id,
        gradeLevels: { current: 8, target: 8 },
        scanObservation: { observedAt, weaponLevel: 47 },
      },
    ];

    const result = await applyBulkStudentFormPatch([student], [student.Id], {
      ...emptyPatch,
      bondLevel: 2,
    });

    expect(result[student.Id].exclusiveWeaponLevels).toEqual({ current: 47 });
    expect(result[student.Id].scanObservation).toEqual({ observedAt });
    expect(storage.bulkPut).toHaveBeenCalledWith([result[student.Id]]);
  });
});
