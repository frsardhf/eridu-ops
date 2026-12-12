// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, ref, type App } from 'vue';
import type { StudentProps } from '@/types/student';
import type { FormRecord } from '@/lib/db/database';
import {
  getAllItemsFromCache,
  updateEquipmentInCache,
  updateItemInCache,
} from '@/lib/stores/resourceCacheStore';
import { studentDataStore } from '@/lib/stores/studentStore';
import { getAllGearsData, updateGearsData } from '@/lib/stores/gearsStore';
import { SELECTOR_BOX_ID, SR_GIFT_MATERIAL_ID, type CachedResource } from '@/types/resource';
import { useStudentForm } from '../useStudentForm';
import { buildDefaultFormData } from '@/lib/services/studentFormService';
import { DEFAULT_SKILL_LEVELS, DEFAULT_POTENTIAL_LEVELS } from '@/types/upgrade';

const storage = vi.hoisted(() => ({
  get: vi.fn<(id: number) => Promise<FormRecord | undefined>>(),
}));
vi.mock('@/lib/db/database', () => ({ db: { forms: { get: storage.get } } }));
vi.mock('../useStudentData', () => ({ useStudentData: () => ({}) }));

function student(
  id: number,
  starGrade: number,
  equipment: StudentProps['Equipment'],
): StudentProps {
  return {
    Id: id,
    Name: `Student ${id}`,
    DefaultOrder: id,
    WeaponImg: '',
    ElephIcon: '',
    StarGrade: starGrade,
    Equipment: equipment,
    Gifts: [],
    Boxes: [],
    Gear: {
      Released: [],
      StatType: [],
      StatValue: [],
      TierUpMaterial: [],
      TierUpMaterialAmount: [],
      Name: '',
      Desc: '',
      Icon: '',
    },
    FavorItemUniqueTags: [],
    FavorItemTags: [],
    PotentialMaterial: 0,
    SkillExMaterial: [],
    SkillMaterial: [],
    SkillExMaterialAmount: [],
    SkillMaterialAmount: [],
    School: 'Abydos',
    CollectionBG: '',
    Club: '',
    SquadType: 'Main',
    TacticRole: '',
    BulletType: '',
    ArmorType: '',
    IsLimited: [0],
    Skills: {},
  };
}

const firstStudent = student(1, 3, ['Hat', 'Hairpin', 'Watch']);
const secondStudent = student(2, 1, ['Shoes', 'Bag', 'Charm']);
let app: App | undefined;

function mountForm() {
  const selected = ref(firstStudent);
  let form!: ReturnType<typeof useStudentForm>;
  app = createApp({
    setup() {
      form = useStudentForm(selected);
      return () => h('div');
    },
  });
  app.mount(document.createElement('div'));
  return { selected, form };
}

beforeEach(() => {
  storage.get.mockReset();
  storage.get.mockImplementation(async (id) => ({ studentId: id, isOwned: false }));
  updateEquipmentInCache(4000, {
    Id: 4000,
    Name: 'Bag tier 1',
    Category: 'Bag',
    Tier: 1,
    Rarity: 'N',
    Quality: 1,
    Icon: '',
    Tags: [],
    QuantityOwned: 0,
  });
  for (let tier = 2; tier <= 7; tier++) {
    updateEquipmentInCache(1000 + tier, {
      Id: 1000 + tier,
      Name: `Shoes tier ${tier}`,
      Category: 'Shoes',
      Tier: tier,
      Rarity: 'N',
      Quality: 1,
      Icon: '',
      Tags: [],
      QuantityOwned: 0,
      Recipe: [],
    });
  }
});

afterEach(() => {
  app?.unmount();
  app = undefined;
});

describe('student form hydration when navigating students', () => {
  it('creates independent nested defaults without adding upgrade requirements', async () => {
    const first = buildDefaultFormData(firstStudent);
    const second = buildDefaultFormData(secondStudent);
    first.skillLevels.Ex.target = 5;
    first.potentialLevels.attack.target = 10;
    expect(second.skillLevels.Ex).toEqual({ current: 1, target: 1 });
    expect(second.potentialLevels.attack).toEqual({ current: 0, target: 0 });
    expect(DEFAULT_SKILL_LEVELS.Ex).toEqual({ current: 1, target: 1 });
    expect(DEFAULT_POTENTIAL_LEVELS.attack).toEqual({ current: 0, target: 0 });
    const { form } = mountForm();
    await form.loadFromIndexedDB();
    expect(form.allMaterialsNeeded.value).toEqual([]);
    expect(form.equipmentMaterialsNeeded.value).toEqual([]);
  });

  it('isolates fallback pairs when hydrating partially populated skill and potential slices', async () => {
    storage.get.mockImplementation(async (id) =>
      id === firstStudent.Id
        ? {
            studentId: id,
            skillLevels: { Ex: { current: 2, target: 3 } } as FormRecord['skillLevels'],
            potentialLevels: { attack: { current: 1, target: 2 } } as FormRecord['potentialLevels'],
          }
        : undefined,
    );
    const { selected, form } = mountForm();
    await form.loadFromIndexedDB();
    form.handleSkillUpdate('Public', 2, 4);
    form.handlePotentialUpdate('maxhp', 2, 5);
    selected.value = secondStudent;
    await form.loadFromIndexedDB();
    expect(form.skillLevels.value.Public).toEqual({ current: 1, target: 1 });
    expect(form.potentialLevels.value.maxhp).toEqual({ current: 0, target: 0 });
    expect(DEFAULT_SKILL_LEVELS.Public).toEqual({ current: 1, target: 1 });
    expect(DEFAULT_POTENTIAL_LEVELS.maxhp).toEqual({ current: 0, target: 0 });
  });

  it('keeps current weapon level separate from grade and resets it on student navigation', async () => {
    storage.get.mockImplementation(async (id) =>
      id === firstStudent.Id
        ? {
            studentId: id,
            gradeLevels: { current: 9, target: 9 },
            scanObservation: { observedAt: '2026-11-29T00:00:00Z', weaponLevel: 60 },
          }
        : undefined,
    );
    const { selected, form } = mountForm();
    await form.loadFromIndexedDB();
    expect(form.exclusiveWeaponLevels.value.current).toBe(60);
    form.handleExclusiveWeaponLevelInput(61);
    expect(form.exclusiveWeaponLevels.value.current).toBe(60);
    form.handleExclusiveWeaponLevelInput(1);
    expect(form.exclusiveWeaponLevels.value.current).toBe(1);
    expect(form.gradeLevels.value.current).toBe(9);
    form.handleGradeUpdate(5, 9);
    expect(form.exclusiveWeaponLevels.value.current).toBeUndefined();
    form.handleExclusiveWeaponLevelInput(1);
    expect(form.exclusiveWeaponLevels.value.current).toBeUndefined();
    form.handleGradeUpdate(6, 9);
    form.handleExclusiveWeaponLevelInput(30);
    expect(form.exclusiveWeaponLevels.value.current).toBe(30);
    selected.value = secondStudent;
    await form.loadFromIndexedDB();
    expect(form.exclusiveWeaponLevels.value.current).toBeUndefined();
  });

  it('uses the active student defaults for ownership-only records', async () => {
    const { selected, form } = mountForm();
    await form.loadFromIndexedDB();
    form.handleGradeUpdate(1, 2);
    expect(form.gradeLevels.value).toEqual({ current: 3, target: 3 });

    selected.value = secondStudent;
    await form.loadFromIndexedDB();
    expect(form.gradeLevels.value).toEqual({ current: 1, target: 1 });
    expect(form.equipmentLevels.value).toEqual({
      Shoes: { current: 1, target: 1 },
      Bag: { current: 1, target: 1 },
      Charm: { current: 1, target: 1 },
    });

    form.handleEquipmentUpdate('Shoes', 1, 2);
    expect(form.equipmentLevels.value.Shoes).toEqual({ current: 1, target: 2 });
  });

  it('uses the active student defaults when no stored form exists', async () => {
    storage.get.mockResolvedValue(undefined);
    const { selected, form } = mountForm();
    await form.loadFromIndexedDB();
    selected.value = secondStudent;
    await form.loadFromIndexedDB();

    expect(form.gradeLevels.value).toEqual({ current: 1, target: 1 });
    expect(Object.keys(form.equipmentLevels.value)).toEqual(secondStudent.Equipment);
  });

  it('keeps confirmed empty gear and only equips a locked slot after its level gate', async () => {
    storage.get.mockImplementation(async (id) => ({
      studentId: id,
      characterLevels: { current: 9, target: 10 },
      equipmentLevels: { Bag: { current: 0, target: 0 } },
    }));
    const { selected, form } = mountForm();
    selected.value = secondStudent;
    await form.loadFromIndexedDB();

    form.handleEquipmentUpdate('Bag', 1, 1);
    expect(form.equipmentLevels.value.Bag).toEqual({ current: 0, target: 0 });

    form.characterLevels.value.current = 10;
    form.handleEquipmentUpdate('Bag', 1, 1);
    expect(form.equipmentLevels.value.Bag).toEqual({ current: 1, target: 1 });
    form.handleEquipmentUpdate('Bag', 0, 0);
    expect(form.equipmentLevels.value.Bag).toEqual({ current: 0, target: 0 });
  });

  it('unlocks Unique Item T1 at exactly Bond Rank 15 and T2 at exactly 20', async () => {
    const { form } = mountForm();
    await form.loadFromIndexedDB();

    form.bondDetailData.value.currentBond = 14;
    expect(form.maxUnlockableGearTier.value).toBe(0);
    form.bondDetailData.value.currentBond = 15;
    expect(form.maxUnlockableGearTier.value).toBe(1);
    form.bondDetailData.value.currentBond = 19;
    expect(form.maxUnlockableGearTier.value).toBe(1);
    form.bondDetailData.value.currentBond = 20;
    expect(form.maxUnlockableGearTier.value).toBe(2);
  });

  it('preserves equipped Unique Item tiers after bond corrects or release metadata disagrees', async () => {
    const { selected, form } = mountForm();
    await form.loadFromIndexedDB();
    selected.value = {
      ...firstStudent,
      Gear: { ...firstStudent.Gear, Released: [true, false, false] },
    };

    form.bondDetailData.value.currentBond = 20;
    expect(form.isExclusiveGearUpcoming.value).toBe(true);
    expect(form.maxUnlockableGearTier.value).toBe(0);

    form.exclusiveGearLevel.value = { current: 1, target: 2 };
    form.bondDetailData.value.currentBond = 14;
    expect(form.isExclusiveGearUpcoming.value).toBe(false);
    expect(form.maxUnlockableGearTier.value).toBe(1);
    expect(form.exclusiveGearLevel.value).toEqual({ current: 1, target: 2 });

    form.exclusiveGearLevel.value = { current: 2, target: 2 };
    expect(form.maxUnlockableGearTier.value).toBe(2);
  });

  it('preserves stored upgrades while filling missing fields for the active student', async () => {
    storage.get.mockImplementation(async (id) => ({
      studentId: id,
      characterLevels: { current: 30, target: 60 },
      gradeLevels: { current: 2, target: 4 },
      equipmentLevels: { Shoes: { current: 4, target: 7 } },
    }));
    const { selected, form } = mountForm();
    selected.value = secondStudent;
    await form.loadFromIndexedDB();

    expect(form.characterLevels.value).toEqual({ current: 30, target: 60 });
    expect(form.gradeLevels.value).toEqual({ current: 2, target: 4 });
    expect(form.equipmentLevels.value).toEqual({
      Shoes: { current: 4, target: 7 },
      Bag: { current: 1, target: 1 },
      Charm: { current: 1, target: 1 },
    });
    await nextTick();
    expect(storage.get).toHaveBeenCalledWith(secondStudent.Id);
  });
});

describe('bond gift reservations', () => {
  const namedGift = 5501;
  const convertedGift = 5502;

  function gift(id: number, quantity = 0): CachedResource {
    return {
      Id: id,
      Name: `Gift ${id}`,
      Category: 'Favor',
      Quality: 1,
      Rarity: 'SR',
      Icon: '',
      Tags: [],
      QuantityOwned: quantity,
    };
  }

  function loadLegacyPlan() {
    storage.get.mockResolvedValue({
      studentId: firstStudent.Id,
      boxFormData: {
        [SR_GIFT_MATERIAL_ID]: 5,
        [SELECTOR_BOX_ID]: 1,
        [convertedGift]: 2,
      },
      nonFavorGiftsMap: { [namedGift]: 2 },
    });
    const { selected, form } = mountForm();
    selected.value = {
      ...firstStudent,
      Boxes: [
        { gift: gift(SR_GIFT_MATERIAL_ID), exp: 20, grade: 1 },
        { gift: gift(SELECTOR_BOX_ID), exp: 100, grade: 1 },
      ],
    };
    return form;
  }

  beforeEach(() => {
    updateItemInCache(namedGift, gift(namedGift, 5));
    updateItemInCache(convertedGift, gift(convertedGift, 5));
  });

  afterEach(() => {
    delete getAllItemsFromCache()[namedGift];
    delete getAllItemsFromCache()[convertedGift];
    studentDataStore.value = {};
    delete getAllGearsData()[2];
  });

  it('retains anonymous counts and updates EXP when a legacy named gift is edited', async () => {
    const form = loadLegacyPlan();
    await form.loadFromIndexedDB();
    expect(form.boxesExp.value).toBe(200);
    expect(form.unassignedSrGifts.value).toBe(3);

    const input = document.createElement('input');
    input.value = '3';
    form.handleNonFavorGiftInput(namedGift, { target: input } as unknown as Event);

    expect(form.nonFavorGiftTotals.value.SR).toBe(6);
    expect(form.unassignedSrGifts.value).toBe(3);
    expect(form.boxesExp.value).toBe(220);
  });

  it('combines named and anonymous SR for a box and restores the reservation on undo', async () => {
    const form = loadLegacyPlan();
    await form.loadFromIndexedDB();
    form.confirmConversion(1, { [namedGift]: 1 });

    expect(form.nonFavorGiftsMap.value[namedGift]).toBe(1);
    expect(form.unassignedSrGifts.value).toBe(2);
    expect(form.nonFavorGiftTotals.value.SR).toBe(3);
    expect(form.boxFormData.value[namedGift]).toBe(1);
    expect(form.boxFormData.value[convertedGift]).toBe(2);
    expect(form.boxFormData.value[SELECTOR_BOX_ID]).toBe(2);
    expect(form.boxesExp.value).toBe(260);

    form.undoChanges();
    expect(form.nonFavorGiftTotals.value.SR).toBe(5);
    expect(form.boxFormData.value[namedGift]).toBeUndefined();
    expect(form.boxFormData.value[SELECTOR_BOX_ID]).toBe(1);
    form.redoChanges();
    expect(form.boxFormData.value[namedGift]).toBe(1);
    expect(form.boxFormData.value[SELECTOR_BOX_ID]).toBe(2);
  });

  it.each([
    ['greedy', 2],
    ['aware', 1],
  ] as const)('keeps conversion ingredients reserved with %s autofill', async (mode, expected) => {
    studentDataStore.value[2] = {
      studentId: 2,
      boxFormData: { [convertedGift]: 1 },
    };
    updateGearsData(2, [{ material: gift(convertedGift), materialQuantity: 1 }]);
    const form = loadLegacyPlan();
    await form.loadFromIndexedDB();
    form.syncGifts(mode);

    expect(form.nonFavorGiftsMap.value[convertedGift]).toBe(expected);
    expect(form.boxFormData.value[convertedGift]).toBe(2);
    expect(form.unassignedSrGifts.value).toBe(3);
  });
});
