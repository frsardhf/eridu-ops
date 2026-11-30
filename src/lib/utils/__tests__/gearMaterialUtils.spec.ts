import { shallowRef } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import type { CachedResource } from '@/types/resource';
import type { StudentProps } from '@/types/student';
import {
  calculateEquipmentCredits,
  calculateEquipmentMaterials,
  computeEquipmentSlotXpCost,
  getMaxTierForTypeSync,
} from '../gearMaterialUtils';
import { allocateEquipmentBlueprints } from '../equipmentBlueprintUtils';

const catalog = vi.hoisted(() => {
  const hat = (Id: number, Tier: number, Recipe?: number[][]): CachedResource => ({
    Id,
    Tier,
    Recipe,
    Category: 'Hat',
    Name: `Hat ${Id}`,
    Icon: `equipment_icon_hat_tier${Tier}`,
    QuantityOwned: 0,
    Rarity: 'N',
    Quality: 1,
    Tags: [],
  });
  return {
    1000: hat(1000, 1),
    1001: hat(1001, 2, [[101001, 15]]),
    501000: hat(501000, 0),
  } satisfies Record<number, CachedResource>;
});

const activeCatalog = shallowRef<Record<number, CachedResource>>(catalog);

vi.mock('@/lib/stores/resourceCacheStore', () => ({
  getAllEquipmentFromCache: () => activeCatalog.value,
  getEquipmentDataByIdSync: (id: keyof typeof catalog) => catalog[id] ?? null,
  getResourceDataByIdSync: () => ({ ...catalog[1000], Id: 5, Name: 'Credits' }),
}));

const student = { Id: 10001, Equipment: ['Hat'] } as StudentProps;

describe('first equip costs', () => {
  it.each([
    [0, 1, [[1000, 1]]],
    [
      0,
      2,
      [
        [1000, 1],
        [1001, 15],
      ],
    ],
    [1, 2, [[1001, 15]]],
  ])('plans the complete item and recipe for %i to %i', (current, target, expected) => {
    const materials = calculateEquipmentMaterials(student, { Hat: { current, target } });
    expect(materials.map((item) => [item.material.Id, item.materialQuantity])).toEqual(expected);
  });

  it('adds no XP or credit cost for T1 equip', () => {
    expect(calculateEquipmentCredits({ Hat: { current: 0, target: 1 } })).toEqual([]);
    expect(computeEquipmentSlotXpCost(0, 1)).toBe(0);
    expect(computeEquipmentSlotXpCost(0, 2)).toBe(computeEquipmentSlotXpCost(1, 2));
    expect(calculateEquipmentCredits({ Hat: { current: 0, target: 2 } })).toEqual(
      calculateEquipmentCredits({ Hat: { current: 1, target: 2 } }),
    );
  });

  it('allocates the complete item first and can cover a T1 deficit with one general blueprint', () => {
    const materials = calculateEquipmentMaterials(student, { Hat: { current: 0, target: 1 } });
    expect(allocateEquipmentBlueprints(materials, catalog).remainingById.get(1000)).toBe(-1);
    const stock = { ...catalog, 501000: { ...catalog[501000], QuantityOwned: 1 } };
    const substitute = allocateEquipmentBlueprints(materials, stock);
    expect(substitute.remainingById.get(1000)).toBe(0);
    expect(substitute.generalUsedById.get(501000)).toBe(1);
    const fullStock = { ...stock, 1000: { ...catalog[1000], QuantityOwned: 1 } };
    const direct = allocateEquipmentBlueprints(materials, fullStock);
    expect(direct.normalUsedById.get(1000)).toBe(1);
    expect(direct.generalUsedById.size).toBe(0);
  });
});

describe('equipment catalog caps', () => {
  it('derives each cap from the current catalog, including after an empty initial cache', () => {
    try {
      activeCatalog.value = {};
      expect(getMaxTierForTypeSync('Hat')).toBe(0);

      activeCatalog.value = catalog;
      expect(getMaxTierForTypeSync('Hat')).toBe(2);

      activeCatalog.value = { 1000: catalog[1000] };
      expect(getMaxTierForTypeSync('Hat')).toBe(1);
      expect(getMaxTierForTypeSync('Gloves')).toBe(0);
    } finally {
      activeCatalog.value = catalog;
    }
  });
});
