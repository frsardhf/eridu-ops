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

describe('bulk progression pairs', () => {
  beforeEach(() => {
    const form = buildDefaultFormData(student);
    form.characterLevels = { current: 20, target: 25 };
    form.skillLevels.Ex = { current: 2, target: 4 };
    form.skillLevels.ExtraPassive = { current: 4, target: 6 };
    form.equipmentLevels.Hat = { current: 1, target: 4 };
    storage.forms = [form];
  });

  it('applies target-only updates while keeping saved character and skill levels', async () => {
    const result = await applyBulkStudentFormPatch([student], [student.Id], {
      ...emptyPatch,
      characterLevelTarget: 40,
      skillExTarget: 5,
      skillExtraPassiveTarget: 7,
      equipmentTargetSlot1: 6,
    });
    expect(result[student.Id].characterLevels).toEqual({ current: 20, target: 40 });
    expect(result[student.Id].skillLevels?.Ex).toEqual({ current: 2, target: 5 });
    expect(result[student.Id].skillLevels?.ExtraPassive).toEqual({ current: 4, target: 7 });
    expect(result[student.Id].equipmentLevels?.Hat).toEqual({ current: 1, target: 6 });
  });

  it('floors an explicit target at the current value without reducing current', async () => {
    const result = await applyBulkStudentFormPatch([student], [student.Id], {
      ...emptyPatch,
      characterLevelTarget: 15,
      skillEx: 3,
      skillExTarget: 1,
    });
    expect(result[student.Id].characterLevels).toEqual({ current: 20, target: 20 });
    expect(result[student.Id].skillLevels?.Ex).toEqual({ current: 3, target: 3 });
  });

  it('keeps blank separate targets, including when the current equipment tier is explicitly zero', async () => {
    const result = await applyBulkStudentFormPatch([student], [student.Id], {
      ...emptyPatch,
      characterLevel: 22,
      skillEx: 3,
      equipmentTierSlot1: 0,
    });
    expect(result[student.Id].characterLevels).toEqual({ current: 22, target: 25 });
    expect(result[student.Id].skillLevels?.Ex).toEqual({ current: 3, target: 4 });
    expect(result[student.Id].equipmentLevels?.Hat).toEqual({ current: 0, target: 4 });
  });

  it('updates both values together with separate targets off and leaves locked equipment alone', async () => {
    const result = await applyBulkStudentFormPatch([student], [student.Id], {
      ...emptyPatch,
      characterLevel: 1,
      characterLevelTarget: undefined,
      skillEx: 3,
      skillExTarget: undefined,
      equipmentTierSlot1: 0,
      equipmentTargetSlot1: undefined,
      equipmentTierSlot2: 3,
      equipmentTargetSlot2: undefined,
    });
    expect(result[student.Id].characterLevels).toEqual({ current: 1, target: 1 });
    expect(result[student.Id].skillLevels?.Ex).toEqual({ current: 3, target: 3 });
    expect(result[student.Id].equipmentLevels?.Hat).toEqual({ current: 0, target: 0 });
    expect(result[student.Id].equipmentLevels?.Hairpin).toEqual({ current: 1, target: 1 });
  });
});

describe('bulk current exclusive weapon level', () => {
  it('leaves a student untouched if the only edit is below their starting grade', async () => {
    const result = await applyBulkStudentFormPatch([student], [student.Id], {
      ...emptyPatch,
      gradeLevel: 1,
    });
    expect(result).toEqual({});
    expect(storage.bulkPut).not.toHaveBeenCalled();
  });

  it('skips grades below starting rarity and applies other valid edits in a mixed selection', async () => {
    const oneStar = { ...student, Id: 2, StarGrade: 1 };
    storage.forms = [
      {
        studentId: 1,
        gradeLevels: { current: 7, target: 9 },
        exclusiveWeaponLevels: { current: 40 },
      },
    ];
    const result = await applyBulkStudentFormPatch([student, oneStar], [1, 2], {
      ...emptyPatch,
      gradeLevel: 2,
      bondLevel: 10,
    });
    expect(result[1].gradeLevels).toEqual({ current: 7, target: 9 });
    expect(result[1].exclusiveWeaponLevels?.current).toBe(40);
    expect(result[1].bondDetailData?.currentBond).toBe(10);
    expect(result[2].gradeLevels).toEqual({ current: 2, target: 2 });
  });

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
