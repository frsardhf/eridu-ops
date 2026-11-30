<script setup lang="ts">
import { ref, computed, defineAsyncComponent, watch, toRef, CSSProperties } from 'vue';
import { useRouter } from 'vue-router';
import { useDocumentListener } from '@/composables/dom/useDocumentListener';
import { useTooltip } from '@/composables/useTooltip';
import {
  computeUpgradePreview,
  getUpgradeRequirementMessages,
} from '@/composables/useApplyUpgrade';
import { $t } from '@/locales';
import { studentDataStore } from '@/lib/stores/studentStore';
import { useStudentOwnership } from '@/lib/hooks/useStudentOwnership';
import { useStudentEquipment } from '@/lib/hooks/useStudentEquipment';
import { useStudentForm } from '@/lib/hooks/useStudentForm';
import { useStudentItems } from '@/lib/hooks/useStudentItems';
import { useStudentData } from '@/lib/hooks/useStudentData';
import { useBondsTracked } from '@/lib/hooks/useBondsTracked';
import { useAnalytics } from '@/lib/hooks/useAnalytics';
import { initializeStudentFormData } from '@/lib/services/studentFormService';
import { setStudentDataDirect } from '@/lib/stores/studentStore';
import {
  hasLinkedPartner,
  getLinkedPartnerId,
  getPrimaryStudentId,
} from '@/lib/constants/linkedStudents';
import { MAX_BOND_LEVEL } from '@/lib/constants/gameConstants';
import EquipmentGrowthSection from '@/components/students/modal/gear/EquipmentGrowthSection.vue';
import ElephEligmaSection from '@/components/students/modal/gear/ElephEligmaSection.vue';
import ExclusiveWeaponSection from '@/components/students/modal/gear/ExclusiveWeaponSection.vue';
import InfoGear from '@/components/students/modal/info/InfoGear.vue';
import InfoSkills from '@/components/students/modal/info/InfoSkills.vue';
import InfoWeapon from '@/components/students/modal/info/InfoWeapon.vue';
import StudentScanAvailability from '@/components/students/StudentScanAvailability.vue';
import MetaHeader from '@/components/shared/MetaHeader.vue';
import MaterialsSection from '@/components/students/modal/shared/MaterialsSection.vue';
import ApplyUpgradeModal from '@/components/students/modal/ApplyUpgradeModal.vue';
import LevelSection from '@/components/students/modal/upgrade/LevelSection.vue';
import PotentialSection from '@/components/students/modal/upgrade/PotentialSection.vue';
import SkillSection from '@/components/students/modal/upgrade/SkillSection.vue';
import UpgradeQuickActions from '@/components/students/modal/upgrade/UpgradeQuickActions.vue';
import ModalHeader from '@/components/students/modal/ModalHeader.vue';
import StudentStrip from '@/components/shared/StudentStrip.vue';
import { ModalOriginRect } from '@/types/modal';
import { StudentProps } from '@/types/student';
import {
  SkillType,
  PotentialType,
  Material,
  UpgradePreview,
  type SectionId,
} from '@/types/upgrade';
import type { EquipmentType } from '@/types/gear';
import { computeCharacterXpCost, getCharXpItems } from '@/lib/utils/upgradeMaterialUtils';
import {
  computeEquipmentXpCost,
  getEquipXpItems,
  getElephsForGrade,
} from '@/lib/utils/gearMaterialUtils';
import { deductXpItems } from '@/lib/utils/upgradeUtils';
import { allocateEquipmentBlueprints } from '@/lib/utils/equipmentBlueprintUtils';
import { getStudentPortraitUrl, getBackgroundUrl } from '@/lib/utils/iconUtils';
import { getAllEquipmentFromCache } from '@/lib/stores/resourceCacheStore';
import '@/styles/studentModal.css';
import '@/styles/tooltip.css';

// Lazy in every importer (here, StudentsPage, BondsPage) so the inventory
// modal + ResourceGrid subtree split into one shared on-demand chunk.
const GlobalInventoryModal = defineAsyncComponent(
  () => import('@/components/inventory/GlobalInventoryModal.vue'),
);

type ModalTab = 'info' | 'upgrade' | 'gear';

const MODAL_TAB_ORDER: Record<ModalTab, number> = {
  info: 0,
  upgrade: 1,
  gear: 2,
};

const props = defineProps<{
  student: StudentProps;
  originRect?: ModalOriginRect | null;
  isVisible?: boolean;
  studentsArray?: StudentProps[];
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'navigate', student: StudentProps): void;
}>();

const { setOwned, setPlanEnabled, isStudentOwned, isStudentPlanActive, isStudentPlanned } =
  useStudentOwnership();
const { track } = useAnalytics();
const { activeTooltip, tooltipStyle, tooltipRef, showTooltip, hideTooltip } =
  useTooltip<'planning'>();

// --- State ---
const activeTab = ref<ModalTab>('info');
const tabDirection = ref<'forward' | 'backward'>('forward');
const activeTabTransitionName = computed(() =>
  tabDirection.value === 'forward' ? 'modal-pane-forward' : 'modal-pane-backward',
);
const activeTabTransitionKey = computed(() => activeTab.value);

const isInventoryOpen = ref(false);
const showApplyModal = ref(false);
const isPersistingNavigation = ref(false);
const isSavingStatus = ref(false);

const displayedStudent = ref<StudentProps | null>(null);

const activeStyleId = ref<number | null>(null);

let hydrateRequestToken = 0;

const { studentData: rawStudentData } = useStudentData();

const hasStyleSwitch = computed(() => hasLinkedPartner(props.student?.Id));

// Ownership: undefined / true treated as owned (backward-compat)
const isOwned = computed(() => {
  if (!displayedStudent.value) return true;
  return isStudentOwned(displayedStudent.value.Id);
});
const canPlanUpgrades = computed(() =>
  displayedStudent.value ? isStudentPlanActive(displayedStudent.value.Id) : false,
);
const isPlanned = computed(() =>
  displayedStudent.value ? isStudentPlanned(displayedStudent.value.Id) : false,
);

// --- Modal origin morph ---
const hasOriginMorph = computed(() => {
  const origin = props.originRect;
  return !!origin && origin.width > 0 && origin.height > 0;
});

const modalOriginStyle = computed<CSSProperties>(() => {
  if (!hasOriginMorph.value || typeof window === 'undefined') {
    return {};
  }

  const origin = props.originRect as ModalOriginRect;
  const viewportWidth = Math.max(window.innerWidth || 1, 1);
  const viewportHeight = Math.max(window.innerHeight || 1, 1);
  const scaleX = Math.min(1, Math.max(0.05, origin.width / viewportWidth));
  const scaleY = Math.min(1, Math.max(0.05, origin.height / viewportHeight));

  return {
    '--modal-origin-x': `${origin.left}px`,
    '--modal-origin-y': `${origin.top}px`,
    '--modal-origin-scale-x': `${scaleX}`,
    '--modal-origin-scale-y': `${scaleY}`,
  } as CSSProperties;
});

// --- Style switch ---
const styleStudent = computed<StudentProps | null>(() => {
  if (!displayedStudent.value) return null;
  if (!activeStyleId.value || activeStyleId.value === displayedStudent.value.Id) {
    return displayedStudent.value;
  }
  return rawStudentData.value[activeStyleId.value] ?? displayedStudent.value;
});

const activeStyleStudent = computed(() => styleStudent.value ?? displayedStudent.value);
const scanAvailability = computed(() => {
  const student = displayedStudent.value;
  return student
    ? studentDataStore.value[getPrimaryStudentId(student.Id)]?.scanObservation?.availability
    : undefined;
});

// --- Hooks ---
const currentBond = computed(() => {
  const id = displayedStudent.value?.Id;
  if (!id) return 1;
  return studentDataStore.value[id]?.bondDetailData?.currentBond ?? 1;
});

const router = useRouter();
const { addStudent: addBondsTracked } = useBondsTracked();

// Consolidated per-student form: replaces useStudentUpgrade + useStudentGear
// (and useStudentGifts on /bonds). One persistence cycle prevents the
// concurrent-save race that previously clobbered upgrade keys when Apply
// Upgrade mutated both upgrade and gear refs in the same tick.
const {
  // Upgrade slice
  characterLevels,
  skillLevels,
  potentialLevels,
  allMaterialsNeeded,
  allSkillsMaxed,
  targetSkillsMaxed,
  allPotentialsMaxed,
  targetPotentialsMaxed,
  handleLevelUpdate,
  handleSkillUpdate,
  handlePotentialUpdate,
  toggleMaxAllSkills,
  toggleMaxTargetSkills,
  toggleMaxAllPotentials,
  toggleMaxTargetPotentials,
  // Gear slice
  equipmentLevels,
  gradeLevels,
  gradeInfos,
  equipmentMaterialsNeeded,
  exclusiveGearLevel,
  exclusiveWeaponLevels,
  allGearsMaxed,
  targetGearsMaxed,
  hasExclusiveGear,
  maxUnlockableGearTier,
  isExclusiveGearUpcoming,
  handleEquipmentUpdate,
  handleGradeUpdate,
  handleGradeInfoUpdate,
  handleExclusiveWeaponLevelInput,
  toggleMaxAllGears,
  toggleMaxTargetGears,
  handleExclusiveGearUpdate,
  // Lifecycle
  saveBeforeClose,
  loadFromIndexedDB: loadFormData,
} = useStudentForm(toRef(props, 'student'), {
  isVisible: () => !!props.isVisible,
  historySource: 'students',
});

const { itemFormData, loadItems, flushPendingItems } = useStudentItems(props);

const { equipmentFormData, loadEquipments, flushPendingEquipments } = useStudentEquipment(props);

// --- Navigation & handlers ---
// Image preloading for neighbor students
function preloadStudentImages(s: StudentProps) {
  new Image().src = getStudentPortraitUrl(s.Id);
  if (s.CollectionBG) {
    new Image().src = getBackgroundUrl(s.CollectionBG);
  }
}

async function flushPendingStudentChanges(): Promise<boolean> {
  if (isPersistingNavigation.value) return false;

  isPersistingNavigation.value = true;
  try {
    await Promise.all([saveBeforeClose(), flushPendingItems(), flushPendingEquipments()]);
    return true;
  } catch (error) {
    console.error('Failed to save student changes before navigation:', error);
    window.alert($t('saveChangesFailed'));
    return false;
  } finally {
    isPersistingNavigation.value = false;
  }
}

async function navigateToStudent(student: StudentProps): Promise<void> {
  if (!(await flushPendingStudentChanges())) return;
  emit('navigate', student);
}

function navigateToPrevious(): void {
  if (!props.studentsArray || !props.student || props.studentsArray.length <= 1) return;
  const currentIndex = props.studentsArray.findIndex((s) => s.Id === props.student?.Id);
  const previousIndex = currentIndex > 0 ? currentIndex - 1 : props.studentsArray.length - 1;
  void navigateToStudent(props.studentsArray[previousIndex]);
}

function navigateToNext(): void {
  if (!props.studentsArray || !props.student || props.studentsArray.length <= 1) return;
  const currentIndex = props.studentsArray.findIndex((s) => s.Id === props.student?.Id);
  const nextIndex = currentIndex < props.studentsArray.length - 1 ? currentIndex + 1 : 0;
  void navigateToStudent(props.studentsArray[nextIndex]);
}

async function handleClose() {
  (document.activeElement as HTMLElement)?.blur();
  if (!(await flushPendingStudentChanges())) return;
  emit('close');
}

// Bond chip -> /bonds deep-link. Ensure the student is in the tracked list
// so the focus query param actually lands on their card, then route.
// Skip adding if bond is already maxed (mirrors BondsStudentPicker disabled state).
async function handleNavigateToBonds() {
  const id = displayedStudent.value?.Id;
  if (!id || !isOwned.value) return;
  if (!(await flushPendingStudentChanges())) return;
  if (currentBond.value < MAX_BOND_LEVEL) addBondsTracked(id);
  emit('close');
  router.push(`/bonds?focus=${id}`);
}

function handleStyleToggle() {
  if (!displayedStudent.value) return;
  const partnerId = getLinkedPartnerId(displayedStudent.value.Id);
  if (!partnerId) return;
  activeStyleId.value = activeStyleId.value === partnerId ? null : partnerId;
}

// --- Apply Upgrade ---

function getCurrentEquipmentResources() {
  const resources = getAllEquipmentFromCache();
  return Object.fromEntries(
    Object.entries(resources).map(([id, resource]) => [
      id,
      { ...resource, QuantityOwned: equipmentFormData.value[Number(id)] ?? 0 },
    ]),
  );
}

function computePreview(selectedIds: SectionId[]): UpgradePreview {
  if (!displayedStudent.value) return { items: [], insufficientList: [] };
  return computeUpgradePreview(selectedIds, {
    student: displayedStudent.value,
    characterLevels: characterLevels.value,
    skillLevels: skillLevels.value,
    potentialLevels: potentialLevels.value,
    equipmentLevels: equipmentLevels.value,
    gradeLevels: gradeLevels.value,
    gradeInfos: gradeInfos.value,
    exclusiveGearLevel: exclusiveGearLevel.value,
    itemFormData: itemFormData.value,
    equipmentFormData: equipmentFormData.value,
  });
}

const hasAnyPendingUpgrade = computed(() => {
  if ((characterLevels.value.current ?? 1) < (characterLevels.value.target ?? 1)) return true;
  if (Object.values(skillLevels.value).some((s) => s.current < s.target)) return true;
  if (Object.values(potentialLevels.value).some((p) => p.current < p.target)) return true;
  if (Object.values(equipmentLevels.value).some((e) => e && e.current < e.target)) return true;
  if ((gradeLevels.value.current ?? 1) < (gradeLevels.value.target ?? 1)) return true;
  if ((exclusiveGearLevel.value.current ?? 0) < (exclusiveGearLevel.value.target ?? 0)) return true;
  return false;
});

function applyMaterialDelta(snapshot: Material[], afterMap: Map<number, number>) {
  const deltas: Material[] = [];
  for (const mat of snapshot) {
    const deducted = mat.materialQuantity - (afterMap.get(mat.material.Id) ?? 0);
    if (deducted <= 0) continue;
    deltas.push({ ...mat, materialQuantity: deducted });
  }

  const equipmentAllocation = allocateEquipmentBlueprints(deltas, getCurrentEquipmentResources());
  for (const mat of deltas) {
    const id = mat.material.Id;
    if (mat.type === 'equipments') {
      const deducted = equipmentAllocation.normalUsedById.get(id) ?? 0;
      equipmentFormData.value[id] = Math.max(0, (equipmentFormData.value[id] ?? 0) - deducted);
    } else {
      const deducted = mat.materialQuantity;
      itemFormData.value[id] = Math.max(0, (itemFormData.value[id] ?? 0) - deducted);
    }
  }

  for (const [generalId, deducted] of equipmentAllocation.generalUsedById) {
    equipmentFormData.value[generalId] = Math.max(
      0,
      (equipmentFormData.value[generalId] ?? 0) - deducted,
    );
  }
}

function doApplyUpgrade(selectedIds: SectionId[]) {
  const student = displayedStudent.value;
  if (!student || !isOwned.value || !selectedIds.length) return;
  const requirements = getUpgradeRequirementMessages(selectedIds, {
    student,
    characterLevels: characterLevels.value,
    equipmentLevels: equipmentLevels.value,
    exclusiveGearLevel: exclusiveGearLevel.value,
    maxUnlockableGearTier: maxUnlockableGearTier.value,
    isExclusiveGearUpcoming: isExclusiveGearUpcoming.value,
  });
  if (requirements.length || computePreview(selectedIds).insufficientList.length) return;

  // 0. Snapshot XP costs BEFORE levels change (step 2 sets current = target)
  const charXpCost = selectedIds.includes('level')
    ? computeCharacterXpCost(characterLevels.value.current, characterLevels.value.target)
    : 0;
  const equipXpCost = selectedIds.includes('equipment')
    ? computeEquipmentXpCost(equipmentLevels.value)
    : 0;

  // 1. Snapshot materials BEFORE applying level changes
  const beforeUpgrade = [...allMaterialsNeeded.value];
  const beforeGear = [...equipmentMaterialsNeeded.value];

  // 2. Apply: set current = target for each selected section
  if (selectedIds.includes('level')) {
    characterLevels.value.current = characterLevels.value.target;
  }
  if (selectedIds.includes('skills')) {
    Object.keys(skillLevels.value).forEach((t) => {
      const sk = skillLevels.value[t as SkillType];
      if (sk) sk.current = sk.target;
    });
  }
  if (selectedIds.includes('potential')) {
    Object.keys(potentialLevels.value).forEach((t) => {
      const pt = potentialLevels.value[t as PotentialType];
      if (pt) pt.current = pt.target;
    });
  }
  if (selectedIds.includes('equipment')) {
    Object.keys(equipmentLevels.value).forEach((t) => {
      const eq = equipmentLevels.value[t as EquipmentType];
      if (eq) eq.current = eq.target;
    });
  }
  if (selectedIds.includes('grade')) {
    gradeLevels.value.current = gradeLevels.value.target;
  }
  if (selectedIds.includes('exclusive') && exclusiveGearLevel.value.current !== undefined) {
    exclusiveGearLevel.value.current = exclusiveGearLevel.value.target ?? 0;
  }

  // 3. Read materials AFTER (computed reacts synchronously on next read)
  const afterUpgrade = new Map(
    allMaterialsNeeded.value.map((m) => [m.material.Id, m.materialQuantity]),
  );
  const afterGear = new Map(
    equipmentMaterialsNeeded.value.map((m) => [m.material.Id, m.materialQuantity]),
  );

  // 4. Deduct the delta from inventory (watchers auto-persist to IndexedDB)
  applyMaterialDelta(beforeUpgrade, afterUpgrade);
  applyMaterialDelta(beforeGear, afterGear);

  // 5. Deduct EXP items (greedy coin-change, highest-value first)
  if (charXpCost > 0) {
    deductXpItems(
      charXpCost,
      getCharXpItems((id) => itemFormData.value[id] ?? 0),
      (id, qty) => {
        itemFormData.value[id] = qty;
      },
    );
  }
  if (equipXpCost > 0) {
    deductXpItems(
      equipXpCost,
      getEquipXpItems((id) => equipmentFormData.value[id] ?? 0),
      (id, qty) => {
        equipmentFormData.value[id] = qty;
      },
    );
  }

  showApplyModal.value = false;
  track({ name: 'workflow_completed', feature: 'apply_upgrade', action: 'applied' });
}

// --- Tab & ownership management ---
function setActiveTab(nextTab: ModalTab) {
  if (nextTab === activeTab.value) return;
  tabDirection.value =
    MODAL_TAB_ORDER[nextTab] >= MODAL_TAB_ORDER[activeTab.value] ? 'forward' : 'backward';
  activeTab.value = nextTab;
}

async function toggleOwnership() {
  await updateStudentStatus(false);
}

async function togglePlanning() {
  await updateStudentStatus(true);
}

async function updateStudentStatus(planning: boolean) {
  if (!displayedStudent.value || isSavingStatus.value) return;
  const studentId = displayedStudent.value.Id;
  const next = planning ? !isPlanned.value : !isOwned.value;
  hideTooltip();
  isSavingStatus.value = true;
  try {
    if (!(await flushPendingStudentChanges())) return;
    const saved = planning
      ? await setPlanEnabled(studentId, next)
      : await setOwned(studentId, next);
    if (!saved) {
      window.alert($t('saveChangesFailed'));
      return;
    }
    track({ name: 'plan_action', feature: 'student_modal', action: 'changed' });
  } finally {
    isSavingStatus.value = false;
  }
}

function openInventory(): void {
  isInventoryOpen.value = true;
  track({ name: 'feature_opened', feature: 'inventory', action: 'opened' });
}

async function handleInventoryClose(): Promise<void> {
  isInventoryOpen.value = false;
  try {
    await Promise.all([loadItems(), loadEquipments()]);
  } catch (error) {
    console.error('Failed to refresh inventory after closing inventory modal:', error);
    window.alert($t('saveChangesFailed'));
  }
}

// Future plans keep upgrade tabs available without allowing inventory consumption.
watch(canPlanUpgrades, (allowed) => {
  if (!allowed && activeTab.value !== 'info') {
    activeTab.value = 'info';
  }
});
watch(isOwned, (owned) => {
  if (!owned) showApplyModal.value = false;
});

// --- Keyboard ---
function handleKeyDown(event: KeyboardEvent) {
  if (!props.isVisible) return;

  // If apply modal is open, Escape closes it first
  if (showApplyModal.value) {
    if (event.key === 'Escape') {
      showApplyModal.value = false;
      event.preventDefault();
    }
    return;
  }

  // The nested inventory modal owns Escape so it can flush before closing.
  if (isInventoryOpen.value) {
    return;
  }

  // Don't hijack arrows when user is typing in an input
  const target = event.target as HTMLElement;
  if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT') {
    if (event.key === 'Escape') {
      handleClose();
      event.preventDefault();
    }
    return;
  }

  if (event.key === 'ArrowLeft') {
    navigateToPrevious();
    event.preventDefault();
  } else if (event.key === 'ArrowRight') {
    navigateToNext();
    event.preventDefault();
  } else if (event.key === 'Escape') {
    handleClose();
    event.preventDefault();
  }
}

useDocumentListener('keydown', handleKeyDown);

// --- Hydration ---
// Centralized hydration flow: initialize defaults once, then load all hook data together.
watch(
  [() => props.isVisible, () => props.student],
  async ([visible, student]) => {
    if (!visible || !student) return;

    activeStyleId.value = null;
    const requestToken = ++hydrateRequestToken;

    try {
      const formData = await initializeStudentFormData(student);
      if (requestToken !== hydrateRequestToken) return;

      setStudentDataDirect(student.Id, formData);

      await Promise.all([loadFormData(), loadItems(), loadEquipments()]);

      if (requestToken !== hydrateRequestToken) return;
      displayedStudent.value = student;

      // Preload neighbor images so next/prev navigation is near-instant
      if (props.studentsArray && props.studentsArray.length > 1) {
        const idx = props.studentsArray.findIndex((s) => s.Id === student.Id);
        if (idx !== -1) {
          const prevIdx = idx > 0 ? idx - 1 : props.studentsArray.length - 1;
          const nextIdx = idx < props.studentsArray.length - 1 ? idx + 1 : 0;
          preloadStudentImages(props.studentsArray[prevIdx]);
          preloadStudentImages(props.studentsArray[nextIdx]);
        }
      }
    } finally {
      // no-op: previous student remains displayed until hydrate completes
    }
  },
  { immediate: true },
);
</script>

<template>
  <div
    v-if="isVisible"
    class="fullscreen-modal"
    :class="{ 'modal-origin-ready': hasOriginMorph }"
    :style="modalOriginStyle"
  >
    <!-- TOP ROW: Title + Actions (above tabs) -->
    <div class="modal-header-row">
      <div class="modal-title">
        {{ $t('studentDetails') }}
      </div>
      <div class="modal-header-actions">
        <button class="header-action-btn inventory-btn" @click="openInventory">
          <svg viewBox="0 0 24 24" width="18" height="18">
            <path
              fill="currentColor"
              d="M20 2H4c-1 0-2 .9-2 2v3.01c0 .72.43 1.34 1 1.69V20c0 1.1 1.1 2 2 2h14c.9 0 2-.9 2-2V8.7c.57-.35 1-.97 1-1.69V4c0-1.1-1-2-2-2zm-5 12H9v-2h6v2zm5-7H4V4h16v3z"
            />
          </svg>
          {{ $t('inventory') }}
        </button>
        <button class="header-action-btn close-btn" @click="handleClose" :title="$t('close')">
          <svg viewBox="0 0 24 24" width="20" height="20">
            <path
              fill="currentColor"
              d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"
            />
          </svg>
        </button>
      </div>
    </div>

    <!-- MIDDLE: Active Tab Content -->
    <div class="modal-body">
      <div v-if="displayedStudent" class="modal-grid">
        <div class="tab-content">
          <div class="left-column">
            <ModalHeader class="student-hero-card" :student="activeStyleStudent!" />
          </div>

          <div class="right-column right-column--scrollable">
            <MetaHeader
              :student="activeStyleStudent!"
              :character-levels="characterLevels"
              :current-bond="currentBond"
              :has-style-switch="hasStyleSwitch"
              :active-style-id="activeStyleId ?? displayedStudent?.Id"
              :primary-student-id="displayedStudent?.Id"
              :enable-bond-navigate="isOwned"
              @toggle-style="handleStyleToggle"
              @navigate-bond="handleNavigateToBonds"
            />

            <!-- Status bars row: Recruitment | Apply Upgrade -->
            <div class="status-bars-row">
              <!-- Recruitment -->
              <div class="recruitment-bar" :class="{ 'recruitment-bar--unowned': !isOwned }">
                <span class="recruitment-status">
                  {{ isOwned ? $t('ownership.recruited') : $t('ownership.notRecruited') }}
                </span>
                <button
                  class="recruitment-toggle-btn"
                  type="button"
                  :disabled="isSavingStatus"
                  @click="toggleOwnership"
                >
                  {{ isOwned ? $t('ownership.markNotRecruited') : $t('ownership.markRecruited') }}
                </button>
              </div>

              <!-- Apply Upgrade -->
              <div v-if="isOwned" class="upgrade-bar">
                <span class="upgrade-bar-label">{{ $t('progression') }}</span>
                <button
                  class="apply-upgrade-btn"
                  type="button"
                  :disabled="!hasAnyPendingUpgrade"
                  @click="showApplyModal = true"
                >
                  {{ $t('applyUpgrade') }}
                </button>
              </div>
              <div v-else class="upgrade-bar">
                <span class="upgrade-bar-label">{{ $t('ownership.upgradePlan') }}</span>
                <button
                  class="recruitment-toggle-btn"
                  :class="{ 'recruitment-toggle-btn--active': isPlanned }"
                  type="button"
                  :disabled="isSavingStatus"
                  :aria-pressed="isPlanned"
                  aria-describedby="upgrade-planning-hint"
                  @click="togglePlanning"
                  @mouseenter="showTooltip($event, 'planning')"
                  @mouseleave="hideTooltip"
                  @blur="hideTooltip"
                >
                  {{ isPlanned ? $t('ownership.stopPlanning') : $t('ownership.planUpgrades') }}
                </button>
                <span id="upgrade-planning-hint" class="sr-only">{{
                  $t('ownership.planningHint')
                }}</span>
              </div>
            </div>

            <div class="modal-tabs">
              <button
                :class="['tab-button', { active: activeTab === 'info' }]"
                @click="setActiveTab('info')"
              >
                {{ $t('info') }}
              </button>
              <button
                :class="[
                  'tab-button',
                  { active: activeTab === 'upgrade', 'tab-button--disabled': !canPlanUpgrades },
                ]"
                :disabled="!canPlanUpgrades"
                @click="canPlanUpgrades ? setActiveTab('upgrade') : undefined"
              >
                {{ $t('upgrade') }}
              </button>
              <button
                :class="[
                  'tab-button',
                  { active: activeTab === 'gear', 'tab-button--disabled': !canPlanUpgrades },
                ]"
                :disabled="!canPlanUpgrades"
                @click="canPlanUpgrades ? setActiveTab('gear') : undefined"
              >
                {{ $t('gear') }}
              </button>
            </div>

            <Transition :name="activeTabTransitionName" mode="out-in">
              <div :key="activeTabTransitionKey" class="tab-pane-state">
                <template v-if="activeTab === 'info'">
                  <div class="tab-pane-scroll tab-pane-scroll--info">
                    <StudentScanAvailability
                      :availability="scanAvailability"
                      :current-fourth-gear-tier="exclusiveGearLevel.current"
                    />
                    <InfoSkills :student="activeStyleStudent!" :skill-levels="skillLevels" />

                    <InfoWeapon
                      :student="activeStyleStudent!"
                      :grade-levels="gradeLevels"
                      :equipment-levels="equipmentLevels"
                      :exclusive-gear-level="exclusiveGearLevel"
                      :exclusive-weapon-level="exclusiveWeaponLevels.current"
                    />

                    <InfoGear
                      :student="displayedStudent"
                      :grade-levels="gradeLevels"
                      :equipment-levels="equipmentLevels"
                      :exclusive-gear-level="exclusiveGearLevel"
                      :has-exclusive-gear="hasExclusiveGear"
                      :current-level="characterLevels.current"
                      :max-unlockable-gear-tier="maxUnlockableGearTier"
                      :is-exclusive-gear-upcoming="isExclusiveGearUpcoming"
                      :fourth-gear-ready="scanAvailability?.fourthGear === 'available'"
                    />
                  </div>
                </template>

                <template v-else-if="activeTab === 'upgrade'">
                  <div class="tab-pane-scroll tab-pane-scroll--upgrade">
                    <div class="upgrade-overview-grid">
                      <LevelSection
                        :character-levels="characterLevels"
                        @update-level="handleLevelUpdate"
                      />

                      <UpgradeQuickActions
                        :all-skills-maxed="allSkillsMaxed"
                        :target-skills-maxed="targetSkillsMaxed"
                        :all-potentials-maxed="allPotentialsMaxed"
                        :target-potentials-maxed="targetPotentialsMaxed"
                        @toggle-max-skills="toggleMaxAllSkills"
                        @toggle-max-target-skills="toggleMaxTargetSkills"
                        @toggle-max-potentials="toggleMaxAllPotentials"
                        @toggle-max-target-potentials="toggleMaxTargetPotentials"
                      />
                    </div>

                    <SkillSection
                      :student="activeStyleStudent!"
                      :skill-levels="skillLevels"
                      @update-skill="handleSkillUpdate"
                    />

                    <PotentialSection
                      :potential-levels="potentialLevels"
                      @update-potential="handlePotentialUpdate"
                    />

                    <MaterialsSection :materials="allMaterialsNeeded" />
                  </div>
                </template>

                <template v-else>
                  <div class="tab-pane-scroll tab-pane-scroll--gear">
                    <ElephEligmaSection
                      v-if="(gradeLevels.current ?? 1) < 9"
                      :student="displayedStudent"
                      :eleph-needed="
                        getElephsForGrade(
                          gradeLevels.current ?? 1,
                          gradeLevels.target ?? 1,
                          gradeInfos?.owned ?? 0,
                        )
                      "
                      :grade-infos="gradeInfos"
                      @update-info="handleGradeInfoUpdate"
                    />

                    <EquipmentGrowthSection
                      :student="displayedStudent"
                      :equipment-levels="equipmentLevels"
                      :exclusive-gear-level="exclusiveGearLevel"
                      :has-exclusive-gear="hasExclusiveGear"
                      :current-level="characterLevels.current"
                      :max-unlockable-gear-tier="maxUnlockableGearTier"
                      :is-exclusive-gear-upcoming="isExclusiveGearUpcoming"
                      :all-gears-maxed="allGearsMaxed"
                      :target-gears-maxed="targetGearsMaxed"
                      @update-equipment="handleEquipmentUpdate"
                      @update-exclusive-gear="handleExclusiveGearUpdate"
                      @toggle-max-gears="toggleMaxAllGears"
                      @toggle-max-target-gears="toggleMaxTargetGears"
                    />

                    <ExclusiveWeaponSection
                      :student="activeStyleStudent!"
                      :grade-levels="gradeLevels"
                      :exclusive-weapon-level="exclusiveWeaponLevels.current"
                      @update-grade="handleGradeUpdate"
                      @update-weapon-level="handleExclusiveWeaponLevelInput"
                    />

                    <MaterialsSection
                      :materials="equipmentMaterialsNeeded"
                      :is-equipment-tab="true"
                    />
                  </div>
                </template>
              </div>
            </Transition>
          </div>
        </div>
      </div>
    </div>

    <!-- BOTTOM: Student Strip -->
    <StudentStrip
      v-if="studentsArray && studentsArray.length > 0"
      :students="studentsArray"
      :active-student-id="displayedStudent?.Id"
      @select-student="navigateToStudent"
      @navigate-prev="navigateToPrevious"
      @navigate-next="navigateToNext"
    />

    <!-- Level 2: Global Inventory Modal -->
    <Transition name="inventory-modal-shell">
      <GlobalInventoryModal v-if="isInventoryOpen" @close="handleInventoryClose" />
    </Transition>

    <!-- Apply Upgrade modal: combined section selection + material preview -->
    <ApplyUpgradeModal
      v-if="showApplyModal && displayedStudent && isOwned"
      :student="displayedStudent"
      :character-levels="characterLevels"
      :skill-levels="skillLevels"
      :potential-levels="potentialLevels"
      :equipment-levels="equipmentLevels"
      :grade-levels="gradeLevels"
      :exclusive-gear-level="exclusiveGearLevel"
      :max-unlockable-gear-tier="maxUnlockableGearTier"
      :is-exclusive-gear-upcoming="isExclusiveGearUpcoming"
      :compute-preview="computePreview"
      @apply="doApplyUpgrade"
      @close="showApplyModal = false"
    />
    <Teleport to="body">
      <div
        v-if="activeTooltip"
        ref="tooltipRef"
        class="modal-tooltip"
        :style="tooltipStyle"
        aria-hidden="true"
      >
        {{ $t('ownership.planningHint') }}
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.fullscreen-modal {
  position: fixed;
  inset: 0;
  z-index: 100;
  background-color: var(--background-primary);
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

/* TOP ROW: Title + Actions */
.modal-header-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 20px;
  border-bottom: 1px solid var(--border-color);
  background: var(--background-primary);
  flex-shrink: 0;
}

.modal-title {
  font-size: 1.4rem;
  font-weight: 600;
  color: var(--text-primary);
}

.modal-header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.header-action-btn {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 14px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  background: var(--background-secondary);
  color: var(--text-primary);
  cursor: pointer;
  font-size: 0.85rem;
  font-weight: 500;
  transition: all 0.15s ease;
}

.header-action-btn:hover {
  background: var(--hover-bg);
  border-color: var(--accent-color);
}

.close-btn {
  padding: 6px 8px;
  border-color: transparent;
  background: transparent;
}

.close-btn:hover {
  background: rgba(255, 80, 80, 0.1);
  color: #ff5050;
  border-color: transparent;
}

/* BODY: Tab content area */
.modal-body {
  flex: 1;
  overflow-y: auto;
  padding: 15px 20px;
}

.modal-grid {
  max-width: 1200px;
  margin: 0 auto;
  width: 100%;
}

.upgrade-overview-grid {
  display: grid;
  grid-template-columns: minmax(180px, 1fr) minmax(0, 2fr);
  gap: var(--student-modal-gap);
  align-items: stretch;
}

.upgrade-overview-grid > * {
  min-width: 0;
}

/* Status bars row: Recruitment + Apply Upgrade side-by-side */
.status-bars-row {
  display: flex;
  border-top: 1px solid var(--border-color);
  border-bottom: 1px solid var(--border-color);
  background: var(--background-secondary);
  flex-shrink: 0;
}

.recruitment-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 10px;
  flex: 1;
  min-width: 0;
  border-right: 1px solid var(--border-color);
}

.recruitment-bar--unowned {
  background: rgba(120, 120, 120, 0.08);
}

/* Upgrade bar (right half) */
.upgrade-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 10px;
  flex: 1;
  min-width: 0;
}

.upgrade-bar-label {
  font-size: 0.82rem;
  font-weight: 600;
  color: var(--text-primary);
  letter-spacing: 0.02em;
}

.apply-upgrade-btn {
  font-size: 0.78rem;
  padding: 4px 10px;
  border-radius: 6px;
  border: 1px solid var(--border-color);
  background: var(--background-primary);
  color: var(--text-secondary);
  cursor: pointer;
  transition:
    border-color 0.15s,
    color 0.15s;
  flex-shrink: 0;
  white-space: nowrap;
}
.apply-upgrade-btn:hover:not(:disabled) {
  border-color: var(--accent-color);
  color: var(--accent-color);
}
.apply-upgrade-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.recruitment-status {
  font-size: 0.82rem;
  font-weight: 600;
  color: var(--text-primary);
  letter-spacing: 0.02em;
}

.recruitment-bar--unowned .recruitment-status {
  color: var(--text-secondary);
}

.recruitment-toggle-btn {
  font-size: 0.78rem;
  padding: 4px 10px;
  border-radius: 6px;
  border: 1px solid var(--border-color);
  background: var(--background-primary);
  color: var(--text-secondary);
  cursor: pointer;
  transition:
    border-color 0.15s,
    color 0.15s;
  flex-shrink: 0;
}

.recruitment-toggle-btn:hover {
  border-color: var(--accent-color);
  color: var(--accent-color);
}

.recruitment-toggle-btn--active {
  border-color: var(--accent-color);
  color: var(--accent-color);
  background: color-mix(in srgb, var(--accent-color) 12%, var(--background-primary));
}

.recruitment-toggle-btn:disabled {
  opacity: 0.4;
  cursor: wait;
}

/* Disabled tab styling for unowned students */
.tab-button--disabled {
  opacity: 0.38;
  cursor: not-allowed;
}

.tab-button--disabled:hover {
  background: transparent !important;
  color: inherit !important;
}

@media (max-width: 576px) {
  .modal-header-row {
    padding: 8px 12px;
  }

  .modal-body {
    padding: 10px;
  }

  .inventory-btn span {
    display: none;
  }
}

@media (max-width: 900px) {
  .upgrade-overview-grid {
    grid-template-columns: 1fr;
  }
}

@media (max-width: 600px) {
  /* Stack Recruitment + Apply Upgrade: side-by-side, each half is too narrow
     for its label + button (and JP labels are longer), so they clip. */
  .status-bars-row {
    flex-direction: column;
  }

  .recruitment-bar {
    border-right: none; /* full width now, not a left half */
  }

  /* Separate the stacked recruitment and upgrade controls. */
  .recruitment-bar:not(:last-child) {
    border-bottom: 1px solid var(--border-color);
  }
}
</style>
