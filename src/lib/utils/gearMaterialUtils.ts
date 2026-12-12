import { computed } from 'vue';
import { StudentProps } from '../../types/student';
import dataTable from '../../data/data.json';
import {
  getResourceDataByIdSync,
  getEquipmentDataByIdSync,
  getAllEquipmentFromCache,
} from '../stores/resourceCacheStore';
import { EquipmentLevels, GradeInfos, GradeLevels } from '../../types/gear';
import { CREDITS_ID, ELIGMAS_ID, Material } from '../../types/upgrade';
import { consolidateAndSortMaterials } from '../utils/materialUtils';
import {
  EXCLUSIVE_GEAR_T2_CREDIT_COST,
  MAX_ELEPH_PRICE,
  MAX_ELEPH_PURCHASABLE,
  MIN_ELEPH_PRICE,
} from '../constants/gameConstants';
import type { ExclusiveGearLevel } from '../../types/gear';
import { CachedResource } from '../../types/resource';

function getCreditsForEquipmentTier(current: number, target: number) {
  const equipmentCreditsTable = dataTable.equipment_credits;

  if (current === 1) {
    return equipmentCreditsTable[target - 2] ?? 0;
  }

  const creditsNeeded =
    (equipmentCreditsTable[target - 2] ?? 0) - (equipmentCreditsTable[current - 2] ?? 0);
  return Math.max(0, creditsNeeded);
}

function getCreditsForGrade(current: number, target: number) {
  const gradeCreditsTable = dataTable.grade_credits;

  if (current === 1) {
    return gradeCreditsTable[target - 2] ?? 0;
  }

  const creditsNeeded =
    (gradeCreditsTable[target - 2] ?? 0) - (gradeCreditsTable[current - 2] ?? 0);
  return Math.max(0, creditsNeeded);
}

export function getElephsForGrade(current: number, target: number, owned = 0) {
  const gradeElephsTable = dataTable.grade_elephs;
  const elephsNeeded = (gradeElephsTable[target - 2] ?? 0) - (gradeElephsTable[current - 2] ?? 0);
  return Math.max(0, elephsNeeded - owned);
}

/** Use owned Elephs first, then buy only the shortfall at the current shop prices. */
export function calculateGradeUpgrade(current: number, target: number, info: GradeInfos) {
  const needed = getElephsForGrade(current, target);
  const owned = info.owned ?? 0;
  let price = Math.max(MIN_ELEPH_PRICE, info.price ?? MIN_ELEPH_PRICE);
  let purchasable = info.purchasable ?? MAX_ELEPH_PURCHASABLE;
  let remaining = Math.max(0, needed - owned);
  let eligmas = 0;
  while (remaining > 0 && price < MAX_ELEPH_PRICE) {
    const bought = Math.min(remaining, purchasable);
    eligmas += bought * price;
    remaining -= bought;
    purchasable -= bought;
    if (purchasable === 0) {
      price++;
      purchasable = MAX_ELEPH_PURCHASABLE;
    }
  }
  // The final price has no purchase limit.
  eligmas += remaining * MAX_ELEPH_PRICE;
  return { eligmas, gradeInfos: { owned: Math.max(0, owned - needed), price, purchasable } };
}

export function calculateEquipmentMaterials(
  student: StudentProps,
  equipmentLevels: EquipmentLevels,
): Material[] {
  const materialsNeeded: Material[] = [];

  if (!student.Id || !equipmentLevels) return materialsNeeded;

  const allEquipment = getAllEquipmentFromCache();

  // Pre-build lookup map: "Category:Tier" -> equipment item for O(1) access.
  // Use first-match semantics (no overwrite) to mirror Array.find() behaviour,
  // since the cache may contain multiple entries per Category+Tier
  // (e.g. blueprint piece alongside assembled item).
  const equipmentByTypeAndTier = new Map<string, CachedResource>();
  for (const eq of Object.values(allEquipment)) {
    if (eq.Category && typeof eq.Tier === 'number') {
      const key = `${eq.Category}:${eq.Tier}`;
      if (!equipmentByTypeAndTier.has(key)) {
        equipmentByTypeAndTier.set(key, eq);
      }
    }
  }

  const byMaterialId = new Map<number, Material>();
  function addMaterial(materialId: number, quantity: number) {
    const existing = byMaterialId.get(materialId);
    if (existing) {
      existing.materialQuantity += quantity;
      return;
    }
    const material = getEquipmentDataByIdSync(materialId);
    if (!material) return;
    const entry: Material = { material, materialQuantity: quantity, type: 'equipments' };
    byMaterialId.set(materialId, entry);
    materialsNeeded.push(entry);
  }

  Object.entries(equipmentLevels).forEach(([type, levels]) => {
    const { current, target } = levels;

    if (current >= target) return;

    for (let level = current; level < target; level++) {
      const nextTier = level + 1;
      const equipmentItem = equipmentByTypeAndTier.get(`${type}:${nextTier}`);

      // The first equip consumes one complete item. Tier recipes start at T2.
      if (nextTier === 1) {
        if (equipmentItem) addMaterial(equipmentItem.Id, 1);
        continue;
      }

      const recipes = equipmentItem?.Recipe ?? null;

      if (!recipes) {
        console.warn(`No recipe found for ${type} tier ${nextTier}`);
        continue;
      }

      for (const recipe of recipes) {
        const recipeId = recipe[0];
        const quantity = recipe[1];

        if (!recipeId || !quantity) continue;

        const materialId = parseInt(recipeId.toString().substring(2));
        addMaterial(materialId, quantity);
      }
    }
  });

  return materialsNeeded;
}

export function calculateEquipmentCredits(equipmentLevels: EquipmentLevels): Material[] {
  const materialsNeeded: Material[] = [];
  const creditsData = getResourceDataByIdSync(CREDITS_ID);

  Object.values(equipmentLevels).forEach((levels) => {
    const { current, target } = levels;

    if (current >= target) return;

    const creditsQuantity = getCreditsForEquipmentTier(current, target);

    if (creditsData && creditsQuantity > 0) {
      materialsNeeded.push({
        material: creditsData,
        materialQuantity: creditsQuantity,
        type: 'credits',
      });
    }
  });

  return materialsNeeded;
}

export function calculateGradeCredits(gradeLevels: GradeLevels): Material[] {
  const materialsNeeded: Material[] = [];
  const creditsData = getResourceDataByIdSync(CREDITS_ID);

  const current = gradeLevels.current ?? 1;
  const target = gradeLevels.target ?? 1;

  if (current >= target) return materialsNeeded;

  const creditsQuantity = getCreditsForGrade(current, target);

  if (creditsData && creditsQuantity > 0) {
    materialsNeeded.push({
      material: creditsData,
      materialQuantity: creditsQuantity,
      type: 'credits',
    });
  }

  return materialsNeeded;
}

export function calculateGradeMaterials(
  gradeLevels: GradeLevels,
  gradeInfos: GradeInfos,
): Material[] {
  const materialsNeeded: Material[] = [];
  const eligmasData = getResourceDataByIdSync(ELIGMAS_ID);

  const current = gradeLevels.current ?? 1;
  const target = gradeLevels.target ?? 1;

  if (current >= target) return materialsNeeded;

  const { eligmas } = calculateGradeUpgrade(current, target, gradeInfos);

  if (eligmasData && eligmas > 0) {
    materialsNeeded.push({
      material: eligmasData,
      materialQuantity: eligmas,
      type: 'materials',
    });
  }

  return materialsNeeded;
}

// Calculate materials needed for exclusive gear upgrade (T1->T2)
export function calculateExclusiveGearMaterials(
  student: StudentProps,
  exclusiveGearLevel: ExclusiveGearLevel,
): Material[] {
  const materialsNeeded: Material[] = [];

  if (!student.Gear || Object.keys(student.Gear).length === 0) {
    return materialsNeeded;
  }

  const current = exclusiveGearLevel.current ?? 0;
  const target = exclusiveGearLevel.target ?? 0;

  if (current >= target) {
    return materialsNeeded;
  }

  // Only T1->T2 upgrade costs materials (T0->T1 is free, just needs bond)
  if (current < 2 && target >= 2) {
    const tierUpMaterials = student.Gear.TierUpMaterial?.[0] ?? [];
    const tierUpAmounts = student.Gear.TierUpMaterialAmount?.[0] ?? [];

    tierUpMaterials.forEach((materialId: number, index: number) => {
      const materialData = getResourceDataByIdSync(materialId);
      if (materialData && tierUpAmounts[index]) {
        materialsNeeded.push({
          material: materialData,
          materialQuantity: tierUpAmounts[index],
          type: 'materials',
        });
      }
    });

    const creditsData = getResourceDataByIdSync(CREDITS_ID);
    if (creditsData) {
      materialsNeeded.push({
        material: creditsData,
        materialQuantity: EXCLUSIVE_GEAR_T2_CREDIT_COST,
        type: 'credits',
      });
    }
  }

  return materialsNeeded;
}

export function calculateAllGears(
  student: StudentProps,
  equipmentLevels: EquipmentLevels,
  gradeLevels: GradeLevels,
  gradeInfos: GradeInfos,
  exclusiveGearLevel: ExclusiveGearLevel,
): Material[] {
  const materials: Material[] = [];

  materials.push(...calculateGradeCredits(gradeLevels));
  materials.push(...calculateGradeMaterials(gradeLevels, gradeInfos));
  materials.push(...calculateEquipmentCredits(equipmentLevels));
  materials.push(...calculateEquipmentMaterials(student, equipmentLevels));
  materials.push(...calculateExclusiveGearMaterials(student, exclusiveGearLevel));

  return consolidateAndSortMaterials(materials);
}

/**
 * XP cost to grow one equipment slot from `current` to `target` tier.
 * Uses the cumulative equipment_xp table from data.json.
 */
export function computeEquipmentSlotXpCost(current: number, target: number): number {
  if (current >= target) return 0;
  const t = dataTable.equipment_xp;
  const curXp = current <= 1 ? 0 : (t[current - 2] ?? 0);
  return Math.max(0, (t[target - 2] ?? 0) - curXp);
}

/** Total XP cost across all pending equipment slots. */
export function computeEquipmentXpCost(equipmentLevels: EquipmentLevels): number {
  return Object.values(equipmentLevels).reduce(
    (sum, lv) => sum + (lv ? computeEquipmentSlotXpCost(lv.current, lv.target) : 0),
    0,
  );
}

/**
 * XP Ball items (IDs 4 -> 1) sorted descending by LevelUpFeedExp,
 * each carrying its current owned count: used to plan XP consumption.
 * @param getOwned  Returns how many of a given item ID the player owns.
 */
export function getEquipXpItems(
  getOwned: (id: number) => number,
  eqCache?: ReturnType<typeof getAllEquipmentFromCache>,
): Array<{ id: number; xpValue: number; owned: number }> {
  const eq = eqCache ?? getAllEquipmentFromCache();
  return ([4, 3, 2, 1] as const).map((id) => ({
    id,
    xpValue: eq[id]?.LevelUpFeedExp ?? 0,
    owned: getOwned(id),
  }));
}

const maxTierByType = computed(() => {
  const tiers = new Map<string, number>();
  for (const item of Object.values(getAllEquipmentFromCache())) {
    const previous = tiers.get(item.Category) ?? 0;
    if (typeof item.Tier === 'number' && item.Tier > previous) {
      tiers.set(item.Category, item.Tier);
    }
  }
  return tiers;
});

export function getMaxTierForTypeSync(type: string): number {
  return maxTierByType.value.get(type) ?? 0;
}
