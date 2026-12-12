// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';
import type { StudentProps } from '@/types/student';
import {
  SELECTOR_BOX_ID,
  SR_GIFT_MATERIAL_ID,
  SSR_GIFT_MATERIAL_ID,
  type CachedResource,
} from '@/types/resource';
import type { Material } from '@/types/upgrade';
import { studentDataStore } from '@/lib/stores/studentStore';
import { updateMaterialsData } from '@/lib/stores/materialsStore';
import { updateGearsData } from '@/lib/stores/gearsStore';
import {
  updateItemInCache,
  updateEquipmentInCache,
  getAllItemsFromCache,
} from '@/lib/stores/resourceCacheStore';
import { useResourceSummary } from '@/composables/useResourceSummary';
import { useMaterialCalculation } from '../useMaterialCalculation';
import { useGearCalculation } from '../useGearCalculation';
import { useGiftCalculation, getAllocatedGifts } from '../useGiftCalculation';

vi.mock('../useStudentData', () => ({
  useStudentData: () => ({
    studentData: ref({
      1: { Id: 1, Name: 'Future student' } as StudentProps,
      2: { Id: 2, Name: 'Second student' } as StudentProps,
    }),
  }),
}));

function resource(Id: number, Category = 'Material', SubCategory = 'Artifact'): CachedResource {
  return {
    Id,
    Name: `resource-${Id}`,
    Category,
    SubCategory,
    Rarity: 'SR',
    Quality: 3,
    Icon: '',
    Tags: [],
    QuantityOwned: 0,
  };
}
function need(
  item: CachedResource,
  materialQuantity: number,
  type: Material['type'] = 'materials',
): Material {
  return { material: item, materialQuantity, type };
}
const artifact = resource(101);
const gift = resource(5001, 'Favor', '');
const blueprint = { ...resource(1002, 'Hat', ''), RecipeCost: 1500 };

beforeEach(() => {
  studentDataStore.value = {
    1: {
      studentId: 1,
      isOwned: false,
      planEnabled: true,
      characterLevels: { current: 1, target: 10 },
      equipmentLevels: { Hat: { current: 1, target: 3 } },
      giftFormData: { 5001: 99 },
      nonFavorGiftsMap: { 5001: 10 },
    },
  };
  updateMaterialsData(1, [need(artifact, 10), need(resource(5), 100, 'credits')]);
  updateGearsData(2, []);
  updateGearsData(1, [
    need(artifact, 5),
    need(gift, 4),
    need(blueprint, 8, 'equipments'),
    need(resource(23), 20),
  ]);
  for (const item of [
    artifact,
    gift,
    resource(5),
    resource(23),
    resource(10, 'CharacterExpGrowth', ''),
  ]) {
    updateItemInCache(item.Id, item);
  }
  updateEquipmentInCache(blueprint.Id, blueprint);
  updateEquipmentInCache(1, resource(1, 'Exp', ''));
});

describe('shared gift inventory', () => {
  it('allocates each gift once across bond plans before gear', () => {
    updateItemInCache(gift.Id, { ...gift, QuantityOwned: 10 });
    studentDataStore.value = {
      1: { studentId: 1, giftFormData: { [gift.Id]: 6 } },
      2: { studentId: 2, giftFormData: { [gift.Id]: 6 } },
    };
    const gifts = useGiftCalculation();
    expect(gifts.getStudentsWithGifts('missing')).toMatchObject([
      { student: { Id: 1 }, totalGifts: 4 },
      { student: { Id: 2 }, totalGifts: 2 },
    ]);
    expect(gifts.getGiftsForStudent(2, 'missing')).toMatchObject([{ quantity: 2 }]);
    updateItemInCache(gift.Id, { ...gift, QuantityOwned: 16 });
    expect(gifts.getStudentsWithGifts('missing')).toEqual([]);
  });

  it('shows the same missing gear quantity in the student list and tooltip', () => {
    updateItemInCache(gift.Id, { ...gift, QuantityOwned: 5 });
    studentDataStore.value = { ...studentDataStore.value, 2: { studentId: 2 } };
    updateGearsData(2, [need(gift, 4)]);
    const gifts = useGiftCalculation();
    expect(gifts.getStudentsWithGifts('missing')).toMatchObject([
      { student: { Id: 2 }, totalGifts: 3 },
    ]);
    expect(gifts.getGiftsForStudent(1, 'missing')).toEqual([]);
    expect(gifts.getGiftsForStudent(2, 'missing')).toMatchObject([{ quantity: 3 }]);
  });
});

describe('unowned upgrade plans across inventory consumers', () => {
  it('includes items, credits, eligma, equipment, and both EXP budgets', () => {
    const materials = useMaterialCalculation();
    const gears = useGearCalculation();
    const summary = useResourceSummary(ref('missing'));

    expect(
      materials.totalMaterialsNeeded.value.find((m) => m.material.Id === 101)?.materialQuantity,
    ).toBe(15);
    expect(
      materials.totalMaterialsNeeded.value.find((m) => m.material.Id === 5)?.materialQuantity,
    ).toBe(100);
    expect(
      materials.totalMaterialsNeeded.value.find((m) => m.material.Id === 23)?.materialQuantity,
    ).toBe(20);
    expect(
      gears.totalEquipmentsNeeded.value.find((m) => m.material.Id === blueprint.Id)
        ?.materialQuantity,
    ).toBe(8);
    expect(materials.calculateExpNeeds().totalXpNeeded).toBeGreaterThan(0);
    expect(gears.calculateExpNeeds().totalXpNeeded).toBeGreaterThan(0);
    expect(summary.allStudentMaterialRows.value.map((row) => row.student.Id)).toEqual([1]);
    expect(
      summary.materialResourcesForMode.value.find((m) => m.material.Id === 101)?.remaining,
    ).toBe(-15);
    expect(
      summary.equipmentResourcesForMode.value.find((m) => m.material.Id === blueprint.Id)
        ?.remaining,
    ).toBe(-8);
  });

  it('counts exclusive-gear gifts but excludes stored bond allocations', () => {
    const gifts = useGiftCalculation();
    expect(gifts.getGiftNeededById()[gift.Id]).toBe(4);
    expect(gifts.getStudentsWithGifts()[0].totalGifts).toBe(4);
    expect(gifts.getGiftsForStudent(1)).toMatchObject([{ quantity: 4 }]);
    expect(getAllocatedGifts()).toEqual({});
  });

  it('shares physical gift reservations across inventory summaries, gear deficits, and autofill', () => {
    const box = resource(SELECTOR_BOX_ID, 'Consumable', '');
    updateItemInCache(box.Id, box);
    updateItemInCache(gift.Id, { ...gift, QuantityOwned: 13 });
    studentDataStore.value = {
      1: {
        ...studentDataStore.value[1],
        isOwned: true,
        giftFormData: { 5001: 2 },
        nonFavorGiftsMap: { 5001: 3 },
        boxFormData: {
          5001: 6,
          [SELECTOR_BOX_ID]: 4,
          [SR_GIFT_MATERIAL_ID]: 3,
          [SSR_GIFT_MATERIAL_ID]: 5,
        },
      },
    };
    const gifts = useGiftCalculation();
    expect(getAllocatedGifts()).toEqual({ [gift.Id]: 11, [box.Id]: 4 });
    expect(getAllocatedGifts(1)).toEqual({});
    expect(gifts.getGiftNeededById()).toEqual({ [gift.Id]: 15, [box.Id]: 4 });
    expect(gifts.getStudentsWithGifts()[0].totalGifts).toBe(19);
    expect(gifts.getGiftsForStudent(1)).toEqual([
      { gift: { ...gift, QuantityOwned: 13 }, quantity: 11 },
      { gift: box, quantity: 4 },
      { gift: { ...gift, QuantityOwned: 13 }, quantity: 4 },
    ]);
    expect(gifts.getStudentsWithGifts('missing')[0].totalGifts).toBe(6);
    expect(gifts.getGiftsForStudent(1, 'missing').map(({ quantity }) => quantity)).toEqual([4, 2]);
  });

  it('removes costs reactively when stopped and restores them without double counting on recruitment', () => {
    const materials = useMaterialCalculation();
    const gears = useGearCalculation();
    const summary = useResourceSummary(ref('needed'));
    studentDataStore.value = { 1: { ...studentDataStore.value[1], planEnabled: false } };

    expect(materials.getMaterialUsageByStudents(artifact.Id)).toEqual([]);
    expect(gears.getEquipmentUsageByStudents(blueprint.Id)).toEqual([]);
    expect(materials.calculateExpNeeds().totalXpNeeded).toBe(0);
    expect(gears.calculateExpNeeds().totalXpNeeded).toBe(0);
    expect(summary.allStudentMaterialRows.value).toEqual([]);
    expect(useGiftCalculation().getGiftNeededById()[gift.Id]).toBeUndefined();

    studentDataStore.value = {
      1: { ...studentDataStore.value[1], isOwned: true, planEnabled: true },
    };
    expect(materials.getMaterialUsageByStudents(artifact.Id)[0].quantity).toBe(15);
    expect(gears.getEquipmentUsageByStudents(blueprint.Id)[0].quantity).toBe(8);
    expect(summary.allStudentMaterialRows.value).toHaveLength(1);
    expect(getAllItemsFromCache()[artifact.Id].QuantityOwned).toBe(0);
  });
});
