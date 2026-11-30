import { ref, computed, watch, type Ref } from 'vue';
import { StudentProps } from '../../types/student';
import {
  CharacterLevels,
  SkillLevels,
  SkillType,
  PotentialLevels,
  PotentialType,
  DEFAULT_CHARACTER_LEVELS,
  DEFAULT_SKILL_LEVELS,
  DEFAULT_POTENTIAL_LEVELS,
  Material,
} from '../../types/upgrade';
import {
  EquipmentLevels,
  EquipmentType,
  GradeLevels,
  GradeInfos,
  ExclusiveGearLevel,
  ExclusiveWeaponLevels,
  getEquipmentSlotUnlockLevel,
} from '../../types/gear';
import {
  BondDetailDataProps,
  DEFAULT_BOND_DETAIL,
  OtherExpDataProps,
  DEFAULT_OTHER_EXP,
} from '../../types/gift';
import { loadFormDataToRefs, saveFormData } from '../services/studentPersistenceService';
import { buildDefaultFormData } from '../services/studentFormService';
import { setStudentDataDirect, studentDataStore } from '../stores/studentStore';
import { updateMaterialsData } from '../stores/materialsStore';
import { updateGearsData, getAllGearsData } from '../stores/gearsStore';
import { calculateAllMaterials } from '../utils/upgradeMaterialUtils';
import { calculateAllGears, getMaxTierForTypeSync } from '../utils/gearMaterialUtils';
import { MAX_POTENTIAL_LEVEL } from '../utils/upgradeUtils';
import {
  BOND_MILESTONE_LEVEL,
  MAX_BOND_LEVEL,
  MAX_GRADE,
  getExclusiveWeaponMaxLevel,
  MAX_EXCLUSIVE_GEAR_LEVEL,
  UNIQUE_ITEM_EQUIP_BOND_RANK,
  UNIQUE_ITEM_TIER_2_BOND_RANK,
} from '../constants/gameConstants';
import { calculateGiftStackExp, computeCafeDays, computeCafeExp } from '../utils/bondExpUtils';
import { getAllItemsFromCache, getResourceDataByIdSync } from '../stores/resourceCacheStore';
import {
  SELECTOR_BOX_ID,
  SR_GIFT_MATERIAL_ID,
  SSR_GIFT_MATERIAL_ID,
  YELLOW_STONE_ID,
} from '../../types/resource';
import { BOX_ITEM_IDS } from '../constants/giftConstants';
import { getAllocatedGifts } from './useGiftCalculation';
import { useDebouncedFormPersistence } from './useDebouncedFormPersistence';
import bondData from '../../data/data.json';
import type { PlanHistorySource } from '../db/database';
import { isUpgradePlanActive } from '../utils/studentPlanningUtils';
import { currentGameServer } from '../stores/uiPrefsStore';
import { isUniqueItemUpcomingOnServer } from '../utils/studentAvailabilityUtils';

/**
 * Consolidated per-student form hook.
 *
 * Replaces useStudentUpgrade + useStudentGear + useStudentGifts. The three
 * predecessors each owned a slice of the same `forms[studentId]` IndexedDB
 * row and ran independent debounced persistence cycles; with their watchers
 * firing in the same tick (e.g. ApplyUpgrade mutates upgrade AND gear refs
 * together), concurrent get-merge-put saves could clobber each other's keys.
 *
 * This hook holds ALL per-student form state behind ONE persistence cycle,
 * so a single save writes the full row atomically. No cross-hook race exists
 * because there are no cross-hooks anymore.
 *
 * The exposed API is a union of the three predecessors' surfaces. Gift-planning
 * `remainingXp` keeps its original meaning: bond XP to the next level.
 */

const HISTORY_LIMIT = 10;

interface GiftSnapshot {
  giftFormData: Record<string, number>;
  boxFormData: Record<string, number>;
  nonFavorGiftsMap: Record<number, number>;
}

export interface UseStudentFormOptions {
  /** Persistence gate: saves are skipped when this returns false. Defaults to always-visible. */
  isVisible?: () => boolean;
  /** Optional close hook fired by `closeModal()`. */
  onClose?: () => void;
  /** Surface that created the persisted plan edit. */
  historySource?: Extract<PlanHistorySource, 'students' | 'bonds'>;
}

export function useStudentForm(studentRef: Ref<StudentProps>, opts: UseStudentFormOptions = {}) {
  const student = () => studentRef.value;
  const bondXpTable = bondData.bond_xp;

  function bondLevelExpMax(level: number): number {
    if (level >= MAX_BOND_LEVEL) return 0;
    const current = bondXpTable[level - 1] ?? 0;
    const next = bondXpTable[level] ?? current;
    return Math.max(0, next - current - 1);
  }

  function smartBondGoal(level: number): number {
    return level < BOND_MILESTONE_LEVEL ? BOND_MILESTONE_LEVEL : MAX_BOND_LEVEL;
  }

  function normalizeBondDetail(data: BondDetailDataProps): BondDetailDataProps {
    const currentBond = Math.max(1, Math.min(MAX_BOND_LEVEL, data.currentBond || 1));
    const currentBondExp = Math.max(
      0,
      Math.min(bondLevelExpMax(currentBond), data.currentBondExp || 0),
    );
    const requestedTarget =
      data.targetBond != null && Number.isFinite(data.targetBond) ? data.targetBond : null;
    const targetBond =
      requestedTarget == null
        ? null
        : Math.max(currentBond, Math.min(MAX_BOND_LEVEL, requestedTarget));
    const effectiveTarget = targetBond ?? smartBondGoal(currentBond);
    const minimumTargetExp = effectiveTarget === currentBond ? currentBondExp : 0;
    const targetBondExp = Math.max(
      minimumTargetExp,
      Math.min(bondLevelExpMax(effectiveTarget), data.targetBondExp || 0),
    );

    return { currentBond, currentBondExp, targetBond, targetBondExp };
  }

  // --- Form refs (everything that persists to `forms[studentId]`) ---
  // Upgrade slice
  const characterLevels = ref<CharacterLevels>({ ...DEFAULT_CHARACTER_LEVELS });
  const skillLevels = ref<SkillLevels>(structuredClone(DEFAULT_SKILL_LEVELS));
  const potentialLevels = ref<PotentialLevels>(structuredClone(DEFAULT_POTENTIAL_LEVELS));

  // Gear slice
  const equipmentLevels = ref<EquipmentLevels>({});
  const gradeLevels = ref<GradeLevels>({});
  const exclusiveWeaponLevels = ref<ExclusiveWeaponLevels>({});
  const gradeInfos = ref<GradeInfos>({});
  const exclusiveGearLevel = ref<ExclusiveGearLevel>({});

  // Gifts + bond slice
  const giftFormData = ref<Record<string, number>>({});
  const boxFormData = ref<Record<string, number>>({});
  const nonFavorGiftsMap = ref<Record<number, number>>({});
  const bondDetailData = ref<BondDetailDataProps>({ ...DEFAULT_BOND_DETAIL });
  const otherExpData = ref<OtherExpDataProps>({ ...DEFAULT_OTHER_EXP });

  // --- Transient (non-persisted) state ---
  const allSkillsMaxed = ref(false);
  const targetSkillsMaxed = ref(false);
  const allPotentialsMaxed = ref(false);
  const targetPotentialsMaxed = ref(false);
  const allGearsMaxed = ref(false);
  const targetGearsMaxed = ref(false);

  const showConvertModal = ref(false);
  const showSyncGiftsModal = ref(false);
  const undoStack = ref<GiftSnapshot[]>([]);
  const redoStack = ref<GiftSnapshot[]>([]);

  // --- Persistence (single debounced flush, single load, single token guard) ---
  const {
    loadNow: loadFromIndexedDB,
    flushNow: saveToIndexedDB,
    flushPendingNow: savePendingChanges,
  } = useDebouncedFormPersistence({
    isVisible: opts.isVisible ?? (() => true),
    refs: {
      exclusiveWeaponLevels,
      characterLevels,
      skillLevels,
      potentialLevels,
      equipmentLevels,
      gradeLevels,
      gradeInfos,
      exclusiveGearLevel,
      giftFormData,
      boxFormData,
      nonFavorGiftsMap,
      bondDetailData,
      otherExpData,
    },
    defaults: () => ({ ...buildDefaultFormData(student()), exclusiveWeaponLevels: {} }),
    loadFn: (staged) => loadFormDataToRefs(student().Id, staged, buildDefaultFormData(student())),
    saveFn: async () => {
      const saved = await saveFormData(
        student().Id,
        {
          characterLevels: characterLevels.value,
          skillLevels: skillLevels.value,
          potentialLevels: potentialLevels.value,
          equipmentLevels: { ...equipmentLevels.value },
          gradeLevels: { ...gradeLevels.value },
          exclusiveWeaponLevels: { ...exclusiveWeaponLevels.value },
          gradeInfos: { ...gradeInfos.value },
          exclusiveGearLevel: { ...exclusiveGearLevel.value },
          giftFormData: giftFormData.value,
          boxFormData: boxFormData.value,
          nonFavorGiftsMap: nonFavorGiftsMap.value,
          bondDetailData: bondDetailData.value,
          otherExpData: otherExpData.value,
        },
        opts.historySource ?? 'students',
      );
      if (!saved) throw new Error('Failed to save student changes.');
      return saved;
    },
    onSaved: (saved) => setStudentDataDirect(student().Id, saved),
    afterLoad: () => {
      bondDetailData.value = normalizeBondDetail(bondDetailData.value);
      // Clear undo history so loaded state isn't undoable.
      undoStack.value = [];
      redoStack.value = [];
    },
    watchSources: [
      exclusiveWeaponLevels,
      characterLevels,
      skillLevels,
      potentialLevels,
      equipmentLevels,
      gradeLevels,
      gradeInfos,
      exclusiveGearLevel,
      giftFormData,
      boxFormData,
      nonFavorGiftsMap,
      bondDetailData,
      otherExpData,
    ],
  });

  // --- Maxed-state watchers ---
  const checkAllSkillsMaxed = () =>
    Object.entries(skillLevels.value).every(([type, levels]) => {
      const max = student()?.Skills?.[type]?.Parameters?.[0]?.length;
      return levels.current === max && levels.target === max;
    });
  const checkTargetSkillsMaxed = () =>
    Object.entries(skillLevels.value).every(([type, levels]) => {
      const max = student()?.Skills?.[type]?.Parameters?.[0]?.length;
      return levels.target === max;
    });
  const checkAllPotentialsMaxed = () =>
    Object.values(potentialLevels.value).every(
      (l) => l.current === MAX_POTENTIAL_LEVEL && l.target === MAX_POTENTIAL_LEVEL,
    );
  const checkTargetPotentialsMaxed = () =>
    Object.values(potentialLevels.value).every((l) => l.target === MAX_POTENTIAL_LEVEL);

  watch(
    skillLevels,
    () => {
      allSkillsMaxed.value = checkAllSkillsMaxed();
      targetSkillsMaxed.value = checkTargetSkillsMaxed();
    },
    { deep: true },
  );

  watch(
    potentialLevels,
    () => {
      allPotentialsMaxed.value = checkAllPotentialsMaxed();
      targetPotentialsMaxed.value = checkTargetPotentialsMaxed();
    },
    { deep: true },
  );

  const checkAllGearsMaxed = () => {
    return (student()?.Equipment ?? []).every((type) => {
      const max = getMaxTierForTypeSync(type);
      const levels = equipmentLevels.value[type as EquipmentType];
      return levels?.current === max && levels?.target === max;
    });
  };
  const checkTargetGearsMaxed = () => {
    return (student()?.Equipment ?? []).every((type) => {
      const max = getMaxTierForTypeSync(type);
      const levels = equipmentLevels.value[type as EquipmentType];
      return levels?.target === max;
    });
  };

  watch(
    equipmentLevels,
    () => {
      allGearsMaxed.value = checkAllGearsMaxed();
      targetGearsMaxed.value = checkTargetGearsMaxed();
    },
    { deep: true },
  );

  // --- Material aggregates ---
  const allMaterialsNeeded = computed<Material[]>(() =>
    calculateAllMaterials(
      student(),
      characterLevels.value,
      skillLevels.value,
      potentialLevels.value,
    ),
  );

  const equipmentMaterialsNeeded = computed<Material[]>(() =>
    calculateAllGears(
      student(),
      equipmentLevels.value,
      gradeLevels.value,
      gradeInfos.value,
      exclusiveGearLevel.value,
    ),
  );

  // Update aggregate stores when calcs change (side effects belong in watchers).
  watch(
    allMaterialsNeeded,
    (mats) => {
      updateMaterialsData(student().Id, mats);
    },
    { immediate: true },
  );

  watch(
    equipmentMaterialsNeeded,
    (mats) => {
      updateGearsData(student().Id, mats);
    },
    { immediate: true },
  );

  // --- Exclusive gear ---
  const hasExclusiveGear = computed(() => {
    const gear = student()?.Gear;
    return !!(gear && Object.keys(gear).length > 0);
  });

  const isExclusiveGearUpcoming = computed(
    () =>
      !(exclusiveGearLevel.value.current ?? 0) &&
      isUniqueItemUpcomingOnServer(student()?.Gear, currentGameServer.value),
  );

  const maxUnlockableGearTier = computed(() => {
    const equipped = exclusiveGearLevel.value.current ?? 0;
    if (!hasExclusiveGear.value || isExclusiveGearUpcoming.value) return equipped;
    const bond = bondDetailData.value.currentBond;
    if (bond >= UNIQUE_ITEM_TIER_2_BOND_RANK) return MAX_EXCLUSIVE_GEAR_LEVEL;
    if (bond >= UNIQUE_ITEM_EQUIP_BOND_RANK) return Math.max(equipped, 1);
    return equipped;
  });

  // --- XP / Bond computeds ---
  const giftsExp = computed(() => calculateGiftStackExp(student().Gifts, giftFormData.value));
  const boxesExp = computed(() => calculateGiftStackExp(student().Boxes, boxFormData.value));
  const cafeDays = computed(() =>
    computeCafeDays(
      otherExpData.value.cafeStartDateIso,
      otherExpData.value.cafeTargetDateIso,
      otherExpData.value.cafeDateInclusive,
    ),
  );
  const cafeExp = computed(() => computeCafeExp(otherExpData.value.cafeTapsPerDay, cafeDays.value));
  const bonusExp = computed(() => Math.max(0, otherExpData.value.bonusExp || 0));

  const totalCumulativeExp = computed(
    () => giftsExp.value + boxesExp.value + cafeExp.value + bonusExp.value,
  );

  const currentBondExpMax = computed(() => bondLevelExpMax(bondDetailData.value.currentBond));
  const bondGoalLevel = computed(
    () => bondDetailData.value.targetBond ?? smartBondGoal(bondDetailData.value.currentBond),
  );
  const targetBondExpMax = computed(() => bondLevelExpMax(bondGoalLevel.value));
  const currentBondExp = computed(() => bondDetailData.value.currentBondExp);
  const targetBondExp = computed(() => bondDetailData.value.targetBondExp);
  const bondGoalTargetExp = computed(
    () => (bondXpTable[bondGoalLevel.value - 1] ?? 0) + targetBondExp.value,
  );
  const currentBondCumulativeExp = computed(
    () => (bondXpTable[bondDetailData.value.currentBond - 1] ?? 0) + currentBondExp.value,
  );
  const projectedBondCumulativeExp = computed(() =>
    Math.min(bondGoalTargetExp.value, currentBondCumulativeExp.value + totalCumulativeExp.value),
  );
  const currentBondGoalPercent = computed(() =>
    bondGoalTargetExp.value > 0
      ? (currentBondCumulativeExp.value / bondGoalTargetExp.value) * 100
      : 0,
  );
  const projectedBondGoalPercent = computed(() =>
    bondGoalTargetExp.value > 0
      ? (projectedBondCumulativeExp.value / bondGoalTargetExp.value) * 100
      : 0,
  );
  const goalRemainingExp = computed(() =>
    Math.max(
      0,
      bondGoalTargetExp.value - currentBondCumulativeExp.value - totalCumulativeExp.value,
    ),
  );

  const newBondLevel = computed(() => {
    if (bondDetailData.value.currentBond >= MAX_BOND_LEVEL) return MAX_BOND_LEVEL;
    if (totalCumulativeExp.value <= 0) return bondDetailData.value.currentBond;

    const totalXp = currentBondCumulativeExp.value + totalCumulativeExp.value;

    let newLevel = bondDetailData.value.currentBond;
    for (let i = bondDetailData.value.currentBond; i < MAX_BOND_LEVEL; i++) {
      if (totalXp >= bondXpTable[i]) newLevel = i + 1;
      else break;
    }
    return newLevel;
  });

  const remainingXp = computed(() => {
    if (newBondLevel.value >= 100) return 0;
    const totalXp = currentBondCumulativeExp.value + totalCumulativeExp.value;
    const nextLevelXp = bondXpTable[newBondLevel.value];
    return Math.max(0, nextLevelXp - totalXp);
  });

  // Writable computed exposes bondDetailData.currentBond as a flat scalar.
  const currentBond = computed({
    get: () => bondDetailData.value.currentBond,
    set: (v) => {
      handleBondInput(v);
    },
  });

  // --- Undo/redo helpers (gift inputs only) ---
  const canUndo = computed(() => undoStack.value.length > 0);
  const canRedo = computed(() => redoStack.value.length > 0);

  function savePreviousState() {
    if (undoStack.value.length >= HISTORY_LIMIT) undoStack.value.shift();
    undoStack.value.push({
      giftFormData: { ...giftFormData.value },
      boxFormData: { ...boxFormData.value },
      nonFavorGiftsMap: { ...nonFavorGiftsMap.value },
    });
    redoStack.value = [];
  }

  // --- Upgrade handlers ---
  function handleLevelUpdate(current: number, target: number) {
    characterLevels.value.current = current;
    characterLevels.value.target = target;
  }

  function handleSkillUpdate(type: SkillType, current: number, target: number) {
    if (current >= 1 && target >= current && skillLevels.value[type]) {
      skillLevels.value[type].current = current;
      skillLevels.value[type].target = target;
    }
  }

  function handlePotentialUpdate(type: PotentialType, current: number, target: number) {
    if (current >= 0 && target >= current && potentialLevels.value[type]) {
      potentialLevels.value[type].current = current;
      potentialLevels.value[type].target = target;
    }
  }

  function toggleMaxAllSkills(checked: boolean) {
    Object.keys(skillLevels.value).forEach((type) => {
      const max = student()?.Skills?.[type as SkillType]?.Parameters?.[0]?.length;
      const sl = skillLevels.value[type as SkillType];
      if (!sl) return;
      if (checked) {
        sl.current = max;
        sl.target = max;
      } else {
        sl.current = 1;
        sl.target = 1;
      }
    });
    allSkillsMaxed.value = checked;
    targetSkillsMaxed.value = checked;
    saveToIndexedDB();
  }

  function toggleMaxTargetSkills(checked: boolean) {
    Object.keys(skillLevels.value).forEach((type) => {
      const max = student()?.Skills?.[type as SkillType]?.Parameters?.[0]?.length;
      const sl = skillLevels.value[type as SkillType];
      if (!sl) return;
      if (checked) {
        sl.target = max;
        if (sl.current > max) sl.current = max;
      } else {
        sl.target = sl.current;
      }
    });
    targetSkillsMaxed.value = checked;
    allSkillsMaxed.value = checkAllSkillsMaxed();
    saveToIndexedDB();
  }

  function toggleMaxAllPotentials(checked: boolean) {
    Object.keys(potentialLevels.value).forEach((type) => {
      const pl = potentialLevels.value[type as PotentialType];
      if (!pl) return;
      if (checked) {
        pl.current = MAX_POTENTIAL_LEVEL;
        pl.target = MAX_POTENTIAL_LEVEL;
      } else {
        pl.current = 0;
        pl.target = 0;
      }
    });
    allPotentialsMaxed.value = checked;
    targetPotentialsMaxed.value = checked;
    saveToIndexedDB();
  }

  function toggleMaxTargetPotentials(checked: boolean) {
    Object.keys(potentialLevels.value).forEach((type) => {
      const pl = potentialLevels.value[type as PotentialType];
      if (!pl) return;
      if (checked) pl.target = MAX_POTENTIAL_LEVEL;
      else pl.target = pl.current;
    });
    targetPotentialsMaxed.value = checked;
    allPotentialsMaxed.value = checkAllPotentialsMaxed();
    saveToIndexedDB();
  }

  // --- Gear handlers ---
  function handleEquipmentUpdate(type: EquipmentType, current: number, target: number) {
    const slot = student()?.Equipment?.indexOf(type) ?? -1;
    if (slot < 0 || !Number.isInteger(current) || !Number.isInteger(target)) return;
    const max = getMaxTierForTypeSync(type);
    if (current < 0 || current > max || target < current || target > max) return;
    const previous = equipmentLevels.value[type]?.current ?? 1;
    if (current > previous && characterLevels.value.current < getEquipmentSlotUnlockLevel(slot))
      return;
    equipmentLevels.value[type] = { current, target };
  }

  function handleGradeUpdate(current: number, target: number) {
    if (current < 1 || current > MAX_GRADE || target < current || target > MAX_GRADE) return;
    if (!gradeLevels.value) return;
    const level = exclusiveWeaponLevels.value.current;
    if (
      current !== gradeLevels.value.current &&
      level !== undefined &&
      level > getExclusiveWeaponMaxLevel(current)
    ) {
      exclusiveWeaponLevels.value = {};
    }
    gradeLevels.value.current = current;
    gradeLevels.value.target = target;
  }

  function handleExclusiveWeaponLevelInput(level: number | undefined) {
    if (level === exclusiveWeaponLevels.value.current) return;
    const max = getExclusiveWeaponMaxLevel(gradeLevels.value.current ?? 0);
    if (level !== undefined && (!Number.isInteger(level) || level < 1 || level > max)) return;
    exclusiveWeaponLevels.value = level === undefined ? {} : { current: level };
  }

  function handleGradeInfoUpdate(owned: number, price: number, purchasable: number) {
    if (!gradeInfos.value) return;
    gradeInfos.value.owned = owned;
    gradeInfos.value.price = price;
    gradeInfos.value.purchasable = purchasable;
  }

  function handleExclusiveGearUpdate(current: number, target: number) {
    if (!Number.isInteger(current) || !Number.isInteger(target)) return;
    const max = maxUnlockableGearTier.value;
    current = Math.min(Math.max(0, current), max);
    target = Math.min(Math.max(current, target), MAX_EXCLUSIVE_GEAR_LEVEL);
    exclusiveGearLevel.value = { current, target };
    if (opts.isVisible?.() ?? true) saveToIndexedDB();
  }

  function toggleMaxAllGears(checked: boolean) {
    (student()?.Equipment ?? []).forEach((type, index) => {
      const max = getMaxTierForTypeSync(type);
      const unlocked = characterLevels.value.current >= getEquipmentSlotUnlockLevel(index);
      const previous = equipmentLevels.value[type]?.current ?? 1;
      const current = unlocked ? (checked ? max : Math.min(previous, 1)) : previous;
      equipmentLevels.value[type] = { current, target: checked ? Math.max(current, max) : current };
    });
    allGearsMaxed.value = checkAllGearsMaxed();
    targetGearsMaxed.value = checked;
    saveToIndexedDB();
  }

  function toggleMaxTargetGears(checked: boolean) {
    (student()?.Equipment ?? []).forEach((type) => {
      const max = getMaxTierForTypeSync(type);
      const current = equipmentLevels.value[type as EquipmentType]?.current ?? 1;
      equipmentLevels.value[type as EquipmentType] = checked
        ? { current, target: max }
        : { current, target: current };
    });
    targetGearsMaxed.value = checked;
    allGearsMaxed.value = checkAllGearsMaxed();
    saveToIndexedDB();
  }

  // --- Gift handlers ---
  const removeLeadingZeros = (event: Event) => {
    const input = event.target as HTMLInputElement;
    input.value = input.value.replace(/^0+(?=\d)/, '');
  };

  function handleGiftInput(giftId: number, event: Event) {
    savePreviousState();
    removeLeadingZeros(event);
    const input = event.target as HTMLInputElement;
    giftFormData.value[giftId] = parseInt(input.value) || 0;
  }

  function handleBoxInput(boxId: number, event: Event) {
    savePreviousState();
    removeLeadingZeros(event);
    const input = event.target as HTMLInputElement;
    const newValue = parseInt(input.value) || 0;
    boxFormData.value[boxId] = newValue;

    // Manual aggregate edits below the per-rarity sum invalidate per-gift tracking.
    if (boxId === SR_GIFT_MATERIAL_ID) clearNonFavorIfOvercount('SR', newValue);
    if (boxId === SSR_GIFT_MATERIAL_ID) clearNonFavorIfOvercount('SSR', newValue);
  }

  // Re-derives the SR/SSR aggregate entries in boxFormData from the per-gift
  // counts in nonFavorGiftsMap so bond EXP (which reads the aggregate) stays
  // in sync when individual non-favored gifts are edited.
  function recomputeNonFavorAggregates() {
    let sr = 0,
      ssr = 0;
    Object.entries(nonFavorGiftsMap.value).forEach(([id, qty]) => {
      const rarity = getResourceDataByIdSync(Number(id))?.Rarity;
      if (rarity === 'SR') sr += qty;
      if (rarity === 'SSR') ssr += qty;
    });
    boxFormData.value[SR_GIFT_MATERIAL_ID] = sr;
    boxFormData.value[SSR_GIFT_MATERIAL_ID] = ssr;
  }

  function handleNonFavorGiftInput(giftId: number, event: Event) {
    savePreviousState();
    removeLeadingZeros(event);
    const input = event.target as HTMLInputElement;
    const newValue = parseInt(input.value) || 0;
    if (newValue <= 0) delete nonFavorGiftsMap.value[giftId];
    else nonFavorGiftsMap.value[giftId] = newValue;
    recomputeNonFavorAggregates();
  }

  // When the aggregate stepper drops below the tracked per-gift sum, we can't
  // tell which specific gifts were removed: clear that rarity's tracking.
  function clearNonFavorIfOvercount(rarity: 'SR' | 'SSR', newTotal: number) {
    const nonFavorIds = Object.keys(nonFavorGiftsMap.value).filter(
      (id) => getResourceDataByIdSync(Number(id))?.Rarity === rarity,
    );
    const nonFavorSum = nonFavorIds.reduce(
      (s, id) => s + (nonFavorGiftsMap.value[Number(id)] ?? 0),
      0,
    );

    const convertedIds = Object.keys(boxFormData.value).filter(
      (id) =>
        !BOX_ITEM_IDS.has(Number(id)) && getResourceDataByIdSync(Number(id))?.Rarity === rarity,
    );
    const convertedSum = convertedIds.reduce(
      (s, id) => s + (boxFormData.value[Number(id)] ?? 0),
      0,
    );

    if (newTotal < nonFavorSum + convertedSum) {
      nonFavorIds.forEach((id) => delete nonFavorGiftsMap.value[Number(id)]);
      convertedIds.forEach((id) => delete boxFormData.value[Number(id)]);
    }
  }

  function handleBondInput(value: number) {
    const currentBond = Math.max(1, Math.min(MAX_BOND_LEVEL, value));
    const targetBond = bondDetailData.value.targetBond;
    bondDetailData.value = normalizeBondDetail({
      ...bondDetailData.value,
      currentBond,
      targetBond: targetBond != null && targetBond < currentBond ? null : targetBond,
    });
  }

  function handleCurrentBondExp(value: number) {
    bondDetailData.value = normalizeBondDetail({
      ...bondDetailData.value,
      currentBondExp: value,
    });
  }

  function handleTargetBond(value: number) {
    bondDetailData.value = normalizeBondDetail({
      ...bondDetailData.value,
      targetBond: value,
    });
  }

  function handleTargetBondExp(value: number) {
    bondDetailData.value = normalizeBondDetail({
      ...bondDetailData.value,
      targetBondExp: value,
    });
  }

  function updateOtherExp(patch: Partial<OtherExpDataProps>) {
    otherExpData.value = { ...otherExpData.value, ...patch };
  }

  function resetOtherExp() {
    otherExpData.value = { ...DEFAULT_OTHER_EXP };
  }

  // --- Convert / Sync gifts ---
  function convertBoxes() {
    if (!student()?.Boxes?.length) return;

    const srCount = boxFormData.value[SR_GIFT_MATERIAL_ID] ?? 0;
    if (srCount < 2) return;
    showConvertModal.value = true;
  }

  function confirmConversion(conversionCount: number, selection: Record<number, number>) {
    const srCount = boxFormData.value[SR_GIFT_MATERIAL_ID] ?? 0;
    const maxCount = Math.floor(srCount / 2);
    if (!Number.isInteger(conversionCount) || conversionCount < 1 || conversionCount > maxCount) {
      return;
    }

    const trackedSrEntries = Object.entries(nonFavorGiftsMap.value).filter(
      ([id]) => getResourceDataByIdSync(Number(id))?.Rarity === 'SR',
    );
    if (trackedSrEntries.length > 0) {
      const trackedSrIds = new Set(trackedSrEntries.map(([id]) => Number(id)));
      let selectedCount = 0;
      for (const [id, quantity] of Object.entries(selection)) {
        const giftId = Number(id);
        const available = nonFavorGiftsMap.value[giftId] ?? 0;
        if (
          !trackedSrIds.has(giftId) ||
          !Number.isInteger(quantity) ||
          quantity < 0 ||
          quantity > available
        ) {
          return;
        }
        selectedCount += quantity;
      }
      if (selectedCount !== conversionCount * 2) return;
    }

    showConvertModal.value = false;
    savePreviousState();

    // Move the user's selected per-gift counts from nonFavorGiftsMap into
    // boxFormData so they remain counted as "needed" for the leftover calc.
    for (const [id, qty] of Object.entries(selection)) {
      const giftId = Number(id);
      const remaining = (nonFavorGiftsMap.value[giftId] ?? 0) - qty;
      if (remaining <= 0) delete nonFavorGiftsMap.value[giftId];
      else nonFavorGiftsMap.value[giftId] = remaining;
      if (qty > 0) {
        boxFormData.value[giftId] = (boxFormData.value[giftId] ?? 0) + qty;
      }
    }

    const nextBoxData = { ...boxFormData.value };
    delete nextBoxData[YELLOW_STONE_ID];
    nextBoxData[SR_GIFT_MATERIAL_ID] = srCount - conversionCount * 2;
    nextBoxData[SELECTOR_BOX_ID] = (nextBoxData[SELECTOR_BOX_ID] ?? 0) + conversionCount;
    boxFormData.value = nextBoxData;
  }

  function cancelConversion() {
    showConvertModal.value = false;
  }

  // Yellow stones lack an exp value so their grade icon would be missing.
  const shouldShowGiftGrade = (id: number): boolean => id !== YELLOW_STONE_ID;

  function resetGifts() {
    savePreviousState();
    giftFormData.value = {};
    boxFormData.value = {};
    nonFavorGiftsMap.value = {};
  }

  function undoChanges() {
    const snapshot = undoStack.value.pop();
    if (!snapshot) return;
    redoStack.value.push({
      giftFormData: { ...giftFormData.value },
      boxFormData: { ...boxFormData.value },
      nonFavorGiftsMap: { ...nonFavorGiftsMap.value },
    });
    giftFormData.value = snapshot.giftFormData;
    boxFormData.value = snapshot.boxFormData;
    nonFavorGiftsMap.value = snapshot.nonFavorGiftsMap;
  }

  function redoChanges() {
    const snapshot = redoStack.value.pop();
    if (!snapshot) return;
    undoStack.value.push({
      giftFormData: { ...giftFormData.value },
      boxFormData: { ...boxFormData.value },
      nonFavorGiftsMap: { ...nonFavorGiftsMap.value },
    });
    giftFormData.value = snapshot.giftFormData;
    boxFormData.value = snapshot.boxFormData;
    nonFavorGiftsMap.value = snapshot.nonFavorGiftsMap;
  }

  // --- Sync-from-inventory ---
  // Returns gear material needs (Category === 'Favor') across all OTHER
  // active upgrade plans. Used by `syncGifts('aware')` to reserve gifts before
  // greedy-filling the current student's inputs.
  function getGearGiftNeedsExcluding(excludeStudentId: number): Record<number, number> {
    const needs: Record<number, number> = {};
    const allGearsData = getAllGearsData();
    Object.entries(allGearsData).forEach(([studentId, materials]) => {
      if (Number(studentId) === excludeStudentId) return;
      if (!isUpgradePlanActive(studentDataStore.value[Number(studentId)])) return;
      (materials as Material[]).forEach((material) => {
        if (material.material?.Category !== 'Favor') return;
        const id = material.material?.Id;
        if (!id) return;
        needs[id] = (needs[id] ?? 0) + material.materialQuantity;
      });
    });
    return needs;
  }

  function syncGifts(mode: 'greedy' | 'aware') {
    savePreviousState();

    const resources = getAllItemsFromCache();
    const allocatedByOthers = getAllocatedGifts(student()?.Id);
    const gearNeeds = mode === 'aware' ? getGearGiftNeedsExcluding(student().Id) : {};

    const gifts = Object.values(resources ?? {}).filter((r) => r && r.Category === 'Favor');

    if (!giftFormData.value) giftFormData.value = {};
    nonFavorGiftsMap.value = {};

    let nonFavorGiftsSr = 0;
    let nonFavorGiftsSsr = 0;
    // SchaleDB blacklist: certain SSR gifts (selectors) shouldn't auto-fill
    // because they're better spent manually.
    const blackListIds = [5996, 5997, 5998, 5999];

    if (student()?.Gifts) {
      gifts.forEach((gift) => {
        if (!gift.Id) return;
        const owned = gift.QuantityOwned ?? 0;
        const alreadyAllocated = allocatedByOthers[gift.Id] ?? 0;
        const available = Math.max(0, owned - alreadyAllocated - (gearNeeds[gift.Id] ?? 0));
        const isStudentGift = (student()?.Gifts ?? []).some((g) => g.gift.Id === gift.Id);

        if (isStudentGift) {
          giftFormData.value[gift.Id] = available;
        } else {
          if (available > 0) nonFavorGiftsMap.value[gift.Id] = available;
          if (gift.Rarity === 'SR') nonFavorGiftsSr += available;
          if (gift.Rarity === 'SSR' && !blackListIds.includes(gift.Id))
            nonFavorGiftsSsr += available;
        }
      });
    }

    boxFormData.value[SR_GIFT_MATERIAL_ID] = nonFavorGiftsSr;
    boxFormData.value[SSR_GIFT_MATERIAL_ID] = nonFavorGiftsSsr;
  }

  function closeModal() {
    saveToIndexedDB();
    opts.onClose?.();
  }

  return {
    // --- Form refs (state) ---
    characterLevels,
    skillLevels,
    potentialLevels,
    equipmentLevels,
    gradeLevels,
    exclusiveWeaponLevels,
    gradeInfos,
    exclusiveGearLevel,
    giftFormData,
    boxFormData,
    nonFavorGiftsMap,
    bondDetailData,
    otherExpData,
    currentBond,

    // --- Maxed flags ---
    allSkillsMaxed,
    targetSkillsMaxed,
    allPotentialsMaxed,
    targetPotentialsMaxed,
    allGearsMaxed,
    targetGearsMaxed,

    // --- Gear-derived ---
    hasExclusiveGear,
    maxUnlockableGearTier,
    isExclusiveGearUpcoming,

    // --- Material aggregates ---
    allMaterialsNeeded,
    equipmentMaterialsNeeded,

    // --- XP / Bond computeds ---
    giftsExp,
    boxesExp,
    cafeDays,
    cafeExp,
    bonusExp,
    totalCumulativeExp,
    bondGoalLevel,
    currentBondExp,
    currentBondExpMax,
    targetBondExp,
    targetBondExpMax,
    goalRemainingExp,
    currentBondGoalPercent,
    projectedBondGoalPercent,
    newBondLevel,
    remainingXp,

    // --- Convert/sync modal state ---
    showConvertModal,
    confirmConversion,
    cancelConversion,
    showSyncGiftsModal,
    syncGifts,

    // --- Undo/redo ---
    canUndo,
    canRedo,
    undoChanges,
    redoChanges,

    // --- Upgrade handlers ---
    handleLevelUpdate,
    handleSkillUpdate,
    handlePotentialUpdate,
    toggleMaxAllSkills,
    toggleMaxTargetSkills,
    toggleMaxAllPotentials,
    toggleMaxTargetPotentials,

    // --- Gear handlers ---
    handleEquipmentUpdate,
    handleGradeUpdate,
    handleExclusiveWeaponLevelInput,
    handleGradeInfoUpdate,
    handleExclusiveGearUpdate,
    toggleMaxAllGears,
    toggleMaxTargetGears,

    // --- Gift handlers ---
    handleGiftInput,
    handleBoxInput,
    handleNonFavorGiftInput,
    handleBondInput,
    handleCurrentBondExp,
    handleTargetBond,
    handleTargetBondExp,
    updateOtherExp,
    resetOtherExp,
    convertBoxes,
    resetGifts,
    shouldShowGiftGrade,

    // --- Lifecycle ---
    loadFromIndexedDB,
    saveBeforeClose: savePendingChanges,
    closeModal,
  };
}
