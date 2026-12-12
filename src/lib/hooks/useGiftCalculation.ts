import { computed } from 'vue';
import { getResourceDataByIdSync, getAllItemsFromCache } from '../stores/resourceCacheStore';
import { useStudentData } from './useStudentData';
import { studentDataStore } from '../stores/studentStore';
import { StudentProps } from '../../types/student';
import { CachedResource } from '../../types/resource';
import { getAllGearsData } from '../stores/gearsStore';
import { toNumericId } from '../utils/idCoercion';
import { isUpgradePlanActive } from '../utils/studentPlanningUtils';
import { getBondGiftReservations } from '@/lib/utils/bondGiftUtils';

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

export function useGiftCalculation() {
  const { studentData } = useStudentData();

  function buildStudentRows(missingOnly: boolean): StudentGiftUsage[] {
    const rows = new Map<string, StudentGiftUsage>();
    const remaining = new Map<number, number>();

    function addGift(studentId: string, giftId: number, needed: number) {
      const student = studentData.value[studentId];
      const gift = getResourceDataByIdSync(giftId);
      if (!student || !gift || needed <= 0) return;

      let quantity = needed;
      if (missingOnly) {
        const available = remaining.get(giftId) ?? gift.QuantityOwned ?? 0;
        const used = Math.min(available, needed);
        remaining.set(giftId, available - used);
        quantity -= used;
        if (!quantity) return;
      }

      const row: StudentGiftUsage = rows.get(studentId) ?? { student, gifts: [], totalGifts: 0 };
      row.gifts.push({ gift, quantity });
      row.totalGifts += quantity;
      rows.set(studentId, row);
    }

    // Reserve stock once, first for bonds, then gear, in student ID order.
    for (const [studentId, form] of Object.entries(studentDataStore.value)) {
      if (!form || form.isOwned === false) continue;
      for (const [giftId, quantity] of Object.entries(getBondGiftReservations(form))) {
        addGift(studentId, toNumericId(giftId), quantity);
      }
    }
    for (const [studentId, materials] of Object.entries(getAllGearsData())) {
      if (!isUpgradePlanActive(studentDataStore.value[toNumericId(studentId)])) continue;
      for (const { material, materialQuantity } of materials) {
        if (material?.Category === 'Favor' && material.Id)
          addGift(studentId, material.Id, materialQuantity);
      }
    }
    return [...rows.values()].sort((a, b) => b.totalGifts - a.totalGifts);
  }

  const needed = computed(() => buildStudentRows(false));
  const missing = computed(() => buildStudentRows(true));

  function getStudentsWithGifts(viewMode: GiftViewMode = 'needed'): StudentGiftUsage[] {
    if (viewMode === 'leftover') return [];
    return viewMode === 'missing' ? missing.value : needed.value;
  }

  function getGiftsForStudent(studentId: number, viewMode: GiftViewMode = 'needed') {
    const row = getStudentsWithGifts(viewMode).find(({ student }) => student.Id === studentId);
    return row ? [...row.gifts].sort((a, b) => b.quantity - a.quantity) : [];
  }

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
