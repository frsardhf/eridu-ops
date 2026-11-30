import { computed } from 'vue';
import { getResourceDataByIdSync, getAllItemsFromCache } from '../stores/resourceCacheStore';
import { useStudentData } from './useStudentData';
import { studentDataStore } from '../stores/studentStore';
import { StudentProps } from '../../types/student';
import { CachedResource } from '../../types/resource';
import { getAllGearsData } from '../stores/gearsStore';
import { Material } from '../../types/upgrade';
import { toNumericId } from '../utils/idCoercion';
import { isUpgradePlanActive } from '../utils/studentPlanningUtils';
import { getBondGiftReservations } from '@/lib/utils/bondGiftUtils';
import type { FormRecord } from '@/lib/db/database';

// Student gift usage for Student -> Gifts display
interface StudentGiftUsage {
  student: StudentProps;
  totalGifts: number;
  gifts: { gift: CachedResource; quantity: number }[];
}

type GiftViewMode = 'needed' | 'missing' | 'leftover';

export function getGearGiftNeeds(excludeStudentId?: number): Record<number, number> {
  const needs: Record<number, number> = {};
  for (const [studentId, materials] of Object.entries(getAllGearsData())) {
    const id = toNumericId(studentId);
    if (id === excludeStudentId || !isUpgradePlanActive(studentDataStore.value[id])) continue;
    for (const material of materials) {
      const giftId = material.material?.Id;
      if (!giftId || material.material?.Category !== 'Favor' || material.materialQuantity <= 0)
        continue;
      needs[giftId] = (needs[giftId] ?? 0) + material.materialQuantity;
    }
  }
  return needs;
}

function buildGiftNeededMap(): Record<number, number> {
  const giftNeededById = getAllocatedGifts();
  for (const [id, quantity] of Object.entries(getGearGiftNeeds())) {
    const giftId = Number(id);
    giftNeededById[giftId] = (giftNeededById[giftId] ?? 0) + quantity;
  }
  return giftNeededById;
}

/**
 * Total bond reservations across all students, for computing available
 * quantities during autofill. Pass an ID to omit that student's reservations.
 */
export function getAllocatedGifts(excludeStudentId?: number): Record<number, number> {
  const allocated: Record<number, number> = {};
  for (const [studentId, form] of Object.entries(studentDataStore.value)) {
    if (toNumericId(studentId) === excludeStudentId || !form || form.isOwned === false) continue;
    for (const [giftId, quantity] of Object.entries(getBondGiftReservations(form))) {
      const id = toNumericId(giftId);
      allocated[id] = (allocated[id] ?? 0) + quantity;
    }
  }
  return allocated;
}

// Reuse total bond reservations for gear shortage calculations.
const bondAllocated = computed(() => getAllocatedGifts());

function getBondGiftRows(form: FormRecord, viewMode: GiftViewMode): StudentGiftUsage['gifts'] {
  if (form.isOwned === false) return [];
  const gifts: StudentGiftUsage['gifts'] = [];
  for (const [id, needed] of Object.entries(getBondGiftReservations(form))) {
    const gift = getResourceDataByIdSync(id);
    if (!gift) continue;
    const quantity = viewMode === 'missing' ? needed - (gift.QuantityOwned ?? 0) : needed;
    if (quantity > 0) gifts.push({ gift, quantity });
  }
  return gifts;
}

export function useGiftCalculation() {
  const { studentData } = useStudentData();

  const getStudentsWithGifts = (viewMode: GiftViewMode = 'needed'): StudentGiftUsage[] => {
    if (viewMode === 'leftover') return [];

    const studentsCollection = studentData.value || {};
    const resources = getAllItemsFromCache();
    const studentGiftsMap = new Map<string, StudentGiftUsage>();

    Object.entries(studentDataStore.value).forEach(([studentId, form]) => {
      const student = studentsCollection[studentId];
      if (!student || !form) return;

      const gifts = getBondGiftRows(form, viewMode);
      const totalGifts = gifts.reduce((total, gift) => total + gift.quantity, 0);

      if (totalGifts > 0) {
        studentGiftsMap.set(studentId, {
          student,
          totalGifts,
          gifts,
        });
      }
    });

    // Also include exclusive gear gift materials (Category === 'Favor') from gears store
    // Track remaining available after bond allocations (drained across multiple gear students)
    const giftRemainingForGear = new Map<number, number>();
    const getGiftRemaining = (giftId: number) => {
      if (!giftRemainingForGear.has(giftId)) {
        const owned = resources[giftId]?.QuantityOwned ?? 0;
        giftRemainingForGear.set(giftId, Math.max(0, owned - (bondAllocated.value[giftId] ?? 0)));
      }
      return giftRemainingForGear.get(giftId)!;
    };

    const allGearsData = getAllGearsData();
    Object.entries(allGearsData).forEach(([studentId, materials]) => {
      const student = studentsCollection[studentId];
      if (!student) return;
      if (!isUpgradePlanActive(studentDataStore.value[toNumericId(studentId)])) return;

      (materials as Material[]).forEach((material) => {
        const materialId = material.material?.Id;
        const category = material.material?.Category;
        // Only process gift materials (Category === 'Favor')
        if (!materialId || category !== 'Favor') return;

        const gift = getResourceDataByIdSync(materialId);
        if (!gift) return;

        const quantity = material.materialQuantity;
        if (quantity <= 0) return;

        let displayQuantity = quantity;
        if (viewMode === 'missing') {
          const remaining = getGiftRemaining(materialId);
          if (remaining >= quantity) {
            giftRemainingForGear.set(materialId, remaining - quantity); // drain without marking missing
            return;
          }
          displayQuantity = quantity - remaining;
          giftRemainingForGear.set(materialId, 0);
        }

        if (studentGiftsMap.has(studentId)) {
          const existing = studentGiftsMap.get(studentId)!;
          existing.gifts.push({ gift, quantity: displayQuantity });
          existing.totalGifts += displayQuantity;
        } else {
          studentGiftsMap.set(studentId, {
            student,
            totalGifts: displayQuantity,
            gifts: [{ gift, quantity: displayQuantity }],
          });
        }
      });
    });

    return Array.from(studentGiftsMap.values()).sort((a, b) => b.totalGifts - a.totalGifts);
  };

  const getGiftsForStudent = (studentId: number, viewMode: GiftViewMode = 'needed') => {
    if (viewMode === 'leftover') return [];

    const form = studentDataStore.value[studentId];
    if (!form || !isUpgradePlanActive(form)) return [];

    const resources = getAllItemsFromCache();
    const gifts = getBondGiftRows(form, viewMode);

    const allGearsData = getAllGearsData();
    const studentGearMaterials = allGearsData[studentId] || [];
    (studentGearMaterials as Material[]).forEach((material) => {
      const materialId = material.material?.Id;
      const category = material.material?.Category;
      // Only process gift materials (Category === 'Favor')
      if (!materialId || category !== 'Favor') return;

      const gift = getResourceDataByIdSync(materialId);
      if (!gift) return;

      const quantity = material.materialQuantity;
      if (quantity <= 0) return;

      const owned = resources[materialId]?.QuantityOwned ?? 0;

      if (viewMode === 'missing') {
        const remaining = Math.max(0, owned - (bondAllocated.value[materialId] ?? 0));
        if (remaining < quantity) {
          gifts.push({ gift, quantity: quantity - remaining });
        }
      } else {
        gifts.push({ gift, quantity });
      }
    });

    return gifts.sort((a, b) => b.quantity - a.quantity);
  };

  // Get leftover gifts (owned - needed) aggregated by gift ID
  const getGiftLeftovers = () => {
    const resources = getAllItemsFromCache();
    const leftovers: { gift: CachedResource; quantity: number; remaining: number }[] = [];
    for (const [giftId, needed] of Object.entries(buildGiftNeededMap())) {
      const gift = getResourceDataByIdSync(giftId);
      if (!gift) continue;

      const owned = resources[toNumericId(giftId)]?.QuantityOwned ?? 0;
      const remaining = owned - needed;
      if (remaining > 0) leftovers.push({ gift, quantity: remaining, remaining });
    }
    return leftovers.sort((a, b) => b.quantity - a.quantity);
  };

  return {
    getStudentsWithGifts,
    getGiftsForStudent,
    getGiftLeftovers,
    getGiftNeededById: buildGiftNeededMap,
    getAllocatedGifts,
  };
}
